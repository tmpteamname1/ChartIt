import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDate } from '../src/utils/format.ts'
import {
  origin,
  detail,
  dates,
  service,
  tiles,
  vessel,
  setup,
  button,
  action,
  day,
} from './vesselBrowser.mjs'

const handedOffOffer = {
  vessel_name: vessel(5).name,
  pickup_port: 1,
  port_name: 'Split',
  daily_price: '150.00',
  services: [{ ...service, description: '' }],
}

const searchDetail = detail + '?from=search'
const portTile = 'https://tile.openstreetmap.org/13/4470/2994.png'
const mapStyles = /\/(?:PortMapView|leaflet)-[^/]+\.css$/
const back = (page) => page.getByRole('link', { name: /Natrag na rezultate/ })
const total = (page) => page.getByText('Ukupno').waitFor()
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
  assert.equal(await p.getByRole('link', { name: /Natrag na pretragu/ }).getAttribute('href'), '/')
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

test('only vessel details load the map and mark the seeded port on a narrow screen', async (t) => {
  const p = await setup(t)
  await p.setViewportSize({ width: 320, height: 640 })
  const requests = []
  p.on('request', (request) => requests.push(request.url()))
  await p.goto('/')
  const card = p.getByRole('link', { name: 'Plovilo 5' })
  await card.waitFor()
  assert(
    !requests.some(
      (url) =>
        url.includes('PortMapView') ||
        mapStyles.test(url) ||
        url.includes('tile.openstreetmap.org'),
    ),
  )
  await card.click()
  const map = p.locator('.leaflet-container')
  await map.locator('.leaflet-tile-loaded').first().waitFor()
  assert(requests.some((url) => url.includes('PortMapView')))
  assert(requests.includes(portTile))
  const label = map.getByText('Split', { exact: true })
  await label.waitFor()
  assert(
    await label.evaluate(
      (el) => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
    ),
    'the short port name should fit on one line',
  )
  const marker = map.getByAltText('Split')
  await marker.evaluate((img) => img.decode())
  const credit = map.getByRole('link', { name: 'OpenStreetMap contributors' })
  assert.equal(await credit.getAttribute('href'), 'https://www.openstreetmap.org/copyright')
  assert.equal(await credit.getAttribute('target'), '_blank')
  const rel = (await credit.getAttribute('rel')) ?? ''
  assert(rel.includes('noopener') && rel.includes('noreferrer'))
  await credit.waitFor()
  assert.equal(await map.getByRole('button').count(), 0)
  assert(await map.evaluate((el) => getComputedStyle(el).touchAction === 'auto'))
  await map.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const before = await p.evaluate(() => scrollY)
  await map.hover()
  await p.mouse.wheel(0, 100)
  await p.waitForFunction((y) => scrollY > y, before)
})

test('failed map module import recovers on retry and does not poison other vessels', async (t) => {
  const blockChunk = (route) => route.abort()

  // Retry after a failed chunk import on the same page.
  const p1 = await setup(t)
  const message1 = p1.getByText('Karta trenutačno nije dostupna.')
  await p1.route('**/PortMapView*.js', blockChunk)
  await p1.goto(detail + dates)
  await message1.waitFor()
  await total(p1)
  assert(await action(p1).isEnabled())
  await p1.unroute('**/PortMapView*.js', blockChunk)
  await button(p1, 'Pokušaj ponovno').click()
  await p1.locator('.leaflet-tile-loaded').first().waitFor()
  assert.equal(await message1.count(), 0)

  // Unblock the chunk and navigate to another vessel without clicking retry first.
  const p2 = await setup(t)
  const message2 = p2.getByText('Karta trenutačno nije dostupna.')
  await p2.route('**/PortMapView*.js', blockChunk)
  await p2.goto(detail + dates)
  await message2.waitFor()
  await p2.unroute('**/PortMapView*.js', blockChunk)
  await p2.getByRole('link', { name: 'Natrag na pretragu' }).click()
  await p2.getByRole('link', { name: /Plovilo 6/ }).click()
  await p2.locator('.leaflet-tile-loaded').first().waitFor()
  assert.equal(await message2.count(), 0)
})

for (const recovery of ['retry', 'another vessel']) {
  test(
    'failed map styles are fetched again before displaying the map on ' + recovery,
    async (t) => {
      const p = await setup(t)
      let requests = 0
      await p.route(mapStyles, (route) => (++requests === 1 ? route.abort() : route.fallback()))
      await p.goto(detail + dates)
      await p.getByText('Karta trenutačno nije dostupna.').waitFor()
      await total(p)
      assert(await action(p).isEnabled())
      if (recovery === 'retry') {
        await button(p, 'Pokušaj ponovno').click()
      } else {
        await p.getByRole('link', { name: 'Natrag na pretragu' }).click()
        await p.getByRole('link', { name: /Plovilo 6/ }).click()
      }

      const map = p.locator('.leaflet-container')
      await map.locator('.leaflet-tile-loaded').first().waitFor()
      assert.equal(requests, 2)
      const bounds = await map.boundingBox()
      for (const element of [
        map.getByAltText('Split'),
        map.locator('.leaflet-control-attribution'),
      ]) {
        await element.waitFor()
        const box = await element.boundingBox()
        assert(box.x >= bounds.x && box.x + box.width <= bounds.x + bounds.width)
        assert(box.y >= bounds.y && box.y + box.height <= bounds.y + bounds.height)
      }
    },
  )
}

test('a failed port tile requires retry even if the surrounding tiles load', async (t) => {
  const p = await setup(t)
  await p.route(portTile, (route) => route.abort(), { times: 1 })
  await p.goto(detail + dates)
  await p.getByText('Karta trenutačno nije dostupna.').waitFor()
  await total(p)
  await button(p, 'Pokušaj ponovno').click()
  await p.locator(`img.leaflet-tile-loaded[src="${portTile}"]`).waitFor()
  assert(await action(p).isEnabled())
})

test('missing edge tiles leave the port visible', async (t) => {
  const p = await setup(t)
  await p.clock.install({ time: new Date('2027-06-05T12:00:00Z') })
  await p.route(tiles, (route) =>
    route.request().url() === portTile ? route.fallback() : route.abort(),
  )
  await p.goto(detail)
  await p.locator(`img.leaflet-tile-loaded[src="${portTile}"]`).waitFor()
  await p.clock.fastForward(7000)
  assert(await p.locator('.leaflet-container').isVisible())
})

test('blocked map tiles leave booking usable and retry restores just the map', async (t) => {
  const p = await setup(t)
  const blockTiles = (route) => route.abort()
  await p.route(tiles, blockTiles)
  await p.goto(detail + dates)
  const message = p.getByText('Karta trenutačno nije dostupna.')
  await message.waitFor()
  await p.getByText('Split · mjesto preuzimanja plovila').waitFor()
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  assert(await action(p).isEnabled())
  await p.unroute(tiles, blockTiles)
  await button(p, 'Pokušaj ponovno').click()
  await p.locator('.leaflet-tile-loaded').first().waitFor()
  assert.equal(await message.count(), 0)
  assert(await p.getByText(/185,00/).isVisible())
  assert(await action(p).isEnabled())
})

test('tiles get a separate timeout after a slow map import without blocking the quote', async (t) => {
  const p = await setup(t)
  await p.clock.install({ time: new Date('2027-06-05T12:00:00Z') })
  await p.route('**/PortMapView*.js', async (route) => {
    await p.clock.fastForward(5000)
    await route.fallback()
  })
  await p.route(portTile, () => {})
  await p.goto(detail + dates, { waitUntil: 'domcontentloaded' })
  await total(p)
  await p.locator('.leaflet-tile-loaded').first().waitFor()
  await p.clock.fastForward(2000)
  assert(await p.locator('.leaflet-container').isVisible())
  await p.clock.fastForward(5000)
  await p.getByText('Karta trenutačno nije dostupna.').waitFor()
  assert(await action(p).isEnabled())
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
  assert.equal(await button(p, 'Prikaži cijelu fotografiju').count(), 0)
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
  await p.getByText('Plovilo nije dostupno.').waitFor()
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
  const warning = p.getByText(/Cijena se promijenila/)
  assert(await warning.isVisible())
  const gate = Promise.withResolvers()
  await p.route(
    '**/api/reservation-quotes/**',
    async (route) => {
      await gate.promise
      await route.fallback()
    },
    { times: 1 },
  )
  await refresh(p)
  await p.getByText('Provjeravamo termin i cijenu…').waitFor()
  assert(await warning.isVisible())
  assert.equal(await p.getByText('Ukupno').count(), 0)
  gate.resolve()
  await total(p)
  assert(await warning.isVisible())
  await p.getByRole('checkbox').uncheck()
  await total(p)
  assert.equal(await warning.count(), 0)
})

function setupDailyPrice(t, getPrice) {
  return setup(t, {
    '/api/vessels/5/': (send) => send({ ...vessel(5), daily_price: getPrice() }),
    '/api/reservation-quotes/': (send) =>
      send({
        available: true,
        days: 1,
        daily_price: getPrice(),
        services_total: '0.00',
        total: getPrice(),
      }),
  })
}

test('returning from the company compares the new quote only on the original history entry', async (t) => {
  let price = '150.00'
  const p = await setupDailyPrice(t, () => price)
  await p.goto(detail + dates)
  await total(p)
  const warning = p.getByText(/Cijena se promijenila/)
  assert.equal(await warning.count(), 0)
  await p.getByRole('link', { name: /Podaci o tvrtki/ }).click()
  await p.getByRole('link', { name: /Natrag na Plovilo 5/ }).waitFor()
  price = '210.00'
  await p.goBack()
  await p
    .getByText(/210,00/)
    .nth(2)
    .waitFor()
  assert(await warning.isVisible())

  await p.goto('/' + dates)
  await p.getByRole('link', { name: 'Plovilo 5' }).click()
  await total(p)
  assert.equal(await warning.count(), 0)
})

test('reconnecting with a matching new catalogue and quote warns until dates change', async (t) => {
  let price = '150.00'
  const p = await setupDailyPrice(t, () => price)
  await p.goto(detail + dates)
  await total(p)
  const warning = p.getByText(/Cijena se promijenila/)
  assert.equal(await warning.count(), 0)
  await p.context().setOffline(true)
  await p.getByText(/Nema internetske veze/).waitFor()
  price = '210.00'
  await p.context().setOffline(false)
  await p
    .getByText(/210,00/)
    .nth(2)
    .waitFor()
  assert(await warning.isVisible())
  await day(p, 17).click()
  await day(p, 18).click()
  await total(p)
  assert.equal(await warning.count(), 0)
})

test('a price warning does not carry over after continuing to the request form', async (t) => {
  let price = '35.00'
  const p = await setup(t, {
    '/api/auth/me/': (send) =>
      send({
        id: 1,
        first_name: 'Test',
        last_name: 'Korisnik',
        email: 'test@example.com',
        role: 'KORISNIK',
      }),
    '/api/vessels/5/services/': (send) => send([{ ...service, price }]),
    '/api/reservation-quotes/': (send, params) =>
      send({
        available: true,
        days: 1,
        daily_price: '150.00',
        services_total: params.has('services') ? price : '0.00',
        total: params.has('services') ? (150 + Number(price)).toFixed(2) : '150.00',
      }),
  })
  await p.goto(detail + dates)
  await total(p)
  await p.getByRole('checkbox').check()
  await p.getByText(/185,00/).waitFor()
  const warning = p.getByText(/Cijena se promijenila/)
  assert.equal(await warning.count(), 0)
  price = '25.00'
  await refresh(p)
  await p.getByText(/175,00/).waitFor()
  await warning.waitFor()
  await p.getByRole('link', { name: /Podaci o tvrtki/ }).click()
  await p.getByRole('link', { name: /Natrag na Plovilo 5/ }).waitFor()
  await p.goBack()
  await p.getByText(/175,00/).waitFor()
  assert(await warning.isVisible())
  assert(await p.getByRole('checkbox').isChecked())
  await action(p).click()
  await p.waitForURL(origin + detail + '/rezervacija')
  await p.getByText(/Ukupno 175,00/).waitFor()
  await p.goBack()
  await p.getByText(/175,00/).waitFor()
  assert.equal(await warning.count(), 0)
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
  assert(await button(p, /Datum povrata/).isEnabled())
  await p.goto(detail + '?start_date=2029-01-04&end_date=2029-01-05')
  await total(p)
  assert(await action(p).isEnabled())
  await p.getByRole('combobox', { name: 'Odaberi mjesec' }).selectOption('2027-06')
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
    const dropoff = button(p, /Datum povrata/)
    const alert = p.getByText(/Termin nije dostupan/)
    await alert.waitFor()
    assert(await dropoff.isDisabled())
    assert(await day(p, 5).isDisabled())
    assert.equal(await day(p, 5).getAttribute('aria-current'), 'date')
    assert((await alert.boundingBox()).y > (await dropoff.boundingBox()).y)
    await day(p, 12).click()
    assert(await dropoff.isEnabled())
    assert(await day(p, 13).isEnabled())
    assert.match(await day(p, 13).getAttribute('aria-label'), /Samo povrat$/)
    const returnOnly = p.getByText('Samo povrat', { exact: true }).filter({ visible: true })
    assert.equal(await returnOnly.count(), 1)
    assert.equal(await day(p, 13).locator('svg').isVisible(), true)
    assert(await day(p, 16).isDisabled())
    assert.match(await day(p, 16).getAttribute('aria-label'), /Nedostupno$/)
    await day(p, 13).click()
    await total(p)
    assert.equal(await returnOnly.count(), 0)
    const checkbox = p.getByRole('checkbox')
    const label = p.getByText(service.name, { exact: true })
    const cursor = (el) => getComputedStyle(el).cursor
    assert.equal(await checkbox.evaluate(cursor), 'pointer')
    assert.equal(await label.evaluate(cursor), 'pointer')
    const row = p.locator('label').filter({ has: label })
    const background = (el) => getComputedStyle(el).backgroundColor
    const before = await row.evaluate(background)
    await row.click({ position: { x: 5, y: 5 } })
    assert.notEqual(await row.evaluate(background), before)
    await p.getByText(/185,00/).waitFor()
    assert.equal(await checkbox.evaluate(cursor), 'pointer')
    const next = button(p, 'Sljedeći mjesec')
    const monthSelect = p.getByRole('combobox', { name: 'Odaberi mjesec' })
    await monthSelect.focus()
    await p.keyboard.press('Tab')
    assert(await next.evaluate((el) => document.activeElement === el))
    await p.keyboard.press('Tab')
    assert(await day(p, 12).evaluate((el) => document.activeElement === el))
    const box = await day(p, 12).boundingBox()
    assert(box.height >= 44 && box.width >= 44)
    assert((await action(p).boundingBox()).height >= 44)
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert(
      await p
        .getByText(/150,00|35,00|185,00/)
        .evaluateAll((nodes) => nodes.every((el) => el.getClientRects().length === 1)),
    )
  })
}

test('today remains marked and the selected rental highlights both ends across a week boundary', async (t) => {
  const p = await setup(t)
  await p.goto(detail)
  const today = day(p, 5)
  const background = (n) => day(p, n).evaluate((el) => getComputedStyle(el).backgroundColor)
  await today.click()
  await day(p, 8).click()
  assert.equal(await today.getAttribute('aria-current'), 'date')
  assert.notEqual(await today.evaluate((el) => getComputedStyle(el).boxShadow), 'none')
  assert.equal(await background(5), await background(8))
  assert.equal(await background(6), await background(7))
  assert.notEqual(await background(6), await background(5))
  assert.notEqual(await background(6), await background(9))
})

test('vessel cards show a keyboard focus outline', async (t) => {
  const p = await setup(t)
  await p.goto('/')
  const card = p.getByRole('link', { name: /Plovilo 5/ })
  await card.waitFor()
  await p.getByRole('combobox', { name: 'Sortiranje' }).focus()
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
    offer: handedOffOffer,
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
      offer: handedOffOffer,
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
      offer: handedOffOffer,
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
  await p.getByRole('link', { name: 'ChartIt – početna stranica' }).click()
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
  await p.getByRole('link', { name: 'ChartIt – početna stranica' }).click()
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
  assert.equal(await p.getByText('Ukupno').count(), 0)
  assert(await action(p).isDisabled())
  assert.deepEqual(
    JSON.parse(await p.evaluate(() => sessionStorage.getItem('chartit:reservation:5'))),
    {
      start_date: '2027-06-12',
      end_date: '2027-06-13',
      services: [1],
      offer: handedOffOffer,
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
      offer: handedOffOffer,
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
  // The compact search header can leave the first card fully visible without scrolling.
  const scrollToCard = () => card.evaluate((link) => link.scrollIntoView({ block: 'center' }))
  await scrollToCard()
  await card.click()
  await p.waitForURL(origin + searchDetail)
  const heading = p.getByRole('heading', { level: 1, name: 'Plovilo 5' })
  await heading.waitFor()
  assert.equal(await p.evaluate(() => window.scrollY), 0)
  const firstBox = await heading.boundingBox()
  assert(firstBox.y >= 0 && firstBox.y < 300)

  await back(p).click()
  await p.waitForURL(origin + '/')
  await scrollToCard()
  assert((await p.evaluate(() => window.scrollY)) > 0)
  await card.click()
  await p.waitForURL(origin + searchDetail)
  await heading.waitFor()
  assert.equal(await p.evaluate(() => window.scrollY), 0)
  const secondBox = await heading.boundingBox()
  assert(secondBox.y >= 0 && secondBox.y < 300)
})

test('mobile shortcut focuses the calendar without replacing the search history', async (t) => {
  const p = await setup(t)
  await p.setViewportSize({ width: 375, height: 660 })
  await p.goto(detail + dates)
  await total(p)
  const shortcut = button(p, 'Termin i cijena')
  await shortcut.focus()
  await p.keyboard.press('Enter')
  const heading = p.getByRole('heading', { name: 'Termin najma' })
  assert(await heading.evaluate((el) => document.activeElement === el))
  const { y } = await heading.boundingBox()
  assert(y >= 60 && y < 160)
  assert.equal(p.url(), origin + detail + dates)
  assert(await button(p, 'Prijavi se i nastavi').isEnabled())
  assert.equal(await button(p, 'Pošalji zahtjev').count(), 0)
})

test('full photo fits the screen and keyboard navigation preserves selection and focus', async (t) => {
  const photos = [1, 2].map((id) => ({
    id,
    sort_order: id,
    thumbnail: null,
    image:
      'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="300" height="900"/>#' + id,
  }))
  const p = await setup(t, { '/api/vessels/5/': (send) => send({ ...vessel(5), photos }) })
  await p.setViewportSize({ width: 320, height: 560 })
  await p.goto(detail)
  const open = button(p, 'Prikaži cijelu fotografiju')
  await open.focus()
  await p.keyboard.press('Enter')
  const dialog = p.getByRole('dialog')
  await dialog.waitFor()
  assert.equal(await dialog.locator('h2 p').count(), 0)
  await p.waitForFunction(() => document.activeElement.closest('[role="dialog"]'))
  await p.keyboard.press('ArrowRight')
  await dialog.getByText('Fotografija 2 / 2').waitFor()
  const image = dialog.getByRole('img', { name: 'Fotografija plovila Plovilo 5' })
  assert.equal(await image.getAttribute('src'), photos[1].image)
  assert.equal(await image.evaluate((el) => getComputedStyle(el).objectFit), 'contain')
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const box = await image.boundingBox()
  assert(box.width <= 320 && box.height > 300)
  // In portrait mobile, controls sit in a bottom bar BELOW the image so wide photos aren't covered (#041).
  const nextControl = button(dialog, 'Sljedeća fotografija')
  const arrowBox = await nextControl.boundingBox()
  assert(arrowBox.y >= box.y + box.height - 2)
  for (const name of ['Sljedeća fotografija', 'Prethodna fotografija']) {
    const control = button(dialog, name)
    await control.hover()
    const arrow = await control.boundingBox()
    await p.mouse.down()
    assert.deepEqual(await control.boundingBox(), arrow)
    await p.mouse.up()
  }
  const swipe = async (x, y) => {
    await image.dispatchEvent('touchstart', {
      touches: [{ identifier: 1, clientX: 160, clientY: 240 }],
      changedTouches: [{ identifier: 1, clientX: 160, clientY: 240 }],
    })
    await image.dispatchEvent('touchend', {
      changedTouches: [{ identifier: 1, clientX: x, clientY: y }],
    })
  }
  await swipe(80, 400)
  assert.equal(await image.getAttribute('src'), photos[1].image)
  await swipe(50, 240)
  await dialog.getByText('Fotografija 1 / 2').waitFor()
  await swipe(260, 240)
  await dialog.getByText('Fotografija 2 / 2').waitFor()
  await p.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await p.waitForFunction(
    () => document.activeElement.getAttribute('aria-label') === 'Prikaži cijelu fotografiju',
  )
  assert.equal(await button(p, 'Prikaži fotografiju 2').getAttribute('aria-pressed'), 'true')
})

test('public profile has working contact links and search by company on mobile', async (t) => {
  const p = await setup(t)
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto(detail)
  await p.getByRole('link', { name: /Podaci o tvrtki/ }).click()
  const link = (name, opts) => p.getByRole('link', { name, ...opts })
  assert.equal(await link('5@example.com').getAttribute('href'), 'mailto:5@example.com')
  assert.equal(await link('12345').getAttribute('href'), 'tel:12345')
  await link('Plovilo 5', { exact: true }).waitFor()
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
  const requested = p.waitForRequest(
    (req) =>
      req.url().includes('/api/vessels/?') &&
      new URL(req.url()).searchParams.get('company') === '5',
  )
  await link(/Prikaži plovila ove tvrtke/).click()
  await requested
  assert.equal(new URL(p.url()).searchParams.get('company'), '5')
})

test('lost connection and delayed busy periods never leave a stale price or confirmation', async (t) => {
  let hold = false
  const gate = Promise.withResolvers()
  const p = await setup(t, {
    '/api/vessels/5/busy-periods/': async (send) => {
      if (!hold) return send([])
      await gate.promise
      return send([{ start_date: '2027-06-12', end_date: '2027-06-15' }])
    },
  })
  await p.goto(detail + dates)
  await total(p)
  await p.getByRole('checkbox').check()
  await p.getByText(/185,00/).waitFor()
  const blocked = async () => {
    assert(await action(p).isDisabled())
    assert.equal(await p.getByText('Termin je dostupan.').count(), 0)
    assert.equal(await p.getByText('Ukupno').count(), 0)
    assert(await p.getByRole('checkbox').isChecked())
  }
  hold = true
  await p.context().setOffline(true)
  await p.getByText(/Nema internetske veze/).waitFor()
  await blocked()
  await p.context().setOffline(false)
  await p.getByText(/Provjeravamo termin i cijenu/).waitFor()
  await blocked()
  gate.resolve()
  await p.getByText(/Termin nije dostupan/).waitFor()
  await blocked()
})

test('a different quoted rate is highlighted and large values fit on mobile', async (t) => {
  const long = 'Čamac'.repeat(20)
  const p = await setup(t, {
    '/api/vessels/5/': (send) =>
      send({
        ...vessel(5),
        name: long,
        equipment: '  ',
        description: '  ',
        company: { ...vessel(5).company, name: long },
      }),
    '/api/vessels/5/services/': (send) => send([{ ...service, name: long }]),
    '/api/reservation-quotes/': (send) =>
      send({
        available: true,
        days: 1,
        daily_price: '12345678.90',
        services_total: '0.00',
        total: '12345678.90',
      }),
  })
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto(detail + dates)
  await total(p)
  await p.getByText(/Cijena se promijenila/).waitFor()
  assert(await p.getByText('Oprema nije navedena.').isVisible())
  assert(await p.getByText('Opis nije dostupan.').isVisible())
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
})

test('company visits restore edited dates and services only for the current details entry', async (t) => {
  const p = await setup(t)
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto(detail + dates)
  await day(p, 17).click()
  const profile = p.getByRole('link', { name: /Podaci o tvrtki/ })
  await profile.click()
  await p.getByRole('link', { name: /Natrag na Plovilo 5/ }).click()
  assert.match(await button(p, /Datum preuzimanja/).innerText(), /17/)
  await day(p, 18).click()
  await button(p, 'Vidi dodatne usluge').click()
  assert(
    await p
      .getByRole('heading', { name: 'Dodatne usluge' })
      .evaluate((el) => document.activeElement === el && el.getBoundingClientRect().top >= 60),
  )
  await p.getByRole('checkbox').check()
  await p.getByText(/185,00/).waitFor()
  await p.getByRole('link', { name: /Podaci o tvrtki/ }).click()
  await p.getByRole('heading', { name: 'Osnovni podaci' }).waitFor()
  for (const name of ['5@example.com', '12345']) {
    assert((await p.getByRole('link', { name }).boundingBox()).height >= 44)
  }
  await p.goBack()
  await p.getByText(/185,00/).waitFor()
  assert(await p.getByRole('checkbox').isChecked())
  assert.match(await button(p, /Datum povrata/).innerText(), /18/)
  await p.goto('/' + dates)
  await p.getByRole('link', { name: 'Plovilo 5' }).click()
  await total(p)
  assert(!(await p.getByRole('checkbox').isChecked()))
})

for (const state of ['pending', 'failed']) {
  test(`a ${state} edge tile reports an error only after panning it to the center`, async (t) => {
    const p = await setup(t)
    await p.clock.install({ time: new Date('2027-06-05T12:00:00Z') })
    await p.goto(detail)
    await p.locator(`img.leaflet-tile-loaded[src="${portTile}"]`).waitFor()
    await button(p, 'Proširi kartu').click()
    const dialog = p.getByRole('dialog')
    await dialog.locator(`img.leaflet-tile-loaded[src="${portTile}"]`).waitFor()
    // Use z=14 so the inline map cannot already have loaded the same image.
    const west = 'https://tile.openstreetmap.org/14/8939/5988.png'
    await p.route(west, (route) => {
      if (state === 'failed') return route.abort()
    })
    const requested = p.waitForRequest(west)
    await button(dialog, 'Približi kartu').click()
    await requested
    await dialog.locator('img.leaflet-tile-loaded[src$="/14/8940/5988.png"]').waitFor()
    if (state === 'failed') {
      await p.waitForFunction((url) => {
        const tile = document.querySelector(`img[src="${url}"]`)
        return tile?.complete && !tile.naturalWidth
      }, west)
    }
    await p.clock.fastForward(6500)
    await dialog.locator('.leaflet-container').press('ArrowLeft')
    await p.clock.runFor(400)
    const error = dialog.getByText('Karta trenutačno nije dostupna.')
    if (state === 'pending') {
      assert.equal(await error.count(), 0)
      await p.clock.fastForward(6500)
    }
    await error.waitFor({ timeout: 2000 })
    await button(dialog, 'Pokušaj ponovno').click()
    await dialog.locator(`img.leaflet-tile-loaded[src="${portTile}"]`).waitFor()
    assert(await p.locator('main .leaflet-container').isVisible())
  })
}

test('expanded map respects zoom limits and times out on the center across the date line', async (t) => {
  const p = await setup(t)
  await p.clock.install({ time: new Date('2027-06-05T12:00:00Z') })
  await p.setViewportSize({ width: 375, height: 812 })
  await p.goto(detail)
  await button(p, 'Proširi kartu').click()
  const dialog = p.getByRole('dialog')
  const map = dialog.locator('.leaflet-container')
  const plus = button(dialog, 'Približi kartu')
  const minus = button(dialog, 'Udalji kartu')
  await map.locator('.leaflet-tile-loaded').first().waitFor()
  await map.focus()
  for (let i = 0; i < 2; i++) await p.keyboard.press('Shift+Equal')
  await dialog.locator('button[aria-label="Približi kartu"]:disabled').waitFor()
  assert(await minus.isEnabled())
  for (let i = 0; i < 6; i++) await p.keyboard.press('Shift+Minus')
  await dialog.locator('button[aria-label="Udalji kartu"]:disabled').waitFor()
  assert(await plus.isEnabled())

  // Two 240 px pans at z=2 take Split just east of 180°. The next
  // center has grid x=8 at z=3, but the server sees wrapped x=0.
  for (let i = 0; i < 2; i++) {
    await p.keyboard.press('Shift+ArrowRight')
    await p.clock.runFor(400)
  }
  const center = 'https://tile.openstreetmap.org/3/0/2.png'
  await p.route(center, () => {})
  const requested = p.waitForRequest(center)
  await plus.click()
  await requested
  await map.locator('.leaflet-tile-loaded[src*="/3/"]').first().waitFor()
  await p.clock.fastForward(6500)
  await dialog.getByText('Karta trenutačno nije dostupna.').waitFor()
  await button(dialog, 'Pokušaj ponovno').click()
  await map.locator('.leaflet-tile-loaded').first().waitFor()
  assert(await plus.isEnabled())
  assert(await minus.isEnabled())
})

test('expanded map zooms, resets and returns focus without losing the booking', async (t) => {
  const p = await setup(t)
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto(detail + dates)
  await total(p)
  const link = p.getByRole('link', { name: 'Otvori u Google kartama' })
  const url = new URL(await link.getAttribute('href'))
  assert.equal(url.origin, 'https://www.google.com')
  assert.equal(url.searchParams.get('query'), '43.508133,16.440193')
  const open = button(p, 'Proširi kartu')
  await open.focus()
  await p.keyboard.press('Enter')
  const dialog = p.getByRole('dialog')
  const loaded = (z) =>
    dialog
      .locator('.leaflet-tile-loaded[src*="/' + z + '/"]')
      .first()
      .waitFor()
  await loaded(13)
  assert.equal(await dialog.locator('h2 p').count(), 0)
  await button(dialog, 'Približi kartu').click()
  await loaded(14)
  await button(dialog, 'Vrati prikaz na luku').click()
  await loaded(13)
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await p.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await p.waitForFunction(() => document.activeElement.innerText === 'Proširi kartu')
  assert(await action(p).isEnabled())
  assert.equal(await p.locator('.leaflet-container').count(), 1)
})

test('company fleet restores the original vessel on browser Back and the details link', async (t) => {
  const p = await setup(t, {
    '/api/vessels/': (send) =>
      send({
        results: Array.from({ length: 16 }, (_, i) => vessel(i + 1)),
        count: 23,
        next: 'page2',
        previous: null,
      }),
  })
  await p.setViewportSize({ width: 375, height: 720 })
  await p.goto('/tvrtke/5')
  const link = p.getByRole('link', { name: 'Plovilo 5', exact: true })
  for (const browserBack of [false, true]) {
    await link.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const y = (await link.boundingBox()).y
    await link.click()
    const back = p.getByRole('link', { name: /Natrag na tvrtku/ })
    await back.waitFor()
    if (browserBack) await p.goBack()
    else await back.click()
    await p.waitForFunction(() => document.activeElement.dataset.vesselId === '5')
    assert(Math.abs((await link.boundingBox()).y - y) < 2)
  }
  await button(p, 'Sljedeća stranica').click()
  const heading = p.getByRole('heading', { name: 'Plovila tvrtke' })
  await p.waitForURL(/page=2/)
  const top = (await heading.boundingBox()).y
  assert(top >= 60 && top < 160)
})

test('PR 4: vessel details show manufacturer/model, berths, equipment list, itemized quote and extended until (#179, #040, #265, #266)', async (t) => {
  const busyUrls = []
  const p = await setup(t, {
    '/api/vessels/5/': (send) =>
      send({
        ...vessel(5),
        cabins: 0,
        manufacturer: 'Bavaria',
        model_name: 'Cruiser 37',
        berths: 6,
        equipment: 'GPS, Autopilot, Hladnjak',
      }),
    '/api/vessels/5/busy-periods/': (send, params) => {
      busyUrls.push(Object.fromEntries(params))
      return send([])
    },
    '/api/vessels/5/services/': (send) =>
      send([
        {
          id: 1,
          name: 'Skiper',
          price: '120.00',
          description: 'Iskusni skiper koji poznaje cijeli jadran i skrivene uvale. '.repeat(4),
        },
        { id: 2, name: 'Čišćenje', price: '40.00', description: 'Završno čišćenje broda' },
      ]),
    '/api/reservation-quotes/': (send, params) => {
      const ids = params.get('services')?.split(',').filter(Boolean) ?? []
      const servicesTotal = (ids.includes('1') ? 120 : 0) + (ids.includes('2') ? 40 : 0)
      return send({
        available: true,
        days: 1,
        daily_price: '150.00',
        services_total: servicesTotal.toFixed(2),
        total: (150 + servicesTotal).toFixed(2),
      })
    },
  })
  await p.goto(detail + '?start_date=2029-01-04&end_date=2029-01-05')
  await total(p)
  assert.ok(busyUrls.some((q) => q.until && q.until >= '2029-02'))
  await p.getByText('Bavaria Cruiser 37').waitFor()
  await p.getByText('Bez kabina').waitFor()
  await p.getByText('Ležajevi').waitFor()
  assert.equal(await p.locator('ul li').filter({ hasText: 'Autopilot' }).count(), 1)
  // Expand long service description without checking the checkbox (#101).
  const more = button(p, 'Više')
  await more.click()
  await p.getByRole('button', { name: 'Manje', exact: true }).waitFor()
  assert.equal(await p.getByRole('checkbox', { name: /Skiper/ }).isChecked(), false)
  // Itemized services in estimate (#266).
  await p.getByRole('checkbox', { name: /Skiper/ }).check()
  await p.getByRole('checkbox', { name: /Čišćenje/ }).check()
  await p.getByText(/310,00/).waitFor()
  await p.getByText('120,00 €').last().waitFor()
  await p.getByText('40,00 €').last().waitFor()
})

test('PR 4: gallery shows single retry fallback when all images fail (#105)', async (t) => {
  const broken = 'data:image/png,broken'
  const p = await setup(t, {
    '/api/vessels/5/': (send) =>
      send({
        ...vessel(5),
        photos: [
          { id: 1, sort_order: 1, image: broken, thumbnail: broken },
          { id: 2, sort_order: 2, image: broken + '2', thumbnail: broken + '2' },
        ],
      }),
  })
  await p.goto(detail)
  await p.getByText('Fotografije se nisu mogle učitati.').waitFor()
  await button(p, 'Ponovno učitaj fotografije').waitFor()
  assert.equal(await button(p, 'Sljedeća fotografija').count(), 0)
  assert.equal(await button(p, 'Prikaži cijelu fotografiju').count(), 0)
})

test('PR 4: company profile handles missing company (#170), empty fleet (#100), long name clamp (#099) and date compare (#134, #143)', async (t) => {
  const missing = await setup(t, {
    '/api/companies/999/': (send) => send({}, 404),
  })
  await missing.goto('/tvrtke/999')
  await missing.getByRole('heading', { name: 'Profil tvrtke nije dostupan.' }).waitFor()
  assert.equal(
    await missing.getByRole('link', { name: 'Pretraži plovila' }).getAttribute('href'),
    '/',
  )

  const longName =
    'Charter kompanija s izuzetno dugim nazivom za testiranje prikaza na mobilnim ekranima i skraćivanja'
  const empty = await setup(t, {
    '/api/companies/5/': (send) =>
      send({ ...vessel(5).company, name: longName, address: 'Obala 1, Split' }),
    '/api/vessels/': (send) => send({ count: 0, results: [], next: null, previous: null }),
  })
  await empty.setViewportSize({ width: 320, height: 640 })
  await empty.goto('/tvrtke/5?start_date=2027-06-12&end_date=2027-06-15')
  await empty.getByText('Ured tvrtke').waitFor()
  await empty.getByText(/Mjesto preuzimanja ovisi/).waitFor()
  await empty.getByRole('button', { name: 'Prikaži puni naziv' }).click()
  await empty.getByRole('button', { name: 'Skrij dio naziva' }).waitFor()
  assert.equal(await empty.getByRole('link', { name: /Prikaži plovila ove tvrtke/ }).count(), 0)
  assert.equal(
    await empty.getByRole('link', { name: 'Pretraži sva plovila' }).getAttribute('href'),
    '/',
  )
})

test('PR 4: fully booked month offers first free pickup jump (#145)', async (t) => {
  const p = await setup(t, {
    '/api/vessels/5/busy-periods/': (send) =>
      send([{ start_date: '2027-06-05', end_date: '2027-07-05' }]),
  })
  await p.goto(detail)
  await p.getByText('U ovom mjesecu nema slobodnog dana za početak najma.').waitFor()
  await button(p, 'Prvi slobodni dan').click()
  await p.waitForFunction(
    () => document.querySelector('select[aria-label="Odaberi mjesec"]')?.value === '2027-07',
  )
})

test('the same vessel via the fleet retains edits and two back links lead to the original search', async (t) => {
  const p = await setup(t)
  const search = dates + '&people=2'
  await p.goto(detail + search + '&from=search')
  await day(p, 14).click()
  await day(p, 15).click()
  await p.getByText(service.name, { exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  await p.getByRole('link', { name: 'Podaci o tvrtki' }).click()
  await p.getByRole('link', { name: 'Plovilo 5', exact: true }).click()
  await p.getByText(/185,00/).waitFor()
  assert.ok(await p.getByRole('checkbox').isChecked())
  assert.ok((await button(p, /Datum preuzimanja/).innerText()).includes(formatDate('2027-06-14')))
  await p.getByRole('link', { name: 'Natrag na tvrtku' }).click()
  await p.getByRole('link', { name: 'Natrag na rezultate' }).click()
  await p.waitForURL(origin + '/' + search)
})

test('PR 4: showing all company vessels removes stale dates from compare link without losing results return (#134, #143)', async (t) => {
  const p = await setup(t, {
    '/api/vessels/': (send, params) => {
      if (params.get('company') === '5' && params.has('start_date')) {
        return send({ count: 0, results: [], next: null, previous: null })
      }
      return send({ count: 1, results: [vessel(5)], next: null, previous: null })
    },
  })
  const search = '?start_date=2027-06-12&end_date=2027-06-13&people=2'
  await p.goto('/' + search)
  await p.getByRole('link', { name: 'Tvrtka 5', exact: true }).click()
  await p.getByText('Za odabrani termin nema dostupnih plovila.').waitFor()
  await p.getByRole('link', { name: 'Prikaži sva plovila tvrtke' }).click()
  await p.getByRole('link', { name: 'Plovilo 5', exact: true }).waitFor()
  const compareHref = await p
    .getByRole('link', { name: /Prikaži plovila ove tvrtke u pretrazi/ })
    .getAttribute('href')
  const compareParams = new URL(compareHref, origin).searchParams
  assert.equal(compareParams.get('company'), '5')
  assert.equal(compareParams.get('people'), '2')
  assert.equal(compareParams.has('start_date'), false)
  assert.equal(compareParams.has('end_date'), false)
  assert.equal(
    await p.getByRole('link', { name: 'Natrag na rezultate' }).getAttribute('href'),
    '/' + search,
  )
})
