import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { build } from 'vite'

const origin = 'http://localhost:5173'
const schedulePath = '/tvrtka/raspored'
const assets = new Map()
let browser

before(async () => {
  const bundle = await build({
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    build: { write: false },
    plugins: [
      {
        name: 'schedule-test-reservation-api',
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

function scheduleEvent(date, type, overrides = {}) {
  return {
    date,
    type,
    reservation: {
      id: 241,
      status: 'CONFIRMED',
      start_date: '2027-06-05',
      end_date: '2027-06-10',
      number_of_people: 4,
      picked_up_at: type === 'pickup' ? '2027-06-05T07:03:00Z' : null,
      returned_at: null,
      vessel: { id: 427, name: 'Adria 38', home_port: { id: 6, name: 'Split' } },
      customer: { first_name: 'Ana', last_name: 'Kovač', email: 'ana@example.com' },
      ...overrides,
    },
  }
}

const events = [scheduleEvent('2027-06-05', 'pickup'), scheduleEvent('2027-06-10', 'return')]

function reservationDetails() {
  return {
    id: 241,
    status: 'CONFIRMED',
    status_note: '',
    start_date: '2027-06-05',
    end_date: '2027-06-10',
    created_at: '2027-06-01T10:00:00Z',
    picked_up_at: '2027-06-05T07:03:00Z',
    returned_at: null,
    number_of_people: 4,
    vessel: { id: 427, name: 'Adria 38' },
    pickup_port: { id: 6, name: 'Split' },
    company: { id: 681, name: 'Mali val', phone: '+385123456', email: 'info@malival.example' },
    services: [],
    daily_price: '100.00',
    total_price: '500.00',
    can_cancel: false,
    customer: { id: 401, first_name: 'Ana', last_name: 'Kovač', email: 'ana@example.com' },
    processed_by: { first_name: 'Mia', last_name: 'Djelatnica' },
  }
}

async function setup(t, options = {}) {
  const page = await browser.newPage({ baseURL: origin })
  page.setDefaultTimeout(5000)
  const errors = []
  const calls = []
  let scheduleStatus = options.scheduleStatus ?? 200
  let scheduleEvents = options.events ?? events

  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (/same key|React does not recognize|non-boolean attribute/.test(message.text()))
      errors.push(message.text())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.setViewportSize({ width: options.width ?? 1280, height: options.height ?? 900 })
  await page.clock.setFixedTime(new Date('2027-06-15T12:00:00Z'))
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
    calls.push({ method: route.request().method(), path, search: url.searchParams })
    const send = (json, status = 200) => route.fulfill({ status, json })
    if (path === '/api/auth/me/') {
      return send({
        id: 81,
        first_name: 'Mia',
        last_name: 'Djelatnica',
        email: 'mia@example.com',
        role: 'DJELATNIK',
      })
    }
    if (path === '/api/company/schedule/' && route.request().method() === 'GET') {
      const from = url.searchParams.get('from')
      return send(from === '2027-05-31' ? scheduleEvents : [], scheduleStatus)
    }
    if (path === '/api/company/reservations/241/' && route.request().method() === 'GET') {
      return send(reservationDetails())
    }
    return send({ detail: `Unexpected endpoint ${path}`, code: 'not_found', errors: null }, 404)
  })

  return {
    page,
    calls,
    setScheduleStatus(value) {
      scheduleStatus = value
    },
  }
}

test('week is stored in the URL, events are grouped with status, and detail returns to schedule', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)

  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()
  assert.match(page.url(), /from=2027-05-31/)
  assert.deepEqual(
    app.calls.find((call) => call.path === '/api/company/schedule/').search
      ? Object.fromEntries(
          app.calls.find((call) => call.path === '/api/company/schedule/').search.entries(),
        )
      : {},
    { from: '2027-05-31', to: '2027-06-06' },
  )
  const firstTable = page.getByRole('table').first()
  await firstTable.getByText('Preuzimanje', { exact: true }).waitFor()
  await firstTable.getByText('Preuzeto u 09:03').waitFor()
  await firstTable.getByRole('columnheader', { name: 'Korisnik' }).waitFor()
  await firstTable.getByText('Ana Kovač').waitFor()
  await firstTable.getByText('Split', { exact: true }).waitFor()
  await page.getByText('Povrat nije evidentiran').first().waitFor()

  await page.getByRole('link', { name: 'Otvori rezervaciju #241' }).first().click()
  await page.getByRole('heading', { name: 'Detalji rezervacije #241' }).waitFor()
  await page.getByRole('link', { name: 'Povratak na raspored' }).click()
  await page.getByRole('heading', { name: 'Raspored preuzimanja i povrata' }).waitFor()
  assert.match(page.url(), /from=2027-05-31/)
  await page.getByRole('button', { name: 'Sljedeći tjedan' }).click()
  await page.getByText('Nema preuzimanja ni povrata').waitFor()
  assert.match(page.url(), /from=2027-06-07/)
  assert(
    app.calls.some(
      (call) =>
        call.path === '/api/company/schedule/' &&
        call.search.get('from') === '2027-06-07' &&
        call.search.get('to') === '2027-06-13',
    ),
  )
  await page.reload()
  await page.getByText('Nema preuzimanja ni povrata').waitFor()
  assert.match(page.url(), /from=2027-06-07/)
})

test('empty schedule can change week and uses cards on a narrow screen', async (t) => {
  const app = await setup(t, { width: 320, events: [] })
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-06-07`)

  await page.getByText('Nema preuzimanja ni povrata').waitFor()
  await page.getByText('Za odabrano razdoblje nema rezervacija.').waitFor()
  await page.getByRole('button', { name: 'Promijeni razdoblje' }).click()
  const calendar = page.getByRole('group', { name: 'Odaberi datum u tjednu' })
  await calendar.getByRole('button', { name: 'Sljedeći mjesec' }).waitFor()
  const day = await calendar
    .getByRole('button', { name: '14 lipnja 2027', exact: true })
    .boundingBox()
  assert(day.width >= 44 && day.height >= 44, JSON.stringify(day))
  await page.getByRole('button', { name: '14 lipnja 2027', exact: true }).click()
  await page.getByRole('button', { name: 'Sljedeći tjedan' }).waitFor()
  assert.match(page.url(), /from=2027-06-14/)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  assert.equal(await page.getByRole('table').count(), 0)
})

test('a schedule failure has a retry action', async (t) => {
  const app = await setup(t, { scheduleStatus: 500 })
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)

  await page
    .getByRole('alert')
    .getByText('Podatke nije moguće učitati. Pokušajte ponovno kasnije.')
    .waitFor()
  app.setScheduleStatus(200)
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()
})

test('a later 403 removes cached schedule data and displays access denied', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)
  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()

  app.setScheduleStatus(403)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  assert.equal(await page.getByText('Adria 38').count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Pokušaj ponovno' }).count(), 0)
})

test('same-day events sort by reservation ID and recorded dates show the full timestamp', async (t) => {
  const sameDayEvents = [
    scheduleEvent('2027-06-05', 'pickup', { id: 242 }),
    scheduleEvent('2027-06-05', 'pickup', { id: 241 }),
    scheduleEvent('2027-06-05', 'pickup', { id: 243, picked_up_at: '2027-06-06T06:10:00Z' }),
  ]
  const app = await setup(t, { events: sameDayEvents })
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)
  const links = page.getByRole('link', { name: /^Otvori rezervaciju/ })
  await links.first().waitFor()
  assert.deepEqual(
    await links.evaluateAll((items) => items.map((item) => item.getAttribute('aria-label'))),
    ['Otvori rezervaciju #241', 'Otvori rezervaciju #242', 'Otvori rezervaciju #243'],
  )
  await page.getByText('Preuzeto 6. lip 2027. 08:10').first().waitFor()
})

test('week buttons show their whole label on phone widths', async (t) => {
  for (const width of [320, 375, 430]) {
    await t.test(`${width}px`, async (subtest) => {
      const { page } = await setup(subtest, { width })
      await page.goto(`${schedulePath}?from=2027-05-31`)
      for (const name of ['Prethodni tjedan', 'Sljedeći tjedan']) {
        const clipped = await page
          .getByRole('button', { name })
          .locator('.mantine-Button-label')
          .evaluate((label) => label.scrollWidth > label.clientWidth)
        assert.equal(clipped, false, name)
      }
    })
  }
})
