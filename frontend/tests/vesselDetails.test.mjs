// Run from frontend with npm test after npx playwright install --only-shell chromium.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { build } from 'vite'
import { formatDate } from '../src/utils/format.ts'

const origin = 'http://localhost:5173'
const detail = '/plovila/5'
const searchDetail = detail + '?from=search'
const dates = '?start_date=2027-06-12&end_date=2027-06-13'
const service = { id: 1, name: 'Završno čišćenje', price: '35.00' }
const list = (results) => ({ results, count: 41, next: null, previous: null })
const vessel = (id) => ({
  id,
  name: 'Plovilo ' + id,
  category: { name: 'Jedrilica' },
  home_port: { name: 'Split' },
  company: { id, name: 'Tvrtka ' + id, email: id + '@example.com', phone: '12345' },
  length_m: '12.50',
  daily_price: '150.00',
  year_built: 2020,
  cabins: 1,
  max_people: 4,
  photos: [],
  thumbnail: null,
  description: 'Opis',
  equipment: 'GPS',
})

let browser
const assets = new Map()
before(async () => {
  // Replace only the pending reservation endpoints in the test build. Keep the
  // real API client, query keys, routing and mounted application throughout.
  const bundle = await build({
    logLevel: 'silent',
    // Include React's development checks for duplicate sibling keys.
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    build: { write: false },
    plugins: [
      {
        name: 'reservation-test-api',
        enforce: 'pre',
        load(id) {
          if (!id.replaceAll('\\', '/').endsWith('/src/api/mocks/reservations.ts')) return
          return `import {apiGet} from '../client'
        export const reservationMock = {
          getBusyPeriods: (id, signal) => apiGet('/api/vessels/'+id+'/busy-periods/',signal),
          getVesselServices: (id, signal) => apiGet('/api/vessels/'+id+'/services/',signal),
          getQuote: (params, signal) => apiGet('/api/reservation-quotes/?'+new URLSearchParams(params),signal),
        }`
        },
      },
    ],
  })
  for (const file of bundle.output) assets.set('/' + file.fileName, file.code ?? file.source)
  browser = await chromium.launch()
})
after(async () => browser?.close())

async function setup(t, overrides = {}) {
  const page = await browser.newPage({ baseURL: origin })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (/same key/.test(message.text())) errors.push(message.text())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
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
    const send = (json, status = 200) => route.fulfill({ status, json })
    if (overrides[path]) return overrides[path](send, url.searchParams)
    switch (path) {
      case '/api/auth/me/':
        return send({}, 401)
      case '/api/vessels/':
        return send(list([vessel(5), vessel(6)]))
      case '/api/companies/':
        return send(list([]))
      case '/api/vessels/5/':
        return send(vessel(5))
      case '/api/vessels/6/':
        return send(vessel(6))
      case '/api/companies/5/':
        return send({ ...vessel(5).company, address: 'Split' })
      case '/api/vessels/5/services/':
        return send([service])
      case '/api/reservation-quotes/': {
        const selected = url.searchParams.get('services')
        return send({
          available: true,
          days: 1,
          daily_price: '150.00',
          services_total: selected ? '35.00' : '0.00',
          total: selected ? '185.00' : '150.00',
        })
      }
      default:
        return send([])
    }
  })
  return page
}

const button = (page, name) => page.getByRole('button', { name })
const action = (page) => button(page, 'Pošalji zahtjev')
const back = (page) => page.getByRole('link', { name: /Natrag na rezultate/ })
const day = (page, n) =>
  button(page, new RegExp('^' + formatDate('2027-06-' + String(n).padStart(2, '0')) + ' ·'))
const total = (page) => page.getByText('Procjena ukupno').waitFor()
const refresh = (page) => page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))

test('history traversal never mixes two vessels with no search dates', async (t) => {
  const p = await setup(t)
  await p.goto('/')
  await p.getByRole('link', { name: /Plovilo 5/ }).click()
  await p.getByText('5@example.com').waitFor()
  await back(p).click()
  await p.getByRole('link', { name: /Plovilo 6/ }).click()
  await p.getByText('6@example.com').waitFor()
  await p.evaluate(() => history.go(-2))
  await p.waitForURL(origin + searchDetail)
  await p.getByText('5@example.com').waitFor()
  assert.equal(await p.getByText('Karakteristike').count(), 1)
  assert.equal(await p.getByText('6@example.com').count(), 0)
})

test('links preserve the search in a fresh document and cannot redirect elsewhere', async (t) => {
  const p = await setup(t)
  const filters = '?ordering=-daily_price&page=2'
  await p.goto('/' + filters)
  const href = await p.getByRole('link', { name: /Plovilo 5/ }).getAttribute('href')
  await p.goto(href)
  assert.equal(await back(p).getAttribute('href'), '/' + filters)
  await p.goto(detail + '?from=search&next=https://example.com')
  assert.equal(await back(p).getAttribute('href'), '/')
  await p.goto(detail)
  assert.equal(await p.getByRole('link', { name: /Na pretragu/ }).getAttribute('href'), '/')
  await p.getByText('Fotografija nije dostupna').waitFor()
  assert.equal(await p.getByText('Procjena cijene').count(), 0)
  await p.goto('/' + dates + '&page=2')
  await p.getByRole('link', { name: /Plovilo 5/ }).click()
  await total(p)
  assert.equal(await back(p).getAttribute('href'), '/' + dates + '&page=2')
})

test('company links restore the fleet page even in a fresh document', async (t) => {
  const p = await setup(t)
  const company = '/tvrtke/5?page=2'
  await p.goto(company)
  const href = await p.getByRole('link', { name: 'Plovilo 5' }).getAttribute('href')
  await p.goto(href)
  await p.getByRole('link', { name: /Natrag na tvrtku/ }).click()
  await p.waitForURL(origin + company)
  await p.getByRole('heading', { name: 'Plovila tvrtke' }).waitFor()
})

test('gallery uses sort order, thumbnails and wraparound navigation', async (t) => {
  const image = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'
  const photos = [2, 1].map((id) => ({
    id,
    sort_order: id,
    image: image + '#' + id,
    thumbnail: null,
  }))
  const p = await setup(t, { '/api/vessels/5/': (send) => send({ ...vessel(5), photos }) })
  await p.goto(detail)
  const photo = p.getByAltText('Fotografija plovila Plovilo 5')
  assert.equal(await photo.getAttribute('src'), photos[1].image)
  await button(p, 'Prethodna fotografija').click()
  await p.getByText('Fotografija 2 / 2').waitFor()
  assert.equal(await photo.getAttribute('src'), photos[0].image)
  await button(p, 'Prikaži fotografiju 1').click()
  await p.getByText('Fotografija 1 / 2').waitFor()
})

test('broken thumbnails fall back to the full photo and then the sailboat', async (t) => {
  const image = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'
  const broken = 'data:image/png,invalid'
  const photos = [
    { id: 1, sort_order: 1, image, thumbnail: broken },
    { id: 2, sort_order: 2, image: broken + '2', thumbnail: broken },
  ]
  const p = await setup(t, { '/api/vessels/5/': (send) => send({ ...vessel(5), photos }) })
  await p.goto(detail)
  await button(p, 'Prikaži fotografiju 1').locator('img[src^="data:image/svg"]').waitFor()
  const second = button(p, 'Prikaži fotografiju 2')
  await second.locator('svg[aria-hidden="true"]').waitFor()
  await second.click()
  await p.getByText('Fotografija nije dostupna').waitFor()
  assert.equal(await second.getAttribute('aria-pressed'), 'true')
})

test('services and quote errors have independent retries and leave the calendar mounted', async (t) => {
  let failServices = true
  let failQuote = false
  const p = await setup(t, {
    '/api/vessels/5/services/': (send) => (failServices ? send({}, 500) : send([service])),
    '/api/reservation-quotes/': (send) =>
      failQuote
        ? send({}, 500)
        : send({
            available: true,
            days: 1,
            daily_price: '150.00',
            services_total: '0.00',
            total: '150.00',
          }),
  })
  await p.goto(detail + dates)
  await total(p)
  failServices = false
  await button(p, 'Pokušaj ponovno').click()
  await p.getByRole('checkbox').waitFor()
  failQuote = true
  await day(p, 17).click()
  await day(p, 18).click()
  await button(p, 'Pokušaj ponovno').waitFor()
  assert(await action(p).isDisabled())
  assert(await p.getByRole('checkbox').isVisible())
  assert(await day(p, 17).isVisible())
  failQuote = false
  await button(p, 'Pokušaj ponovno').click()
  await total(p)
})

test('a transient refetch failure preserves choices, but a 404 hides stale details', async (t) => {
  let status = 200
  const p = await setup(t, {
    '/api/vessels/5/': (send) => send(status === 200 ? vessel(5) : {}, status),
  })
  await p.goto(detail)
  await day(p, 12).click()
  await day(p, 13).click()
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  status = 500
  await refresh(p)
  const retry = button(p, 'Pokušaj ponovno')
  await retry.waitFor()
  assert((await retry.boundingBox()).height >= 44)
  assert(await p.getByRole('checkbox').isChecked())
  status = 200
  await retry.click()
  await retry.waitFor({ state: 'hidden' })
  assert(await p.getByRole('checkbox').isChecked())
  assert((await button(p, /Datum povrata/).innerText()).includes(formatDate('2027-06-13')))
  status = 404
  await refresh(p)
  await p.getByText('Traženi podaci nisu dostupni.').waitFor()
  assert.equal(await action(p).count(), 0)
})

test('quote is authoritative when the service price changes', async (t) => {
  let price = '35.00'
  const p = await setup(t, {
    '/api/vessels/5/services/': (send) => send([{ ...service, price }]),
    '/api/reservation-quotes/': (send, params) => {
      const selected = params.get('services')
      if (selected) price = '45.00'
      return send({
        available: true,
        days: 1,
        daily_price: '150.00',
        services_total: selected ? '45.00' : '0.00',
        total: selected ? '195.00' : '150.00',
      })
    },
  })
  await p.goto(detail + dates)
  await total(p)
  await p.getByText(/35,00/).waitFor()
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/195,00/).waitFor()
  assert.equal(await p.getByText(/35,00/).count(), 0)
  await p.getByText(/45,00/).nth(1).waitFor()
})

test('out-of-window dates remain visible and require an available quote', async (t) => {
  const ranges = []
  const p = await setup(t, {
    '/api/reservation-quotes/': (send, params) => {
      ranges.push([params.get('start_date'), params.get('end_date')])
      return send({
        available: params.get('start_date') === '2029-01-04',
        days: 1,
        daily_price: '150.00',
        services_total: '0.00',
        total: '150.00',
      })
    },
  })
  for (const start of ['2028-06-03', '2029-01-02']) {
    const end = '2029-01-05'
    await p.goto(detail + '?start_date=' + start + '&end_date=' + end)
    await p.getByText(/Termin nije dostupan/).waitFor()
    assert.deepEqual(ranges.at(-1), [start, end])
    assert((await button(p, /Datum preuzimanja/).innerText()).includes(formatDate(start)))
    assert((await button(p, /Datum povrata/).innerText()).includes(formatDate(end)))
    assert(await action(p).isDisabled())
  }
  assert(await button(p, /Datum povrata/).isDisabled())
  await p.goto(detail + '?start_date=2029-01-04&end_date=2029-01-05')
  await total(p)
  assert(await action(p).isEnabled())
  await day(p, 12).click()
  assert(await button(p, /Datum povrata/).isEnabled())
})

test('busy-period failure preserves dates and blocks quotes until a successful retry', async (t) => {
  let fail = true
  const p = await setup(t, {
    '/api/vessels/5/busy-periods/': (send) => (fail ? send({}, 500) : send([])),
  })
  const quotes = []
  p.on('request', (request) => {
    if (request.url().includes('/api/reservation-quotes/')) quotes.push(request.url())
  })
  await p.goto(detail + dates)
  const retry = button(p, 'Pokušaj ponovno')
  await retry.waitFor()
  assert((await p.getByText(/Odabrani termin:/).innerText()).includes(formatDate('2027-06-12')))
  assert.equal(await p.getByText('Procjena cijene').count(), 0)
  assert.equal(quotes.length, 0)
  assert(await action(p).isDisabled())
  fail = false
  await retry.click()
  await total(p)
  assert(await action(p).isEnabled())
  fail = true
  await refresh(p)
  await retry.waitFor()
  assert.equal(await p.getByText('Procjena cijene').count(), 0)
  assert.equal(await p.getByText(/Termin (nije |je )dostupan/).count(), 0)
  assert(await action(p).isDisabled())
})

test('invalid service errors appear by the choices and refresh the catalogue', async (t) => {
  let active = true
  const message = 'Usluga više nije dostupna.'
  const p = await setup(t, {
    '/api/vessels/5/services/': (send) => send(active ? [service] : []),
    '/api/reservation-quotes/': (send, params) =>
      params.get('services')
        ? send(
            { code: 'invalid', detail: 'Provjerite unos.', errors: { services: [message] } },
            400,
          )
        : send({
            available: true,
            days: 1,
            daily_price: '150.00',
            services_total: '0.00',
            total: '150.00',
          }),
  })
  await p.goto(detail + dates)
  await total(p)
  await p.getByText(service.name, { exact: true }).waitFor()
  active = false
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(message).waitFor()
  await p.getByText('Nema dodatnih usluga.').waitFor()
  await total(p)
  assert(await p.getByText(message).isVisible())
  assert.equal(await button(p, 'Pokušaj ponovno').count(), 0)
})

for (const width of [320, 375, 1280]) {
  test('picker recovery, keyboard order, turnover and layout at ' + width + 'px', async (t) => {
    const p = await setup(t, {
      '/api/vessels/5/busy-periods/': (send) =>
        send([
          { start_date: '2027-06-04', end_date: '2027-06-12' },
          { start_date: '2027-06-13', end_date: '2027-06-16' },
        ]),
    })
    await p.setViewportSize({ width, height: 800 })
    await p.goto(detail + '?start_date=2027-06-05&end_date=2027-06-08')
    const pickup = button(p, /Datum preuzimanja/)
    const dropoff = button(p, /Datum povrata/)
    const alert = p.getByText(/Termin nije dostupan/)
    await alert.waitFor()
    assert(await dropoff.isDisabled())
    assert(await day(p, 5).isDisabled())
    assert((await alert.boundingBox()).y > (await dropoff.boundingBox()).y)
    await day(p, 12).click()
    assert(await dropoff.isEnabled())
    assert(await day(p, 13).isEnabled())
    assert.match(await day(p, 13).getAttribute('aria-label'), /Samo povrat$/)
    assert(await day(p, 16).isDisabled())
    assert.match(await day(p, 16).getAttribute('aria-label'), /Nedostupno$/)
    await day(p, 13).click()
    await total(p)
    await p.getByText(service.name, { exact: true }).click()
    await p.getByText(/185,00/).waitFor()
    const next = button(p, 'Sljedeći mjesec')
    const first = width === 320 ? pickup : next
    const second = width === 320 ? dropoff : day(p, 12)
    await first.focus()
    await p.keyboard.press('Tab')
    assert(await second.evaluate((el) => document.activeElement === el))
    assert((await first.boundingBox()).y <= (await second.boundingBox()).y)
    assert.equal((await pickup.boundingBox()).y < (await next.boundingBox()).y, width === 320)
    const box = await day(p, 12).boundingBox()
    assert(box.height >= 44 && box.width >= 44)
    assert.equal(box.width > width / 2, width === 320)
    assert((await action(p).boundingBox()).height >= 44)
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert(
      await p
        .getByText(/150,00|35,00|185,00/)
        .evaluateAll((nodes) => nodes.every((el) => el.getClientRects().length === 1)),
    )
  })
}

test('vessel cards show a keyboard focus outline', async (t) => {
  const p = await setup(t)
  await p.goto('/')
  const card = p.getByRole('link', { name: /Plovilo 5/ })
  await card.waitFor()
  await p.getByRole('button', { name: 'Pretraži' }).focus()
  await p.keyboard.press('Tab')
  const outline = await card.evaluate((el) => {
    const style = getComputedStyle(el)
    return {
      active: document.activeElement === el,
      width: style.outlineWidth,
      style: style.outlineStyle,
    }
  })
  assert.equal(outline.active, true)
  assert.notEqual(outline.style, 'none')
  assert.notEqual(outline.width, '0px')
})

test('a later free date is blocked for return but remains available for a new pickup', async (t) => {
  const p = await setup(t, {
    '/api/vessels/5/busy-periods/': (send) =>
      send([{ start_date: '2027-06-15', end_date: '2027-06-18' }]),
  })
  await p.goto(detail)
  await day(p, 12).click()
  assert(await day(p, 20).isDisabled())
  assert.match(await day(p, 20).getAttribute('aria-label'), /Nedostupno$/)
  const pickup = button(p, formatDate('2027-06-12') + ' · Preuzimanje')
  assert.equal(await pickup.getAttribute('aria-pressed'), 'true')
  await button(p, /Datum preuzimanja/).click()
  await day(p, 20).click()
  await day(p, 21).click()
  await total(p)
  assert(await action(p).isEnabled())
})

test('background service removal warns the user and updates the quote', async (t) => {
  let active = true
  const p = await setup(t, {
    '/api/vessels/5/services/': (send) => send(active ? [service] : []),
  })
  await p.goto(detail + dates)
  await total(p)
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  active = false
  await refresh(p)
  await p.getByText('Odabrana dodatna usluga više nije dostupna.').waitFor()
  await p.getByText('Nema dodatnih usluga.').waitFor()
  await p
    .getByText(/150,00/)
    .nth(1)
    .waitFor()
})

test('multi-field 400 errors keep date messages visible alongside service errors', async (t) => {
  const p = await setup(t, {
    '/api/reservation-quotes/': (send) =>
      send(
        {
          code: 'invalid',
          detail: 'Provjerite unos.',
          errors: {
            start_date: ['Datum početka nije valjan.'],
            services: ['Odabrana usluga nije valjana.'],
          },
        },
        400,
      ),
  })
  await p.goto(detail + dates)
  await p.getByText('Datum početka nije valjan.').waitFor()
  await p.getByText('Odabrana usluga nije valjana.').waitFor()
})

test('booking handoff saves and restores draft on back, and navigates when storage fails for a user', async (t) => {
  const p = await setup(t)
  await p.goto(detail)
  await day(p, 12).click()
  await day(p, 13).click()
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  await action(p).click()
  await p.waitForURL(origin + '/prijava')
  const saved = await p.evaluate(() => sessionStorage.getItem('chartit:reservation:5'))
  assert.deepEqual(JSON.parse(saved), {
    start_date: '2027-06-12',
    end_date: '2027-06-13',
    services: [1],
  })
  await p.goBack()
  await p.waitForURL(origin + detail)
  await p.getByText(/185,00/).waitFor()
  assert(await p.getByRole('checkbox').isChecked())
  assert((await button(p, /Datum preuzimanja/).innerText()).includes(formatDate('2027-06-12')))
  assert((await button(p, /Datum povrata/).innerText()).includes(formatDate('2027-06-13')))
  assert.deepEqual(
    JSON.parse(await p.evaluate(() => sessionStorage.getItem('chartit:reservation:5'))),
    {
      start_date: '2027-06-12',
      end_date: '2027-06-13',
      services: [1],
    },
  )
  await p.goForward()
  await p.waitForURL(origin + '/prijava')
  assert.deepEqual(
    JSON.parse(await p.evaluate(() => sessionStorage.getItem('chartit:reservation:5'))),
    {
      start_date: '2027-06-12',
      end_date: '2027-06-13',
      services: [1],
    },
  )

  const authed = await setup(t, {
    '/api/auth/me/': (send) =>
      send({
        id: 1,
        first_name: 'Test',
        last_name: 'Korisnik',
        email: 'test@example.com',
        role: 'KORISNIK',
      }),
  })
  await authed.goto(detail + dates)
  await total(authed)
  await authed.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error('blocked')
    }
  })
  await action(authed).click()
  await authed.waitForURL(origin + detail + '/rezervacija')
})

test('vessel cards separate company and vessel links without nesting', async (t) => {
  const p = await setup(t)
  await p.goto('/')
  const companyLink = p.getByRole('link', { name: /Tvrtka 5/ })
  await companyLink.waitFor()
  assert.equal(await p.locator('a a').count(), 0)
  await companyLink.click()
  await p.waitForURL(origin + '/tvrtke/5')
  await p.goto('/')
  const price = p.getByText(/150,00/).first()
  await price.scrollIntoViewIfNeeded()
  const box = await price.boundingBox()
  await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await p.waitForURL(origin + searchDetail)
})

test('abandoned draft does not override a fresh search, while Back restores edited dates', async (t) => {
  const p = await setup(t)
  await p.goto(detail + dates)
  await total(p)
  await day(p, 14).click()
  await day(p, 15).click()
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  await action(p).click()
  await p.waitForURL(origin + '/prijava')
  await p.goBack()
  await p.waitForURL(origin + detail + dates)
  await p.getByText(/185,00/).waitFor()
  assert(await p.getByRole('checkbox').isChecked())
  assert((await button(p, /Datum preuzimanja/).innerText()).includes(formatDate('2027-06-14')))
  assert((await button(p, /Datum povrata/).innerText()).includes(formatDate('2027-06-15')))

  await p.goto('/?start_date=2027-06-20&end_date=2027-06-21')
  await p.getByRole('link', { name: /Plovilo 5/ }).click()
  await total(p)
  assert((await button(p, /Datum preuzimanja/).innerText()).includes(formatDate('2027-06-20')))
  assert((await button(p, /Datum povrata/).innerText()).includes(formatDate('2027-06-21')))
  assert.equal(await p.getByRole('checkbox').isChecked(), false)
})

test('jumping between identical detail URLs restores the draft for that history entry', async (t) => {
  const p = await setup(t)
  await p.goto(searchDetail)
  await day(p, 14).click()
  await day(p, 15).click()
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  await action(p).click()
  await p.waitForURL(origin + '/prijava')
  await p.getByRole('link', { name: 'ChartIt' }).click()
  await p.getByRole('link', { name: /Plovilo 5/ }).click()
  await day(p, 20).click()
  await day(p, 21).click()
  await total(p)

  // Skip the intervening login and search pages without unmounting the route.
  await p.evaluate(() => history.go(-3))
  await p.getByText(/185,00/).waitFor()
  assert(await p.getByRole('checkbox').isChecked())
  assert((await button(p, /Datum preuzimanja/).innerText()).includes(formatDate('2027-06-14')))
})

test('a stale empty catalogue cannot erase a restored service before retry', async (t) => {
  let catalogue = [service]
  const p = await setup(t, {
    '/api/vessels/5/services/': (send) => (catalogue ? send(catalogue) : send({}, 500)),
  })
  await p.goto(detail + dates)
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  await action(p).click()
  await p.waitForURL(origin + '/prijava')

  catalogue = []
  await p.getByRole('link', { name: 'ChartIt' }).click()
  await p.getByRole('link', { name: /Plovilo 5/ }).click()
  await p.getByText('Nema dodatnih usluga.').waitFor()
  catalogue = null
  await p.evaluate(() => history.go(-3))
  await p.waitForURL(origin + detail + dates)
  const retry = button(p, 'Pokušaj ponovno')
  await retry.waitFor()
  assert(await action(p).isDisabled())
  assert.equal(await p.getByText('Nema dodatnih usluga.').count(), 0)
  catalogue = [service]
  await retry.click()
  await p.getByText(/185,00/).waitFor()
  assert(await p.getByRole('checkbox').isChecked())
  assert(await action(p).isEnabled())
})

test('failed service lookup protects saved services on Back until retried or cleared', async (t) => {
  let failServices = false
  const p = await setup(t, {
    '/api/vessels/5/services/': (send) => (failServices ? send({}, 500) : send([service])),
  })
  await p.goto(detail)
  await day(p, 12).click()
  await day(p, 13).click()
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  await action(p).click()
  await p.waitForURL(origin + '/prijava')

  failServices = true
  await p.reload()
  await p.waitForURL(origin + '/prijava')
  await p.goBack()
  await p.waitForURL(origin + detail)
  await button(p, 'Pokušaj ponovno').waitFor()
  assert.equal(await p.getByText('Procjena ukupno').count(), 0)
  assert(await action(p).isDisabled())
  assert.deepEqual(
    JSON.parse(await p.evaluate(() => sessionStorage.getItem('chartit:reservation:5'))),
    {
      start_date: '2027-06-12',
      end_date: '2027-06-13',
      services: [1],
    },
  )

  failServices = false
  await button(p, 'Pokušaj ponovno').click()
  await p.getByText(/185,00/).waitFor()
  assert(await p.getByRole('checkbox').isChecked())
  assert(await action(p).isEnabled())
  await action(p).click()
  await p.waitForURL(origin + '/prijava')
  assert.deepEqual(
    JSON.parse(await p.evaluate(() => sessionStorage.getItem('chartit:reservation:5'))),
    {
      start_date: '2027-06-12',
      end_date: '2027-06-13',
      services: [1],
    },
  )

  failServices = true
  await p.reload()
  await p.waitForURL(origin + '/prijava')
  await p.goBack()
  await p.waitForURL(origin + detail)
  await button(p, 'Nastavi bez dodatnih usluga').click()
  await p
    .getByText(/150,00/)
    .nth(1)
    .waitFor()
  assert(await action(p).isEnabled())
})

test('reopening cached vessel details scrolls to top on mobile', async (t) => {
  const p = await setup(t)
  await p.setViewportSize({ width: 375, height: 667 })
  await p.goto('/')
  const card = p.getByRole('link', { name: /Plovilo 5/ })
  await card.scrollIntoViewIfNeeded()
  await card.click()
  await p.waitForURL(origin + searchDetail)
  const heading = p.getByRole('heading', { level: 1, name: 'Plovilo 5' })
  await heading.waitFor()
  assert.equal(await p.evaluate(() => window.scrollY), 0)
  const firstBox = await heading.boundingBox()
  assert(firstBox.y >= 0 && firstBox.y < 300)

  await back(p).click()
  await p.waitForURL(origin + '/')
  await card.scrollIntoViewIfNeeded()
  assert((await p.evaluate(() => window.scrollY)) > 0)
  await card.click()
  await p.waitForURL(origin + searchDetail)
  await heading.waitFor()
  assert.equal(await p.evaluate(() => window.scrollY), 0)
  const secondBox = await heading.boundingBox()
  assert(secondBox.y >= 0 && secondBox.y < 300)
})
