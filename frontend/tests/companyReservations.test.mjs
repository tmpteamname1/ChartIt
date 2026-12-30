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

function reservation(id, status = 'CONFIRMED', canCancel = true) {
  return {
    id,
    status,
    number_of_people: 4,
    daily_price: '150.00',
    total_price: '635.00',
    status_note: '',
    created_at: '2027-05-01T10:00:00Z',
    picked_up_at: null,
    returned_at: null,
    start_date: '2027-06-10',
    end_date: '2027-06-14',
    vessel: { id: 5, name: 'Adria 38' },
    pickup_port: { id: 1, name: 'Split' },
    company: { id: 1, name: 'Adria', email: 'info@adria.example', phone: '+385123456' },
    services: [],
    can_cancel: canCancel,
    customer: {
      id: 88,
      first_name: 'Ana',
      last_name: 'Kovač',
      email: 'ana@example.com',
    },
    processed_by: null,
  }
}

function otherCompanyReservation(id = 921) {
  return {
    ...reservation(id),
    vessel: { id: 6, name: 'Jadran 42' },
    pickup_port: { id: 2, name: 'Zadar' },
    company: { id: 2, name: 'Jadran', email: 'info@jadran.example', phone: '+385987654' },
    customer: { id: 99, first_name: 'Luka', last_name: 'Marić', email: 'luka@example.com' },
  }
}

const vessel = {
  id: 5,
  name: 'Adria 38',
  home_port: { id: 1, name: 'Split' },
  max_people: 6,
  daily_price: '150.00',
}

const otherVessel = {
  id: 6,
  name: 'Jadran 42',
  home_port: { id: 2, name: 'Zadar' },
  max_people: 8,
  daily_price: '180.00',
}

const customer = {
  id: 88,
  first_name: 'Ana',
  last_name: 'Kovač',
  email: 'ana@example.com',
}

const service = { id: 8, name: 'Završno čišćenje', description: '', price: '35.00' }

async function setup(t, options = {}) {
  const page = await browser.newPage({ baseURL: origin })
  page.setDefaultTimeout(5000)
  const errors = []
  const calls = []
  let sessionUserId = 21
  const bookingsByUser = new Map([
    [21, options.bookings ?? [reservation(241)]],
    [22, options.otherCompanyBookings ?? [otherCompanyReservation()]],
  ])
  let available = options.available ?? true
  let conflictOnce = options.conflictOnce ?? false
  let cancelTransitionConflict = options.cancelTransitionConflict ?? false
  let failNextListRequest = false
  let cancellationReason
  let createdPayload
  let holdNextPost = false
  let nextPostStarted = Promise.resolve()
  let announcePostStarted
  let heldPost = Promise.resolve()
  let releaseHeldPost
  let loseCreateResponse = false
  let loseCancelResponse = false
  let timeoutCreateResponse = false
  let offlinePostAttempts = 0

  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (/same key/.test(message.text())) errors.push(message.text())
  })
  t.after(async () => {
    releaseHeldPost?.()
    await page.unrouteAll({ behavior: 'wait' })
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.setViewportSize({ width: options.width ?? 1280, height: 900 })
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

    if (!(await page.evaluate(() => navigator.onLine))) {
      if (route.request().method() === 'POST') offlinePostAttempts++
      return route.abort('internetdisconnected')
    }

    const send = (json, status = 200) => route.fulfill({ status, json })
    calls.push({ method: route.request().method(), path, params: url.searchParams })

    if (path === '/api/auth/me/') {
      return send({
        id: sessionUserId,
        first_name: sessionUserId === 21 ? 'Eva' : 'Mia',
        last_name: 'Djelatnica',
        email: sessionUserId === 21 ? 'eva@example.com' : 'mia@example.com',
        role: 'DJELATNIK',
      })
    }
    if (/^\/api\/company\/reservations\/\d+\/$/.test(path) && route.request().method() === 'GET') {
      const id = Number(path.split('/').at(-2))
      const result = (bookingsByUser.get(sessionUserId) ?? []).find((item) => item.id === id)
      return result ? send(result) : send({ detail: 'Not found', code: 'not_found' }, 404)
    }
    if (path === '/api/company/reservations/' && route.request().method() === 'GET') {
      if (failNextListRequest) {
        failNextListRequest = false
        return send({ detail: 'Privremena pogreška.', code: 'server_error', errors: null }, 500)
      }
      const status = url.searchParams.get('status')
      const vesselId = url.searchParams.get('vessel')
      const from = url.searchParams.get('start_date_from')
      const to = url.searchParams.get('start_date_to')
      const pageNumber = Number(url.searchParams.get('page') ?? 1)
      const filtered = (bookingsByUser.get(sessionUserId) ?? []).filter(
        (item) =>
          (!status || item.status === status) &&
          (!vesselId || item.vessel.id === Number(vesselId)) &&
          (!from || item.start_date >= from) &&
          (!to || item.start_date <= to),
      )
      if (options.pageTwoReturns404WhenEmpty && pageNumber > 1 && filtered.length === 0) {
        return send({ detail: 'Stranica ne postoji.', code: 'not_found', errors: null }, 404)
      }
      const count = options.pageTwo && pageNumber === 2 ? 21 : filtered.length
      // pageTwo fixtures already contain just the row on the requested page.
      const offset = (pageNumber - 1) * 20
      const results = options.pageTwo ? filtered : filtered.slice(offset, offset + 20)
      return send({ count, next: null, previous: null, results })
    }
    if (path === '/api/company/reservation-vessels/') {
      return send([sessionUserId === 21 ? vessel : otherVessel])
    }
    if (path === '/api/vessels/5/services/') return send([service])
    if (path === '/api/reservation-quotes/') {
      const hasService = !!url.searchParams.get('services')
      return send({
        available,
        days: 4,
        daily_price: '150.00',
        services_total: hasService ? '35.00' : '0.00',
        total: hasService ? '635.00' : '600.00',
      })
    }
    if (path === '/api/company/customers/lookup/') {
      const email = url.searchParams.get('email')
      if (email === 'djelatnik@example.com') {
        return send(
          {
            detail: 'Rezervacija se može stvoriti samo za korisnički račun.',
            code: 'invalid',
            errors: { email: ['Rezervacija se može stvoriti samo za korisnički račun.'] },
          },
          400,
        )
      }
      if (email !== customer.email) {
        return send(
          {
            detail: 'Korisnik s tom adresom nije registriran.',
            code: 'invalid',
            errors: { email: ['Korisnik s tom adresom nije registriran.'] },
          },
          400,
        )
      }
      return send(customer)
    }
    if (path === '/api/company/reservations/' && route.request().method() === 'POST') {
      createdPayload = route.request().postDataJSON()
      if (holdNextPost) {
        holdNextPost = false
        announcePostStarted?.()
        await heldPost
      }
      if (conflictOnce) {
        conflictOnce = false
        return send(
          { detail: 'Termin nije dostupan.', code: 'period_unavailable', errors: null },
          409,
        )
      }
      const saved = {
        ...reservation(300, 'CONFIRMED', true),
        start_date: createdPayload.start_date,
        end_date: createdPayload.end_date,
        number_of_people: createdPayload.number_of_people,
      }
      bookingsByUser.set(sessionUserId, [saved, ...(bookingsByUser.get(sessionUserId) ?? [])])
      if (loseCreateResponse) {
        loseCreateResponse = false
        available = false
        return route.abort('internetdisconnected')
      }
      if (timeoutCreateResponse) {
        timeoutCreateResponse = false
        available = false
        return send({ detail: 'Gateway timeout.', code: 'server_error', errors: null }, 504)
      }
      return send(saved, 201)
    }
    const cancelMatch = path.match(/^\/api\/company\/reservations\/(\d+)\/cancel\/$/)
    if (cancelMatch && route.request().method() === 'POST') {
      cancellationReason = route.request().postDataJSON()?.reason
      if (holdNextPost) {
        holdNextPost = false
        announcePostStarted?.()
        await heldPost
      }
      const currentBookings = bookingsByUser.get(sessionUserId) ?? []
      if (cancelTransitionConflict) {
        cancelTransitionConflict = false
        bookingsByUser.set(
          sessionUserId,
          currentBookings.map((item) =>
            item.id === Number(cancelMatch[1])
              ? { ...item, can_cancel: false, picked_up_at: '2027-06-10T10:00:00Z' }
              : item,
          ),
        )
        return send(
          {
            detail: 'Preuzimanje je već evidentirano.',
            code: 'invalid_status_transition',
            errors: null,
          },
          409,
        )
      }
      const updatedBookings = currentBookings.map((item) =>
        item.id === Number(cancelMatch[1])
          ? { ...item, status: 'CANCELLED', can_cancel: false, status_note: cancellationReason }
          : item,
      )
      bookingsByUser.set(sessionUserId, updatedBookings)
      if (loseCancelResponse) {
        loseCancelResponse = false
        await page.context().setOffline(true)
        return route.abort('internetdisconnected')
      }
      return send(updatedBookings.find((item) => item.id === Number(cancelMatch[1])))
    }
    return send({ detail: `Unexpected endpoint ${path}`, code: 'not_found', errors: null }, 404)
  })
  return {
    page,
    calls,
    get offlinePostAttempts() {
      return offlinePostAttempts
    },
    get cancellationReason() {
      return cancellationReason
    },
    get createdPayload() {
      return createdPayload
    },
    setAvailable(value) {
      available = value
    },
    setSessionUserId(id) {
      sessionUserId = id
    },
    failNextListRequest() {
      failNextListRequest = true
    },
    pauseNextPost() {
      holdNextPost = true
      nextPostStarted = new Promise((resolve) => {
        announcePostStarted = resolve
      })
      heldPost = new Promise((resolve) => {
        releaseHeldPost = resolve
      })
    },
    waitForPost() {
      return nextPostStarted
    },
    releasePost() {
      releaseHeldPost?.()
    },
    loseNextCreateResponse() {
      loseCreateResponse = true
    },
    loseNextCancelResponse() {
      loseCancelResponse = true
    },
    timeoutNextCreateResponse() {
      timeoutCreateResponse = true
    },
  }
}

async function fillValidAddReservation(page) {
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const dialog = page.getByRole('dialog', { name: 'Dodaj rezervaciju' })
  await dialog.getByLabel('Adresa e-pošte korisnika').fill('ana@example.com')
  await dialog.getByRole('button', { name: 'Pronađi korisnika' }).click()
  await dialog.getByText('Odabrani korisnik: Ana Kovač').waitFor()
  await dialog.getByRole('combobox', { name: 'Plovilo' }).click()
  await page.getByRole('option', { name: 'Adria 38 · Split' }).click()
  await dialog.getByLabel('Broj putnika').fill('3')
  const period = dialog.getByLabel('Razdoblje najma')
  await period.click()
  await page.getByRole('button', { name: '12 lipnja 2027' }).click()
  await page.getByRole('button', { name: '16 lipnja 2027' }).click()
  await page.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
  await dialog.getByRole('heading', { name: 'Dodaj rezervaciju' }).click()
  await dialog.getByText('600,00').waitFor()
  return dialog
}

test('URL filters, mobile cards and allowed cancellation work together', async (t) => {
  const request = reservation(242, 'REQUESTED', true)
  const app = await setup(t, { bookings: [reservation(241), request], pageTwo: true, width: 390 })
  const { page } = app
  await page.goto(
    '/tvrtka/rezervacije?status=REQUESTED&vessel=5&start_date_from=2027-06-01&start_date_to=2027-06-30&page=2',
  )

  await page.getByText('Rezervacija #242').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('page'), '2')
  const listCall = app.calls.find((call) => call.path === '/api/company/reservations/')
  assert.equal(listCall.params.get('status'), 'REQUESTED')
  assert.equal(listCall.params.get('vessel'), '5')
  assert.equal(listCall.params.get('start_date_from'), '2027-06-01')
  assert.equal(listCall.params.get('start_date_to'), '2027-06-30')
  assert.equal(listCall.params.get('page'), '2')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)

  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Potvrđena' }).click()
  await page.getByText('Rezervacija #241').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('status'), 'CONFIRMED')
  assert.equal(new URL(page.url()).searchParams.has('page'), false)

  await page.getByRole('button', { name: 'Otkaži rezervaciju #241' }).click()
  const dialog = page.getByRole('dialog')
  await dialog
    .getByText(
      'Termin će se osloboditi. Nakon odluke sustav će pokušati poslati obavijest e-poštom.',
    )
    .waitFor()
  await page.waitForFunction(() => document.activeElement.textContent === 'Zadrži rezervaciju')
  await dialog.getByLabel('Razlog otkazivanja').fill('Dvostruka rezervacija')
  await dialog.getByRole('button', { name: 'Da, otkaži' }).click()
  await page
    .getByRole('status')
    .getByText(/Rezervacija #241 je otkazana/)
    .waitFor()
  assert.equal(app.cancellationReason, 'Dvostruka rezervacija')
})

test('opening a reservation and returning preserves list filters and page', async (t) => {
  const app = await setup(t, {
    bookings: [reservation(242, 'REQUESTED')],
    pageTwo: true,
  })
  const { page } = app
  const search =
    'status=REQUESTED&vessel=5&start_date_from=2027-06-01&start_date_to=2027-06-30&page=2'
  await page.goto(`/tvrtka/rezervacije?${search}`)
  await page.getByRole('link', { name: 'Otvori rezervaciju #242' }).waitFor()

  await page.getByRole('link', { name: 'Otvori rezervaciju #242' }).click()
  await page.getByRole('heading', { name: 'Detalji rezervacije #242' }).waitFor()
  await page.getByRole('link', { name: 'Povratak na rezervacije' }).click()
  await page.getByRole('heading', { name: 'Rezervacije tvrtke' }).waitFor()
  assert.equal(new URL(page.url()).search, `?${search}`)
  assert.equal(await page.getByRole('link', { name: 'Otvori rezervaciju #242' }).count(), 1)
})

test('new reservation requires a registered customer, an available quote and preserves data on conflict', async (t) => {
  const app = await setup(t, { available: false, conflictOnce: true })
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('heading', { name: 'Rezervacije tvrtke' }).waitFor()
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const dialog = page.getByRole('dialog')

  const email = dialog.getByLabel('Adresa e-pošte korisnika')
  await email.fill('djelatnik@example.com')
  await dialog.getByRole('button', { name: 'Pronađi korisnika' }).click()
  await dialog.getByText('Rezervacija se može stvoriti samo za korisnički račun.').waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Spremi rezervaciju' }).isDisabled(), true)

  await email.fill('ana@example.com')
  await dialog.getByRole('button', { name: 'Pronađi korisnika' }).click()
  await dialog.getByText('Odabrani korisnik: Ana Kovač').waitFor()
  await dialog.getByRole('combobox', { name: 'Plovilo' }).click()
  await page.getByRole('option', { name: 'Adria 38 · Split' }).click()
  await dialog.getByLabel('Broj putnika').fill('3')

  const period = dialog.getByLabel('Razdoblje najma')
  await period.click()
  await page.getByRole('button', { name: '10 lipnja 2027' }).click()
  await page.getByRole('button', { name: '14 lipnja 2027' }).click()
  await page.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
  await dialog.getByRole('heading', { name: 'Dodaj rezervaciju' }).click()
  await dialog.getByLabel(/Završno čišćenje/).check()
  await dialog.getByText('Termin nije slobodan. Odaberite drugi termin.').waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Spremi rezervaciju' }).isDisabled(), true)

  app.setAvailable(true)
  await period.click()
  await page.getByRole('button', { name: '11 lipnja 2027' }).click()
  await page.getByRole('button', { name: '15 lipnja 2027' }).click()
  await page.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
  await dialog.getByRole('heading', { name: 'Dodaj rezervaciju' }).click()
  await dialog.getByText('635,00').waitFor()
  const save = dialog.getByRole('button', { name: 'Spremi rezervaciju' })
  await save.waitFor()
  assert.equal(await save.isDisabled(), false)
  await save.click()

  await dialog.getByText(/Novi termin se preklapa/).waitFor()
  assert.equal(await email.inputValue(), 'ana@example.com')
  assert.equal(await dialog.getByLabel('Broj putnika').inputValue(), '3')
  assert.match(await period.textContent(), /11\. 6\. 2027\..*15\. 6\. 2027\./)
  await period.click()
  await page.getByRole('button', { name: '12 lipnja 2027' }).click()
  await page.getByRole('button', { name: '16 lipnja 2027' }).click()
  await page.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
  await dialog.getByRole('heading', { name: 'Dodaj rezervaciju' }).click()
  await dialog.getByText('635,00').waitFor()
  await dialog.getByRole('button', { name: 'Spremi rezervaciju' }).click()
  await page
    .getByRole('status')
    .getByText(/Rezervacija #300 je spremljena/)
    .waitFor()
  assert.deepEqual(app.createdPayload, {
    expected_total: '635.00',
    expected_offer: {
      vessel_name: vessel.name,
      pickup_port: 1,
      port_name: 'Split',
      daily_price: '150.00',
      services: [service],
    },
    expected_customer_id: customer.id,
    customer_email: 'ana@example.com',
    vessel: 5,
    number_of_people: 3,
    start_date: '2027-06-12',
    end_date: '2027-06-16',
    services: [8],
  })
})

test('a customer validation error preserves the original port in the manual offer review', async (t) => {
  const { page } = await setup(t)
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  await page.route('**/api/company/reservation-vessels/', (route) =>
    route.fulfill({ json: [{ ...vessel, home_port: { id: 99, name: 'Pula' } }] }),
  )
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  const difference = dialog.getByText(/Split.*Pula/)
  await difference.waitFor()
  await page.route('**/api/company/reservations/', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 400,
          json: {
            code: 'invalid',
            detail: 'Provjerite unos.',
            errors: { customer_email: ['Ponovno provjerite adresu.'] },
          },
        })
      : route.fallback(),
  )
  await dialog.getByRole('button', { name: 'Potvrdi ponudu i spremi' }).click()
  await dialog.getByText('Ponovno provjerite adresu.').waitFor()
  await difference.waitFor()
})

test('a reassigned email requires a new lookup before manual booking', async (t) => {
  const { page } = await setup(t)
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  const save = dialog.getByRole('button', { name: 'Spremi rezervaciju' })
  const ids = []
  await page.route('**/api/company/reservations/', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    ids.push(route.request().postDataJSON().expected_customer_id)
    return route.fulfill({
      status: 400,
      json: {
        code: 'invalid',
        detail: 'Provjerite unos.',
        errors: {
          customer_email: ['Podaci korisnika su se promijenili. Ponovno provjerite adresu.'],
        },
      },
    })
  })
  await save.click()
  await dialog.getByText(/Podaci korisnika su se promijenili/).waitFor()
  assert.equal(await dialog.getByText(/Odabrani korisnik/).count(), 0)
  assert(await save.isDisabled())
  await page.route('**/api/company/customers/lookup/**', (route) =>
    route.fulfill({ json: { ...customer, id: 937, first_name: 'Iva' } }),
  )
  await dialog.getByRole('button', { name: 'Pronađi korisnika' }).click()
  await dialog.getByText('Odabrani korisnik: Iva Kovač').waitFor()
  await save.click()
  await dialog.getByText(/Podaci korisnika su se promijenili/).waitFor()
  assert.deepEqual(ids, [customer.id, 937])
})

test('a refreshed confirmation closes the pending request cancellation dialog', async (t) => {
  const booking = reservation(241, 'REQUESTED', true)
  const { page } = await setup(t, { bookings: [booking] })
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  await page.getByRole('dialog').getByLabel('Razlog otkazivanja').fill('Odustajanje')
  booking.status = 'CONFIRMED'
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByText(/Status rezervacije se promijenio/).waitFor()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  assert.equal(await page.getByRole('dialog').getByLabel('Razlog otkazivanja').inputValue(), '')
})

test('cancelling the last result on a later page returns to a valid page', async (t) => {
  const request = reservation(242, 'REQUESTED', true)
  const app = await setup(t, {
    bookings: [request],
    pageTwo: true,
    pageTwoReturns404WhenEmpty: true,
  })
  const { page } = app
  await page.goto('/tvrtka/rezervacije?status=REQUESTED&page=2')
  const row = page.getByRole('row', { name: /#242/ })
  await row.waitFor()

  await row.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  const dialog = page.getByRole('dialog')
  const cancelling = page.waitForRequest('**/api/company/reservations/242/cancel/')
  await dialog.getByLabel('Razlog otkazivanja').fill('Termin nije dostupan')
  await dialog.getByRole('button', { name: 'Da, otkaži' }).click()

  assert.equal((await cancelling).postDataJSON().expected_status, 'REQUESTED')
  await page
    .getByRole('status')
    .getByText(/Rezervacija #242 je otkazana/)
    .waitFor()
  await page.getByText('Nema rezervacija za odabrane filtre').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('status'), 'REQUESTED')
  assert.equal(new URL(page.url()).searchParams.has('page'), false)
})

test('a reservation that cannot be cancelled has no cancellation action', async (t) => {
  const app = await setup(t, { bookings: [reservation(243, 'CONFIRMED', false)] })
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const row = page.getByRole('row', { name: /#243/ })
  await row.waitFor()
  assert.equal(await row.getByRole('button').count(), 0)
  await row.getByRole('link', { name: /Otvori/ }).waitFor()
})

test('a completed rental has only the details link on mobile', async (t) => {
  const { page } = await setup(t, { width: 320, bookings: [reservation(241, 'COMPLETED', false)] })
  await page.goto('/tvrtka/rezervacije')
  const card = page.getByRole('article')
  await card.getByRole('link', { name: /Otvori/ }).waitFor()
  assert.equal(await card.getByRole('button').count(), 0)
})

test('switching company accounts clears the add-reservation customer and company data', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('row', { name: /#241/ }).waitFor()

  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const dialog = page.getByRole('dialog', { name: 'Dodaj rezervaciju' })
  await dialog.getByLabel('Adresa e-pošte korisnika').fill('ana@example.com')
  await dialog.getByRole('button', { name: 'Pronađi korisnika' }).click()
  await dialog.getByText('Odabrani korisnik: Ana Kovač').waitFor()

  app.setSessionUserId(22)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('row', { name: /#921/ }).waitFor()
  await dialog.waitFor({ state: 'hidden' })

  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const nextDialog = page.getByRole('dialog', { name: 'Dodaj rezervaciju' })
  assert.equal(await nextDialog.getByText(/Odabrani korisnik:/).count(), 0)
  await nextDialog.getByRole('combobox', { name: 'Plovilo' }).click()
  await page.getByRole('option', { name: 'Jadran 42 · Zadar' }).waitFor()
  assert.equal(await page.getByRole('option', { name: 'Adria 38 · Split' }).count(), 0)
})

test('a cancel conflict refreshes can_cancel, keeps its message, and does not carry the reason to another row', async (t) => {
  const app = await setup(t, {
    bookings: [reservation(241), reservation(242)],
    cancelTransitionConflict: true,
  })
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const firstRow = page.getByRole('row', { name: /#241/ })
  await firstRow.waitFor()
  await firstRow.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Razlog otkazivanja').fill('Djelatnik je već evidentirao preuzimanje')
  await dialog.getByRole('button', { name: 'Da, otkaži' }).click()

  const conflictMessage = page
    .locator('#root')
    .getByRole('alert')
    .getByText('Preuzimanje je već evidentirano.')
  await conflictMessage.waitFor()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(app.cancellationReason, 'Djelatnik je već evidentirao preuzimanje')
  assert.equal(await firstRow.getByRole('button', { name: 'Otkaži rezervaciju' }).count(), 0)

  const secondRow = page.getByRole('row', { name: /#242/ })
  await secondRow.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  const nextDialog = page.getByRole('dialog')
  assert.equal(await nextDialog.getByLabel('Razlog otkazivanja').inputValue(), '')
  assert.equal(await conflictMessage.count(), 1)
})

test('an empty result still shows the background refresh error and retry action', async (t) => {
  const app = await setup(t, { bookings: [] })
  const { page } = app
  await page.goto('/tvrtka/rezervacije?status=REQUESTED')
  await page.getByText('Nema rezervacija za odabrane filtre').waitFor()

  app.failNextListRequest()
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  const error = page.getByRole('alert').getByText('Osvježavanje rezervacija nije uspjelo.')
  await error.waitFor()
  await page.getByText('Nema rezervacija za odabrane filtre').waitFor()
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await error.waitFor({ state: 'hidden' })
  await page.getByText('Nema rezervacija za odabrane filtre').waitFor()
  await page.getByRole('button', { name: 'Ukloni filtre' }).click()
  await page.getByText('Tvrtka trenutačno nema rezervacija').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Ukloni filtre' }).count(), 0)
})

test('the add-reservation dialog can be cancelled during an offline customer lookup', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const dialog = page.getByRole('dialog', { name: 'Dodaj rezervaciju' })
  await dialog.getByLabel('Adresa e-pošte korisnika').fill('ana@example.com')
  await page.context().setOffline(true)
  await dialog.getByRole('button', { name: 'Pronađi korisnika' }).click()
  await dialog.getByRole('alert').getByText('Mrežna veza je prekinuta.').waitFor()
  await dialog.getByRole('button', { name: 'Odbaci unos' }).click()
  await dialog.waitFor({ state: 'hidden' })

  await page.context().setOffline(false)
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const reopened = page.getByRole('dialog', { name: 'Dodaj rezervaciju' })
  assert.equal(await reopened.getByText(/Odabrani korisnik:/).count(), 0)
  assert.equal(await reopened.getByRole('alert').count(), 0)
})

test('creating a reservation offline fails immediately and does not send after reconnecting', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  const save = dialog.getByRole('button', { name: 'Spremi rezervaciju' })
  await save.waitFor()
  assert.equal(await save.isDisabled(), false)

  await page.context().setOffline(true)
  await save.click()
  await dialog
    .getByRole('alert')
    .getByText(/Mrežna veza je prekinuta\. Zahtjev nije poslan/)
    .waitFor()
  assert.equal(await dialog.getByLabel('Adresa e-pošte korisnika').inputValue(), 'ana@example.com')
  assert.equal(await dialog.getByLabel('Broj putnika').inputValue(), '3')
  assert.equal(await dialog.getByRole('button', { name: 'Odbaci unos' }).isDisabled(), false)

  await page.context().setOffline(false)
  await page.waitForTimeout(150)
  assert.equal(app.offlinePostAttempts, 0)
  assert.equal(
    app.calls.filter((call) => call.method === 'POST' && call.path === '/api/company/reservations/')
      .length,
    0,
  )
  assert.equal(await dialog.isVisible(), true)
})

test('cancelling offline fails immediately, preserves the reason and does not send after reconnecting', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const row = page.getByRole('row', { name: /#241/ })
  await row.waitFor()
  await row.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  const dialog = page.getByRole('dialog')
  const reason = dialog.getByLabel('Razlog otkazivanja')
  await reason.fill('Promjena plana')

  await page.context().setOffline(true)
  await dialog.getByRole('button', { name: 'Da, otkaži' }).click()
  await dialog
    .getByRole('alert')
    .getByText(/Mrežna veza je prekinuta\. Zahtjev nije poslan/)
    .waitFor()
  assert.equal(await reason.inputValue(), 'Promjena plana')
  assert.equal(await dialog.getByRole('button', { name: 'Zadrži rezervaciju' }).isDisabled(), false)

  await page.context().setOffline(false)
  await page.waitForTimeout(150)
  assert.equal(app.offlinePostAttempts, 0)
  assert.equal(
    app.calls.filter((call) => call.method === 'POST' && /\/cancel\/$/.test(call.path)).length,
    0,
  )
  assert.equal(await dialog.isVisible(), true)
})

test('a lost create response refreshes reservations and availability without resending and keeps the form', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  const save = dialog.getByRole('button', { name: 'Spremi rezervaciju' })
  app.loseNextCreateResponse()

  await save.click()
  await dialog
    .getByRole('alert')
    .getByText(/Odgovor poslužitelja nije stigao.*popis rezervacija tvrtke/)
    .waitFor()
  await page.getByRole('row', { name: /#300/ }).waitFor()
  await dialog
    .getByText('Termin je zauzet. Provjerite je li rezervacija spremljena na popisu.')
    .waitFor()
  assert.equal(await dialog.getByLabel('Adresa e-pošte korisnika').inputValue(), 'ana@example.com')
  assert.equal(await dialog.getByLabel('Broj putnika').inputValue(), '3')
  assert.equal(
    app.calls.filter((call) => call.method === 'POST' && call.path === '/api/company/reservations/')
      .length,
    1,
  )
  assert.ok(
    app.calls.filter((call) => call.method === 'GET' && call.path === '/api/reservation-quotes/')
      .length >= 2,
  )
})

test('a lost cancel response refreshes reservation status and does not resend the cancellation', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const row = page.getByRole('row', { name: /#241/ })
  await row.waitFor()
  await row.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Razlog otkazivanja').fill('Promjena plana')
  app.loseNextCancelResponse()

  await dialog.getByRole('button', { name: 'Da, otkaži' }).click()
  await dialog
    .getByRole('alert')
    .getByText(/Odgovor poslužitelja nije stigao.*popis rezervacija tvrtke/)
    .waitFor()
  assert.equal(await dialog.getByLabel('Razlog otkazivanja').inputValue(), 'Promjena plana')
  assert.equal(await dialog.isVisible(), true)
  assert.equal(await dialog.getByRole('button', { name: 'Da, otkaži' }).isDisabled(), true)
  await page.context().setOffline(false)
  await row.getByText('Otkazana').waitFor()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(
    app.calls.filter((call) => call.method === 'POST' && /\/cancel\/$/.test(call.path)).length,
    1,
  )
})

test('a 504 after saving treats the result as unknown and refreshes without resending', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  app.timeoutNextCreateResponse()

  await dialog.getByRole('button', { name: 'Spremi rezervaciju' }).click()
  await dialog
    .getByRole('alert')
    .getByText(/Odgovor poslužitelja nije stigao.*popis rezervacija tvrtke/)
    .waitFor()
  await page.getByRole('row', { name: /#300/ }).waitFor()
  await dialog
    .getByText('Termin je zauzet. Provjerite je li rezervacija spremljena na popisu.')
    .waitFor()
  assert.equal(await dialog.getByLabel('Adresa e-pošte korisnika').inputValue(), 'ana@example.com')
  assert.equal(await dialog.getByLabel('Broj putnika').inputValue(), '3')
  assert.equal(
    app.calls.filter((call) => call.method === 'POST' && call.path === '/api/company/reservations/')
      .length,
    1,
  )
})

test('create and cancel invalidate the reservation list when their page unmounts mid-request', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('link', { name: 'Rezervacije', exact: true }).click()
  await page.getByRole('row', { name: /#241/ }).waitFor()

  const addDialog = await fillValidAddReservation(page)
  app.pauseNextPost()
  await addDialog.getByRole('button', { name: 'Spremi rezervaciju' }).click()
  await app.waitForPost()
  await page.goBack()
  await page.getByRole('heading', { name: 'Zahtjevi za rezervaciju' }).waitFor()
  await page.goForward()
  await page.getByRole('row', { name: /#241/ }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Dodaj rezervaciju' }).isDisabled(), true)
  app.releasePost()
  await page.getByRole('row', { name: /#300/ }).waitFor()

  const createdRow = page.getByRole('row', { name: /#300/ })
  await createdRow.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  const cancelDialog = page.getByRole('dialog')
  await cancelDialog.getByLabel('Razlog otkazivanja').fill('Test invalidacije')
  app.pauseNextPost()
  await cancelDialog.getByRole('button', { name: 'Da, otkaži' }).click()
  await app.waitForPost()
  await page.goBack()
  await page.getByRole('heading', { name: 'Zahtjevi za rezervaciju' }).waitFor()
  await page.goForward()
  await page.getByRole('row', { name: /#300/ }).waitFor()
  assert.equal(
    await createdRow.getByRole('button', { name: 'Otkaži rezervaciju' }).isDisabled(),
    true,
  )
  app.releasePost()
  await page.getByRole('row', { name: /#300/ }).getByText('Otkazana').waitFor()
})

test('a failed refresh after a cancellation conflict can be retried inside the dialog', async (t) => {
  const app = await setup(t, { cancelTransitionConflict: true })
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  const dialog = page.getByRole('dialog')
  const confirm = dialog.getByRole('button', { name: 'Da, otkaži' })
  await dialog.getByLabel('Razlog otkazivanja').fill('Promjena plana')
  app.failNextListRequest()
  await confirm.click()
  const retry = dialog.getByRole('button', { name: 'Pokušaj ponovno' })
  await retry.waitFor()
  assert.equal(await confirm.isDisabled(), true)
  assert.equal(await dialog.getByLabel('Razlog otkazivanja').inputValue(), 'Promjena plana')
  await retry.click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByText('Preuzimanje je već evidentirano.').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Otkaži rezervaciju' }).count(), 0)
  assert.equal(app.calls.filter((call) => call.method === 'POST').length, 1)
})

test('an unreadable success response and failed refresh keep the draft until the list is checked', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  let attempts = 0
  await page.route('**/api/company/reservations/', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    attempts++
    return route.fulfill({ status: 201, contentType: 'application/json', body: '{"id":' })
  })
  app.failNextListRequest()
  const save = dialog.getByRole('button', { name: 'Spremi rezervaciju' })
  await save.click()
  await dialog.getByText(/ne možemo potvrditi je li rezervacija spremljena/i).waitFor()
  const retry = dialog.getByRole('button', { name: 'Pokušaj ponovno' })
  await retry.waitFor()
  assert.equal(await save.isDisabled(), true)
  await dialog.getByLabel('Broj putnika').fill('4')
  assert.equal(await save.isDisabled(), true)
  await retry.click()
  await retry.waitFor({ state: 'hidden' })
  await dialog.getByRole('button', { name: 'Provjeri popis' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  assert.equal(await dialog.getByLabel('Broj putnika').inputValue(), '4')
  await dialog.getByText('Odabrani korisnik: Ana Kovač').waitFor()
  await dialog.getByText('600,00').waitFor()
  assert.equal(await save.isEnabled(), true)
  assert.equal(attempts, 1)
})

test('a failed vessel lookup can be retried without losing the customer in the dialog', async (t) => {
  const { page } = await setup(t)
  await page.route('**/api/company/reservation-vessels/', (route) => route.fulfill({ status: 503 }))
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Adresa e-pošte korisnika').fill('ana@example.com')
  await dialog.getByRole('button', { name: 'Pronađi korisnika' }).click()
  await dialog.getByText('Odabrani korisnik: Ana Kovač').waitFor()
  await page.unroute('**/api/company/reservation-vessels/')
  await dialog.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await dialog.getByRole('combobox', { name: 'Plovilo' }).click()
  await page.getByRole('option', { name: 'Adria 38 · Split' }).waitFor()
  await dialog.getByText('Odabrani korisnik: Ana Kovač').waitFor()
})

test('losing company access hides cached reservations and closes an open dialog', async (t) => {
  const { page } = await setup(t)
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  await page.getByRole('dialog').waitFor()
  await page.route('**/api/company/reservations/**', (route) => route.fulfill({ status: 403 }))
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await page.getByText(/Ana Kovač/).count(), 0)
})

test('the mobile cancellation controls remain readable with long names and keyboard navigation', async (t) => {
  const item = reservation(241)
  item.vessel.name = 'ImePlovilaBezRazmaka'.repeat(4)
  item.customer.last_name = 'DugačkoPrezime'.repeat(4)
  const { page } = await setup(t, { width: 320, bookings: [item] })
  await page.goto('/tvrtka/rezervacije')
  const cancel = page.getByRole('button', { name: 'Otkaži rezervaciju' })
  await cancel.waitFor()
  const checkButton = async (button) => {
    const { foreground, background, height } = await button.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        foreground: style.color,
        background: style.backgroundColor,
        height: element.offsetHeight,
      }
    })
    assert.notEqual(foreground, background)
    assert.ok(height >= 44)
  }
  await checkButton(cancel)
  await cancel.press('Enter')
  const dialog = page.getByRole('dialog')
  await page.waitForFunction(() => document.activeElement.textContent === 'Zadrži rezervaciju')
  await checkButton(dialog.getByRole('button', { name: 'Da, otkaži' }))
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement.textContent === 'Otkaži')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
})

test('service changes cannot submit a stale price or an invisible service', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  const save = dialog.getByRole('button', { name: 'Spremi rezervaciju' })
  await dialog.getByLabel(/Završno čišćenje/).check()
  await dialog.getByText('635,00').waitFor()
  await page.route('**/api/vessels/5/services/', (route) =>
    route.fulfill({ json: [{ ...service, price: '40.00' }] }),
  )
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await dialog.getByText(/Cijene usluga promijenile su se/).waitFor()
  assert.equal(await dialog.getByText('40,00', { exact: false }).count(), 0)
  assert.equal(await save.isDisabled(), true)
  await page.route('**/api/vessels/5/services/', (route) => route.fulfill({ json: [] }))
  await dialog.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  const remove = dialog.getByRole('button', { name: /Ukloni nedostupne/ })
  await remove.waitFor()
  assert.equal(await save.isDisabled(), true)
  await remove.click()
  await dialog.getByText('600,00').waitFor()
  await save.click()
  await page.getByText(/Rezervacija #300 je spremljena/).waitFor()
  assert.deepEqual(app.createdPayload.services, [])
})

test('denied access discards a customer draft even if access is restored for the same login', async (t) => {
  const { page } = await setup(t)
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  const vessels = '**/api/company/reservation-vessels/'
  await page.route(vessels, (route) => route.fulfill({ status: 403 }))
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  await page.unroute(vessels)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('row', { name: /#241/ }).waitFor()
  assert.equal(await dialog.count(), 0)
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  assert.equal(await dialog.getByLabel('Adresa e-pošte korisnika').inputValue(), '')
  assert.equal(await dialog.getByText('Odabrani korisnik: Ana Kovač').count(), 0)
})

test('offline customer lookup stays editable, does not auto-resend on reconnect, and can be retried', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const dialog = page.getByRole('dialog', { name: 'Dodaj rezervaciju' })
  const email = dialog.getByLabel('Adresa e-pošte korisnika')
  await email.fill('ana@example.com')

  await page.context().setOffline(true)
  await dialog.getByRole('button', { name: 'Pronađi korisnika' }).click()
  await dialog.getByRole('alert').getByText('Mrežna veza je prekinuta.').waitFor()
  assert.equal(await email.isDisabled(), false)

  await page.context().setOffline(false)
  await page.waitForTimeout(150)
  assert.equal(app.calls.filter((call) => call.path === '/api/company/customers/lookup/').length, 0)
  await dialog.getByRole('button', { name: 'Pronađi korisnika' }).click()
  await dialog.getByText('Odabrani korisnik: Ana Kovač').waitFor()
  assert.equal(app.calls.filter((call) => call.path === '/api/company/customers/lookup/').length, 1)
})

test('dismissing the checking-list banner discards the preserved reservation draft', async (t) => {
  const { page } = await setup(t)
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  await page.route('**/api/company/reservations/', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({ status: 504, json: { detail: 'Timeout', code: 'server_error' } })
  })
  await dialog.getByRole('button', { name: 'Spremi rezervaciju' }).click()
  await dialog.getByRole('button', { name: 'Provjeri popis' }).click()
  await dialog.waitFor({ state: 'hidden' })

  const banner = page.getByRole('status').filter({ hasText: 'Provjerite je li rezervacija' })
  await banner.waitFor()
  await banner.getByRole('button', { name: 'Zatvori poruku' }).click()
  await banner.waitFor({ state: 'hidden' })

  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  assert.equal(await dialog.getByLabel('Adresa e-pošte korisnika').inputValue(), '')
  assert.equal(await dialog.getByText('Odabrani korisnik: Ana Kovač').count(), 0)
})

test('period conflict keeps saving disabled and total hidden until vessel or period changes', async (t) => {
  const app = await setup(t, { conflictOnce: true })
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  const save = dialog.getByRole('button', { name: 'Spremi rezervaciju' })
  await save.click()

  await dialog.getByText(/Novi termin se preklapa/).waitFor()
  assert.equal(await save.isDisabled(), true)
  await dialog.getByText('—').waitFor()

  await dialog.getByLabel('Broj putnika').fill('4')
  await dialog.getByText(/Novi termin se preklapa/).waitFor()
  assert.equal(await save.isDisabled(), true)
  await dialog.getByText('—').waitFor()

  const period = dialog.getByLabel('Razdoblje najma')
  await period.click()
  await page.getByRole('button', { name: '13 lipnja 2027' }).click()
  await page.getByRole('button', { name: '17 lipnja 2027' }).click()
  await page.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
  await dialog.getByRole('heading', { name: 'Dodaj rezervaciju' }).click()
  await dialog.getByText('600,00').waitFor()
  assert.equal(await save.isDisabled(), false)
  assert.equal(await dialog.getByText(/Novi termin se preklapa/).count(), 0)
})

test('403 from create re-checks access and clears feedback after access is restored', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const row = page.getByRole('row', { name: /#241/ })
  await row.waitFor()
  await row.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Da, otkaži' }).click()
  await page
    .getByRole('status')
    .getByText(/Rezervacija #241 je otkazana/)
    .waitFor()

  const dialog = await fillValidAddReservation(page)
  const reservationsUrl = '**/api/company/reservations/**'
  await page.route(reservationsUrl, (route) =>
    route.fulfill({ status: 403, json: { detail: 'Zabranjeno.', code: 'permission_denied' } }),
  )
  await dialog.getByRole('button', { name: 'Spremi rezervaciju' }).click()
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  assert.equal(await dialog.count(), 0)

  await page.unroute(reservationsUrl)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('row', { name: /#241/ }).waitFor()
  assert.equal(await page.getByText(/Rezervacija #241 je otkazana/).count(), 0)
})

test('400 validation errors focus the invalid field in cancel and create dialogs', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto('/tvrtka/rezervacije')
  const row = page.getByRole('row', { name: /#241/ })
  await row.waitFor()
  const listCallsBefore = app.calls.filter(
    (call) => call.method === 'GET' && call.path === '/api/company/reservations/',
  ).length

  await row.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
  const cancelDialog = page.getByRole('dialog')
  const cancelRoute = '**/api/company/reservations/241/cancel/'
  await page.route(cancelRoute, (route) =>
    route.fulfill({
      status: 400,
      json: {
        detail: 'Neispravan unos.',
        code: 'invalid',
        errors: { reason: ['Razlog je predugačak.'] },
      },
    }),
  )
  await cancelDialog.getByLabel('Razlog otkazivanja').fill('Predugačak tekst')
  await cancelDialog.getByRole('button', { name: 'Da, otkaži' }).click()
  await cancelDialog.getByText('Razlog je predugačak.').waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-invalid') === 'true')
  assert.equal(
    app.calls.filter((call) => call.method === 'GET' && call.path === '/api/company/reservations/')
      .length,
    listCallsBefore,
  )
  await cancelDialog.getByLabel('Razlog otkazivanja').fill('U redu')
  await cancelDialog.getByText('Razlog je predugačak.').waitFor({ state: 'hidden' })
  await cancelDialog.getByRole('button', { name: 'Zadrži rezervaciju' }).click()
  await cancelDialog.waitFor({ state: 'hidden' })
  assert.equal(await page.getByRole('alert').count(), 0)

  const addDialog = await fillValidAddReservation(page)
  await page.route('**/api/company/reservations/', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return route.fulfill({
      status: 400,
      json: {
        detail: 'Neispravan unos.',
        code: 'invalid',
        errors: { number_of_people: ['Previše putnika za odabrano plovilo.'] },
      },
    })
  })
  await addDialog.getByRole('button', { name: 'Spremi rezervaciju' }).click()
  await addDialog.getByText('Previše putnika za odabrano plovilo.').waitFor()
  await page.waitForFunction(
    () =>
      document.activeElement?.getAttribute('aria-label') === 'Broj putnika' ||
      document.activeElement?.closest('[data-error]') !== null ||
      document.activeElement?.getAttribute('aria-invalid') === 'true',
  )
})

test('deactivated selected vessel disables saving and shows a warning', async (t) => {
  const { page } = await setup(t)
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  const save = dialog.getByRole('button', { name: 'Spremi rezervaciju' })
  assert.equal(await save.isEnabled(), true)

  await page.route('**/api/company/reservation-vessels/', (route) =>
    route.fulfill({ json: [otherVessel] }),
  )
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await dialog.getByText('Odabrano plovilo više nije dostupno. Odaberite drugo plovilo.').waitFor()
  assert.equal(await save.isDisabled(), true)
})

test('failed refresh on page 2 keeps pagination available to return to page 1', async (t) => {
  const app = await setup(t, { bookings: [reservation(242)], pageTwo: true })
  const { page } = app
  await page.goto('/tvrtka/rezervacije?page=2')
  await page.getByRole('row', { name: /#242/ }).waitFor()
  const nav = page.getByRole('navigation', { name: 'Stranice rezervacija tvrtke' })
  await nav.waitFor()

  app.failNextListRequest()
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('alert').getByText('Osvježavanje rezervacija nije uspjelo.').waitFor()
  await nav.waitFor()
  await nav.getByRole('button', { name: 'Stranica 1' }).click()
  await page.waitForFunction(() => !new URL(location.href).searchParams.has('page'))
})

for (const action of ['create', 'lookup', 'cancel']) {
  test(`403 from ${action} hides company data through failed and partial access checks`, async (t) => {
    const { page } = await setup(t)
    await page.goto('/tvrtka/rezervacije')
    const row = page.getByRole('row', { name: /#241/ })
    await row.waitFor()
    const dialog = page.getByRole('dialog')
    if (action === 'cancel') {
      await row.getByRole('button', { name: 'Otkaži rezervaciju' }).click()
      await dialog.getByLabel('Razlog otkazivanja').fill('Promjena plana')
    } else {
      await fillValidAddReservation(page)
    }

    const list = '**/api/company/reservations/?*'
    const vessels = '**/api/company/reservation-vessels/'
    const target = {
      create: '**/api/company/reservations/',
      lookup: '**/api/company/customers/lookup/**',
      cancel: '**/api/company/reservations/241/cancel/',
    }[action]
    await page.route(list, (route) => route.fulfill({ status: 500 }))
    await page.route(vessels, (route) => route.fulfill({ status: 500 }))
    await page.route(target, (route) => route.fulfill({ status: 403 }))
    const failed = ['reservations', 'reservation-vessels'].map((path) =>
      page.waitForResponse(
        (response) =>
          response.url().includes('/api/company/' + path + '/') && response.status() === 500,
      ),
    )
    const name = {
      create: 'Spremi rezervaciju',
      lookup: 'Pronađi korisnika',
      cancel: 'Da, otkaži',
    }[action]
    await dialog.getByRole('button', { name }).click()
    await Promise.all(failed)
    const forbidden = page.getByRole('heading', { name: 'Nemate pristup' })
    await forbidden.waitFor()
    assert.equal(await dialog.count(), 0)
    assert.equal(await page.getByText(/Ana Kovač|ana@example.com|#241/).count(), 0)

    await page.unroute(list)
    const refreshed = page.waitForResponse(
      (response) => response.url().includes('/api/company/reservations/?') && response.ok(),
    )
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await refreshed
    await forbidden.waitFor()
    assert.equal(await row.count(), 0)

    await page.unroute(vessels)
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await row.waitFor()
    assert.equal(await dialog.count(), 0)
    assert.equal(await row.getByRole('checkbox').count(), 0)
    await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
    assert.equal(await dialog.getByLabel('Adresa e-pošte korisnika').inputValue(), '')
    assert.equal(await dialog.getByText(/Odabrani korisnik/).count(), 0)
  })
}

for (const hasServices of [true, false]) {
  test(`400 services error focuses the ${hasServices ? 'checkbox' : 'message'} and describes the group`, async (t) => {
    const { page } = await setup(t, { width: 390 })
    if (!hasServices) {
      await page.route('**/api/vessels/5/services/', (route) => route.fulfill({ json: [] }))
    }
    await page.goto('/tvrtka/rezervacije')
    const dialog = await fillValidAddReservation(page)
    const checkbox = dialog.getByRole('checkbox', { name: /Završno čišćenje/ })
    if (hasServices) {
      await checkbox.check()
      await dialog.getByText('635,00').waitFor()
    }
    const message = 'Provjerite odabrane usluge.'
    await page.route('**/api/company/reservations/', (route) =>
      route.fulfill({
        status: 400,
        json: { detail: 'Neispravan unos.', code: 'invalid', errors: { services: [message] } },
      }),
    )
    await dialog.getByRole('button', { name: 'Spremi rezervaciju' }).click()
    const error = dialog.getByText(message)
    await error.waitFor()
    const group = dialog.getByRole('group', { name: 'Dodatne usluge' })
    assert.equal(await group.getAttribute('aria-invalid'), 'true')
    assert.ok(await error.getAttribute('id'))
    assert.equal(await group.getAttribute('aria-describedby'), await error.getAttribute('id'))
    await (hasServices ? checkbox : error).and(page.locator(':focus')).waitFor()
    if (hasServices) {
      await page.keyboard.press('Space')
      await error.waitFor({ state: 'hidden' })
      assert.equal(await group.getAttribute('aria-invalid'), null)
      assert.equal(await group.getAttribute('aria-describedby'), null)
    }
  })
}

test('on a narrow screen cancellation follows the selected card and the date picker fits', async (t) => {
  const { page } = await setup(t, { width: 320, bookings: [reservation(241), reservation(242)] })
  await page.goto('/tvrtka/rezervacije')
  const first = page.getByRole('group', { name: 'Rezervacija #241' })
  await first.getByRole('link').focus()
  await page.keyboard.press('Tab')
  await first
    .getByRole('button', { name: 'Otkaži rezervaciju #241' })
    .and(page.locator(':focus'))
    .waitFor()
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Razdoblje najma').click()
  const day = page.getByRole('button', { name: '12 lipnja 2027' })
  await day.waitFor()
  const box = await day.boundingBox()
  assert.ok(box.width >= 44 && box.height >= 44)
  await page.getByRole('dialog', { name: 'Razdoblje najma', exact: true }).waitFor()
  const calendar = await page.locator('[data-dates-dropdown]').boundingBox()
  assert.ok(calendar.x >= 0 && calendar.x + calendar.width <= 320)
  await day.click()
  await page.getByRole('button', { name: '16 lipnja 2027' }).click()
  await dialog.getByRole('button', { name: 'Ukloni termin najma' }).press('Space')
  await dialog.getByLabel('Razdoblje najma').and(page.locator(':focus')).waitFor()
  assert.equal(await dialog.getByLabel('Razdoblje najma').innerText(), 'Odaberite datume')
})

test('desktop cancellation follows the selected row and returns to visible feedback', async (t) => {
  const { page } = await setup(t, { bookings: [reservation(241), reservation(242)] })
  await page.goto('/tvrtka/rezervacije')
  const row = page.getByRole('row', { name: /#241/ })
  const cancel = row.getByRole('button', { name: 'Otkaži rezervaciju #241' })
  assert.equal(await row.getByRole('checkbox').count(), 0)
  await cancel.click()
  await page.getByLabel('Razlog otkazivanja').fill('Promjena plana')
  await page.getByRole('button', { name: 'Da, otkaži' }).click()
  await page
    .locator('[role=status]:focus')
    .getByText(/Rezervacija #241 je otkazana/)
    .waitFor()
  assert.equal(await page.evaluate(() => window.scrollY), 0)
})

test('clearing an empty filter offline does not announce nonexistent previous results', async (t) => {
  const { page } = await setup(t, { bookings: [reservation(241)] })
  await page.goto('/tvrtka/rezervacije?status=REQUESTED')
  const empty = page.getByText('Nema rezervacija za odabrane filtre')
  await empty.waitFor()
  await page.context().setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await page.getByRole('button', { name: 'Ukloni filtre' }).click()
  const paused = page.getByText(/Nema internetske veze/)
  await paused.waitFor()
  assert.doesNotMatch(await paused.innerText(), /prethodni rezultati/)
  assert.equal(await empty.count(), 0)
  assert.equal(await page.getByRole('row').count(), 0)
  await page.context().setOffline(false)
  await page.getByRole('row', { name: /#241/ }).waitFor()
  assert.equal(await paused.count(), 0)
})

test('switching reservation pages offline shows only the paused notice', async (t) => {
  const bookings = Array.from({ length: 21 }, (_, index) => reservation(300 + index))
  const { page } = await setup(t, { bookings })
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('row', { name: /#300/ }).waitFor()
  const last = page.getByRole('row', { name: /#320/ })
  assert.equal(await last.count(), 0)
  await page.context().setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await page.getByRole('button', { name: 'Sljedeća stranica' }).click()
  const paused = page.getByText(/Nema internetske veze. Prikazani su prethodni rezultati/)
  await paused.waitFor()
  assert.equal(await page.getByText('Aktualizacija popisa rezervacija…').count(), 0)
  await page.context().setOffline(false)
  await paused.waitFor({ state: 'hidden' })
  await last.waitFor()
  assert.equal(await page.getByRole('row', { name: /#300/ }).count(), 0)
  assert.equal(new URL(page.url()).searchParams.get('page'), '2')
})

test('Enter looks up once and dismissing the modal keeps the draft until discarded', async (t) => {
  const { page, calls } = await setup(t)
  await page.goto('/tvrtka/rezervacije')
  const dialog = page.getByRole('dialog', { name: 'Dodaj rezervaciju' })
  const add = page.getByRole('button', { name: 'Dodaj rezervaciju' })
  await add.click()
  const email = dialog.getByLabel('Adresa e-pošte korisnika')
  await email.fill('ana@example.com')
  await email.press('Enter')
  const boat = dialog.getByRole('combobox', { name: 'Plovilo' })
  await boat.and(page.locator(':focus')).waitFor()
  assert.equal(calls.filter((c) => c.path.endsWith('/lookup/')).length, 1)
  await boat.click()
  await page.getByRole('option', { name: /Adria 38/ }).click()
  for (const close of [
    () => page.keyboard.press('Escape'),
    () => dialog.getByRole('button', { name: 'Zatvori' }).click(),
    () => page.mouse.click(10, 10),
  ]) {
    await close()
    await dialog.waitFor({ state: 'hidden' })
    await add.click()
    await dialog.getByText(/Odabrani korisnik: Ana/).waitFor()
    assert.match(await boat.inputValue(), /Adria 38/)
  }
  await dialog.getByRole('button', { name: 'Odbaci unos' }).click()
  await add.click()
  assert.equal(await email.inputValue(), '')
})

test('stale staff quote is itemized again and no second POST occurs before review', async (t) => {
  const { page } = await setup(t)
  await page.goto('/tvrtka/rezervacije')
  const dialog = await fillValidAddReservation(page)
  const posts = []
  await page.route('**/api/company/reservations/', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posts.push(route.request().postDataJSON())
    if (posts.length === 1)
      return route.fulfill({
        status: 409,
        json: { code: 'price_changed', detail: 'Nova cijena', new_total: '800.00' },
      })
    return route.fulfill({ status: 201, json: { ...reservation(945), total_price: '800.00' } })
  })
  await page.route('**/api/reservation-quotes/**', (route) =>
    route.fulfill({
      json: {
        available: true,
        days: 4,
        daily_price: '200.00',
        total: '800.00',
        services_total: '0.00',
      },
    }),
  )
  await dialog.getByRole('button', { name: 'Spremi rezervaciju' }).click()
  await dialog.getByText(/150,00.*200,00/).waitFor()
  await dialog.getByText(/800,00/).waitFor()
  assert.equal(posts.length, 1)
  await dialog.getByRole('button', { name: 'Potvrdi ponudu i spremi' }).click()
  await page.getByRole('link', { name: 'Otvori spremljenu rezervaciju #945' }).waitFor()
  assert.deepEqual(
    posts.map((x) => x.expected_total),
    ['600.00', '800.00'],
  )
})

test('invalid filters are removed and last page is reachable from a narrow list', async (t) => {
  const { page } = await setup(t, {
    width: 320,
    bookings: Array.from({ length: 141 }, (_, i) => reservation(300 + i)),
  })
  await page.goto(
    '/tvrtka/rezervacije?status=KRIVO&vessel=123456&start_date_from=2027-02-31&page=-2',
  )
  await page.waitForURL('/tvrtka/rezervacije')
  await page.getByRole('button', { name: 'Zadnja stranica' }).click()
  await page.getByText('Rezervacija #440').waitFor()
  assert.equal(new URL(page.url()).search, '?page=8')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('staff actions fit a card when the text size doubles on a wide screen', async (t) => {
  const { page } = await setup(t, { width: 1440 })
  await page.goto('/tvrtka/rezervacije')
  await page.getByRole('row', { name: /#241/ }).waitFor()
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  const card = page.getByRole('article')
  await card.getByRole('button', { name: 'Otkaži rezervaciju #241' }).waitFor()
  for (const action of ['Otvori', 'Otkaži']) {
    assert.ok(
      await card
        .getByText(action, { exact: true })
        .evaluate((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth),
    )
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('one-sided date filters show which boundary is applied', async (t) => {
  const { page } = await setup(t)
  for (const [field, word] of [
    ['from', 'Od'],
    ['to', 'Do'],
  ]) {
    await page.goto('/tvrtka/rezervacije?start_date_' + field + '=2027-06-10')
    await page.getByText(word + ' 10. lip 2027.', { exact: true }).waitFor()
    await page.getByRole('row', { name: /#241/ }).waitFor()
  }
})

test('manual booking buttons fit a 320px screen with double text size', async (t) => {
  const { page } = await setup(t, { width: 320 })
  await page.goto('/tvrtka/rezervacije')
  const add = page.getByRole('button', { name: 'Dodaj rezervaciju' })
  await add.waitFor()
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'))
  async function check(button) {
    const label = button.locator('.mantine-Button-label')
    await label.waitFor()
    assert.ok(
      await label.evaluate(
        (el) =>
          el.clientWidth > 0 &&
          el.scrollWidth <= el.clientWidth &&
          el.scrollHeight <= el.clientHeight,
      ),
    )
  }
  await check(add)
  await add.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Dodaj rezervaciju' })
  for (const name of ['Pronađi korisnika', 'Spremi rezervaciju', 'Odbaci unos']) {
    await check(dialog.getByRole('button', { name }))
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('a retired vessel with no results for the current status is not a booking option', async (t) => {
  const retired = { ...reservation(245, 'COMPLETED', false), vessel: { id: 7, name: 'Burin' } }
  const { page } = await setup(t, { bookings: [retired, reservation(246)] })
  await page.route('**/api/company/reservation-vessels/?include_inactive=true', (route) =>
    route.fulfill({ json: [vessel, { ...vessel, id: 7, name: 'Burin' }] }),
  )
  await page.goto('/tvrtka/rezervacije?status=CONFIRMED&vessel=7')
  await page.getByText('Nema rezervacija za odabrane filtre').waitFor()
  await page.locator('input[value="Burin · #7"]').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('vessel'), '7')
  await page.getByRole('button', { name: 'Dodaj rezervaciju' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Plovilo' }).click()
  await page.getByRole('option', { name: /Adria 38/ }).waitFor()
  assert.equal(await page.getByRole('option', { name: /Burin/ }).count(), 0)
})

test('deactivated vessel keeps its history filter when absent from booking options', async (t) => {
  const retired = { ...reservation(245, 'COMPLETED', false), vessel: { id: 7, name: 'Burin' } }
  const { page } = await setup(t, { bookings: [retired, reservation(246, 'COMPLETED', false)] })
  await page.goto('/tvrtka/rezervacije?status=COMPLETED&vessel=7')
  await page.getByText('Burin', { exact: true }).first().waitFor()
  await page.getByRole('combobox', { name: 'Plovilo' }).and(page.locator(':enabled')).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('vessel'), '7')
  assert.equal(await page.getByText('#246', { exact: true }).count(), 0)
})
