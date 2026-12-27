import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { build } from 'vite'

const origin = 'http://localhost:5173'
const detailPath = '/tvrtka/rezervacije/829'
const apiPath = '/api/company/reservations/829/'
const pickupPath = apiPath + 'pickup/'
const returnPath = apiPath + 'return/'
const assets = new Map()
let browser

before(async () => {
  const bundle = await build({
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    build: { write: false },
    plugins: [
      {
        name: 'company-reservation-details-test-api',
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

function reservation(overrides = {}) {
  return {
    id: 829,
    status: 'CONFIRMED',
    status_note: '',
    start_date: '2027-06-12',
    end_date: '2027-06-15',
    created_at: '2027-06-01T10:00:00Z',
    picked_up_at: null,
    returned_at: null,
    number_of_people: 4,
    vessel: { id: 427, name: 'Adria 38' },
    pickup_port: { id: 401, name: 'Trogir' },
    company: { id: 681, name: 'Mali val', phone: '+385123456', email: 'info@malival.example' },
    services: [{ id: 512, name: 'Ručnici', price_at_booking: '29.95' }],
    daily_price: '100.00',
    total_price: '329.95',
    can_cancel: false,
    customer: {
      id: 401,
      first_name: 'Eva',
      last_name: 'Test',
      email: 'eva@example.com',
    },
    processed_by: { first_name: 'Mia', last_name: 'Djelatnica' },
    ...overrides,
  }
}

async function setup(t, options = {}) {
  const page = await browser.newPage({ baseURL: origin })
  page.setDefaultTimeout(5000)
  const errors = []
  const calls = []
  let booking = options.booking ?? reservation()
  let detailStatus = options.detailStatus ?? 200
  let conflictPickup = options.conflictPickup ?? false
  let losePickupResponse = options.losePickupResponse ?? false
  let pickupReply = options.pickupReply
  let userId = 81
  let listStatus = 200
  let handoffGate
  let posts = { pickup: 0, return: 0 }

  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (/same key/.test(message.text())) errors.push(message.text())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.setViewportSize({ width: options.width ?? 1280, height: options.height ?? 900 })
  await page.clock.setFixedTime(new Date('2027-06-05T12:00:00Z'))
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
    calls.push({ method: route.request().method(), path })
    const send = (json, status = 200) => route.fulfill({ status, json })
    if (path === '/api/auth/me/') {
      return send({
        id: userId,
        first_name: 'Mia',
        last_name: 'Djelatnica',
        email: 'mia@example.com',
        role: 'DJELATNIK',
      })
    }
    if (path === apiPath && route.request().method() === 'GET') {
      return send(booking, detailStatus)
    }
    if (path === '/api/company/reservations/') {
      return send({ count: 1, next: null, previous: null, results: [booking] }, listStatus)
    }
    if (path === '/api/company/reservation-vessels/') return send([], listStatus)
    if (path === pickupPath && route.request().method() === 'POST') {
      posts.pickup++
      await handoffGate
      if (pickupReply) {
        detailStatus = options.statusAfterReply ?? detailStatus
        const { body, status, saved } = pickupReply
        pickupReply = undefined
        if (saved) booking = saved
        return typeof body === 'string'
          ? route.fulfill({ status, contentType: 'text/html', body })
          : send(body, status)
      }
      if (conflictPickup) {
        conflictPickup = false
        booking = reservation({ picked_up_at: '2027-06-12T07:03:00Z' })
        return send(
          {
            detail: 'Preuzimanje je već evidentirano.',
            code: 'invalid_status_transition',
            errors: null,
          },
          409,
        )
      }
      booking = reservation({ picked_up_at: '2027-06-05T12:00:00Z' })
      if (losePickupResponse) {
        losePickupResponse = false
        if (options.pickupNotSaved) booking = reservation()
        if (options.bookingAfterLoss) booking = options.bookingAfterLoss
        detailStatus = options.statusAfterLoss ?? detailStatus
        return route.abort('connectionreset')
      }
      return send(booking)
    }
    if (path === returnPath && route.request().method() === 'POST') {
      posts.return++
      await handoffGate
      booking = reservation({
        status: 'COMPLETED',
        picked_up_at: booking.picked_up_at ?? '2027-06-12T07:03:00Z',
        returned_at: '2027-06-15T14:05:00Z',
      })
      return send(booking)
    }
    return send({ detail: `Unexpected endpoint ${path}`, code: 'not_found', errors: null }, 404)
  })
  return {
    page,
    calls,
    posts,
    setBooking(value) {
      booking = value
    },
    setDetailStatus(value) {
      detailStatus = value
    },
    setListStatus(value) {
      listStatus = value
    },
    setUser(value) {
      userId = value
    },
    holdHandoff() {
      const { promise, resolve } = Promise.withResolvers()
      handoffGate = promise
      return resolve
    },
    async refresh() {
      const response = page.waitForResponse((item) => item.url().endsWith(apiPath))
      await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
      await response
    },
  }
}

test('details show stored reservation data and pickup then return update from the server', async (t) => {
  const app = await setup(t, { width: 320, height: 720 })
  const { page } = app
  await page.goto(detailPath)

  await page.getByRole('heading', { name: 'Detalji rezervacije #829' }).waitFor()
  await page.getByText('Iznos je spremljen pri podnošenju zahtjeva.').waitFor()
  for (const value of [
    'Adria 38',
    'Trogir',
    'Datum preuzimanja: 12. lip 2027.',
    'Datum povrata: 15. lip 2027.',
    'Eva Test',
    'eva@example.com',
    'Broj putnika: 4',
    'Ručnici',
    '29,95',
    '100,00',
    '329,95',
    'Potvrđena · Čeka preuzimanje',
    'Preuzimanje: nije evidentirano',
    'Povrat: nije evidentiran',
  ]) {
    assert((await page.getByRole('main').innerText()).includes(value), value)
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  async function checkConfirmation(message) {
    await page.getByRole('status').getByText(message, { exact: true }).waitFor()
    const feedback = page.locator('main :focus').filter({ hasText: message })
    await feedback.waitFor()
    const header = await page.getByRole('banner').boundingBox()
    const box = await feedback.boundingBox()
    assert(box.y >= header.y + header.height, 'The header must not cover the confirmation')
    assert(box.y + box.height <= page.viewportSize().height)
  }

  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await checkConfirmation('Preuzimanje je evidentirano.')
  await page.getByText('Potvrđena · Plovilo preuzeto').waitFor()
  await page.keyboard.press('Tab')
  await page
    .getByRole('button', { name: 'Evidentiraj povrat' })
    .and(page.locator(':focus'))
    .waitFor()
  await page.keyboard.press('Enter')
  await checkConfirmation('Povrat je evidentiran. Najam je završen.')
  assert((await page.getByRole('main').innerText()).includes('Završeni najam'))
  assert.match(await page.getByRole('main').innerText(), /Preuzimanje:.*2027\./)
  assert.match(await page.getByRole('main').innerText(), /Povrat:.*2027\./)
  assert.equal(await page.getByRole('button', { name: /Evidentiraj/ }).count(), 0)
  assert.deepEqual(app.posts, { pickup: 1, return: 1 })
})

test('a pickup conflict refreshes the detail and shows the actual server state', async (t) => {
  const app = await setup(t, { conflictPickup: true })
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await page
    .getByRole('alert')
    .getByText('Preuzimanje je već evidentirano. Prikazano je trenutačno stanje rezervacije.')
    .waitFor()
  await page.getByText('Potvrđena · Plovilo preuzeto').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Evidentiraj povrat' }).count(), 1)
  assert.equal(app.posts.pickup, 1)
  assert(app.calls.filter((call) => call.method === 'GET' && call.path === apiPath).length >= 2)
})

test('a lost pickup response refreshes status without resending the action', async (t) => {
  const app = await setup(t, { losePickupResponse: true })
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await page
    .getByRole('status')
    .getByText('Preuzimanje je evidentirano.', { exact: true })
    .waitFor()
  await page.getByText('Potvrđena · Plovilo preuzeto').waitFor()
  assert.equal(await page.getByText(/Provjeravamo|Nije moguće potvrditi/).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).count(), 0)
  assert.equal(app.posts.pickup, 1)
  assert(app.calls.filter((call) => call.method === 'GET' && call.path === apiPath).length >= 2)
})

test('a lost request that was not saved says so and allows another attempt', async (t) => {
  const app = await setup(t, { losePickupResponse: true, pickupNotSaved: true })
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await page
    .getByRole('alert')
    .getByText('Preuzimanje nije evidentirano. Pokušajte ponovno.')
    .waitFor()
  await page.getByText('Potvrđena · Čeka preuzimanje').waitFor()
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await page.getByText('Potvrđena · Plovilo preuzeto').waitFor()
  assert.equal(app.posts.pickup, 2)
})

test('a lost response with a failed refresh does not claim any result', async (t) => {
  const app = await setup(t, { losePickupResponse: true, statusAfterLoss: 500 })
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await page.getByText(/Provjerite stanje rezervacije prije ponovnog pokušaja/).waitFor()
  assert(await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).isDisabled())
  app.setDetailStatus(200)
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await page.getByText('Potvrđena · Plovilo preuzeto').waitFor()
  await page
    .getByRole('status')
    .getByText('Preuzimanje je evidentirano.', { exact: true })
    .waitFor()
  assert.equal(await page.getByText(/Nije moguće potvrditi/).count(), 0)
  assert.equal(app.posts.pickup, 1)
})

test('a lost request does not offer another attempt after the booking was cancelled', async (t) => {
  const app = await setup(t, {
    losePickupResponse: true,
    bookingAfterLoss: reservation({ status: 'CANCELLED', status_note: 'Kvar motora.' }),
  })
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await page
    .getByRole('alert')
    .getByText('Preuzimanje nije evidentirano. Prikazano je trenutačno stanje rezervacije.')
    .waitFor()
  assert.equal(await page.getByText(/Pokušajte ponovno/).count(), 0)
  assert.equal(await page.getByRole('button', { name: /Evidentiraj/ }).count(), 0)
})

for (const status of [403, 404]) {
  test(`details hidden by ${status} stay hidden when a later refresh fails`, async (t) => {
    const app = await setup(t)
    const { page } = app
    await page.goto(detailPath)
    await page.getByText('Eva Test').waitFor()
    app.setDetailStatus(status)
    await app.refresh()
    await page.getByRole('alert').getByText('Traženi podaci nisu dostupni.').waitFor()
    await page.getByRole('heading', { level: 1, name: 'Detalji rezervacije' }).waitFor()
    app.setDetailStatus(500)
    await app.refresh()
    await page.waitForTimeout(100)
    await page.getByRole('alert').getByText('Traženi podaci nisu dostupni.').waitFor()
    assert.equal(await page.getByText('Eva Test').count(), 0)
  })

  for (const kind of ['pickup', 'return']) {
    test(`a late ${kind} cannot restore details hidden by ${status}`, async (t) => {
      const booking = reservation({
        picked_up_at: kind === 'return' ? '2027-06-12T07:03:00Z' : null,
      })
      const app = await setup(t, { booking })
      const { page } = app
      await page.goto(detailPath)
      const release = app.holdHandoff()
      const sent = page.waitForRequest(origin + apiPath + kind + '/')
      await page.getByRole('button', { name: /^Evidentiraj/ }).click()
      await sent
      app.setDetailStatus(status)
      await app.refresh()
      const unavailable = page.getByRole('alert').getByText('Traženi podaci nisu dostupni.')
      await unavailable.waitFor()

      app.setDetailStatus(500)
      const refresh = page.waitForResponse(origin + apiPath)
      release()
      assert.equal((await refresh).status(), 500)
      await page.waitForLoadState('networkidle')
      assert(await unavailable.isVisible())
      assert.doesNotMatch(
        await page.getByRole('main').innerText(),
        /Eva Test|eva@example.com|329,95/,
      )
      assert.equal(await page.getByRole('button', { name: /^Evidentiraj/ }).count(), 0)

      app.setDetailStatus(200)
      await app.refresh()
      await page.getByText('Eva Test').waitFor()
      await page
        .getByText(kind === 'pickup' ? 'Potvrđena · Plovilo preuzeto' : 'Završeni najam', {
          exact: true,
        })
        .first()
        .waitFor()
      assert.equal(app.posts[kind], 1)
    })
  }

  test(`a pickup denied with ${status} hides details even if the refresh fails`, async (t) => {
    const app = await setup(t, {
      pickupReply: {
        status,
        body: { detail: 'Nedostupno.', code: 'permission_denied', errors: null },
      },
      statusAfterReply: 500,
    })
    const { page } = app
    await page.goto(detailPath)
    await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
    await page.getByRole('alert').getByText('Traženi podaci nisu dostupni.').waitFor()
    assert.equal(await page.getByText('Eva Test').count(), 0)
  })
}

test('a late pickup does not overwrite a return already seen during refresh', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(detailPath)
  const release = app.holdHandoff()
  const sent = page.waitForRequest(origin + pickupPath)
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await sent
  app.setBooking(
    reservation({
      status: 'COMPLETED',
      picked_up_at: '2027-06-12T07:03:00Z',
      returned_at: '2027-06-15T14:05:00Z',
    }),
  )
  await app.refresh()
  const returned = page.getByText(/^Povrat: .*2027/)
  await returned.waitFor()
  app.setDetailStatus(500)
  release()
  await page.getByText(/Osvježavanje nije uspjelo/).waitFor()
  assert(await returned.isVisible())
  assert.equal(await page.getByRole('button', { name: /^Evidentiraj/ }).count(), 0)
})

test('a paused refresh explains the lost connection and disables the action', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(detailPath)
  const pickup = page.getByRole('button', { name: 'Evidentiraj preuzimanje' })
  await pickup.waitFor()
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page
    .getByRole('status')
    .getByText(/Nema internetske veze/)
    .waitFor()
  assert(await pickup.isDisabled())
  await page.getByText('Eva Test').waitFor()
  await page.context().setOffline(false)
  await page.getByText(/Nema internetske veze/).waitFor({ state: 'detached' })
  await pickup.click()
  await page.getByText('Potvrđena · Plovilo preuzeto').waitFor()
  assert.equal(app.posts.pickup, 1)
})

test('an unstructured error is shown in Croatian, not as a technical message', async (t) => {
  const app = await setup(t, { pickupReply: { status: 429, body: '<h1>Too many requests</h1>' } })
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await page
    .getByRole('alert')
    .getByText(/Radnju nije moguće završiti/)
    .waitFor()
  assert.equal(await page.getByText(/failed with/).count(), 0)
})

for (const [name, reply] of [
  ['success', undefined],
  [
    'denial',
    { status: 403, body: { detail: 'Zabranjeno.', code: 'permission_denied', errors: null } },
  ],
]) {
  test(`a late ${name} for the previous user does not change data of the next one`, async (t) => {
    const app = await setup(t, { pickupReply: reply })
    const { page } = app
    await page.goto(detailPath)
    const release = app.holdHandoff()
    await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
    await page.waitForFunction(() => document.querySelector('[data-loading]'))
    app.setUser(82)
    app.setDetailStatus(reply ? 200 : 404)
    app.setBooking(reservation({ status_note: '', number_of_people: 7 }))
    await app.refresh()
    const expected = reply
      ? page.getByText('Broj putnika: 7')
      : page.getByRole('alert').getByText('Traženi podaci nisu dostupni.')
    await expected.waitFor()
    app.setDetailStatus(500)
    const late = page.waitForResponse((item) => item.url().endsWith(pickupPath))
    release()
    await late
    await page.waitForTimeout(150)
    await app.refresh()
    await page.waitForTimeout(100)
    assert(await expected.isVisible())
    assert.equal(await page.getByText('Eva Test').count(), reply ? 1 : 0)
  })
}

for (const [name, deny] of [
  ['refresh', (app) => app.refresh()],
  ['pickup', (app) => app.page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()],
]) {
  test(`access denied on ${name} also removes the loaded reservation list`, async (t) => {
    const app = await setup(t, {
      pickupReply: {
        status: 403,
        body: { detail: 'Zabranjeno.', code: 'permission_denied', errors: null },
      },
      statusAfterReply: 403,
    })
    const { page } = app
    await page.goto('/tvrtka/rezervacije')
    await page.locator(`a[href="${detailPath}"]`).first().click()
    await page.getByRole('heading', { name: 'Detalji rezervacije #829' }).waitFor()
    await page.getByText('Broj putnika: 4').waitFor()
    if (name === 'refresh') app.setDetailStatus(403)
    await page.waitForLoadState('networkidle')
    await deny(app)
    await page.getByRole('alert').getByText('Traženi podaci nisu dostupni.').waitFor()
    app.setListStatus(500)
    await page.getByRole('link', { name: 'Povratak na rezervacije' }).click()
    await page
      .getByText(/Podatke nije moguće učitati/)
      .first()
      .waitFor()
    assert.equal(await page.getByText('Eva Test').count(), 0)
  })
}

test('a late 403 after returning to the reservation list hides active list data when refresh fails', async (t) => {
  const app = await setup(t, {
    pickupReply: {
      status: 403,
      body: { detail: 'Zabranjeno.', code: 'permission_denied', errors: null },
    },
    statusAfterReply: 500,
  })
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('heading', { name: 'Detalji rezervacije #829' }).waitFor()

  const release = app.holdHandoff()
  const sent = page.waitForRequest(origin + pickupPath)
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).click()
  await sent

  const initialList = page.waitForResponse(
    (item) => new URL(item.url()).pathname === '/api/company/reservations/',
  )
  const initialVessels = page.waitForResponse(
    (item) => new URL(item.url()).pathname === '/api/company/reservation-vessels/',
  )
  await page.getByRole('link', { name: 'Povratak na rezervacije' }).click()
  assert.equal((await initialList).status(), 200)
  assert.equal((await initialVessels).status(), 200)
  await page.getByRole('heading', { name: 'Rezervacije tvrtke' }).waitFor()
  await page.getByText('Eva Test').waitFor()

  app.setListStatus(500)
  const denied = page.waitForResponse((item) => item.url().endsWith(pickupPath))
  const listRefresh = page.waitForResponse(
    (item) => new URL(item.url()).pathname === '/api/company/reservations/',
  )
  const vesselsRefresh = page.waitForResponse(
    (item) => new URL(item.url()).pathname === '/api/company/reservation-vessels/',
  )
  release()
  assert.equal((await denied).status(), 403)
  assert.equal((await listRefresh).status(), 500)
  assert.equal((await vesselsRefresh).status(), 500)

  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  assert.doesNotMatch(
    await page.getByRole('main').innerText(),
    /Eva Test|Adria 38|12\. lip|15\. lip/,
  )
})

test('an unreadable success response is checked before another attempt is allowed', async (t) => {
  const app = await setup(t, {
    pickupReply: {
      status: 200,
      body: '{"id": 829, "status":',
      saved: reservation({ picked_up_at: '2027-06-05T12:00:00Z' }),
    },
    statusAfterReply: 500,
  })
  const { page } = app
  await page.goto(detailPath)
  const pickup = page.getByRole('button', { name: 'Evidentiraj preuzimanje' })
  await pickup.click()
  await page.getByText(/Nije moguće potvrditi je li preuzimanje evidentirano/).waitFor()
  await page.getByText(/Provjerite stanje rezervacije prije ponovnog pokušaja/).waitFor()
  assert(await pickup.isDisabled())
  app.setDetailStatus(200)
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await page.getByText('Potvrđena · Plovilo preuzeto').waitFor()
  await page
    .getByRole('status')
    .getByText('Preuzimanje je evidentirano.', { exact: true })
    .waitFor()
  assert.equal(await pickup.count(), 0)
  assert.equal(app.posts.pickup, 1)
})

test('a later refresh that confirms the action replaces the failure message', async (t) => {
  const pickedUp = { picked_up_at: '2027-06-05T12:00:00Z' }
  for (const [kind, before, after, failed, confirmed] of [
    [
      'pickup',
      {},
      pickedUp,
      'Preuzimanje nije evidentirano. Pokušajte ponovno.',
      'Preuzimanje je evidentirano.',
    ],
    [
      'return',
      pickedUp,
      { ...pickedUp, status: 'COMPLETED', returned_at: '2027-06-15T14:05:00Z' },
      'Povrat nije evidentiran. Pokušajte ponovno.',
      'Povrat je evidentiran. Najam je završen.',
    ],
  ]) {
    await t.test(kind, async (subtest) => {
      const app = await setup(subtest, { booking: reservation(before) })
      const { page } = app
      await page.route('**' + (kind === 'pickup' ? pickupPath : returnPath), (route) =>
        route.abort('connectionreset'),
      )
      await page.goto(detailPath)
      await page.getByRole('button', { name: /^Evidentiraj/ }).click()
      await page.getByRole('alert').getByText(failed).waitFor()
      // A refresh without news keeps the message.
      await app.refresh()
      await page.waitForTimeout(100)
      await page.getByRole('alert').getByText(failed).waitFor()
      app.setBooking(reservation(after))
      await app.refresh()
      await page.getByRole('status').getByText(confirmed, { exact: true }).waitFor()
      assert.equal(await page.getByText(failed).count(), 0)
    })
  }
})

test('a double click sends the pickup only once', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('button', { name: 'Evidentiraj preuzimanje' }).evaluate((button) => {
    button.click()
    button.click()
  })
  await page.getByText('Potvrđena · Plovilo preuzeto').waitFor()
  assert.equal(app.posts.pickup, 1)
})

test('a temporary detail error can be retried and an inaccessible reservation is hidden', async (t) => {
  const app = await setup(t, { detailStatus: 500 })
  const { page } = app
  await page.goto(detailPath)
  await page
    .getByRole('alert')
    .getByText('Podatke nije moguće učitati. Pokušajte ponovno kasnije.')
    .waitFor()
  await page.getByRole('heading', { level: 1, name: 'Detalji rezervacije' }).waitFor()
  app.setDetailStatus(200)
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await page.getByRole('heading', { name: 'Detalji rezervacije #829' }).waitFor()
  app.setDetailStatus(404)
  await page.reload()
  await page.getByRole('alert').getByText('Traženi podaci nisu dostupni.').waitFor()
  assert.equal(await page.getByText('Eva Test').count(), 0)
  assert.equal(await page.getByRole('button', { name: /Evidentiraj/ }).count(), 0)
})

test('non-confirmed and completed reservations have no handoff actions', async (t) => {
  for (const status of ['REQUESTED', 'REJECTED', 'CANCELLED', 'COMPLETED']) {
    await t.test(status, async (subtest) => {
      const app = await setup(subtest, {
        booking: reservation({
          status,
          returned_at: status === 'COMPLETED' ? '2027-06-15T14:05:00Z' : null,
        }),
      })
      const { page } = app
      await page.goto(detailPath)
      await page
        .getByText('Za ovu rezervaciju nisu dostupne radnje preuzimanja i povrata.')
        .waitFor()
      assert.equal(await page.getByRole('button', { name: /Evidentiraj/ }).count(), 0)
      assert.deepEqual(app.posts, { pickup: 0, return: 0 })
    })
  }
})

test('details return to reservations by default and honor schedule navigation state', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('link', { name: 'Povratak na rezervacije' }).waitFor()

  await page.evaluate(() => {
    const state = {
      ...history.state,
      usr: { from: 'schedule', scheduleFrom: '2027-05-31' },
      key: 'schedule-return',
    }
    history.pushState(state, '', location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })
  await page.getByRole('link', { name: 'Povratak na raspored' }).waitFor()
  assert.equal(
    await page.getByRole('link', { name: 'Povratak na raspored' }).getAttribute('href'),
    '/tvrtka/raspored?from=2027-05-31',
  )
})

test('a customer email is shown only once when the name is missing', async (t) => {
  const app = await setup(t, {
    booking: reservation({
      customer: { id: 401, first_name: '', last_name: '', email: 'eva@example.com' },
    }),
  })
  const { page } = app
  await page.goto(detailPath)
  await page.getByRole('heading', { name: 'Detalji rezervacije #829' }).waitFor()
  assert.equal(await page.getByText('eva@example.com', { exact: true }).count(), 1)
})
