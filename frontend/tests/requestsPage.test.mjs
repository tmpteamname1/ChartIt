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
  let forbidden = false
  const unavailablePages = new Set()
  let conflictNextAction = false
  let nextActionError = null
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
    await page.unrouteAll({ behavior: 'wait' })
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
    const method = route.request().method()
    const body = method === 'POST' ? route.request().postDataJSON() : null
    calls.push({ method, path, search: url.search, body })
    if (path === '/api/company/reservations/452/' && method === 'GET') {
      if (options.linked) return options.linked(send)
      return send(secondRequest)
    }
    if (path === '/api/auth/me/') {
      return send({
        id: sessionUserId,
        first_name: sessionUserId === 21 ? 'Eva' : 'Mia',
        last_name: 'Djelatnica',
        email: sessionUserId === 21 ? 'eva@jugo.example' : 'mia@kornat.example',
        role: options.role ?? 'DJELATNIK',
      })
    }
    if (path === '/api/company/reservations/pending-count/')
      return send({
        count: (requestsByUser.get(sessionUserId) ?? []).filter(
          (item) => item.status === 'REQUESTED',
        ).length,
      })
    if (path === '/api/company/reservations/' && method === 'GET') {
      if (forbidden) {
        return send({ detail: 'Nemate pristup.', code: 'permission_denied', errors: null }, 403)
      }
      const requestedPage = Number(url.searchParams.get('page') ?? 1)
      if (listUnavailable || unavailablePages.has(requestedPage)) {
        return send({ detail: 'Privremena pogreška.', code: 'server_error', errors: null }, 500)
      }
      const list = (requestsByUser.get(sessionUserId) ?? []).filter(
        (item) => item.status === 'REQUESTED',
      )
      const start = (requestedPage - 1) * 20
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
    if (actionMatch && method === 'POST') {
      const id = Number(actionMatch[1])
      if (holdNextAction) {
        holdNextAction = false
        announceAction?.()
        await heldAction
      }
      const list = requestsByUser.get(sessionUserId) ?? []
      const current = list.find((item) => item.id === id)
      if (nextActionError) {
        const failure = nextActionError
        nextActionError = null
        if (failure.commit) {
          const status = actionMatch[2] === 'confirm' ? 'CONFIRMED' : 'REJECTED'
          requestsByUser.set(
            sessionUserId,
            list.map((item) => (item.id === id ? { ...item, status } : item)),
          )
        }
        return send(failure.body, failure.status)
      }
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
    setForbidden(value) {
      forbidden = value
    },
    clearRequests() {
      requestsByUser.set(sessionUserId, [])
    },
    setPageUnavailable(pageNumber, value) {
      if (value) unavailablePages.add(pageNumber)
      else unavailablePages.delete(pageNumber)
    },
    failNextAction(body, status, commit = false) {
      nextActionError = { body, status, commit }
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

test('a late detail response cannot interrupt an employee already reviewing another request', async (t) => {
  const held = Promise.withResolvers()
  t.after(() => held.resolve())
  const { page } = await setup(t, {
    linked: async (send) => {
      await held.promise
      return send(secondRequest)
    },
  })
  await page.goto('/tvrtka/zahtjevi?request=452')
  await page.getByRole('row', { name: /#451/ }).getByRole('button', { name: 'Pregled' }).click()
  const original = page.getByRole('dialog', { name: 'Pregled zahtjeva #451' })
  await original.waitFor()
  held.resolve()
  await page.getByText('Pregledaj zahtjev #452', { exact: true }).waitFor()
  assert(await original.isVisible())
})

test('a denial for the directly linked request also hides the list of guests', async (t) => {
  const held = Promise.withResolvers()
  t.after(() => held.resolve())
  const { page } = await setup(t, {
    linked: async (send) => {
      await held.promise
      return send({ detail: 'Nemate pristup.', code: 'permission_denied' }, 403)
    },
  })
  await page.goto('/tvrtka/zahtjevi?request=452')
  await page.getByRole('row', { name: /#451/ }).waitFor()
  held.resolve()
  await page
    .getByText(/Nemate pristup/)
    .first()
    .waitFor()
  assert.equal(await page.getByText('Ana Horvat').count(), 0)
})

test('a stale list cannot reopen an already processed request by ID', async (t) => {
  const { page } = await setup(t, {
    firstRequests: [secondRequest],
    linked: (send) => send({ ...secondRequest, status: 'CONFIRMED' }),
  })
  await page.goto('/tvrtka/zahtjevi?request=452')
  await page.getByText(/Zahtjev #452 više nije na čekanju/).waitFor()
  await page.getByText('Učitavanje podataka…').waitFor({ state: 'hidden' })
  assert.equal(await page.getByRole('row', { name: /#452/ }).count(), 0)
})

test('a late schedule response cannot reveal guests after a decision returns 403', async (t) => {
  const app = await setup(t)
  const { page } = app
  const path = '**/api/company/schedule/**'
  const release = Promise.withResolvers()
  await page.route(path, async (route) => {
    const date = new URL(route.request().url()).searchParams.get('from')
    const reservation = {
      ...firstRequest,
      status: 'CONFIRMED',
      start_date: date,
      vessel: { ...firstRequest.vessel, home_port: firstRequest.pickup_port },
    }
    await release.promise
    await route.fulfill({ json: [{ date, type: 'pickup', reservation }] })
  })
  await page.goto('/tvrtka/zahtjevi')
  app.pauseNextAction()
  app.failNextAction({ code: 'permission_denied', detail: 'Nemate pristup.' }, 403)
  await page.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Potvrdi' }).click()
  await app.waitForAction()
  const denied = page.getByRole('heading', { name: 'Nemate pristup' })
  try {
    const started = page.waitForRequest(path)
    await page.getByRole('link', { name: 'Raspored' }).click()
    await started
    await page.getByRole('heading', { name: 'Raspored preuzimanja i povrata' }).waitFor()
    app.releaseAction()
    await denied.waitFor()
  } finally {
    release.resolve()
  }
  await page.waitForLoadState('networkidle')
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  assert(await denied.isVisible())
  assert.equal(await page.getByText('Ana Horvat').count(), 0)
  assert.equal(await page.getByText('Jugo', { exact: true }).count(), 0)
})

test('a linked dialog lets the employee retry a failed refresh without losing the rejection draft', async (t) => {
  let fail = false
  const { page } = await setup(t, {
    linked: (send) => (fail ? send({ code: 'error', detail: 'Greška' }, 500) : send(secondRequest)),
  })
  await page.goto('/tvrtka/zahtjevi?request=452')
  await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
  const dialog = page.getByRole('dialog', { name: /Odbiti zahtjev/ })
  const reason = dialog.getByRole('textbox')
  await reason.fill('Potreban je hitan servis')
  fail = true
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  const retry = dialog.getByRole('button', { name: 'Pokušaj ponovno' })
  await retry.waitFor()
  assert(await dialog.getByRole('button', { name: /Odbij zahtjev/ }).isDisabled())
  fail = false
  await retry.click()
  await retry.waitFor({ state: 'hidden' })
  assert.equal(await reason.inputValue(), 'Potreban je hitan servis')
  assert(await dialog.getByRole('button', { name: /Odbij zahtjev/ }).isEnabled())
})

test('a direct request opens its own decision even outside the first page', async (t) => {
  const { page } = await setup(t)
  await page.goto('/tvrtka/zahtjevi?request=452')
  const dialog = page.getByRole('dialog', { name: 'Pregled zahtjeva #452' })
  await dialog.getByText('Ivan Marić').waitFor()
  await dialog.getByRole('button', { name: 'Odbij' }).click()
  await page
    .getByRole('dialog', { name: /Odbiti zahtjev/ })
    .getByRole('textbox')
    .waitFor()
})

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
  await row.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Potvrdi' }).click()
  await page.getByRole('status').getByText('Zahtjev je potvrđen').waitFor()
  await page.getByText(/Osvježavanje nije uspjelo/).waitFor()
  await page.getByLabel('Na čekanju: 0').waitFor()
  await returnToRequests(app)
  await page.getByText('Nema zahtjeva na čekanju.').waitFor()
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
  await row.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Potvrdi' }).click()
  await page
    .getByRole('alert')
    .getByText(/Zahtjev više nije dostupan/)
    .waitFor()
  await page.getByText(/Osvježavanje nije uspjelo/).waitFor()
  await page.getByLabel('Na čekanju: 0').waitFor()
  await returnToRequests(app)
  await page.getByText('Nema zahtjeva na čekanju.').waitFor()
  assert.equal(await page.getByRole('row', { name: /#451/ }).count(), 0)
})

test('rejecting offline fails immediately, preserves the reason and does not send after reconnecting', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  const row = page.getByRole('row', { name: /#451/ })
  await row.waitFor()
  await row.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
  const dialog = page.getByRole('dialog', { name: /Odbiti zahtjev za rezervaciju/ })
  const reason = dialog.getByLabel('Razlog odbijanja')
  await reason.fill('Termin se više ne može ponuditi')

  await page.context().setOffline(true)
  await dialog.getByRole('button', { name: 'Odbij zahtjev' }).click()
  const offlineAlert = dialog.getByRole('alert').filter({ hasText: /Mrežna veza je prekinuta/ })
  await offlineAlert.waitFor()
  assert.ok(
    await page.evaluate(
      () =>
        document.activeElement?.closest('[role="dialog"]')?.querySelector('[role="alert"]') != null,
    ),
  )
  assert.equal(await reason.inputValue(), 'Termin se više ne može ponuditi')
  assert.equal(await dialog.getByRole('button', { name: 'Odustani' }).isDisabled(), false)

  await page.context().setOffline(false)
  await page.waitForTimeout(150)
  assert.equal(app.calls.filter((call) => call.method === 'POST').length, 0)
  assert.equal(await dialog.isVisible(), true)
})

test('a paused refresh does not claim that a cached empty list is up to date', async (t) => {
  const { page } = await setup(t, { firstRequests: [] })
  await page.goto('/tvrtka/zahtjevi')
  const empty = page.getByText('Nema zahtjeva na čekanju.')
  await empty.waitFor()
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByText(/Nema internetske veze/).waitFor()
  assert.equal(await empty.count(), 0)
  await page.context().setOffline(false)
  await empty.waitFor()
})

test('an empty request list still shows the background refresh error and retry button', async (t) => {
  const app = await setup(t, { firstRequests: [] })
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  await page.getByText('Nema zahtjeva na čekanju.').waitFor()

  app.setListUnavailable(true)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  const error = page.getByText(/Osvježavanje nije uspjelo/)
  await error.waitFor()
  await page.getByText('Nema zahtjeva na čekanju.').waitFor()
  app.setListUnavailable(false)
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await error.waitFor({ state: 'hidden' })
  await page.getByText('Nema zahtjeva na čekanju.').waitFor()
})

test('a confirmation refreshes requests after navigating away while the action is pending', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  const row = page.getByRole('row', { name: /#451/ })
  await row.waitFor()
  app.pauseNextAction()
  await row.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Potvrdi' }).click()
  await app.waitForAction()

  await returnToRequests(app)
  assert.ok(await row.getByRole('button', { name: 'Pregled' }).isDisabled())
  app.setListUnavailable(false)
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await page.getByText(/Osvježavanje nije uspjelo/).waitFor({ state: 'hidden' })
  assert.ok(await row.getByRole('button', { name: 'Pregled' }).isDisabled())
  app.releaseAction()
  await page.getByText('Nema zahtjeva na čekanju.').waitFor()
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
  await row.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Potvrdi' }).click()
  await page.getByText(/Osvježavanje nije uspjelo/).waitFor()
  assert.equal(await row.count(), 0)
  assert.equal(await page.getByText('Nema zahtjeva na čekanju.').count(), 0)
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
  await page.getByRole('row', { name: /#451/ }).waitFor()
  assert.equal(await page.getByRole('row', { name: /#/ }).count(), 20)
  assert.equal(await previous.count(), 0)
})

test('a pending request moved to page two keeps its rejection reason only on that request', async (t) => {
  const items = twoPages.slice(0, 20)
  const { page } = await setup(t, { firstRequests: items })
  const open = async (id) => {
    await page
      .getByRole('row', { name: new RegExp('#' + id) })
      .getByRole('button', { name: 'Pregled' })
      .click()
    await page.getByRole('dialog').getByRole('button', { name: 'Odbij', exact: true }).click()
  }
  await page.goto('/tvrtka/zahtjevi')
  await open(470)
  const reason = page.getByLabel('Razlog odbijanja')
  await reason.fill('Popravak motora')
  await page.route('**/api/company/reservations/470/', (route) =>
    route.fulfill({ json: items.at(-1) }),
  )
  items.unshift({ ...firstRequest, id: 499 })
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByText(/još na čekanju/).waitFor()
  await open(469)
  assert.equal(await reason.inputValue(), '')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Sljedeća stranica' }).click()
  await open(470)
  assert.equal(await reason.inputValue(), 'Popravak motora')
})

test('a missing last page redirects to the first after the final request is rejected', async (t) => {
  const { page } = await setup(t, { firstRequests: twoPages })
  await page.goto('/tvrtka/zahtjevi?page=2')
  await page.getByRole('row', { name: /#471/ }).getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
  await page.getByLabel('Razlog odbijanja').fill('Plovilo nije dostupno')
  await page.getByRole('button', { name: 'Odbij zahtjev' }).click()
  await page.waitForURL('/tvrtka/zahtjevi')
  await page.getByRole('row', { name: /#451/ }).waitFor()
  assert.equal(await page.getByRole('row', { name: /#471/ }).count(), 0)
})

test('filters, initial load retry, preview reject flow and single confirm submit with feedback focus', async (t) => {
  const detailedFirst = {
    ...structuredClone(firstRequest),
    services: [{ id: 1, name: 'Završno čišćenje', price_at_booking: '85.00' }],
    total_price: '685.00',
  }
  const app = await setup(t, { firstRequests: [detailedFirst, structuredClone(secondRequest)] })
  const { page, calls } = app

  app.setListUnavailable(true)
  await page.goto('/tvrtka/zahtjevi')
  await page.getByText(/Podatke nije moguće učitati/).waitFor()
  app.setListUnavailable(false)
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()

  const firstRow = page.getByRole('row', { name: /#451/ })
  await firstRow.waitFor()
  const listParams = new URLSearchParams(
    calls.find((call) => call.path === '/api/company/reservations/').search,
  )
  assert.equal(listParams.get('status'), 'REQUESTED')
  assert.equal(listParams.get('ordering'), 'start_date')

  await firstRow.getByRole('button', { name: 'Pregled' }).click()
  const preview = page.getByRole('dialog', { name: 'Pregled zahtjeva #451' })
  await preview.getByText('Split').waitFor()
  await preview.getByText('4', { exact: true }).waitFor()
  await preview.getByText('Završno čišćenje').waitFor()
  await preview.getByText(/^85,00\s€$/).waitFor()
  await preview.getByText(/^685,00\s€$/).waitFor()
  await preview.getByRole('button', { name: 'Odbij' }).click()

  const rejectDialog = page.getByRole('dialog', { name: 'Odbiti zahtjev za rezervaciju?' })
  await rejectDialog.getByText('#451 · Jugo').waitFor()
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Odustani')
  await page.keyboard.press('Enter')
  await rejectDialog.waitFor({ state: 'hidden' })
  assert.equal(calls.filter((call) => call.method === 'POST').length, 0)

  await firstRow.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
  const reason = rejectDialog.getByLabel('Razlog odbijanja')
  await reason.fill('   ')
  assert.equal(await rejectDialog.getByRole('button', { name: 'Odbij zahtjev' }).isDisabled(), true)
  await reason.fill('  Plovilo je na servisu  ')
  await rejectDialog.getByRole('button', { name: 'Odbij zahtjev' }).evaluate((button) => {
    button.click()
    button.click()
  })
  await page.getByRole('status').getByText('Zahtjev je odbijen').waitFor()
  const rejectPosts = calls.filter(
    (call) => call.method === 'POST' && call.path === '/api/company/reservations/451/reject/',
  )
  assert.equal(rejectPosts.length, 1)
  assert.deepEqual(rejectPosts[0].body, { reason: 'Plovilo je na servisu' })

  const secondRow = page.getByRole('row', { name: /#452/ })
  await secondRow.waitFor()
  await secondRow.getByRole('button', { name: 'Pregled' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Potvrdi' })
    .evaluate((button) => {
      button.click()
      button.click()
    })
  const confirmed = page.getByRole('status').filter({ hasText: 'Zahtjev je potvrđen' })
  await confirmed.waitFor()
  assert.equal(
    calls.filter(
      (call) => call.method === 'POST' && call.path === '/api/company/reservations/452/confirm/',
    ).length,
    1,
  )
  const scheduleLink = confirmed.getByRole('link', { name: 'Otvori raspored' })
  assert.equal(await scheduleLink.getAttribute('href'), '/tvrtka/raspored?from=2027-06-10')
  assert.ok(
    await page.evaluate(
      () => document.activeElement?.textContent?.includes('Zahtjev je potvrđen') ?? false,
    ),
  )
})

test('failing to load page 2 hides page 1 rows and keeps navigation back', async (t) => {
  const app = await setup(t, { firstRequests: twoPages })
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('row', { name: /#451/ }).waitFor()

  app.setPageUnavailable(2, true)
  await page.getByRole('button', { name: 'Sljedeća stranica' }).click()
  await page.waitForURL('/tvrtka/zahtjevi?page=2')
  await page.getByText(/Podatke nije moguće učitati/).waitFor()
  assert.equal(await page.getByRole('row', { name: /#451/ }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Potvrdi' }).count(), 0)

  app.setPageUnavailable(2, false)
  await page.getByRole('button', { name: 'Prethodna stranica' }).click()
  await page.waitForURL('/tvrtka/zahtjevi')
  await page.getByRole('row', { name: /#451/ }).waitFor()
})

test('POST 500 refreshes the list and POST 400 shows the server reason error', async (t) => {
  const app = await setup(t, {
    firstRequests: [structuredClone(firstRequest), structuredClone(secondRequest)],
  })
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  const firstRow = page.getByRole('row', { name: /#451/ })
  await firstRow.waitFor()

  app.failNextAction(
    { detail: 'Privremena pogreška.', code: 'server_error', errors: null },
    500,
    true,
  )
  await firstRow.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Potvrdi' }).click()
  await page
    .getByRole('alert')
    .getByText(/Nije moguće potvrditi je li odluka spremljena/)
    .waitFor()
  await firstRow.waitFor({ state: 'hidden' })

  const secondRow = page.getByRole('row', { name: /#452/ })
  await secondRow.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
  const dialog = page.getByRole('dialog', { name: /Odbiti zahtjev za rezervaciju/ })
  await dialog.getByLabel('Razlog odbijanja').fill('Kratko')
  app.failNextAction(
    {
      detail: 'Uneseni podaci nisu ispravni.',
      code: 'invalid',
      errors: { reason: ['Razlog mora imati barem 10 znakova.'] },
    },
    400,
  )
  await dialog.getByRole('button', { name: 'Odbij zahtjev' }).click()
  await dialog.getByText('Razlog mora imati barem 10 znakova.').waitFor()
  await dialog.getByLabel('Razlog odbijanja').and(page.locator(':focus')).waitFor()
  assert.equal(await dialog.getByRole('alert').count(), 0)
  await dialog.getByLabel('Razlog odbijanja').fill('Detaljniji razlog odbijanja')
  assert.equal(await dialog.getByText('Razlog mora imati barem 10 znakova.').count(), 0)
})

test('a 403 closes the preview and a later failed refresh cannot restore customer data', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByText('ana@example.com').waitFor()
  app.setForbidden(true)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByText(/Nemate pristup/).waitFor()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  app.setForbidden(false)
  app.setListUnavailable(true)
  const failed = page.waitForResponse((response) => response.status() === 500)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await failed
  await page.getByText(/Podatke nije moguće učitati/).waitFor()
  assert.equal(await page.getByText('ana@example.com').count(), 0)
})

test('an open rejection closes when another employee processes the request', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
  await page.getByLabel('Razlog odbijanja').fill('Plovilo je na servisu')
  await page.route('**/api/company/reservations/451/', (route) =>
    route.fulfill({
      json: { ...firstRequest, status: 'CANCELLED', withdrawn: true },
    }),
  )
  app.clearRequests()
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByText('Nema zahtjeva na čekanju.').waitFor()
  await page.getByText('Zahtjev je povučen. Termin je oslobođen.').waitFor()
  await page.getByRole('dialog', { name: /Odbiti zahtjev/ }).waitFor({ state: 'hidden' })
  assert.equal(app.calls.filter((call) => call.method === 'POST').length, 0)
})

test('a rejection saved before a POST 500 cannot be resubmitted after the list refreshes', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
  await page.getByLabel('Razlog odbijanja').fill('Plovilo je na servisu')
  app.failNextAction({ detail: 'Greška.', code: 'server_error', errors: null }, 500, true)
  await page.getByRole('button', { name: 'Odbij zahtjev' }).click()
  await page.getByText('Nema zahtjeva na čekanju.').waitFor()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.getByRole('button', { name: 'Odbij zahtjev' }).count(), 0)
  assert.equal(app.calls.filter((call) => call.method === 'POST').length, 1)
})

test('a failed rejection and failed refresh require a list check before retrying', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
  const dialog = page.getByRole('dialog')
  const reason = dialog.getByLabel('Razlog odbijanja')
  const submit = dialog.getByRole('button', { name: 'Odbij zahtjev' })
  await reason.fill('Plovilo je na servisu')
  app.failNextAction({ detail: 'Greška.', code: 'server_error', errors: null }, 500)
  app.setListUnavailable(true)
  await submit.click()
  const retry = dialog.getByRole('button', { name: 'Pokušaj ponovno' })
  await retry.waitFor()
  assert.ok(await submit.isDisabled())
  app.setListUnavailable(false)
  await retry.press('Enter')
  await retry.waitFor({ state: 'hidden' })
  assert.equal(await reason.inputValue(), 'Plovilo je na servisu')
  assert.equal(app.calls.filter((call) => call.method === 'POST').length, 1)
  await submit.click()
  await page.getByText('Zahtjev je odbijen').waitFor()
})

async function assertControlSize(locator, label) {
  const [width, height] = await locator.evaluate((el) => [el.offsetWidth, el.offsetHeight])
  assert.ok(width >= 44 && height >= 44, `${label} should be at least 44 × 44px`)
  assert.ok(await locator.boundingBox(), `${label} should be visible`)
}

async function assertReadable(locator, label) {
  const { color, backgroundColor } = await locator.evaluate((element) => {
    const style = getComputedStyle(element)
    return { color: style.color, backgroundColor: style.backgroundColor }
  })
  assert.notEqual(color, backgroundColor, `${label} text and background must differ`)
  if (backgroundColor === 'rgba(0, 0, 0, 0)' || backgroundColor === 'transparent') {
    assert.notEqual(color, 'rgb(255, 255, 255)', `${label} text must not be white on transparent`)
  }
}

test('long values fit 320px cards, modals and 992px table with 44px controls', async (t) => {
  const longRequest = {
    ...request(
      451,
      'SuperdugačkoPloviloBezRazmakaZaProvjeruPrijeloma',
      'VrloDugačkoIme VrloDugačkoPrezimeBezRazmaka',
      'izuzetno.dugacka.adresa.korisnika@vrlo-dugacka-domena.example',
      'LukaPolaskaBezRazmakaZaProvjeru',
    ),
    services: [
      { id: 1, name: 'UslugaBezRazmakaZaProvjeruPrijelomaNaziva', price_at_booking: '1250.00' },
    ],
    total_price: '12345.00',
  }
  const app = await setup(t, { firstRequests: [longRequest] })
  const { page } = app

  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/tvrtka/zahtjevi')
  const card = page.getByRole('article')
  await card.waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  for (const label of ['Pregled']) {
    const button = card.getByRole('button', { name: label })
    await assertControlSize(button, `Card ${label}`)
    await assertReadable(button, `Card ${label}`)
  }

  await card.getByRole('button', { name: 'Pregled' }).click()
  const preview = page.getByRole('dialog', { name: 'Pregled zahtjeva #451' })
  await preview.getByText('UslugaBezRazmakaZaProvjeruPrijelomaNaziva').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  for (const label of ['Zatvori', 'Odbij', 'Potvrdi']) {
    const button = preview.getByRole('button', { name: label })
    await assertControlSize(button, `Preview ${label}`)
    await assertReadable(button, `Preview ${label}`)
  }

  await preview.getByRole('button', { name: 'Odbij' }).click()
  const rejectDialog = page.getByRole('dialog', { name: /Odbiti zahtjev za rezervaciju/ })
  await rejectDialog.waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await rejectDialog.getByLabel('Razlog odbijanja').fill('Provjera čitljivosti gumba')
  for (const label of ['Odustani', 'Odbij zahtjev']) {
    const button = rejectDialog.getByRole('button', { name: label })
    await assertControlSize(button, `Reject ${label}`)
    await assertReadable(button, `Reject ${label}`)
  }
  await rejectDialog.getByRole('button', { name: 'Odustani' }).click()

  await page.setViewportSize({ width: 992, height: 800 })
  const row = page.getByRole('row', { name: /#451/ })
  await row.waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await assertReadable(row.getByRole('button', { name: 'Pregled' }), 'Table Pregled')
  await row.getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Potvrdi' }).click()
  const scheduleLink = page.getByRole('link', { name: 'Otvori raspored' })
  await scheduleLink.waitFor()
  await assertReadable(scheduleLink, 'Otvori raspored')
})

for (const [role, width] of [
  ['VLASNIK', 320],
  ['DJELATNIK', 820],
  ['VLASNIK', 1280],
  ['DJELATNIK', 375],
]) {
  test(`${role} can review the cost and process both decisions at ${width}px`, async (t) => {
    const { page, calls } = await setup(t, {
      role,
      firstRequests: [
        { ...firstRequest, services: [{ id: 1, name: 'Čišćenje', price_at_booking: '35.00' }] },
        { ...secondRequest, end_date: '2027-06-11', total_price: '150.00' },
      ],
    })
    await page.setViewportSize({ width, height: 640 })
    await page.goto('/tvrtka/zahtjevi')
    const entry = (id) =>
      page.getByRole(width < 992 ? 'article' : 'row', { name: new RegExp(`#${id}`) })
    const first = entry(451)
    await first.getByText('635,00 €').waitFor()
    const preview = first.getByRole('button', { name: 'Pregled' })
    await preview.press('Enter')
    const dialog = page.getByRole('dialog')
    await dialog.getByText('4 dana × 150,00 €').waitFor()
    await dialog.getByText('35,00 €', { exact: true }).waitFor()
    await dialog.getByText('635,00 €').waitFor()
    const back = dialog.getByRole('button', { name: 'Povratak na popis' })
    await assertControlSize(back, 'Close preview')
    await page.keyboard.press('Escape')
    await preview.and(page.locator(':focus')).waitFor()
    await preview.press('Enter')
    await dialog.getByRole('button', { name: 'Potvrdi' }).click()
    await page.getByText('Zahtjev je potvrđen').waitFor()
    await first.waitFor({ state: 'detached' })
    const second = entry(452)
    await second.getByRole('button', { name: 'Pregled' }).click()
    await dialog.getByText('1 dan × 150,00 €').waitFor()
    await dialog.getByText('Nisu odabrane dodatne usluge.').waitFor()
    await dialog.getByRole('button', { name: 'Odbij' }).click()
    await dialog.getByRole('button', { name: 'Odustani' }).and(page.locator(':focus')).waitFor()
    const rejection = page.getByRole('dialog', { name: /Odbiti zahtjev za rezervaciju/ })
    await assertControlSize(
      rejection.getByRole('button', { name: 'Povratak na popis' }),
      'Close rejection',
    )
    const submit = dialog.getByRole('button', { name: 'Odbij zahtjev' })
    await dialog.getByLabel('Razlog odbijanja').fill('   ')
    assert(await submit.isDisabled())
    await dialog.getByLabel('Razlog odbijanja').fill('  Plovilo je na servisu.  ')
    await submit.click()
    await page.getByText('Zahtjev je odbijen').waitFor()
    await page.getByText('Nema zahtjeva na čekanju.').waitFor()
    assert.deepEqual(
      calls.filter((call) => call.method === 'POST').map((call) => call.path),
      ['/api/company/reservations/451/confirm/', '/api/company/reservations/452/reject/'],
    )
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  })
}

test('cancelling rejection from the preview returns focus to the same request', async (t) => {
  const { page, calls } = await setup(t, { firstRequests: [firstRequest, secondRequest] })
  await page.goto('/tvrtka/zahtjevi')
  const preview = page.getByRole('row', { name: /#452/ }).getByRole('button', { name: 'Pregled' })
  await preview.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
  const cancel = page.getByRole('button', { name: 'Odustani' })
  await cancel.and(page.locator(':focus')).waitFor()
  await cancel.press('Enter')
  await page.getByRole('dialog').first().waitFor({ state: 'hidden' })
  await preview.and(page.locator(':focus')).waitFor()
  assert(!calls.some((call) => call.method === 'POST'))
})

test('switching request pages offline shows the paused notice and disables stale actions', async (t) => {
  const firstRequests = Array.from({ length: 21 }, (_, index) =>
    request(500 + index, `Plovilo ${index + 1}`, 'Ana Horvat', 'ana@example.com', 'Split'),
  )
  const { page } = await setup(t, { firstRequests })
  await page.goto('/tvrtka/zahtjevi')
  const firstRow = page.getByRole('row', { name: /#500/ })
  await firstRow.waitFor()
  await page.context().setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await page.getByRole('button', { name: 'Sljedeća stranica' }).click()
  const paused = page.getByText(/Nema internetske veze. Prikazani su prethodni rezultati/)
  await paused.waitFor()
  assert.equal(await page.getByText(/Učitavanje zahtjeva/).count(), 0)
  assert.equal(await firstRow.getByRole('button', { name: 'Pregled' }).isDisabled(), true)
  await page.context().setOffline(false)
  await page.getByRole('row', { name: /#520/ }).waitFor()
  assert.equal(await paused.count(), 0)
})

for (const decision of ['Potvrdi', 'Odbij'])
  test('decision denied and both reads fail: ' + decision, async (t) => {
    let denied = false
    const app = await setup(t, {
      firstRequests: [firstRequest, secondRequest],
      linked: (send) =>
        denied ? send({ code: 'error', detail: 'Greška' }, 500) : send(secondRequest),
    })
    const { page } = app
    await page.goto('/tvrtka/zahtjevi?request=452')
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Ivan Marić').waitFor()
    if (decision === 'Odbij') {
      await dialog.getByRole('button', { name: 'Odbij' }).click()
      await dialog.getByRole('textbox').fill('Servis')
    }
    denied = true
    app.setListUnavailable(true)
    app.failNextAction({ code: 'permission_denied', detail: 'Nemate pristup.' }, 403)
    await dialog
      .getByRole('button', {
        name: decision === 'Odbij' ? 'Odbij zahtjev' : 'Potvrdi',
        exact: true,
      })
      .click()
    await page.getByText(/Nemate pristup/).waitFor()
    await dialog.waitFor({ state: 'hidden' })
    const reads = ['/api/company/reservations/', '/api/company/reservations/452/'].map((path) =>
      page.waitForResponse((r) => new URL(r.url()).pathname === path && r.status() === 500),
    )
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await Promise.all(reads)
    await page
      .getByText(/Podatke nije moguće učitati/)
      .first()
      .waitFor()
    assert.doesNotMatch(
      await page.locator('body').innerText(),
      /Ana Horvat|Ivan Marić|ana@example|ivan@example/,
    )
    assert.equal(await dialog.count(), 0)
    app.setListUnavailable(false)
    denied = false
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await page.getByRole('row', { name: /#451/ }).waitFor()
    assert.equal(app.calls.filter((c) => c.method === 'POST').length, 1)
  })

test('linked detail failure keeps the last page accessible', async (t) => {
  const { page } = await setup(t, {
    firstRequests: twoPages,
    linked: (send) => send({ code: 'error', detail: 'Greška' }, 500),
  })
  await page.goto('/tvrtka/zahtjevi?request=452')
  await page
    .getByText(/Podatke nije moguće učitati/)
    .first()
    .waitFor()
  await page.getByRole('button', { name: 'Sljedeća stranica' }).click()
  await page.getByRole('row', { name: /#471/ }).waitFor()
})

test('rejection drafts stay with their own request and the navigation count follows a decision', async (t) => {
  const { page } = await setup(t, { firstRequests: [firstRequest, secondRequest] })
  await page.goto('/tvrtka/zahtjevi')
  const row = (id) => page.getByRole('row', { name: new RegExp('#' + id) })
  const reason = page.getByLabel('Razlog odbijanja')
  async function reject(id) {
    await row(id).getByRole('button', { name: 'Pregled' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
    await reason.waitFor()
  }
  await page.getByLabel('Na čekanju: 2').waitFor()
  await reject(451)
  await reason.fill('Popravak')
  await page.keyboard.press('Escape')
  await reason.waitFor({ state: 'hidden' })
  await reject(452)
  assert.equal(await reason.inputValue(), '')
  await page.keyboard.press('Escape')
  await reason.waitFor({ state: 'hidden' })
  await reject(451)
  assert.equal(await reason.inputValue(), 'Popravak')
  await page.getByRole('button', { name: 'Odbij zahtjev' }).click()
  await page.getByLabel('Na čekanju: 1').waitFor()
})

test('withdrawal in another tab reports the outcome and leaves the next request actionable', async (t) => {
  const app = await setup(t, { firstRequests: [firstRequest, secondRequest] })
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('row', { name: /#451/ }).getByRole('button', { name: 'Pregled' }).click()
  app.failNextAction(
    {
      code: 'invalid_status_transition',
      detail: 'Zahtjev je povučen.',
      current_status: 'CANCELLED',
      withdrawn: true,
    },
    409,
    true,
  )
  await page.getByRole('dialog').getByRole('button', { name: 'Potvrdi' }).click()
  await page.getByText(/Zahtjev je povučen/).waitFor()
  await page.getByRole('row', { name: /#452/ }).getByRole('button', { name: 'Pregled' }).click()
  await page.getByRole('dialog', { name: /#452/ }).waitFor()
})

test('doubling the text keeps the preview and both decisions readable at 992px', async (t) => {
  const { page } = await setup(t, { firstRequests: [firstRequest] })
  await page.setViewportSize({ width: 992, height: 800 })
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('row', { name: /#451/ }).waitFor()
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  const preview = page.getByRole('article').getByRole('button', { name: 'Pregled' })
  await preview.waitFor()
  const fits = (button) =>
    button
      .locator('.mantine-Button-label')
      .evaluate((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth)
  assert.ok(await fits(preview))
  await preview.press('Enter')
  const dialog = page.getByRole('dialog')
  for (const name of ['Odbij', 'Potvrdi']) {
    assert.ok(await fits(dialog.getByRole('button', { name })))
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('opening requests after an external withdrawal synchronizes the navigation badge with the list', async (t) => {
  const app = await setup(t, { firstRequests: [firstRequest, secondRequest] })
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  await page.getByLabel('Na čekanju: 2').waitFor()
  app.clearRequests()
  await page.getByRole('link', { name: 'Zahtjevi', exact: true }).click()
  await page.getByText('Nema zahtjeva na čekanju.').waitFor()
  await page.getByLabel('Na čekanju: 0').waitFor()
  assert.equal(await page.getByLabel('Na čekanju: 2').count(), 0)
})

test('the final rejection label and keyboard focus fit at 320px with double text size', async (t) => {
  const { page } = await setup(t)
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('article').waitFor()
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'))
  // Reproduce wider system fonts even on platforms where the heading just fits.
  const heading = page.getByRole('heading', { name: 'Zahtjevi za rezervaciju' })
  await heading.evaluate((el) => (el.style.letterSpacing = '0.12em'))
  assert.ok(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await heading.evaluate((el) => el.style.removeProperty('letter-spacing'))
  await page.getByRole('button', { name: 'Pregled' }).press('Enter')
  await page.getByRole('button', { name: 'Odbij', exact: true }).press('Enter')
  await page.getByLabel('Razlog odbijanja').fill('Popravak')
  const reject = page.getByRole('button', { name: 'Odbij zahtjev' })
  await reject.focus()
  await reject.and(page.locator(':focus')).waitFor()
  assert.ok(
    await reject
      .locator('.mantine-Button-label')
      .evaluate(
        (el) =>
          el.clientWidth > 0 &&
          el.scrollWidth <= el.clientWidth &&
          el.scrollHeight <= el.clientHeight,
      ),
  )
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('a denied decision clears rejection drafts for every request even after access returns', async (t) => {
  const app = await setup(t, { firstRequests: [firstRequest, secondRequest] })
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  const reason = page.getByLabel('Razlog odbijanja')
  async function open(id) {
    await page
      .getByRole('row', { name: new RegExp('#' + id) })
      .getByRole('button', { name: 'Pregled' })
      .click()
    await page.getByRole('dialog').getByRole('button', { name: 'Odbij' }).click()
    await reason.waitFor()
  }
  await open(451)
  await reason.fill('Prvi nacrt')
  await page.keyboard.press('Escape')
  await reason.waitFor({ state: 'hidden' })
  await open(452)
  await reason.fill('Drugi nacrt')
  app.failNextAction({ code: 'permission_denied', detail: 'Nemate pristup.' }, 403)
  await page.getByRole('button', { name: 'Odbij zahtjev' }).click()
  await page.getByText(/Nemate pristup/).waitFor()
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  for (const id of [451, 452]) {
    await open(id)
    assert.equal(await reason.inputValue(), '')
    await page.keyboard.press('Escape')
    await reason.waitFor({ state: 'hidden' })
  }
})
