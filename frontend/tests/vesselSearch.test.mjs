import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDate } from '../src/utils/format.ts'
import { button, dates, origin, setup, vessel } from './vesselBrowser.mjs'

const start = (p) => p.getByLabel('Termin od', { exact: true })
const end = (p) => p.getByLabel('Termin do', { exact: true })
const day = (p, date) => p.getByRole('button', { name: formatDate(date), exact: true })
const card = (p, id) => p.getByRole('link', { name: 'Plovilo ' + id, exact: true })
const list = (...ids) => ({
  count: ids.length,
  results: ids.map(vessel),
  next: null,
  previous: null,
})
const api = '/api/vessels/'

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
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  await button(p, 'Pretraži').click()
  await p.getByText('Odaberite kraj termina.').waitFor()
  assert.equal(p.url(), origin + '/?people=3&page=2')
  assert(requests.every((query) => !query.start_date && !query.end_date))
  await end(p).click()
  assert(await day(p, '2027-06-12').isDisabled())
  await day(p, '2027-06-17').click()
  await button(p, 'Pretraži').click()
  const summary = p.getByText('1 plovilo slobodno 12.–17. 6.', { exact: true })
  await summary.waitFor()
  const expected = { people: '3', start_date: '2027-06-12', end_date: '2027-06-17' }
  assert.deepEqual(requests.at(-1), expected)
  assert.deepEqual(Object.fromEntries(new URL(p.url()).searchParams), expected)
  assert.equal(await card(p, 6).count(), 0)
  await p.reload()
  await summary.waitFor()
  assert.match(await start(p).innerText(), /12\. 6\. 2027\./)
  assert.match(await end(p).innerText(), /17\. 6\. 2027\./)
  await card(p, 5).click()
  await p.getByText('Procjena ukupno').waitFor()
  assert.deepEqual(Object.fromEntries(new URL(p.url()).searchParams), {
    ...expected,
    from: 'search',
  })
  await p.getByRole('link', { name: /Natrag na rezultate/ }).click()
  await summary.waitFor()
  await button(p, 'Ukloni filtre').click()
  await card(p, 6).waitFor()
  assert.equal(p.url(), origin + '/')
  assert.deepEqual(requests.at(-1), {})
  await p.goBack()
  await summary.waitFor()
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
  await button(p, 'Zatvori filtre').click()
  await button(p, 'Filtri').click()
  assert.match(await end(p).innerText(), /13\. 6\. 2027\./)
  await start(p).click()
  await day(p, '2027-06-30').click()
  await p.getByRole('table').waitFor({ state: 'hidden' })
  await end(p).click()
  await day(p, '2027-07-01').click()
  await button(p, 'Primijeni filtre').click()
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  await p.getByText('Promijenite termin ili filtre.').waitFor()
  await p.getByText('0 plovila slobodno 30. 6. – 1. 7.').waitFor()
  await button(p, 'Ukloni filtre').click()
  await card(p, 5).waitFor()
  assert.equal(p.url(), origin + '/')
  await p.getByRole('button', { name: 'Filtri', exact: true }).waitFor()
})

test('changing dates hides previous results until the API responds and preserves dates on page two', async (t) => {
  const pending = Promise.withResolvers()
  const requests = []
  const p = await setup(t, {
    [api]: async (send, params) => {
      requests.push(Object.fromEntries(params))
      if (params.get('end_date') === '2027-06-13') return send(list(5))
      await pending.promise
      if (params.get('page') === '2') return send({ ...list(813), count: 21 })
      return send({ ...list(...Array.from({ length: 20 }, (_, i) => i + 10)), count: 21 })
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
    assert.equal(await p.getByText(/slobodno/).count(), 0)
  } finally {
    pending.resolve()
  }
  await p.getByText('21 plovilo slobodno 12.–17. 6.').waitFor()
  await p.getByRole('button', { name: '2', exact: true }).click()
  await card(p, 813).waitFor()
  const expected = { start_date: '2027-06-12', end_date: '2027-06-17', page: '2' }
  assert.deepEqual(requests.at(-1), expected)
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
    assert.deepEqual(requests.at(-1), { people: '2' })
  }
  await button(p, 'Pretraži').click()
  await p.waitForURL(origin + '/?people=2')
  await p.getByText('Termin nije primijenjen').waitFor({ state: 'hidden' })
})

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
  assert.equal(await p.getByText(/slobodno/).count(), 0)
  assert.equal(await card(p, 813).count(), 0)
  response = 'busy'
  await button(p, 'Pokušaj ponovno').click()
  await p.getByText('Promijenite termin ili filtre.').waitFor()
  assert.equal(requests, initialRequests + 2)
})

test('returning to an earlier search restores its dates without the invalid draft', async (t) => {
  const p = await setup(t)
  await p.goto('/' + dates)
  await end(p).click()
  await day(p, '2027-06-17').click()
  await button(p, 'Pretraži').click()
  await p.getByText('41 plovilo slobodno 12.–17. 6.').waitFor()
  await button(p, 'Ukloni datum početka').click()
  await button(p, 'Pretraži').click()
  await p.getByText('Odaberite početak termina.').waitFor()
  assert(await start(p).evaluate((element) => element === document.activeElement))
  await p.goBack()
  await p.getByText('41 plovilo slobodno 12.–13. 6.').waitFor()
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
  await p.getByText('1 plovilo slobodno 12.–13. 6.').waitFor()
  await p.clock.fastForward(35_000)
  await p.getByText('Termin nije primijenjen').waitFor()
  assert.equal(await card(p, 813).getAttribute('href'), '/plovila/813?people=2&from=search')
  assert.deepEqual(requests.at(-1), { people: '2' })
  await start(p).click()
  assert(await day(p, '2027-06-12').isDisabled())
  assert(await day(p, '2027-06-13').isEnabled())
})
