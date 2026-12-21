import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { build } from 'vite'

const origin = 'http://localhost:5173'
const assets = new Map()
let browser

before(async () => {
  const bundle = await build({
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    build: { write: false },
    plugins: [
      {
        name: 'requests-page-test-api',
        enforce: 'pre',
        load(id) {
          if (!id.replaceAll('\\', '/').endsWith('/src/api/mocks/reservations.ts')) return
          return `import { apiGet, apiPost, toQueryString } from '../client'
          export const reservationMock = {
            getBusyPeriods: (id, signal) => apiGet('/api/vessels/' + id + '/busy-periods/', signal),
            getVesselServices: (id, signal) => apiGet('/api/vessels/' + id + '/services/', signal),
            getQuote: (params, signal) => apiGet('/api/reservation-quotes/' + toQueryString({ ...params, services: params.services?.join(',') }), signal),
            createReservationRequest: (data) => apiPost('/api/reservation-requests/', data),
            getMyReservations: (filters = {}, page = 1, signal) => apiGet('/api/my-reservations/' + toQueryString({ ...filters, page }), signal),
            getMyReservation: (id, signal) => apiGet('/api/my-reservations/' + id + '/', signal),
            cancelMyReservation: (id, reason = '') => apiPost('/api/my-reservations/' + id + '/cancel/', { reason }),
            getCompanyReservations: (filters = {}, page = 1, signal) => apiGet('/api/company/reservations/' + toQueryString({ ...filters, page }), signal),
            getCompanyReservationVessels: (signal) => apiGet('/api/company/reservation-vessels/', signal),
            getCompanyReservation: (id, signal) => apiGet('/api/company/reservations/' + id + '/', signal),
            companyAction: (id, action, reason = '') => apiPost('/api/company/reservations/' + id + '/' + action + '/', action === 'cancel' || action === 'reject' ? { reason } : undefined),
            createCompanyReservation: (data) => apiPost('/api/company/reservations/', data),
            lookupCustomer: (email, signal) => apiGet('/api/company/customers/lookup/' + toQueryString({ email }), signal),
            getSchedule: (from, to, signal) => apiGet('/api/company/schedule/' + toQueryString({ from, to }), signal),
          }`
        },
      },
    ],
  })
  for (const file of bundle.output) assets.set('/' + file.fileName, file.code ?? file.source)
  browser = await chromium.launch()
})

after(async () => browser?.close())

function request(id, vesselName, customer, email, portName) {
  return {
    id,
    status: 'REQUESTED',
    number_of_people: 4,
    daily_price: '150.00',
    total_price: '635.00',
    status_note: '',
    created_at: '2027-05-01T10:00:00Z',
    picked_up_at: null,
    returned_at: null,
    start_date: '2027-06-10',
    end_date: '2027-06-14',
    vessel: { id: id + 100, name: vesselName },
    pickup_port: { id: id + 200, name: portName },
    company: {
      id: id + 300,
      name: vesselName,
      email: `info@${vesselName.toLowerCase()}.example`,
      phone: '+385123456',
    },
    services: [],
    can_cancel: false,
    customer: {
      id: id + 400,
      first_name: customer.split(' ')[0],
      last_name: customer.split(' ').slice(1).join(' '),
      email,
    },
    processed_by: null,
  }
}

const firstRequest = request(451, 'Jugo', 'Ana Horvat', 'ana@example.com', 'Split')
const secondRequest = request(452, 'Kornat', 'Ivan Marić', 'ivan@example.com', 'Zadar')

async function setup(t, options = {}) {
  const page = await browser.newPage({ baseURL: origin })
  page.setDefaultTimeout(5000)
  const errors = []
  const calls = []
  let sessionUserId = 21
  const requestsByUser = new Map([
    [21, options.firstRequests ?? [structuredClone(firstRequest)]],
    [22, options.secondRequests ?? [structuredClone(secondRequest)]],
  ])
  let listUnavailable = false
  let conflictNextAction = false
  let holdNextAction = false
  let actionStarted = Promise.resolve()
  let announceAction
  let heldAction = Promise.resolve()
  let releaseHeldAction

  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (/same key/.test(message.text())) errors.push(message.text())
  })
  t.after(async () => {
    releaseHeldAction?.()
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (!path.startsWith('/api/')) {
      const contentType = path.endsWith('.js')
        ? 'text/javascript'
        : path.endsWith('.css')
          ? 'text/css'
          : 'text/html'
      return route.fulfill({ contentType, body: assets.get(path) ?? assets.get('/index.html') })
    }

    if (!(await page.evaluate(() => navigator.onLine))) {
      return route.abort('internetdisconnected')
    }

    const send = (json, status = 200) => route.fulfill({ status, json })
    calls.push({ method: route.request().method(), path })
    if (path === '/api/auth/me/') {
      return send({
        id: sessionUserId,
        first_name: sessionUserId === 21 ? 'Eva' : 'Mia',
        last_name: 'Djelatnica',
        email: sessionUserId === 21 ? 'eva@jugo.example' : 'mia@kornat.example',
        role: 'DJELATNIK',
      })
    }
    if (path === '/api/company/reservations/' && route.request().method() === 'GET') {
      if (listUnavailable) {
        return send({ detail: 'Privremena pogreška.', code: 'server_error', errors: null }, 500)
      }
      const list = (requestsByUser.get(sessionUserId) ?? []).filter(
        (item) => item.status === 'REQUESTED',
      )
      const start = (Number(url.searchParams.get('page') ?? 1) - 1) * 20
      if (start > 0 && start >= list.length) {
        return send({ detail: 'Stranica ne postoji.', code: 'not_found', errors: null }, 404)
      }
      return send({
        count: list.length,
        next: null,
        previous: null,
        results: list.slice(start, start + 20),
      })
    }
    const actionMatch = path.match(/^\/api\/company\/reservations\/(\d+)\/(confirm|reject)\/$/)
    if (actionMatch && route.request().method() === 'POST') {
      const id = Number(actionMatch[1])
      if (holdNextAction) {
        holdNextAction = false
        announceAction?.()
        await heldAction
      }
      const list = requestsByUser.get(sessionUserId) ?? []
      const current = list.find((item) => item.id === id)
      if (conflictNextAction) {
        conflictNextAction = false
        requestsByUser.set(
          sessionUserId,
          list.map((item) => (item.id === id ? { ...item, status: 'CONFIRMED' } : item)),
        )
        return send(
          { detail: 'Zahtjev je već obrađen.', code: 'invalid_status_transition', errors: null },
          409,
        )
      }
      const status = actionMatch[2] === 'confirm' ? 'CONFIRMED' : 'REJECTED'
      const processed = { ...current, status }
      requestsByUser.set(
        sessionUserId,
        list.map((item) => (item.id === id ? processed : item)),
      )
      return send(processed)
    }
    return send({ detail: `Unexpected endpoint ${path}`, code: 'not_found', errors: null }, 404)
  })
  return {
    page,
    calls,
    setSessionUserId(id) {
      sessionUserId = id
    },
    setListUnavailable(value) {
      listUnavailable = value
    },
    conflictNextAction() {
      conflictNextAction = true
    },
    pauseNextAction() {
      holdNextAction = true
      actionStarted = new Promise((resolve) => {
        announceAction = resolve
      })
      heldAction = new Promise((resolve) => {
        releaseHeldAction = resolve
      })
    },
    waitForAction() {
      return actionStarted
    },
    releaseAction() {
      releaseHeldAction?.()
    },
  }
}

test('switching employee accounts closes the old company request dialog and clears old details', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  const firstRow = page.getByRole('row', { name: /#451/ })
  await firstRow.waitFor()
  await firstRow.getByRole('button', { name: 'Pregled' }).click()
  const firstDialog = page.getByRole('dialog', { name: 'Pregled zahtjeva #451' })
  await firstDialog.getByText('ana@example.com').waitFor()
  await firstDialog.getByText('Jugo').waitFor()

  app.setSessionUserId(22)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('row', { name: /#452/ }).waitFor()
  await firstDialog.waitFor({ state: 'hidden' })

  await page.getByRole('row', { name: /#452/ }).getByRole('button', { name: 'Pregled' }).click()
  const secondDialog = page.getByRole('dialog', { name: 'Pregled zahtjeva #452' })
  await secondDialog.getByText('ivan@example.com').waitFor()
  await secondDialog.getByText('Kornat').waitFor()
  assert.equal(await secondDialog.getByText('ana@example.com').count(), 0)
  assert.equal(await secondDialog.getByText('Jugo').count(), 0)
})

async function returnToRequests(app) {
  const { page } = app
  await page.getByRole('link', { name: 'Rezervacije', exact: true }).click()
  await page.getByRole('heading', { name: 'Rezervacije tvrtke' }).waitFor()
  app.setListUnavailable(true)
  await page.getByRole('link', { name: 'Zahtjevi', exact: true }).click()
  await page.getByText(/Osvježavanje nije uspjelo/).waitFor()
}

test('a successful confirmation is removed even when refreshing the stale list fails', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  const row = page.getByRole('row', { name: /#451/ })
  await row.waitFor()
  app.setListUnavailable(true)
  await row.getByRole('button', { name: 'Potvrdi' }).click()
  await page.getByRole('status').getByText('Zahtjev je potvrđen').waitFor()
  await page.getByText(/Osvježavanje nije uspjelo/).waitFor()
  await returnToRequests(app)
  await page.getByText('Nema novih zahtjeva za rezervaciju').waitFor()
  assert.equal(await page.getByRole('row', { name: /#451/ }).count(), 0)
})

test('a status conflict hides the processed request even when refresh fails', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  const row = page.getByRole('row', { name: /#451/ })
  await row.waitFor()
  app.conflictNextAction()
  app.setListUnavailable(true)
  await row.getByRole('button', { name: 'Potvrdi' }).click()
  await page
    .getByRole('alert')
    .getByText(/Zahtjev više nije dostupan/)
    .waitFor()
  await page.getByText(/Osvježavanje nije uspjelo/).waitFor()
  await returnToRequests(app)
  await page.getByText('Nema novih zahtjeva za rezervaciju').waitFor()
  assert.equal(await page.getByRole('row', { name: /#451/ }).count(), 0)
})

test('rejecting offline fails immediately, preserves the reason and does not send after reconnecting', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  const row = page.getByRole('row', { name: /#451/ })
  await row.waitFor()
  await row.getByRole('button', { name: 'Odbij' }).click()
  const dialog = page.getByRole('dialog', { name: /Odbiti zahtjev korisnika/ })
  const reason = dialog.getByLabel('Razlog odbijanja')
  await reason.fill('Termin se više ne može ponuditi')

  await page.context().setOffline(true)
  await dialog.getByRole('button', { name: 'Odbij zahtjev' }).click()
  await dialog
    .getByRole('alert')
    .getByText(/Mrežna veza je prekinuta/)
    .waitFor()
  assert.equal(await reason.inputValue(), 'Termin se više ne može ponuditi')
  assert.equal(await dialog.getByRole('button', { name: 'Odustani' }).isDisabled(), false)

  await page.context().setOffline(false)
  await page.waitForTimeout(150)
  assert.equal(app.calls.filter((call) => call.method === 'POST').length, 0)
  assert.equal(await dialog.isVisible(), true)
})

test('an empty request list still shows the background refresh error and retry button', async (t) => {
  const app = await setup(t, { firstRequests: [] })
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  await page.getByText('Nema novih zahtjeva za rezervaciju').waitFor()

  app.setListUnavailable(true)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  const error = page.getByText(/Osvježavanje nije uspjelo/)
  await error.waitFor()
  await page.getByText('Nema novih zahtjeva za rezervaciju').waitFor()
  app.setListUnavailable(false)
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await error.waitFor({ state: 'hidden' })
  await page.getByText('Nema novih zahtjeva za rezervaciju').waitFor()
})

test('a confirmation refreshes requests after navigating away while the action is pending', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  const row = page.getByRole('row', { name: /#451/ })
  await row.waitFor()
  app.pauseNextAction()
  await row.getByRole('button', { name: 'Potvrdi' }).click()
  await app.waitForAction()

  await returnToRequests(app)
  assert.ok(await row.getByRole('button', { name: 'Potvrdi' }).isDisabled())
  assert.ok(await row.getByRole('button', { name: 'Odbij' }).isDisabled())
  app.setListUnavailable(false)
  app.releaseAction()
  await page.getByText('Nema novih zahtjeva za rezervaciju').waitFor()
  assert.equal(await page.getByRole('row', { name: /#451/ }).count(), 0)
})

const twoPages = Array.from({ length: 21 }, (_, index) => ({ ...firstRequest, id: 451 + index }))

test('the previous page stays reachable when refreshing the last processed row fails', async (t) => {
  const app = await setup(t, { firstRequests: twoPages })
  const { page } = app
  await page.goto('/tvrtka/zahtjevi?page=2')
  const row = page.getByRole('row', { name: /#471/ })
  await row.waitFor()
  app.setListUnavailable(true)
  await row.getByRole('button', { name: 'Potvrdi' }).click()
  await page.getByText(/Osvježavanje nije uspjelo/).waitFor()
  assert.equal(await row.count(), 0)
  assert.equal(await page.getByText('Nema novih zahtjeva za rezervaciju').count(), 0)
  const previous = page.getByRole('button', { name: 'Prethodna stranica' })
  await previous.waitFor()
  await page.setViewportSize({ width: 320, height: 720 })
  await page.getByText('2 / 2', { exact: true }).waitFor()
  await previous.waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  app.setListUnavailable(false)
  await previous.press('Enter')
  await page.getByText('Zahtjev #451', { exact: true }).waitFor()
  await page.setViewportSize({ width: 1280, height: 900 })
  assert.equal(await page.getByRole('row', { name: /#/ }).count(), 20)
  assert.equal(await previous.count(), 0)
})

test('a missing last page redirects to the first after the final request is rejected', async (t) => {
  const { page } = await setup(t, { firstRequests: twoPages })
  await page.goto('/tvrtka/zahtjevi?page=2')
  await page.getByRole('row', { name: /#471/ }).getByRole('button', { name: 'Odbij' }).click()
  await page.getByLabel('Razlog odbijanja').fill('Plovilo nije dostupno')
  await page.getByRole('button', { name: 'Odbij zahtjev' }).click()
  await page.waitForURL('/tvrtka/zahtjevi')
  await page.getByRole('row', { name: /#451/ }).waitFor()
  assert.equal(await page.getByRole('row', { name: /#471/ }).count(), 0)
})
