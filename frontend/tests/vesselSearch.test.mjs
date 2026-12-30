import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDate, formatDateRange } from '../src/utils/format.ts'
import { button, dates, origin, setup, vessel } from './vesselBrowser.mjs'

const start = (p) => p.getByRole('button', { name: 'Termin od', exact: true })
const end = (p) => p.getByRole('button', { name: 'Termin do', exact: true })
const day = (p, date) => p.getByRole('button', { name: formatDate(date), exact: true })
const card = (p, id) => p.getByRole('link', { name: 'Plovilo ' + id, exact: true })
const list = (...ids) => ({
  count: ids.length,
  results: ids.map(vessel),
  next: null,
  previous: null,
})
const countLabel = (p) => p.getByText(/^(?:\d+–\d+ od )?\d+ plovil[ao]$/)
async function checkPeriod(p, count, start, end) {
  await p.getByText(count, { exact: true }).waitFor()
  await button(p, 'Ukloni termin: ' + formatDateRange('2027-' + start, '2027-' + end)).waitFor()
  const numeric = Number(String(count).match(/(\d+) plovil/)?.[1] ?? 0)
  if (numeric > 0) {
    await p.getByText(/Dostupnost za odabrani termin/).waitFor()
  } else {
    assert.equal(await p.getByText(/Dostupnost za odabrani termin/).count(), 0)
  }
  assert.equal(await p.getByText(/slobodno/).count(), 0)
}
// Wait for the queued scroll and focus restoration to run before checking focus.
const afterPaint = (p) =>
  p.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
const api = '/api/vessels/'

const border = (field) =>
  field.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished))
    return getComputedStyle(el).borderTopColor
  })

test('first offline search waits for the connection instead of announcing active filter loads', async (t) => {
  const p = await setup(t)
  await p.goto('/prijava')
  const search = p.getByRole('link', { name: 'Pretraga', exact: true })
  await search.waitFor()
  await p.context().setOffline(true)
  await search.click()
  await p.getByText(/Nema veze s poslužiteljem/).waitFor()
  const paused = p.getByPlaceholder('Čeka se veza…')
  assert.equal(await paused.count(), 1)
  await button(p, 'Više filtara').click()
  assert.equal(await paused.count(), 3)
  await p.context().setOffline(false)
  await card(p, 5).waitFor()
  await paused.first().waitFor({ state: 'detached' })
  assert.ok(await p.getByRole('combobox', { name: 'Luka preuzimanja' }).isEnabled())
})

test('filter dropdown borders distinguish pointer selection from keyboard focus', async (t) => {
  const p = await setup(t, {
    '/api/ports/': (send) => send([{ id: 1, name: 'Split' }]),
  })
  await p.goto('/')
  const port = p.getByRole('combobox', { name: 'Luka preuzimanja' })
  const idle = await border(port)
  await port.click()
  const active = await border(port)
  assert.notEqual(active, idle)
  await p.getByRole('option', { name: 'Split' }).click()
  assert.equal(await border(port), idle)
  await button(p, 'Poništi luku').click()
  assert.equal(await port.inputValue(), '')
  assert.equal(await port.getAttribute('aria-expanded'), 'false')
  assert.equal(await border(port), idle)
  const sort = p.getByRole('combobox', { name: 'Sortiranje' })
  await sort.click()
  await p.getByRole('option', { name: 'Cijena: najniža prvo' }).click()
  assert.equal(await border(sort), idle)
  await sort.press('ArrowDown')
  await sort.press('Enter')
  assert.equal(await sort.getAttribute('aria-expanded'), 'false')
  assert.equal(await border(sort), active)
  await button(p, 'Više filtara').click()
  const search = p.getByLabel('Pretraga po nazivu')
  await search.click()
  assert.equal(await border(search), active)
})

test('date borders follow the open calendar and clear after pointer selection', async (t) => {
  const p = await setup(t)
  await p.goto('/')
  const idle = await border(start(p))
  await start(p).click()
  await day(p, '2027-06-05').and(p.locator(':focus')).waitFor()
  const active = await border(start(p))
  assert.notEqual(active, idle)
  await day(p, '2027-06-05').click()
  await day(p, '2027-06-06').and(p.locator(':focus')).waitFor()
  assert.equal(await border(start(p)), idle)
  assert.equal(await border(end(p)), active)
  await day(p, '2027-06-06').click()
  assert.equal(await border(end(p)), idle)
  await start(p).click()
  await day(p, '2027-06-05').click()
  assert.equal(await border(start(p)), idle)
  await end(p).press('Enter')
  await day(p, '2027-06-06').and(p.locator(':focus')).waitFor()
  await p.keyboard.press('ArrowRight')
  await p.keyboard.press('Enter')
  await end(p).and(p.locator(':focus-visible')).waitFor()
  assert.equal(await border(end(p)), active)
})

test('keyboard selection moves from pickup to the first possible return and back to the field', async (t) => {
  const p = await setup(t)
  await p.goto('/')
  const focused = p.locator(':focus')
  await start(p).press('Enter')
  await day(p, '2027-06-05').and(focused).waitFor()
  await p.keyboard.press('Enter')
  await day(p, '2027-06-06').and(focused).waitFor()
  await p.keyboard.press('ArrowRight')
  await day(p, '2027-06-07').and(focused).waitFor()
  await p.keyboard.press('Enter')
  await end(p).and(focused).waitFor()
  assert.match(await end(p).innerText(), /7\. 6\. 2027\./)
  // An existing return remains valid when moving pickup forward by one day.
  await start(p).press('Enter')
  await day(p, '2027-06-05').and(focused).waitFor()
  await p.keyboard.press('ArrowRight')
  await day(p, '2027-06-06').and(focused).waitFor()
  await p.keyboard.press('Enter')
  await start(p).and(focused).waitFor()
  assert.match(await start(p).innerText(), /6\. 6\. 2027\./)
  await p.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
  assert.equal(await end(p).getAttribute('aria-expanded'), 'false')
  await button(p, 'Pretraži').click()
  await checkPeriod(p, '1–24 od 41 plovilo', '06-06', '06-07')
})

test('only a complete period is applied, resets pagination and survives reload and details', async (t) => {
  const requests = []
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      return send(params.has('start_date') ? list(5) : list(5, 6))
    },
  })
  await p.goto('/?people=3&page=2')
  await card(p, 6).waitFor()
  await start(p).click()
  assert(await day(p, '2027-06-04').isDisabled())
  assert(await day(p, '2027-06-05').isEnabled())
  await day(p, '2027-06-12').click()
  await day(p, '2027-06-13').waitFor()
  assert.equal(await end(p).getAttribute('aria-expanded'), 'true')
  assert(await day(p, '2027-06-12').isDisabled())
  await p.keyboard.press('Escape')
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  await button(p, 'Pretraži').click()
  await p.getByText('Odaberite kraj termina.').waitFor()
  assert.equal(p.url(), origin + '/?people=3&page=2')
  assert(requests.every((query) => !query.start_date && !query.end_date))
  await end(p).click()
  assert(await day(p, '2027-06-12').isDisabled())
  await day(p, '2027-06-17').click()
  await button(p, 'Pretraži').click()
  await checkPeriod(p, '1 plovilo', '06-12', '06-17')
  const expected = { people: '3', start_date: '2027-06-12', end_date: '2027-06-17' }
  assert.deepEqual(requests.at(-1), { ...expected, page_size: '24' })
  assert.deepEqual(Object.fromEntries(new URL(p.url()).searchParams), expected)
  assert.equal(await card(p, 6).count(), 0)
  await p.reload()
  await checkPeriod(p, '1 plovilo', '06-12', '06-17')
  assert.match(await start(p).innerText(), /12\. 6\. 2027\./)
  assert.match(await end(p).innerText(), /17\. 6\. 2027\./)
  await card(p, 5).click()
  await p.getByText('Ukupno').waitFor()
  assert.deepEqual(Object.fromEntries(new URL(p.url()).searchParams), {
    ...expected,
    from: 'search',
  })
  await p.getByRole('link', { name: /Natrag na rezultate/ }).click()
  await checkPeriod(p, '1 plovilo', '06-12', '06-17')
  await button(p, 'Ukloni filtre').click()
  await card(p, 6).waitFor()
  assert.equal(p.url(), origin + '/')
  assert.deepEqual(requests.at(-1), { page_size: '24' })
  await p.goBack()
  await checkPeriod(p, '1 plovilo', '06-12', '06-17')
  assert.match(await start(p).innerText(), /12\. 6\. 2027\./)
})

test('mobile filters discard edits on close and changing pickup invalidates an earlier return', async (t) => {
  const p = await setup(t, {
    [api]: (send, params) => send(params.get('end_date') === '2027-07-01' ? list() : list(5)),
  })
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto('/' + dates)
  await button(p, 'Filtri (1)').click()
  await start(p).click()
  await day(p, '2027-06-13').click({ trial: true })
  const box = await day(p, '2027-06-13').boundingBox()
  assert(box.width >= 44 && box.height >= 44)
  const calendar = await p.locator('[data-dates-dropdown]').boundingBox()
  assert(calendar.x >= 0 && calendar.x + calendar.width <= 320)
  await day(p, '2027-06-13').click()
  assert.match(await end(p).innerText(), /Odaberite datum/)
  await p.keyboard.press('Escape')
  await button(p, 'Zatvori filtre').click()
  await button(p, 'Filtri').click()
  assert.match(await end(p).innerText(), /13\. 6\. 2027\./)
  await start(p).click()
  await day(p, '2027-06-30').click()
  assert.equal(await end(p).getAttribute('aria-expanded'), 'true')
  await day(p, '2027-07-01').click()
  await button(p, 'Primijeni filtre').click()
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  await p.getByText('Promijenite datume ili uklonite neki filtar.').waitFor()
  await checkPeriod(p, '0 plovila', '06-30', '07-01')
  await button(p, 'Ukloni filtre').click()
  await card(p, 5).waitFor()
  assert.equal(p.url(), origin + '/')
  await p.getByRole('button', { name: 'Filtri', exact: true }).waitFor()
})

test('mobile summary reflects applied filters and actions stay visible at both ends of the form', async (t) => {
  const p = await setup(t, {
    '/api/ports/': (send) => send([{ id: 82, name: 'Split' }]),
    '/api/categories/': (send) => send([{ id: 63, name: 'Jedrilica' }]),
  })
  await p.setViewportSize({ width: 320, height: 568 })
  await p.goto('/' + dates + '&port=82&category=63&people=4&ordering=name&page=2')
  const applied = button(p, 'Ukloni broj osoba: Najmanje 4 osobe')
  await button(p, 'Ukloni luku: Split').waitFor()
  await button(p, 'Ukloni kategoriju: Jedrilica').waitFor()
  await applied.waitFor()
  await checkPeriod(p, '25–41 od 41 plovilo', '06-12', '06-13')
  await button(p, 'Filtri (4)').click()
  const apply = button(p, 'Primijeni filtre')
  // Wait for the opening transition to settle without scrolling to the action bar.
  await start(p).click({ trial: true })
  const checkActions = async () => {
    for (const action of [apply, button(p, 'Ukloni filtre')]) {
      const box = await action.boundingBox()
      assert(box.y >= 0 && box.y + box.height <= 568 && box.height >= 44, JSON.stringify(box))
      assert(box.x >= 0 && box.x + box.width <= 320, JSON.stringify(box))
    }
  }
  await checkActions()
  await p.getByLabel('Najmanje osoba').fill('5')
  await p.getByRole('combobox', { name: 'Sortiranje' }).scrollIntoViewIfNeeded()
  await checkActions()
  await button(p, 'Zatvori filtre').click()
  await button(p, 'Ukloni luku: Split').waitFor()
  await button(p, 'Ukloni kategoriju: Jedrilica').waitFor()
  await applied.waitFor()
  await button(p, 'Filtri (4)').click()
  await p.getByLabel('Najmanje osoba').fill('5')
  await apply.click()
  await button(p, 'Ukloni broj osoba: Najmanje 5 osoba').waitFor()
  await p.locator('section[aria-labelledby="search-results-title"]:focus').waitFor()
  assert.equal(new URL(p.url()).searchParams.has('page'), false)
})

test('calendar month navigation stays usable above the sticky header in landscape', async (t) => {
  const p = await setup(t)
  await p.setViewportSize({ width: 667, height: 375 })
  await p.goto('/?start_date=2027-12-30&end_date=2028-01-03')
  await button(p, 'Filtri (1)').click()
  await end(p).click()
  await button(p, 'Sljedeći mjesec').click()
  await day(p, '2028-02-29').click()
  await button(p, 'Primijeni filtre').click()
  await p.waitForURL(origin + '/?start_date=2027-12-30&end_date=2028-02-29')
})

test('changing dates hides previous results until the API responds and preserves dates on page two', async (t) => {
  const pending = Promise.withResolvers()
  const requests = []
  const p = await setup(t, {
    [api]: async (send, params) => {
      requests.push(Object.fromEntries(params))
      if (params.get('end_date') === '2027-06-13') return send(list(5))
      await pending.promise
      if (params.get('page') === '2') return send({ ...list(813), count: 25 })
      return send({ ...list(...Array.from({ length: 24 }, (_, i) => i + 10)), count: 25 })
    },
  })
  await p.goto('/' + dates)
  await card(p, 5).waitFor()
  await end(p).click()
  await day(p, '2027-06-17').click()
  await button(p, 'Pretraži').click()
  try {
    await p.getByText('Učitavanje rezultata…').waitFor()
    assert.equal(await card(p, 5).count(), 0)
    assert.equal(await countLabel(p).count(), 0)
  } finally {
    pending.resolve()
  }
  await checkPeriod(p, '1–24 od 25 plovila', '06-12', '06-17')
  await p.getByRole('button', { name: 'Stranica 2', exact: true }).click()
  await card(p, 813).waitFor()
  const expected = { start_date: '2027-06-12', end_date: '2027-06-17', page: '2' }
  assert.deepEqual(requests.at(-1), { ...expected, page_size: '24' })
  assert.deepEqual(Object.fromEntries(new URL(p.url()).searchParams), expected)
})

test('invalid URL periods never reach the API or vessel links', async (t) => {
  const requests = []
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      return send(list(813))
    },
  })
  for (const invalid of [
    'start_date=2027-06-12',
    'end_date=2027-06-17',
    'start_date=2027-06-04&end_date=2027-06-09',
    'start_date=2027-06-12&end_date=2027-06-12',
    'start_date=2027-06-17&end_date=2027-06-12',
    'start_date=2027-06-12&end_date=2027-06-31',
  ]) {
    await p.goto('/?people=2&' + invalid)
    await p.getByText('Termin nije primijenjen').waitFor()
    assert.equal(await card(p, 813).getAttribute('href'), '/plovila/813?people=2&from=search')
    assert.deepEqual(requests.at(-1), { page_size: '24', people: '2' })
  }
  await button(p, 'Pretraži').click()
  await p.waitForURL(origin + '/?people=2')
  await p.getByText('Termin nije primijenjen').waitFor({ state: 'hidden' })
})

test('reselecting the same pickup rechecks availability once without adding history', async (t) => {
  const requests = []
  let busy = false
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      return send(busy ? list() : list(813))
    },
  })
  await p.goto('/' + dates)
  await card(p, 813).waitFor()
  const initialRequests = requests.length
  const initialHistory = await p.evaluate(() => history.length)
  busy = true
  await button(p, 'Ukloni datum početka').click()
  await start(p).click()
  await day(p, '2027-06-12').click()
  assert.equal(requests.length, initialRequests)
  await button(p, 'Pretraži').click()
  await p.getByText('Promijenite datume ili uklonite neki filtar.').waitFor()
  assert.equal(requests.length, initialRequests + 1)
  assert.deepEqual(requests.at(-1), {
    page_size: '24',
    start_date: '2027-06-12',
    end_date: '2027-06-13',
  })
  assert.equal(await p.evaluate(() => history.length), initialHistory)
  assert.equal(await card(p, 813).count(), 0)
})

for (const initiallyEmpty of [true, false]) {
  test(`Back hides the cached ${initiallyEmpty ? 'empty state' : 'cards'} until availability is refreshed`, async (t) => {
    const pending = Promise.withResolvers()
    let refreshing = false
    const p = await setup(t, {
      [api]: async (send, params) => {
        if (params.get('end_date') === '2027-06-17') return send(list(6))
        if (!refreshing) return send(initiallyEmpty ? list() : list(813))
        await pending.promise
        return send(initiallyEmpty ? list(813) : list())
      },
    })
    const empty = p.getByText('Nema plovila za odabrane kriterije')
    const vessel = card(p, 813)
    await p.goto('/' + dates)
    await (initiallyEmpty ? empty : vessel).waitFor()
    await end(p).click()
    await day(p, '2027-06-17').click()
    await button(p, 'Pretraži').click()
    await card(p, 6).waitFor()
    refreshing = true
    try {
      await p.goBack()
      await p.getByText('Učitavanje rezultata…').waitFor()
      assert.equal(await empty.count(), 0)
      assert.equal(await p.getByRole('article').count(), 0)
      assert.equal(await countLabel(p).count(), 0)
    } finally {
      pending.resolve()
    }
    await (initiallyEmpty ? vessel : empty).waitFor()
  })
}

test('a repeated search rechecks availability and a failed refresh cannot confirm stale results', async (t) => {
  let requests = 0
  let response = 'available'
  const p = await setup(t, {
    [api]: (send) => {
      requests++
      if (response === 'available') return send(list(813))
      if (response === 'error') return send({ code: 'invalid', detail: 'Provjerite termin.' }, 400)
      return send(list())
    },
  })
  await p.goto('/' + dates)
  await card(p, 813).waitFor()
  const initialRequests = requests
  const initialHistory = await p.evaluate(() => history.length)
  response = 'error'
  await button(p, 'Pretraži').click()
  await p.getByText('Pretraga nije uspjela').waitFor()
  assert.equal(requests, initialRequests + 1)
  assert.equal(await p.evaluate(() => history.length), initialHistory)
  assert.equal(await countLabel(p).count(), 0)
  assert.equal(await card(p, 813).count(), 0)
  response = 'busy'
  await button(p, 'Pokušaj ponovno').click()
  await p.getByText('Promijenite datume ili uklonite neki filtar.').waitFor()
  assert.equal(requests, initialRequests + 2)
})

for (const back of [false, true]) {
  test(`offline ${back ? 'Back' : 'repeat search'} hides availability until reconnection`, async (t) => {
    let busy = false
    const p = await setup(t, {
      [api]: (send, params) => {
        if (params.get('end_date') === '2027-06-17') return send(list(6))
        return send(busy ? list() : list(813))
      },
    })
    await p.goto('/' + dates)
    await card(p, 813).waitFor()
    if (back) {
      await end(p).click()
      await day(p, '2027-06-17').click()
      await button(p, 'Pretraži').click()
      await card(p, 6).waitFor()
    }
    busy = true
    await p.context().setOffline(true)
    await p.waitForFunction(() => !navigator.onLine)
    if (back) await p.goBack()
    else await button(p, 'Pretraži').click()
    const notice = p.getByText(/Nema veze s poslužiteljem/)
    await notice.waitFor()
    assert.equal(await countLabel(p).count(), 0)
    assert.equal(await p.getByRole('article').count(), 0)
    assert.equal(await p.getByText('Učitavanje rezultata…').count(), 0)
    await p.context().setOffline(false)
    await p.getByText('Promijenite datume ili uklonite neki filtar.').waitFor()
    assert.equal(await notice.count(), 0)
  })
}

test('returning to an earlier search restores its dates without the invalid draft', async (t) => {
  const p = await setup(t)
  await p.goto('/' + dates)
  await end(p).click()
  await day(p, '2027-06-17').click()
  await button(p, 'Pretraži').click()
  await checkPeriod(p, '1–24 od 41 plovilo', '06-12', '06-17')
  await button(p, 'Ukloni datum početka').click()
  await button(p, 'Pretraži').click()
  await p.getByText('Odaberite početak termina.').waitFor()
  assert(await start(p).evaluate((element) => element === document.activeElement))
  await p.goBack()
  await checkPeriod(p, '1–24 od 41 plovilo', '06-12', '06-13')
  assert.equal(await p.getByText('Odaberite početak termina.').count(), 0)
  assert.match(await start(p).innerText(), /12\. 6\. 2027\./)
  assert.match(await end(p).innerText(), /13\. 6\. 2027\./)
})

test('Zagreb midnight expires an applied period and keeps the remaining filters', async (t) => {
  const requests = []
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      return send(list(813))
    },
  })
  await p.clock.install({ time: new Date('2027-06-12T21:59:30Z') })
  await p.goto('/' + dates + '&people=2')
  await checkPeriod(p, '1 plovilo', '06-12', '06-13')
  await p.clock.fastForward(35_000)
  await p.getByText('Termin nije primijenjen').waitFor()
  assert.equal(await card(p, 813).getAttribute('href'), '/plovila/813?people=2&from=search')
  assert.deepEqual(requests.at(-1), { page_size: '24', people: '2' })
  await start(p).click()
  assert(await day(p, '2027-06-12').isDisabled())
  assert(await day(p, '2027-06-13').isEnabled())
})

test('retrying a failed filter only reloads that lookup and keeps the catalogue usable', async (t) => {
  let recover = false
  const p = await setup(t, {
    '/api/ports/': (send) => (recover ? send([vessel(5).home_port]) : send({}, 503)),
    [api]: (send) => send(list(813)),
  })
  await p.setViewportSize({ width: 320, height: 720 })
  await p.goto('/')
  await card(p, 813).waitFor()
  const warning = p.getByRole('alert').filter({ hasText: 'Filtre nije moguće učitati' })
  // Wait for the default automatic retries before triggering a manual retry.
  await warning.waitFor({ timeout: 15000 })
  await button(p, 'Filtri').click()
  const dialog = p.getByRole('dialog')
  const name = dialog.getByLabel('Pretraga po nazivu')
  await name.fill('Žal')
  const retry = button(dialog.getByRole('alert'), 'Pokušaj ponovno')
  await retry.waitFor()
  assert.ok((await retry.boundingBox()).height >= 44)
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
  const requests = []
  p.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (['/api/ports/', '/api/categories/', '/api/companies/', api].includes(pathname)) {
      requests.push(pathname)
    }
  })
  recover = true
  const response = p.waitForResponse('**/api/ports/')
  await retry.press('Enter')
  await warning.waitFor({ state: 'detached' })
  await response
  await dialog.getByRole('combobox', { name: 'Luka preuzimanja' }).click()
  await p.getByRole('option', { name: 'Split' }).click()
  assert.equal(await name.inputValue(), 'Žal')
  await button(dialog, 'Zatvori filtre').click()
  assert.deepEqual(requests, ['/api/ports/'])
  assert.ok(await card(p, 813).isVisible())
})

for (const path of ['/', '/tvrtke/5']) {
  test('the vessel list announces loading until results arrive on ' + path, async (t) => {
    const gate = Promise.withResolvers()
    const p = await setup(t, {
      [api]: async (send) => {
        await gate.promise
        return send(list(813))
      },
    })
    await p.emulateMedia({ reducedMotion: 'reduce' })
    await p.goto(path)
    const loading = p.getByRole('status').filter({ hasText: 'Učitavanje rezultata' })
    try {
      await loading.waitFor()
      const placeholder = loading.locator('.mantine-Skeleton-root').first()
      assert.equal(
        await placeholder.evaluate((el) => getComputedStyle(el, '::after').animationName),
        'none',
      )
      assert.equal(await card(p, 813).count(), 0)
    } finally {
      gate.resolve()
    }
    await card(p, 813).waitFor()
    assert.equal(await loading.count(), 0)
  })
}

test('retry on a company profile recovers the failed section without losing company data', async (t) => {
  let profileFailed = true
  let fleetFailed = true
  const p = await setup(t, {
    '/api/companies/5/': (send) =>
      profileFailed ? send({}, 503) : send({ ...vessel(5).company, address: 'Split' }),
    [api]: (send) => (fleetFailed ? send({}, 503) : send(list(813))),
  })
  await p.setViewportSize({ width: 1600, height: 900 })
  await p.goto('/tvrtke/5')
  const retry = button(p.getByRole('alert'), 'Pokušaj ponovno')
  await retry.waitFor()
  const errorBox = await p.getByRole('alert').boundingBox()
  profileFailed = false
  await retry.click()
  const heading = p.getByRole('heading', { name: 'Tvrtka 5' })
  await heading.waitFor()
  await retry.waitFor()
  const profileBox = await p.locator('main dl').boundingBox()
  assert.equal(errorBox.x, profileBox.x)
  assert.equal(errorBox.width, profileBox.width)
  fleetFailed = false
  await retry.click()
  await card(p, 813).waitFor()
  assert.ok(await heading.isVisible())
  assert.equal(await retry.count(), 0)
})

test('long vessel names wrap and search pagination has named keyboard controls', async (t) => {
  const name = 'Ž'.repeat(100)
  const p = await setup(t, {
    [api]: (send, params) =>
      send({
        ...list(813),
        count: 25,
        results: [{ ...vessel(813), name: params.get('page') === '2' ? 'Pučina' : name }],
      }),
  })
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto('/')
  const link = p.getByRole('link', { name, exact: true })
  await link.waitFor()
  assert.ok(await link.evaluate((el) => el.scrollWidth <= el.clientWidth))
  const pages = p.getByRole('navigation', { name: 'Stranice rezultata' })
  await button(pages, 'Sljedeća stranica').press('Enter')
  await p.getByRole('link', { name: 'Pučina' }).waitFor()
  await button(pages, 'Prethodna stranica').press('Enter')
  await link.waitFor()
})

test('a late filter error leaves the focused mobile search field above the sticky actions', async (t) => {
  const gate = Promise.withResolvers()
  const p = await setup(t, {
    '/api/ports/': async (send) => {
      await gate.promise
      return send({}, 503)
    },
  })
  await p.setViewportSize({ width: 320, height: 480 })
  await p.goto('/')
  const dialog = p.getByRole('dialog')
  const name = dialog.getByLabel('Pretraga po nazivu')
  try {
    await button(p, 'Filtri').click()
    await name.fill('Mar')
  } finally {
    gate.resolve()
  }
  await dialog.getByRole('alert').waitFor({ timeout: 15000 })
  assert.equal(await name.inputValue(), 'Mar')
  assert.ok(await name.evaluate((el) => el === document.activeElement))
  const alert = await dialog.getByRole('alert').boundingBox()
  const form = await dialog.locator('form').boundingBox()
  assert.ok(form.y >= alert.y + alert.height + 16)
  const field = await name.boundingBox()
  const header = await dialog.locator('.mantine-Modal-header').boundingBox()
  const actions = await button(dialog, 'Primijeni filtre').locator('..').boundingBox()
  assert.ok(
    field.y >= header.y + header.height && field.y + field.height <= actions.y,
    JSON.stringify({ header, field, actions }),
  )
})

test('pagination keeps touch targets and switches from a compact label to numbered pages', async (t) => {
  const p = await setup(t, {
    [api]: (send) => send({ ...list(813), count: 200 }),
  })
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto('/?page=5')
  const pages = p.getByRole('navigation', { name: 'Stranice rezultata' })
  const current = pages.getByText('5 / 9', { exact: true })
  await current.waitFor()
  const next = button(pages, 'Sljedeća stranica')
  assert.ok((await next.boundingBox()).height >= 44)
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
  await p.setViewportSize({ width: 768, height: 640 })
  await button(pages, 'Stranica 4').waitFor()
  const adjacent = button(pages, 'Stranica 6')
  await adjacent.waitFor()
  assert.ok((await adjacent.boundingBox()).width >= 44)
  await p.setViewportSize({ width: 320, height: 640 })
  await current.waitFor()
  assert.equal(await adjacent.isVisible(), false)
  assert.equal(new URL(p.url()).searchParams.get('page'), '5')
})

test('removing each applied filter preserves ordering and resets the page in the URL and request', async (t) => {
  const requests = []
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      return send({ ...list(5), count: 41 })
    },
    '/api/ports/': (send) => send([{ id: 94, name: 'Pula' }]),
    '/api/categories/': (send) => send([{ id: 35, name: 'Gumenjak' }]),
    '/api/companies/': (send) =>
      send({ results: [{ id: 89, name: 'Val' }], count: 1, next: null, previous: null }),
  })
  const params = new URLSearchParams(
    dates +
      '&search=Bro%26d&port=94&company=89&category=35&people=11&min_price=0&max_price=375.5&ordering=-daily_price&page=2',
  )
  await p.goto('/?' + params)
  await card(p, 5).waitFor()
  for (const [field, label] of [
    ['port', 'luku: Pula'],
    ['company', 'tvrtku: Val'],
    ['category', 'kategoriju: Gumenjak'],
    ['people', 'broj osoba: Najmanje 11 osoba'],
    ['price_range', 'raspon cijena: 0,00 € – 375,50 €'],
    ['search', 'naziv: „Bro&d”'],
    ['start_date', 'termin:'],
  ]) {
    const chip = button(p, 'Ukloni ' + label)
    await chip.press('Enter')
    await chip.waitFor({ state: 'detached' })
    await card(p, 5).waitFor()
    params.delete('page')
    if (field === 'price_range') {
      params.delete('min_price')
      params.delete('max_price')
    } else {
      params.delete(field)
    }
    if (field === 'start_date') params.delete('end_date')
    assert.deepEqual(Object.fromEntries(new URL(p.url()).searchParams), Object.fromEntries(params))
    assert.deepEqual(requests.at(-1), { ...Object.fromEntries(params), page_size: '24' })
  }
  await p.reload()
  await card(p, 5).waitFor()
  assert.equal(
    await p.getByRole('combobox', { name: 'Sortiranje' }).inputValue(),
    'Cijena: najviša prvo',
  )
})

test('Back and the results link restore the selected card after refresh, including a removed result', async (t) => {
  let removed = false
  const p = await setup(t, {
    [api]: (send) =>
      send({ ...list(11, 12, 13, 14, ...(removed ? [] : [5]), 16, 17, 18), count: 48 }),
  })
  await p.setViewportSize({ width: 375, height: 660 })
  const url = '/?people=3&ordering=length_m&page=2'
  await p.goto(url)
  const target = card(p, 5)
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const y = (await target.boundingBox()).y
  const back = p.getByRole('link', { name: /Natrag na rezultate/ })
  await target.press('Enter')
  await back.waitFor()
  await p.goBack()
  await target.and(p.locator(':focus')).waitFor()
  assert.equal(p.url(), origin + url)
  assert(Math.abs((await target.boundingBox()).y - y) < 2)
  await p.goForward()
  await back.click()
  await target.and(p.locator(':focus')).waitFor()
  assert.equal(p.url(), origin + url)
  assert(Math.abs((await target.boundingBox()).y - y) < 2)
  await target.click()
  await back.waitFor()
  removed = true
  await back.click()
  await p.locator('section[aria-labelledby="search-results-title"]:focus').waitFor()
  assert.equal(await target.count(), 0)
  await card(p, 11).waitFor()
})

test('different photo ratios, long values and unavailable photos keep cards aligned', async (t) => {
  const long = 'DugiNaziv'.repeat(10)
  const p = await setup(t, {
    [api]: (send) =>
      send({
        count: 4,
        results: [
          { ...vessel(10), name: long, thumbnail: '/portrait.svg' },
          { ...vessel(12), thumbnail: '/wide.svg', cabins: 0 },
          { ...vessel(13), thumbnail: '/broken.svg', company: { id: 99, name: long } },
          { ...vessel(14), length_m: null, cabins: null, max_people: null },
        ],
      }),
  })
  await p.route('**/*.svg', (route) => {
    if (route.request().url().endsWith('broken.svg')) return route.abort()
    const portrait = route.request().url().endsWith('portrait.svg')
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${portrait ? 240 : 1200}" height="600"/>`,
    })
  })
  await p.goto('/?search=' + long)
  const cards = p.getByRole('article')
  await cards.nth(2).getByText('Fotografija nije dostupna').waitFor()
  await cards.nth(3).getByText('Fotografija nije dostupna').waitFor()
  await cards.nth(1).getByText('Bez kabina').waitFor()
  assert.doesNotMatch(await cards.nth(3).innerText(), /null|NaN|undefined|kabina/)
  for (const width of [1280, 992, 991, 820, 768, 767, 375, 320]) {
    await p.setViewportSize({ width, height: 600 })
    await p.waitForFunction((mobile) => !!document.querySelector('form') !== mobile, width < 768)
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width)
    for (const i of [0, 1]) {
      const img = cards.nth(i).locator('img')
      const box = await img.boundingBox()
      assert(Math.abs(box.width - 2 * box.height) < 1)
      assert(
        await img.evaluate(
          (el) => el.naturalWidth > 0 && getComputedStyle(el).objectFit === 'cover',
        ),
      )
    }
    if (width >= 768) {
      const prices = await p
        .getByText('/ dan', { exact: true })
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().y))
      assert.equal(prices.length, 4)
      assert.equal(prices[0], prices[1])
    }
  }
})

test('a late results refresh on Back leaves the focused search draft alone', async (t) => {
  const gate = Promise.withResolvers()
  let returning = false
  const p = await setup(t, {
    [api]: async (send) => {
      if (returning) await gate.promise
      return send(returning ? list(5, 6) : list(5))
    },
  })
  await p.goto('/' + dates)
  await card(p, 5).click()
  await p.getByRole('link', { name: /Natrag na rezultate/ }).waitFor()
  returning = true
  try {
    await p.goBack()
    await p.getByText('Učitavanje rezultata…').waitFor()
    await button(p, 'Više filtara').click()
    const field = p.getByLabel('Pretraga po nazivu')
    await field.fill('Bonaca')
    gate.resolve()
    await card(p, 6).waitFor()
    await afterPaint(p)
    assert.equal(await field.inputValue(), 'Bonaca')
    assert(await field.evaluate((el) => el === document.activeElement))
  } finally {
    gate.resolve()
  }
})

test('moving to the next filter before the next paint keeps Enter on that filter', async (t) => {
  const p = await setup(t)
  await p.goto('/?people=4&search=Val&ordering=name')
  await card(p, 5).waitFor()
  const first = button(p, 'Ukloni broj osoba')
  const next = button(p, 'Ukloni naziv')
  // Focus the next button as soon as the first disappears, before the next animation frame.
  await next.evaluate((nextButton) => {
    const observer = new MutationObserver(() => {
      observer.disconnect()
      nextButton.focus()
    })
    observer.observe(nextButton.parentElement, { childList: true })
  })
  await first.press('Enter')
  await first.waitFor({ state: 'detached' })
  await card(p, 5).waitFor()
  await afterPaint(p)
  assert(await next.evaluate((el) => el === document.activeElement))
  await p.keyboard.press('Enter')
  await next.waitFor({ state: 'detached' })
  assert.equal(p.url(), origin + '/?ordering=name')
})

test('24 vessels fit one search page while the company still uses pages of 20', async (t) => {
  const requests = []
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      const size = Number(params.get('page_size') ?? 20)
      const offset = (Number(params.get('page') ?? 1) - 1) * size
      const ids = Array.from({ length: 24 }, (_, i) => i + 5)
      return send({ ...list(...ids.slice(offset, offset + size)), count: 24 })
    },
  })
  await p.goto('/?company=5&page=1')
  await card(p, 28).waitFor()
  assert.equal(await p.getByRole('article').count(), 24)
  assert.equal(await p.getByRole('navigation', { name: 'Stranice rezultata' }).count(), 0)
  assert.deepEqual(requests.at(-1), { company: '5', page: '1', page_size: '24' })
  await p
    .getByRole('link', { name: /Tvrtka 5/ })
    .first()
    .click()
  const pages = p.getByRole('navigation', { name: 'Stranice plovila tvrtke' })
  await pages.waitFor()
  assert.equal(await p.getByRole('article').count(), 20)
  assert.deepEqual(requests.at(-1), { company: '5', page: '1' })
  await button(pages, 'Sljedeća stranica').click()
  await card(p, 28).waitFor()
  assert.equal(await p.getByRole('article').count(), 4)
  assert.deepEqual(requests.at(-1), { company: '5', page: '2' })
})

for (const mobile of [false, true]) {
  test(`late 404 keeps the ${mobile ? 'mobile' : 'desktop'} draft and focus while recovering page one`, async (t) => {
    const gate = Promise.withResolvers()
    let returning = false
    const p = await setup(t, {
      [api]: async (send, params) => {
        if (!params.has('page')) return send(list(6))
        if (!returning) return send({ ...list(5), count: 25 })
        await gate.promise
        return send({ code: 'not_found', detail: 'Nema stranice.', errors: null }, 404)
      },
    })
    if (mobile) await p.setViewportSize({ width: 375, height: 720 })
    await p.goto('/' + dates + '&ordering=-daily_price&page=2')
    await card(p, 5).click()
    await p.getByRole('link', { name: /Natrag na rezultate/ }).waitFor()
    returning = true
    const field = p.getByLabel('Pretraga po nazivu')
    try {
      await p.goBack()
      await p.getByText('Učitavanje rezultata…').waitFor()
      if (mobile) await button(p, 'Filtri (1)').click()
      else await button(p, 'Više filtara').click()
      await field.fill('Bonaca')
    } finally {
      gate.resolve()
    }
    await p.waitForURL(origin + '/' + dates + '&ordering=-daily_price')
    await p.locator('[data-vessel-id="6"]').waitFor({ state: 'attached' })
    await afterPaint(p)
    assert.equal(await field.inputValue(), 'Bonaca')
    assert(await field.evaluate((el) => el === document.activeElement))
    await p.keyboard.type(' II')
    await button(p, mobile ? 'Primijeni filtre' : 'Pretraži').click()
    await p.waitForURL((url) => url.searchParams.get('search') === 'Bonaca II')
    assert.equal(new URL(p.url()).searchParams.has('page'), false)
  })
}

for (const moveFocus of [false, true]) {
  test(`offline return waits for card 17 after reconnect, moved focus: ${moveFocus}`, async (t) => {
    const p = await setup(t, {
      [api]: (send) => send(list(...Array.from({ length: 16 }, (_, i) => i + 10), 5, 6, 7, 8)),
    })
    await p.setViewportSize({ width: 375, height: 660 })
    await p.goto('/' + dates)
    const target = card(p, 5)
    await target.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const y = (await target.boundingBox()).y
    await target.click()
    await p.getByRole('link', { name: /Natrag na rezultate/ }).waitFor()
    await p.context().setOffline(true)
    await p.waitForFunction(() => !navigator.onLine)
    await p.goBack()
    await p.getByText(/Nema veze s poslužiteljem/).waitFor()
    await afterPaint(p)
    const chip = button(p, 'Ukloni termin')
    if (moveFocus) await chip.focus()
    await p.context().setOffline(false)
    await target.waitFor()
    await afterPaint(p)
    const expected = moveFocus ? chip : target
    assert(await expected.evaluate((el) => el === document.activeElement))
    if (!moveFocus) assert(Math.abs((await target.boundingBox()).y - y) < 2)
  })
}

for (const scenario of ['slow response', 'reconnect', 'missing page']) {
  test(`mobile Filters keeps keyboard focus on Back: ${scenario}`, async (t) => {
    const gate = Promise.withResolvers()
    let returning = false
    const p = await setup(t, {
      [api]: async (send, params) => {
        if (returning) {
          await gate.promise
          if (scenario === 'missing page' && params.has('page')) {
            return send({ code: 'not_found', detail: 'Nema stranice.', errors: null }, 404)
          }
        }
        const ids = Array.from({ length: 16 }, (_, i) => i + 10)
        return send({ ...list(...ids, 5, 6), count: params.has('page') ? 42 : 18 })
      },
    })
    await p.setViewportSize({ width: 375, height: 660 })
    await p.goto('/' + dates + (scenario === 'missing page' ? '&page=2' : ''))
    await card(p, 5).click()
    await p.getByRole('link', { name: /Natrag na rezultate/ }).waitFor()
    returning = true
    const filters = button(p, 'Filtri (1)')
    let y
    try {
      if (scenario === 'reconnect') {
        await p.context().setOffline(true)
        await p.waitForFunction(() => !navigator.onLine)
      }
      await p.goBack()
      await p
        .getByText(scenario === 'reconnect' ? /Nema veze s poslužiteljem/ : /Učitavanje rezultata/)
        .waitFor()
      for (
        let i = 0;
        i < 10 && !(await filters.evaluate((el) => el === document.activeElement));
        i++
      ) {
        await p.keyboard.press('Tab')
      }
      assert(await filters.evaluate((el) => el === document.activeElement))
      y = await p.evaluate(() => scrollY)
    } finally {
      gate.resolve()
      if (scenario === 'reconnect') await p.context().setOffline(false)
    }
    await card(p, 5).waitFor()
    await afterPaint(p)
    assert(await filters.evaluate((el) => el === document.activeElement))
    assert.equal(await p.evaluate(() => scrollY), y)
    await p.keyboard.press('Enter')
    await p.getByRole('dialog', { name: 'Filtri' }).waitFor()
  })
}

test('price filters accept Croatian decimals and reject a reversed range before searching', async (t) => {
  const p = await setup(t)
  await p.goto('/')
  await card(p, 5).waitFor()
  await button(p, 'Više filtara').click()
  const min = p.getByLabel('Najniža cijena')
  const max = p.getByLabel('Najviša cijena')
  await min.pressSequentially('250,75')
  await max.pressSequentially('250.50')
  await button(p, 'Pretraži').click()
  await p.getByText(/Najviša cijena mora/).waitFor()
  assert.equal(await min.evaluate((el) => document.activeElement === el), true)
  assert.equal(new URL(p.url()).search, '')
  await max.fill('420,50')
  await button(p, 'Pretraži').click()
  await button(p, 'Ukloni raspon cijena: 250,75 € – 420,50 €').waitFor()
  const params = new URL(p.url()).searchParams
  assert.equal(params.get('min_price'), '250.75')
  assert.equal(params.get('max_price'), '420.5')
})

test('clear controls in the mobile filters have names, usable targets and preserve the other values', async (t) => {
  const p = await setup(t, { '/api/ports/': (send) => send([{ id: 94, name: 'Split' }]) })
  await p.setViewportSize({ width: 320, height: 540 })
  await p.goto('/' + dates + '&port=94')
  await button(p, /^Filtri/).click()
  for (const name of ['Ukloni datum početka', 'Ukloni datum završetka', 'Poništi luku']) {
    const clear = button(p, name)
    await clear.waitFor()
    const box = await clear.boundingBox()
    assert.ok(box.width >= 44 && box.height >= 44)
    const icon = await clear.locator('svg').boundingBox()
    assert.ok(icon.width <= 20 && icon.height <= 20)
    assert.equal(
      await clear.evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgba(0, 0, 0, 0)',
    )
  }
  await button(p, 'Poništi luku').press('Enter')
  const port = p.getByRole('combobox', { name: 'Luka preuzimanja' })
  await port.and(p.locator(':focus')).waitFor()
  await p.keyboard.press('Tab')
  await p.getByLabel('Najmanje osoba').and(p.locator(':focus')).waitFor()
  await button(p, 'Primijeni filtre').click()
  await p.waitForURL('/' + dates)
})

test('pointer clear on an unfocused select filter keeps the idle border', async (t) => {
  const p = await setup(t, {
    '/api/ports/': (send) => send([{ id: 94, name: 'Split' }]),
    '/api/categories/': (send) => send([{ id: 1, name: 'Jedrilica' }]),
  })
  await p.goto('/?port=94&category=1')
  const port = p.getByRole('combobox', { name: 'Luka preuzimanja' })
  const category = p.getByRole('combobox', { name: 'Kategorija plovila' })
  await port.waitFor()
  const idle = await border(p.getByLabel('Pretraga po nazivu'))
  await button(p, 'Poništi luku').click()
  assert.equal(await port.inputValue(), '')
  assert.equal(await border(port), idle)
  assert.equal(await port.evaluate((el) => el === document.activeElement), false)
  await button(p, 'Poništi kategoriju').focus()
  await p.keyboard.press('Space')
  await category.and(p.locator(':focus')).waitFor()
  assert.equal(await category.inputValue(), '')
})

test('calendars use the field label and the mobile dialog adds no banner', async (t) => {
  const p = await setup(t)
  await p.setViewportSize({ width: 375, height: 720 })
  await p.goto('/')
  await button(p, 'Filtri').click()
  assert.equal(await p.getByRole('banner').count(), 1)
  await start(p).click()
  await p.getByRole('dialog', { name: 'Termin od', exact: true }).waitFor()
  await day(p, '2027-06-12').click()
  await p.getByRole('dialog', { name: 'Termin do', exact: true }).waitFor()
})

test('Back restores the original position after clicking the visible top of a card', async (t) => {
  const p = await setup(t, { [api]: (send) => send(list(5, 6, 7, 8, 9, 10)) })
  await p.setViewportSize({ width: 1280, height: 480 })
  await p.goto('/')
  const target = card(p, 5)
  await target.waitFor()
  await p.evaluate(() => window.scrollTo(0, 30))
  const before = await p.evaluate(() => scrollY)
  const photo = p.getByRole('article').first()
  const box = await photo.boundingBox()
  assert((await target.boundingBox()).y > 480)
  await p.mouse.click(box.x + 80, box.y + 55)
  await p.getByRole('link', { name: /Natrag na rezultate/ }).waitFor()
  await p.goBack()
  await target.and(p.locator(':focus')).waitFor()
  assert.ok(Math.abs((await p.evaluate(() => scrollY)) - before) < 2)
})

test('PR 4: inverted URL prices block fetch and offer swap/clear (#083, #259)', async (t) => {
  const requests = []
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      return send(list(5))
    },
  })
  await p.goto('/?search=Bonaca&min_price=600&max_price=100')
  await p.getByRole('alert').filter({ hasText: 'Raspon cijena nije valjan' }).waitFor()
  assert.equal(requests.length, 0)
  await button(p, 'Zamijeni granice').click()
  await p.waitForURL(origin + '/?search=Bonaca&min_price=100&max_price=600')
  await card(p, 5).waitFor()
  assert.deepEqual(requests.at(-1), {
    page_size: '24',
    search: 'Bonaca',
    min_price: '100',
    max_price: '600',
  })
})

test('PR 4: removing a chip preserves unapplied draft and dirty notice appears (#258, #135)', async (t) => {
  const p = await setup(t, {
    '/api/ports/': (send) => send([{ id: 1, name: 'Split' }]),
  })
  await p.goto('/?min_price=100')
  await card(p, 5).waitFor()
  await button(p, 'Manje filtara').waitFor()
  const search = p.getByLabel('Pretraga po nazivu')
  await search.fill('Otok sunca')
  await p.getByText('Filtri su izmijenjeni. Primijenite ih za nove rezultate.').waitFor()
  await button(p, 'Ukloni najnižu cijenu').click()
  assert.equal(await search.inputValue(), 'Otok sunca')
  assert.equal(new URL(p.url()).searchParams.has('min_price'), false)
})

test('PR 4: paginated companies load all pages and unavailable company shows alert (#256, #084)', async (t) => {
  const p = await setup(t, {
    '/api/companies/': (send, params) => {
      if (params.get('page') === '2') {
        return send({
          count: 2,
          next: null,
          previous: '/api/companies/?page_size=100',
          results: [{ id: 2, name: 'Druga tvrtka', address: '', email: 'b@x.hr', phone: '2' }],
        })
      }
      return send({
        count: 2,
        next: '/api/companies/?page=2&page_size=100',
        previous: null,
        results: [{ id: 1, name: 'Prva tvrtka', address: '', email: 'a@x.hr', phone: '1' }],
      })
    },
    '/api/companies/999/': (send) => send({}, 404),
  })
  await p.goto('/?company=999')
  await p.getByRole('status').filter({ hasText: 'Odabrana tvrtka više nije dostupna.' }).waitFor()
  await button(p, 'Ukloni filtar tvrtke').click()
  assert.equal(new URL(p.url()).searchParams.has('company'), false)
  await afterPaint(p)
  await p.getByRole('combobox', { name: 'Tvrtka' }).click()
  await p.getByRole('option', { name: 'Druga tvrtka' }).waitFor()
})

test('PR 4: card shows whole-stay estimate when dates are active (#036)', async (t) => {
  const p = await setup(t)
  await p.goto('/?start_date=2027-06-12&end_date=2027-06-15')
  await p.setViewportSize({ width: 1366, height: 850 })
  await card(p, 5).waitFor()
  const price = await p.getByText('/ dan', { exact: true }).first().boundingBox()
  assert.ok(price.y + price.height <= 850)
  await p
    .getByText(/3 dana bez dodataka: 450,00/)
    .first()
    .waitFor()
})

test('PR 4: slow loading banner cancels previous request and retries (#104)', async (t) => {
  let attempt = 0
  let hold = true
  const p = await setup(t, {
    [api]: async (send) => {
      attempt += 1
      if (hold) {
        await new Promise(() => {})
      }
      return send(list(5))
    },
  })
  await p.clock.install({ time: new Date('2027-06-05T12:00:00Z') })
  await p.goto('/', { waitUntil: 'domcontentloaded' })
  await p.getByText('Učitavanje rezultata…').waitFor()
  await p.clock.runFor(4500)
  await p
    .getByRole('status')
    .filter({ hasText: 'Učitavanje traje dulje nego uobičajeno.' })
    .waitFor()
  hold = false
  await button(p, 'Pokušaj ponovno').click()
  await card(p, 5).waitFor()
  assert.ok(attempt >= 2)
})

test('PR 4: Escape inside mobile filter date picker closes only the calendar (#008)', async (t) => {
  const p = await setup(t)
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto('/')
  await button(p, 'Filtri').click()
  const dialog = p.getByRole('dialog', { name: 'Filtri' })
  for (const field of [start(p), end(p)]) {
    await field.press('Enter')
    await p.locator('[data-dates-dropdown]').waitFor()
    // Reproduce Escape delivered to the expanded button before focus enters the popover.
    await field.dispatchEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await p.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
    assert.ok(await dialog.isVisible())
  }
  await start(p).click()
  await p.getByRole('dialog', { name: 'Termin od', exact: true }).waitFor()
  await p.keyboard.press('Escape')
  await p.getByRole('dialog', { name: 'Termin od', exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await dialog.isVisible(), true)
})

test('desktop has one reset action for an empty search and can collapse active secondary filters', async (t) => {
  const p = await setup(t, { [api]: (send) => send(list()) })
  await p.goto('/?search=Jugo')
  await p.getByText('Promijenite datume ili uklonite neki filtar.').waitFor()
  assert.equal(await button(p, 'Ukloni filtre').count(), 1)
  await button(p, 'Manje filtara').click()
  await button(p, 'Više filtara').click()
  await button(p, 'Ukloni filtre').click()
  await p.waitForURL(origin + '/')
  await p.getByRole('heading', { name: 'Trenutačno nema plovila' }).waitFor()
  assert.equal(await button(p, 'Ukloni filtre').count(), 0)
})

test('PR 4: secondary filter toggle shows active count and re-expands on Back (#260, #030)', async (t) => {
  const p = await setup(t, { [api]: (send) => send(list(5)) })
  await p.goto('/')
  await card(p, 5).waitFor()
  await button(p, 'Više filtara').click()
  await p.getByLabel('Pretraga po nazivu').fill('Bonaca')
  await button(p, 'Pretraži').click()
  await p.waitForURL(origin + '/?search=Bonaca')
  await p.getByRole('button', { name: 'Manje filtara', exact: true }).click()
  await p.getByRole('button', { name: 'Više filtara (1)', exact: true }).waitFor()
  await p.goBack()
  await p.waitForURL(origin + '/')
  await p.getByRole('button', { name: 'Više filtara', exact: true }).waitFor()
  await p.goForward()
  await p.waitForURL(origin + '/?search=Bonaca')
  await p.getByRole('button', { name: 'Manje filtara', exact: true }).waitFor()
  assert.equal(await p.getByLabel('Pretraga po nazivu').isVisible(), true)
})

test('PR 4: raw invalid price inputs like 1e9 and -25 stay verbatim and never coerce (#259)', async (t) => {
  const requests = []
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      return send(list(5))
    },
  })
  await p.goto('/')
  await card(p, 5).waitFor()
  const initialCount = requests.length
  await button(p, 'Više filtara').click()
  const min = p.getByLabel('Najniža cijena (€ / dan)')
  const max = p.getByLabel('Najviša cijena (€ / dan)')
  await min.fill('1e9')
  await max.fill('-25')
  assert.equal(await min.inputValue(), '1e9')
  assert.equal(await max.inputValue(), '-25')
  await button(p, 'Pretraži').click()
  await p.getByText('Unesite valjani iznos bez eksponentskog zapisa.').waitFor()
  await p.getByText('Unesite nenegativan iznos s najviše dvije decimale.').waitFor()
  assert.equal(await min.inputValue(), '1e9')
  assert.equal(await max.inputValue(), '-25')
  assert.equal(requests.length, initialCount)

  // URL with invalid scientific notation shows verbatim value and blocks fetch.
  const urlRequests = []
  const p2 = await setup(t, {
    [api]: (send, params) => {
      urlRequests.push(Object.fromEntries(params))
      return send(list(5))
    },
  })
  await p2.goto('/?min_price=1e9')
  assert.equal(await p2.getByLabel('Najniža cijena (€ / dan)').inputValue(), '1e9')
  await p2.getByRole('alert').filter({ hasText: 'Raspon cijena nije valjan' }).waitFor()
  assert.equal(urlRequests.length, 0)
})

test('PR 4: browser Back after removing a chip restores removed filter alongside unapplied edits (#258, #135)', async (t) => {
  const requests = []
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      return send(list(5))
    },
  })
  await p.goto('/?people=2&search=Jugo')
  await card(p, 5).waitFor()
  await p.getByLabel('Pretraga po nazivu').fill('Otok sunca')
  await button(p, 'Ukloni broj osoba: Najmanje 2 osobe').click()
  await p.waitForURL(origin + '/?search=Jugo')
  await p.goBack()
  await p.waitForURL(origin + '/?people=2&search=Jugo')
  assert.equal(await p.getByLabel('Najmanje osoba').inputValue(), '2')
  assert.equal(await p.getByLabel('Pretraga po nazivu').inputValue(), 'Otok sunca')
  const applied = p.waitForResponse((res) => {
    const url = new URL(res.url())
    return (
      url.pathname === api &&
      url.searchParams.get('people') === '2' &&
      url.searchParams.get('search') === 'Otok sunca'
    )
  })
  await button(p, 'Pretraži').click()
  await p.waitForURL((url) => {
    return url.searchParams.get('people') === '2' && url.searchParams.get('search') === 'Otok sunca'
  })
  await applied
  assert.deepEqual(requests.at(-1), {
    page_size: '24',
    people: '2',
    search: 'Otok sunca',
  })
})

test('PR 4: swap and clear price bounds preserve unapplied search draft (#083, #258)', async (t) => {
  const requests = []
  const p = await setup(t, {
    [api]: (send, params) => {
      requests.push(Object.fromEntries(params))
      return send(list(5))
    },
  })
  await p.goto('/?search=Bonaca&min_price=600&max_price=100')
  const search = p.getByLabel('Pretraga po nazivu')
  await search.fill('Otok sunca')
  const swapped = p.waitForResponse((res) => {
    const url = new URL(res.url())
    return (
      url.pathname === api &&
      url.searchParams.get('min_price') === '100' &&
      url.searchParams.get('max_price') === '600'
    )
  })
  await button(p, 'Zamijeni granice').click()
  await p.waitForURL(origin + '/?search=Bonaca&min_price=100&max_price=600')
  await swapped
  assert.equal(await search.inputValue(), 'Otok sunca')
  assert.equal(requests.at(-1).search, 'Bonaca')

  await p.goto('/?search=Bonaca&min_price=1e9')
  await p.getByLabel('Pretraga po nazivu').fill('Otok sunca')
  const cleared = p.waitForResponse((res) => {
    const url = new URL(res.url())
    return url.pathname === api && !url.searchParams.has('min_price')
  })
  await button(p, 'Ukloni cijene').click()
  await p.waitForURL(origin + '/?search=Bonaca')
  await cleared
  assert.equal(await p.getByLabel('Pretraga po nazivu').inputValue(), 'Otok sunca')
  assert.equal(requests.at(-1).search, 'Bonaca')
})
