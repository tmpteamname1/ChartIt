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

const events = [
  scheduleEvent('2027-06-05', 'pickup'),
  scheduleEvent('2027-06-10', 'return', { picked_up_at: '2027-06-05T07:03:00Z' }),
]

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
  const scheduleEvents = options.events ?? events
  const booking = reservationDetails()
  let pendingSchedule
  let detailStatus = 200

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
        role: options.role ?? 'DJELATNIK',
      })
    }
    if (path === '/api/company/schedule/' && route.request().method() === 'GET') {
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      await pendingSchedule
      return send(
        scheduleEvents.filter(({ date }) => date >= from && date <= to),
        scheduleStatus,
      )
    }
    if (path === '/api/company/reservations/241/' && route.request().method() === 'GET') {
      return send(booking, detailStatus)
    }
    return send({ detail: `Unexpected endpoint ${path}`, code: 'not_found', errors: null }, 404)
  })

  return {
    page,
    calls,
    booking,
    setScheduleStatus(value) {
      scheduleStatus = value
    },
    setDetailStatus(value) {
      detailStatus = value
    },
    holdSchedule() {
      const { promise, resolve } = Promise.withResolvers()
      pendingSchedule = promise
      return resolve
    },
    async refresh() {
      const response = page.waitForResponse((item) => item.url().includes('/company/schedule/'))
      await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
      await response
    },
  }
}

test('week is stored in the URL, events are grouped with status, and detail returns to schedule', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)

  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()
  assert.match(page.url(), /from=2027-05-31/)
  const schedule = app.calls.find((call) => call.path === '/api/company/schedule/')
  assert.deepEqual(Object.fromEntries(schedule.search), { from: '2027-05-31', to: '2027-06-06' })
  const firstTable = page.getByRole('table').first()
  await firstTable.getByText('Preuzimanje', { exact: true }).waitFor()
  await firstTable.getByText('Preuzeto u 09:03').waitFor()
  await firstTable.getByRole('columnheader', { name: 'Korisnik' }).waitFor()
  await firstTable.getByText('Ana Kovač').waitFor()
  await firstTable.getByText('Split', { exact: true }).waitFor()
  assert.equal(await page.getByText('Povrat nije evidentiran').count(), 0)

  await page.getByRole('link', { name: 'Otvori rezervaciju #241' }).first().click()
  await page.getByRole('heading', { name: 'Detalji rezervacije #241' }).waitFor()
  await page.getByRole('link', { name: 'Povratak na raspored' }).click()
  await page.getByRole('heading', { name: 'Raspored preuzimanja i povrata' }).waitFor()
  assert.match(page.url(), /from=2027-05-31/)
  await page.getByRole('button', { name: 'Sljedeći tjedan' }).click()
  await page.getByRole('heading', { name: 'Četvrtak, 10. lipnja' }).waitFor()
  await page.getByRole('table').getByText('Povrat nije evidentiran').waitFor()
  assert.equal(await page.getByText('Preuzeto u 09:03').count(), 0)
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
  await page.getByRole('table').getByText('Povrat nije evidentiran').waitFor()
  assert.match(page.url(), /from=2027-06-07/)
})

test('an owner sees the completed return on the mobile schedule in Zagreb time', async (t) => {
  const returns = [structuredClone(events[1])]
  const { page, booking } = await setup(t, { role: 'VLASNIK', width: 320, events: returns })
  await page.route('**/api/company/reservations/241/return/', async (route) => {
    const change = { status: 'COMPLETED', returned_at: '2027-06-09T22:15:00Z' }
    Object.assign(returns[0].reservation, change)
    Object.assign(booking, change)
    await route.fulfill({ json: booking })
  })
  await page.goto(`${schedulePath}?from=2027-06-07`)
  await page.getByText('Povrat nije evidentiran').filter({ visible: true }).waitFor()
  await page.getByRole('link', { name: 'Otvori rezervaciju #241' }).click()
  await page.getByRole('button', { name: 'Evidentiraj povrat' }).click()
  await page.getByText('Povrat je evidentiran. Najam je završen.').waitFor()
  await page.getByRole('link', { name: 'Povratak na raspored' }).click()
  await page.getByText('Vraćeno u 00:15').filter({ visible: true }).waitFor()
  assert.match(page.url(), /from=2027-06-07/)
  assert.equal(await page.getByRole('table').count(), 0)
  assert.equal(await page.getByText('Povrat nije evidentiran').count(), 0)
})

test('empty schedule can change week on a narrow screen', async (t) => {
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
  // The controls stay visible, so only these three show that the week has really changed.
  await page.waitForURL('**?from=2027-06-14')
  await calendar.waitFor({ state: 'detached' })
  await page.getByText('Nema preuzimanja ni povrata').waitFor()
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
  for (const width of [320, 375, 412, 430, 460]) {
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
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    })
  }
})

test('a missing, invalid or midweek date in the URL becomes the Monday of a week', async (t) => {
  // The fixed clock is Tuesday, 15 June 2027.
  for (const [query, monday] of [
    ['', '2027-06-14'],
    ['?from=2027-02-30', '2027-06-14'],
    ['?from=0000-01-01', '2027-06-14'],
    ['?from=9999-12-31', '2027-06-14'],
    ['?from=2027-06-07&from=2027-06-14', '2027-06-07'],
    ['?from=2027-01-03', '2026-12-28'],
    ['?from=abc', '2027-06-14'],
    ['?from=2027-06-10', '2027-06-07'],
  ]) {
    await t.test(query || 'no date', async (subtest) => {
      const { page } = await setup(subtest, { events: [] })
      await page.goto(schedulePath + query)
      await page.waitForURL(`**${schedulePath}?from=${monday}`)
      await page.getByText('Nema preuzimanja ni povrata').waitFor()
    })
  }
})

test('week controls stop at the first and last complete weeks supported by the API', async (t) => {
  const { page, calls } = await setup(t)
  const lastWeek = () =>
    Object.fromEntries(calls.findLast((call) => call.path === '/api/company/schedule/').search)
  await page.goto(`${schedulePath}?from=0001-01-01`)
  await page.getByText('Nema preuzimanja ni povrata').waitFor()
  assert(await page.getByRole('button', { name: 'Prethodni tjedan' }).isDisabled())
  assert.deepEqual(lastWeek(), { from: '0001-01-01', to: '0001-01-07' })
  await page.goto(`${schedulePath}?from=9999-12-26`)
  await page.getByText('Nema preuzimanja ni povrata').waitFor()
  assert(await page.getByRole('button', { name: 'Sljedeći tjedan' }).isDisabled())
  assert.deepEqual(lastWeek(), { from: '9999-12-20', to: '9999-12-26' })
})

test('choosing another day of the same week does not add a duplicate history entry', async (t) => {
  const { page } = await setup(t, { events: [] })
  await page.goto(`${schedulePath}?from=2027-06-07`)
  await page.getByRole('button', { name: 'Sljedeći tjedan' }).click()
  await page.waitForURL('**?from=2027-06-14')
  await page.getByRole('button', { name: 'Promijeni razdoblje' }).click()
  await page.getByRole('button', { name: '16 lipnja 2027', exact: true }).click()
  await page.getByRole('group', { name: 'Odaberi datum u tjednu' }).waitFor({ state: 'detached' })
  await page.goBack()
  await page.waitForURL('**?from=2027-06-07')
})

test('changing the week keeps the heading, controls and focus while it loads', async (t) => {
  const app = await setup(t, { events: [events[0]] })
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)
  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()
  const release = app.holdSchedule()
  const next = page.getByRole('button', { name: 'Sljedeći tjedan' })
  await next.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('status').getByText('Učitavanje podataka…').waitFor()
  await page.getByRole('heading', { name: 'Raspored preuzimanja i povrata' }).waitFor()
  await page.getByText('7. lip 2027. – 13. lip 2027.').waitFor()
  assert(await next.evaluate((element) => element === document.activeElement))
  // Events of the previous week must not appear under the new period.
  assert.equal(await page.getByText('Adria 38').count(), 0)
  release()
  await page.getByText('Nema preuzimanja ni povrata').waitFor()
  assert(await next.evaluate((element) => element === document.activeElement))
})

test('without a connection the week controls stay and lead back to a loaded week', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)
  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()
  await page.context().setOffline(true)
  await page.getByRole('button', { name: 'Sljedeći tjedan' }).click()
  await page.getByText(/Učitavanje će se nastaviti kad se veza obnovi/).waitFor()
  await page.getByRole('button', { name: 'Prethodni tjedan' }).click()
  await page.getByText(/Prikazani su prethodni rezultati/).waitFor()
  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()
  await page.context().setOffline(false)
  await page.getByText(/Nema internetske veze/).waitFor({ state: 'detached' })
})

test('denied access stays hidden when a later refresh fails', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)
  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()
  app.setScheduleStatus(403)
  await app.refresh()
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  app.setScheduleStatus(500)
  await app.refresh()
  await page.waitForTimeout(100)
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Sljedeći tjedan' }).count(), 0)
})

test('access denied on the schedule also removes the opened reservation details', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)
  await page.getByRole('link', { name: 'Otvori rezervaciju #241' }).first().click()
  await page.getByText('ana@example.com').waitFor()
  app.setScheduleStatus(403)
  await page.getByRole('link', { name: 'Povratak na raspored' }).click()
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  app.setDetailStatus(500)
  await page.goBack()
  await page.getByText('Podatke nije moguće učitati. Pokušajte ponovno kasnije.').waitFor()
  assert.equal(await page.getByText('ana@example.com').count(), 0)
  assert.equal(await page.getByText('Ana Kovač').count(), 0)
})

test('access denied on reservation details also removes the loaded schedule', async (t) => {
  const app = await setup(t)
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-05-31`)
  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()
  app.setDetailStatus(403)
  await page.getByRole('link', { name: 'Otvori rezervaciju #241' }).first().click()
  await page.getByText('Traženi podaci nisu dostupni.').waitFor()
  app.setScheduleStatus(500)
  await page.getByRole('link', { name: 'Povratak na raspored' }).click()
  await page.getByText('Podatke nije moguće učitati. Pokušajte ponovno kasnije.').waitFor()
  assert.equal(await page.getByText('Ana Kovač').count(), 0)
  assert.equal(await page.getByText('Adria 38').count(), 0)
})

test('a late 403 on a return hides the active schedule even if its refresh fails', async (t) => {
  const app = await setup(t)
  const { page } = app
  const pending = Promise.withResolvers()
  const returnPath = '**/api/company/reservations/241/return/'
  await page.route(returnPath, async (route) => {
    await pending.promise
    await route.fulfill({ status: 403, json: { detail: 'Zabranjeno.' } })
  })
  await page.goto(`${schedulePath}?from=2027-06-07`)
  await page.getByRole('link', { name: 'Otvori rezervaciju #241' }).click()
  const submitted = page.waitForRequest(returnPath)
  await page.getByRole('button', { name: 'Evidentiraj povrat' }).click()
  await submitted
  const loaded = page.waitForResponse('**/api/company/schedule/**')
  await page.getByRole('link', { name: 'Povratak na raspored' }).click()
  await loaded
  await page.getByRole('table').getByText('Ana Kovač').waitFor()
  app.setScheduleStatus(500)
  const refresh = page.waitForResponse('**/api/company/schedule/**')
  pending.resolve()
  await refresh
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  assert.equal(await page.getByText('Ana Kovač').count(), 0)
  assert.equal(await page.getByText('Adria 38').count(), 0)
})

test('the period calendar works with a keyboard and follows the selected week', async (t) => {
  const app = await setup(t, { width: 320, events: [] })
  const { page } = app
  await page.goto(`${schedulePath}?from=2027-06-28`)
  const trigger = page.getByRole('button', { name: 'Promijeni razdoblje' })
  const calendar = page.getByRole('group', { name: 'Odaberi datum u tjednu' })
  const day = (name) => calendar.getByRole('button', { name, exact: true })
  await trigger.focus()
  await page.keyboard.press('Enter')
  await day('28 lipnja 2027').and(page.locator(':focus')).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  await page.keyboard.press('Escape')
  await calendar.waitFor({ state: 'detached' })
  await trigger.and(page.locator(':focus')).waitFor()

  await page.getByRole('button', { name: 'Sljedeći tjedan' }).click()
  await page.getByText('5. srp 2027. – 11. srp 2027.').waitFor()
  await trigger.click()
  await day('5 srpnja 2027').and(page.locator(':focus')).waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.waitForURL('**?from=2027-07-12')
  await calendar.waitFor({ state: 'detached' })
  await page.getByText('Nema preuzimanja ni povrata').waitFor()
  assert(await page.evaluate(() => document.activeElement !== document.body))
})

test('long names fit beside the side menu at every breakpoint', async (t) => {
  const name = 'Š'.repeat(100)
  const { page } = await setup(t, {
    events: [
      scheduleEvent('2027-06-05', 'pickup', {
        vessel: { id: 427, name, home_port: { id: 6, name } },
        customer: { first_name: name, last_name: name, email: 'ana@example.com' },
      }),
    ],
  })
  await page.goto(`${schedulePath}?from=2027-05-31`)
  await page.getByRole('heading', { name: 'Subota, 5. lipnja' }).waitFor()
  for (const width of [320, 375, 767, 768, 991, 992, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page
      .getByRole('link', { name: 'Otvori rezervaciju #241' })
      .filter({ visible: true })
      .waitFor()
    assert.equal(await page.getByRole('table').count(), width < 992 ? 0 : 1, String(width))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width)
  }
})
