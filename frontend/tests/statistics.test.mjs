import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { button, setup } from './vesselBrowser.mjs'

const path = '/tvrtka/statistika'
const statisticsApi = '/api/company/statistics/'
const exportApi = statisticsApi + 'export/'
const report = {
  active_vessels: 5,
  period_days: 30,
  occupied_days: 54,
  occupancy_percent: 36,
  reservation_count: 7,
  revenue: '1420.75',
  services: [
    { name: 'Završno čišćenje', count: 4 },
    { name: 'Skiper', count: 3 },
    { name: 'Skiper', count: 1 },
  ],
  categories: [{ name: 'Jedrilica', count: 7 }],
}
const csvBody = [
  '\uFEFFPokazatelj;Vrijednost',
  'Zauzetost plovila (%);36',
  'Početci najma;7',
  'Ugovorena vrijednost (EUR);1420,75',
  '',
  'Usluga;Broj odabira',
  'Završno čišćenje;4',
  'Skiper;3',
  'Skiper;1',
  '',
  'Kategorija;Broj rezervacija',
  'Jedrilica;7',
  '',
].join('\r\n')

const session = (role = 'VLASNIK') => ({
  '/api/auth/me/': (send) =>
    send({ id: 1, first_name: 'Ana', last_name: 'Marić', email: 'ana@example.com', role }),
  [statisticsApi]: (send, params) => {
    const from = params.get('from')
    const to = params.get('to')
    if (to < '2027-06-01') {
      return send({
        from,
        to,
        active_vessels: 0,
        period_days: 30,
        occupied_days: 0,
        occupancy_percent: 0,
        reservation_count: 0,
        revenue: '0.00',
        services: [],
        categories: [],
      })
    }
    return send({ from, to, ...report })
  },
  [exportApi]: (_, params, route) =>
    route.fulfill({ contentType: 'text/csv; charset=utf-8', body: Buffer.from(csvBody) }),
})

const dateField = (page, name) => page.getByRole('button', { name, exact: true })

async function selectJuneDay(page, label, day, endDay) {
  await dateField(page, label).press('Enter')
  await button(page, new RegExp('^' + day + ' lipnja 2027')).press('Enter')
  if (label === 'Od') {
    await dateField(page, 'Do').and(page.locator('[aria-expanded="true"]')).waitFor()
    if (endDay) await button(page, new RegExp('^' + endDay + ' lipnja 2027')).press('Enter')
    else await page.keyboard.press('Escape')
  }
  await page.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
}

test('occupancy with no starts is explained and exportable even if rounded to zero', async (t) => {
  const page = await setup(t, {
    ...session(),
    [statisticsApi]: (send, params) =>
      send({
        from: params.get('from'),
        to: params.get('to'),
        active_vessels: 50,
        period_days: 7,
        occupied_days: 1,
        reservation_count: 0,
        occupancy_percent: 0,
        revenue: '0.00',
        services: [],
        categories: [],
      }),
  })
  await page.goto(path + '?from=2027-06-07&to=2027-06-13')
  await page.getByText('1 od 350').waitFor()
  await page.getByText(/Nijedan potvrđeni ili završeni najam/).waitFor()
  assert(await button(page, 'Izvezi CSV').isEnabled())
  assert.equal(await page.getByRole('table').count(), 0)
})

test('the current month, URL history and downloaded CSV follow the applied period', async (t) => {
  const page = await setup(t, session())
  await page.goto(path)
  await page.getByText('36 %').waitFor()
  await page
    .getByText('Početci najma', { exact: true })
    .locator('..')
    .getByText('7', { exact: true })
    .first()
    .waitFor()
  await page.getByText('1.420,75 €').waitFor()
  assert.equal(await page.getByText('Skiper', { exact: true }).count(), 2)
  await page
    .getByRole('table', { name: 'Popularnost usluga' })
    .getByText('Završno čišćenje')
    .waitFor()
  await page
    .getByRole('table', { name: 'Najpopularnije kategorije plovila' })
    .getByText('Jedrilica')
    .waitFor()

  await selectJuneDay(page, 'Od', 12, 10)
  const error = page.getByText(/Završni datum mora biti/)
  await error.waitFor()
  const apply = button(page, 'Prikaži razdoblje')
  await apply.press('Enter')
  const end = page.getByLabel('Do', { exact: true })
  await end.and(page.locator(':focus')).waitFor()
  assert.equal(await end.getAttribute('aria-describedby'), await error.getAttribute('id'))
  assert.equal(new URL(page.url()).search, '')

  await selectJuneDay(page, 'Do', 12)
  await error.waitFor({ state: 'hidden' })
  assert(await button(page, 'Izvezi CSV').isDisabled())
  await apply.click()
  await page.waitForURL(path + '?from=2027-06-12&to=2027-06-12')
  const downloading = page.waitForEvent('download')
  await button(page, 'Izvezi CSV').click()
  const file = await downloading
  assert.equal(file.suggestedFilename(), 'statistika-2027-06-12-2027-06-12.csv')
  assert.deepEqual(await readFile(await file.path()), Buffer.from(csvBody))

  await page.reload()
  const start = page.getByLabel('Od', { exact: true })
  assert.equal(await start.innerText(), '12. 6. 2027.')
  await page.goBack()
  await page.waitForURL(path)
  assert.equal(await start.innerText(), '1. 6. 2027.')
})

test('both endpoints use the applied period and failed exports never download an error page', async (t) => {
  const api = session()
  const requests = []
  let failLoad = true
  const page = await setup(t, {
    ...api,
    [statisticsApi]: (send, params, route) => {
      if (failLoad) return send({ detail: 'Greška', code: 'error' }, 500)
      return api[statisticsApi](send, params, route)
    },
    [exportApi]: (send, params, route) => {
      const request = route.request()
      requests.push([request.method(), request.headers().accept, params.toString()])
      if (requests.length === 1) return send({ detail: 'Zabranjeno', code: 'forbidden' }, 403)
      if (requests.length === 2)
        return route.fulfill({ contentType: 'text/html', body: '<html></html>' })
      if (requests.length === 3) return route.fulfill({ contentType: 'text/csv', body: '' })
      return api[exportApi](send, params, route)
    },
  })
  const downloads = []
  page.on('download', (file) => downloads.push(file))
  const query = 'from=2027-06-03&to=2027-06-25'
  const loaded = page.waitForRequest('**' + statisticsApi + '?' + query)
  await page.goto(path + '?' + query)
  const request = await loaded
  assert.equal(request.method(), 'GET')
  assert.equal(request.headers().accept, 'application/json')
  const retry = button(page, 'Pokušaj ponovno')
  await retry.waitFor()
  failLoad = false
  await retry.click()
  await page.getByText('36 %').waitFor()
  const download = button(page, 'Izvezi CSV')
  const error = page.getByText(/Preuzimanje nije uspjelo/)
  for (let i = 1; i <= 3; i++) {
    await download.click()
    await t.waitFor(() => assert.equal(requests.length, i))
    await error.waitFor()
  }
  const done = page.waitForEvent('download')
  await download.click()
  assert.equal((await done).suggestedFilename(), 'statistika-2027-06-03-2027-06-25.csv')
  await error.waitFor({ state: 'hidden' })
  assert.equal(downloads.length, 1)
  assert.deepEqual(requests, Array(4).fill(['GET', 'text/csv', query]))
})

test('applying a new period or leaving statistics cancels a pending export', async (t) => {
  const page = await setup(t, { ...session(), [exportApi]: () => {} })
  await page.goto(path)
  const downloads = []
  page.on('download', (file) => downloads.push(file))
  async function startExport() {
    const pending = page.waitForRequest((req) => new URL(req.url()).pathname === exportApi)
    await button(page, 'Izvezi CSV').click()
    return pending
  }
  const first = await startExport()
  await selectJuneDay(page, 'Od', 10, 20)
  assert.equal(first.failure(), null)
  const cancelled = page.waitForEvent('requestfailed', (req) => req === first)
  await button(page, 'Prikaži razdoblje').click()
  assert.equal((await cancelled).failure().errorText, 'net::ERR_ABORTED')
  await page.waitForURL(path + '?from=2027-06-10&to=2027-06-20')
  const second = await startExport()
  const left = page.waitForEvent('requestfailed', (req) => req === second)
  await page.getByRole('link', { name: 'Pretraga', exact: true }).click()
  assert.equal((await left).failure().errorText, 'net::ERR_ABORTED')
  assert.equal(downloads.length, 0)
})

test('a nonexistent date in a saved link cannot silently export the current month', async (t) => {
  const page = await setup(t, session())
  await page.goto(path + '?from=2027-02-01&to=2027-02-29')
  const apply = button(page, 'Prikaži razdoblje')
  const download = button(page, 'Izvezi CSV')
  const end = page.getByLabel('Do', { exact: true })
  assert.equal(await page.getByLabel('Od', { exact: true }).innerText(), '1. 2. 2027.')
  await page.getByText(/Odaberite završni datum/).waitFor()
  assert(await download.isDisabled())
  assert.equal(await page.getByRole('table').count(), 0)
  await apply.press('Enter')
  await end.and(page.locator(':focus')).waitFor()
  await end.press('Enter')
  await button(page, /^1 veljače 2027/)
    .and(page.locator(':focus'))
    .waitFor()
  await button(page, '28 veljače 2027').click()
  await apply.click()
  await page.waitForURL(path + '?from=2027-02-01&to=2027-02-28')
  await page.getByText('Nema podataka za odabrano razdoblje.').waitFor()
})

test('incomplete links require confirmation before loading or exporting a corrected period', async (t) => {
  const page = await setup(t, session())
  const download = button(page, 'Izvezi CSV')
  await page.goto(path + '?from=&to=')
  await page.getByText(/Odaberite početni datum/).waitFor()
  await page.getByText(/Odaberite završni datum/).waitFor()
  assert(await download.isDisabled())

  await dateField(page, 'Od').press('Enter')
  await button(page, /^5 lipnja 2027/)
    .and(page.locator(':focus'))
    .waitFor()
  await button(page, /^12 lipnja 2027/).press('Enter')
  await button(page, /^12 lipnja 2027/)
    .and(page.locator(':focus'))
    .waitFor()
  assert.equal(await dateField(page, 'Do').getAttribute('aria-expanded'), 'true')

  await page.goto(path + '?to=2027-06-20')
  await page.getByText(/Odaberite početni datum/).waitFor()
  await dateField(page, 'Od').press('Enter')
  await button(page, /^20 lipnja 2027/)
    .and(page.locator(':focus'))
    .waitFor()
  await page.keyboard.press('Escape')
  await selectJuneDay(page, 'Od', 10)
  assert(await download.isDisabled())
  assert.equal(await page.getByRole('table').count(), 0)
  await button(page, 'Prikaži razdoblje').click()
  await page.waitForURL(path + '?from=2027-06-10&to=2027-06-20')
  await page.getByText('36 %').waitFor()
  const downloading = page.waitForEvent('download')
  await download.click()
  assert.equal((await downloading).suggestedFilename(), 'statistika-2027-06-10-2027-06-20.csv')
})

test('changing an empty period opens both calendars in sequence and waits for Apply', async (t) => {
  const page = await setup(t, session())
  await page.goto(path + '?from=2027-01-01&to=2027-01-31')
  await page.getByText('Nema podataka za odabrano razdoblje.').waitFor()
  assert(await button(page, 'Izvezi CSV').isDisabled())
  assert.equal(await page.getByRole('table').count(), 0)
  await button(page, 'Odaberi drugo razdoblje').press('Enter')
  const focused = page.locator(':focus')
  await button(page, /^1 siječnja 2027/)
    .and(focused)
    .waitFor()
  assert.equal(await dateField(page, 'Od').getAttribute('aria-expanded'), 'true')
  await page.keyboard.press('Enter')
  await button(page, /^31 siječnja 2027/)
    .and(focused)
    .waitFor()
  assert.equal(await dateField(page, 'Do').getAttribute('aria-expanded'), 'true')
  await page.keyboard.press('ArrowLeft')
  await button(page, /^30 siječnja 2027/)
    .and(focused)
    .waitFor()
  await page.keyboard.press('Enter')
  await dateField(page, 'Do').and(focused).waitFor()
  await page.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
  assert.equal(new URL(page.url()).searchParams.get('to'), '2027-01-31')
  await button(page, 'Prikaži razdoblje').click()
  await page.waitForURL(path + '?from=2027-01-01&to=2027-01-30')
})

test('only owners can view statistics, for at most 366 days inclusive', async (t) => {
  const staff = await setup(t, session('DJELATNIK'))
  await staff.goto(path)
  await staff.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  const page = await setup(t, session())
  await page.goto(path + '?from=2027-01-01&to=2028-01-02')
  const limit = page.getByText(/najviše 366 dana/)
  await limit.waitFor()
  for (const name of ['Od', 'Do'])
    assert.equal(
      await dateField(page, name).getAttribute('aria-describedby'),
      await limit.getAttribute('id'),
    )
  assert(await button(page, 'Izvezi CSV').isDisabled())
  await page.goto(path + '?from=2027-01-01&to=2028-01-01')
  await page.getByText('36 %').waitFor()
})

test('statistics fit the available width on phones and tablets', async (t) => {
  const page = await setup(t, session())
  await page.setViewportSize({ width: 320, height: 680 })
  await page.goto(path)
  await page.getByText('Jedrilica').waitFor()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const frames = page.getByRole('region').filter({ has: page.getByRole('table') })
  assert.equal(await frames.count(), 2)
  for (const width of [320, 768, 800, 840]) {
    await page.setViewportSize({ width, height: 720 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    for (const frame of await frames.all()) {
      assert(await frame.evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
  }
  await page.setViewportSize({ width: 320, height: 680 })
  await selectJuneDay(page, 'Od', 15)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('A stale report cannot download another company’s CSV', async (t) => {
  const exports = []
  const page = await setup(t, {
    ...session(),
    '/api/auth/me/': (send) =>
      send({
        id: 1,
        company_id: 5,
        role: 'VLASNIK',
        first_name: 'Ana',
        last_name: 'Anić',
        email: 'ana@example.com',
      }),
    [exportApi]: (send, _, route) => {
      exports.push(route.request().headers()['x-chartit-context'])
      return send(
        { code: 'session_changed', detail: 'Prijava je promijenjena.', errors: null },
        409,
      )
    },
  })
  const downloads = []
  page.on('download', (d) => downloads.push(d))
  await page.goto(path)
  await button(page, /Izvezi CSV/).click()
  await page.getByText('Prijavljeni račun ili ovlasti su se promijenili.').waitFor()
  assert.deepEqual(exports, ['1:VLASNIK:5'])
  assert.deepEqual(downloads, [])
})
