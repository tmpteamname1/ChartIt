import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDate } from '../src/utils/format.ts'
import { button, setup, vessel } from './vesselBrowser.mjs'

const path = '/tvrtka/flota/5/nedostupnost'
const vesselApi = '/api/company/vessels/5/'
const api = `${vesselApi}unavailabilities/`
const service = {
  id: 1,
  start_date: '2027-06-22',
  end_date: '2027-06-24',
  reason: 'Servis motora',
}
const role = (value) => ({
  '/api/auth/me/': (send) =>
    send({ id: 1, first_name: 'Ana', last_name: 'Test', email: 'ana@example.com', role: value }),
})
const error = (code, detail, extra = {}) => ({ code, detail, errors: null, ...extra })
const save = (page) => button(page, 'Spremi razdoblje')
const field = (page, name) => page.getByRole('button', { name, exact: true })
const reason = (page) => page.getByLabel('Razlog')

async function pick(page, name, date) {
  await field(page, name).click()
  await page
    .getByRole('dialog', { name })
    .getByRole('button', { name: formatDate(date), exact: true })
    .click()
}

async function fill(page) {
  await pick(page, 'Početak', '2027-06-14')
  await pick(page, 'Kraj', '2027-06-16')
  await reason(page).fill(' Pregled opreme ')
}

// Keeps the periods like the server would and records every write.
async function open(t, { periods = [service], write, url = path, ...overrides } = {}) {
  const writes = []
  let rows = periods
  const page = await setup(t, {
    ...role('VLASNIK'),
    [vesselApi]: (send) => send({ ...vessel(5), name: 'Adria 38', is_active: true }),
    [api]: async (send, _, route) => {
      if (route.request().method() === 'GET') return send(rows)
      const body = route.request().postDataJSON()
      writes.push(body)
      const apply = () => {
        const saved = { id: 9, ...body }
        rows = [...rows, saved].sort((a, b) => a.start_date.localeCompare(b.start_date))
        return saved
      }
      if (write) return write({ send, route, apply, attempt: writes.length })
      return send(apply(), 201)
    },
    ...overrides,
  })
  await page.goto(url)
  return { page, writes }
}

test('the owner adds a period, sees it in the list and the form is cleared', async (t) => {
  const { page, writes } = await open(t)
  await page.getByRole('heading', { name: 'Nedostupnost plovila', exact: true }).waitFor()
  await page.getByText('Adria 38 · Split').waitFor()
  await page.getByText(/Kraj je prvi dan kada je plovilo ponovno dostupno/).waitFor()
  await fill(page)
  await save(page).click()

  const notice = page.getByRole('status').filter({
    hasText: 'Razdoblje 14. lip 2027. – 16. lip 2027. je dodano.',
  })
  await notice.waitFor()
  assert(await notice.evaluate((element) => element === document.activeElement))
  assert.deepEqual(writes, [
    { start_date: '2027-06-14', end_date: '2027-06-16', reason: 'Pregled opreme' },
  ])
  const rows = page.getByRole('table').getByRole('rowgroup').last().getByRole('row')
  await rows.nth(1).waitFor()
  assert.deepEqual(await rows.allInnerTexts(), [
    'Pregled opreme\t14. lip 2027.\t16. lip 2027.',
    'Servis motora\t22. lip 2027.\t24. lip 2027.',
  ])
  assert.equal(await reason(page).inputValue(), '')
  await field(page, 'Početak').getByText('Početak servisa').waitFor()
  await field(page, 'Kraj').getByText('Prvi slobodan dan').waitFor()
  assert.equal(await page.getByRole('columnheader').last().innerText(), 'Ponovno dostupno od')
})

test('a reservation conflict is shown as in the sketch and keeps the input', async (t) => {
  const { page, writes } = await open(t, {
    write: ({ send, apply, attempt }) =>
      attempt === 1
        ? send(
            error('period_unavailable', 'Termin se preklapa s rezervacijom #R-0241.', {
              reservation: { id: 241, start_date: '2027-06-12', end_date: '2027-06-17' },
            }),
            409,
          )
        : send(apply(), 201),
  })
  await fill(page)
  await save(page).click()
  const alert = page.getByRole('alert')
  await alert.getByText('Termin se preklapa s rezervacijom #R-0241.').waitFor()
  await alert
    .getByText(
      'Adria 38 je rezervirana: 12. lip 2027. – 17. lip 2027. Odaberite drugi početak ili kraj.',
    )
    .waitFor()
  assert(await alert.evaluate((element) => element === document.activeElement))
  assert.equal(await reason(page).inputValue(), ' Pregled opreme ')
  await field(page, 'Početak').getByText('14. 6. 2027.').waitFor()
  await field(page, 'Kraj').getByText('16. 6. 2027.').waitFor()
  assert(await save(page).isDisabled())

  // A later start drops the end that would now come before it.
  await pick(page, 'Početak', '2027-06-17')
  await alert.waitFor({ state: 'detached' })
  await field(page, 'Kraj').getByText('Prvi slobodan dan').waitFor()
  await pick(page, 'Kraj', '2027-06-18')
  await save(page).click()
  await page.getByText('Razdoblje 17. lip 2027. – 18. lip 2027. je dodano.').waitFor()
  assert.deepEqual(writes[1], {
    start_date: '2027-06-17',
    end_date: '2027-06-18',
    reason: 'Pregled opreme',
  })
})

test('missing dates and server field errors are shown beside the fields', async (t) => {
  const { page, writes } = await open(t, {
    write: ({ send }) =>
      send(
        {
          code: 'invalid',
          detail: 'Uneseni podaci nisu ispravni.',
          errors: { start_date: ['Razdoblje se preklapa s postojećom nedostupnošću.'] },
        },
        400,
      ),
  })
  await save(page).click()
  await page.getByText('Odaberite datum početka.').waitFor()
  await page.getByText('Odaberite datum kraja.').waitFor()
  await field(page, 'Početak').and(page.locator(':focus')).waitFor()
  assert.deepEqual(writes, [])

  await fill(page)
  assert.equal(await page.getByText('Odaberite datum početka.').count(), 0)
  await save(page).click()
  await page.getByText('Razdoblje se preklapa s postojećom nedostupnošću.').waitFor()
  await field(page, 'Početak').and(page.locator(':focus')).waitFor()
  assert.equal(await reason(page).inputValue(), ' Pregled opreme ')
})

test('past days and an end on the start day cannot be chosen', async (t) => {
  const { page } = await open(t)
  const day = (name, date) =>
    page.getByRole('dialog', { name }).getByRole('button', { name: formatDate(date), exact: true })
  await field(page, 'Početak').click()
  assert(await day('Početak', '2027-06-04').isDisabled())
  assert(await day('Početak', '2027-06-05').isEnabled())
  await day('Početak', '2027-06-14').click()
  await field(page, 'Kraj').click()
  assert(await day('Kraj', '2027-06-14').isDisabled())
  assert(await day('Kraj', '2027-06-15').isEnabled())
})

test('a double submit sends one request', async (t) => {
  const pending = Promise.withResolvers()
  const { page, writes } = await open(t, {
    write: async ({ send, apply }) => {
      await pending.promise
      return send(apply(), 201)
    },
  })
  await fill(page)
  await save(page).evaluate((element) => {
    element.click()
    element.click()
  })
  await page.waitForFunction(() => document.querySelector('main [type=submit]').disabled)
  pending.resolve()
  await page.getByText(/je dodano\.$/).waitFor()
  assert.equal(writes.length, 1)
})

test('a lost response keeps the input and refreshes the list', async (t) => {
  const { page, writes } = await open(t, {
    write: ({ route, apply }) => {
      apply()
      return route.abort('connectionreset')
    },
  })
  await fill(page)
  await save(page).click()
  await page
    .getByRole('alert')
    .getByText(/Ne možemo potvrditi je li razdoblje/)
    .waitFor()
  await page.getByRole('cell', { name: 'Pregled opreme' }).waitFor()
  assert.equal(await reason(page).inputValue(), ' Pregled opreme ')
  assert.equal(writes.length, 1)
})

test('an unknown vessel and a vessel of another company are not found', async (t) => {
  const missing = (send) => send(error('not_found', 'Traženi podaci nisu dostupni.'), 404)
  for (const options of [
    { [vesselApi]: missing, [api]: missing },
    { url: '/tvrtka/flota/abc/nedostupnost' },
  ]) {
    const { page } = await open(t, options)
    await page.getByText('Plovilo nije pronađeno').waitFor()
    assert.equal(await save(page).count(), 0)
    assert.equal(
      await page.getByRole('link', { name: 'Na flotu' }).getAttribute('href'),
      '/tvrtka/flota',
    )
  }
})

test('loading can be retried, an empty list is explained and employees have no access', async (t) => {
  let fail = true
  const { page } = await open(t, {
    [api]: (send) => (fail ? send(error('error', 'Greška.'), 400) : send([])),
  })
  await page
    .getByRole('alert')
    .getByText(/Podatke nije moguće učitati/)
    .waitFor()
  assert.equal(await save(page).count(), 0)
  fail = false
  await button(page, 'Pokušaj ponovno').click()
  await page.getByText('Nema razdoblja nedostupnosti').waitFor()

  const employee = await open(t, role('DJELATNIK'))
  await employee.page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
})

test('the table, cards and calendar fit every width', async (t) => {
  const { page } = await open(t, { periods: [{ ...service, reason: 'Š'.repeat(200) }] })
  for (const width of [320, 375, 767, 768, 991, 992, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.getByText('Š'.repeat(200)).filter({ visible: true }).waitFor()
    assert.equal(await page.getByRole('table').count(), width < 768 ? 0 : 1, String(width))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width)
  }
  await page.setViewportSize({ width: 320, height: 800 })
  await field(page, 'Početak').click()
  const box = await button(page, formatDate('2027-06-14')).boundingBox()
  assert(box.width >= 44 && box.height >= 44, JSON.stringify(box))
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

for (const [status, text] of [
  [403, 'Nemate pristup'],
  [404, 'Plovilo nije pronađeno'],
]) {
  const denied = (send) => send(error('denied', 'Nedostupno.'), status)

  test(`data hidden by a ${status} stays hidden when a later refresh fails`, async (t) => {
    let reply = null
    const read = (send) => (reply ? reply(send) : send([service]))
    const { page } = await open(t, { [api]: read })
    const refresh = async () => {
      const response = page.waitForResponse((item) => item.url().endsWith(api))
      await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
      await response
    }
    await page.getByRole('cell', { name: 'Servis motora' }).waitFor()
    reply = denied
    await refresh()
    await page.getByText(text).waitFor()
    reply = (send) => send(error('error', 'Greška.'), 400)
    await refresh()
    await page.waitForTimeout(150)
    await page.getByText(text).waitFor()
    assert.equal(await page.getByText('Servis motora').count(), 0)
  })

  test(`a save denied with ${status} hides the periods even if the refresh fails`, async (t) => {
    let failing = false
    const { page } = await open(t, {
      [api]: (send, _, route) => {
        if (route.request().method() === 'POST') {
          failing = true
          return denied(send)
        }
        return failing ? send(error('error', 'Greška.'), 400) : send([service])
      },
    })
    await fill(page)
    await save(page).click()
    await page.getByText(text).waitFor()
    await page.waitForTimeout(150)
    assert.equal(await page.getByText('Servis motora').count(), 0)
    assert.equal(await save(page).count(), 0)
  })
}

async function submitPendingPeriod(page) {
  await fill(page)
  const started = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith(api),
  )
  await save(page).click()
  return started
}

for (const status of [201, 403, 404]) {
  test(`a late POST ${status} leaves the next owner's period and draft intact`, async (t) => {
    let user = 1
    let reads = 0
    const pending = Promise.withResolvers()
    const { page } = await open(t, {
      '/api/auth/me/': (send) =>
        send({
          id: user,
          first_name: 'Ana',
          last_name: 'Test',
          email: 'ana@example.com',
          role: 'VLASNIK',
        }),
      [api]: async (send, _, route) => {
        if (route.request().method() === 'GET') {
          reads++
          return send([{ ...service, reason: user === 1 ? service.reason : 'Bojanje trupa' }])
        }
        await pending.promise
        return status === 201
          ? send({ id: 9, ...route.request().postDataJSON() }, status)
          : send(error('denied', 'Nedostupno.'), status)
      },
    })
    const request = await submitPendingPeriod(page)
    user = 2
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await page.getByRole('cell', { name: 'Bojanje trupa' }).waitFor()
    assert.equal(await reason(page).inputValue(), '')
    await fill(page)
    await reason(page).fill('Novi vlasnik')
    const before = reads
    pending.resolve()
    await (await request.response()).finished()
    await page.waitForTimeout(150)
    assert.equal(await reason(page).inputValue(), 'Novi vlasnik')
    await field(page, 'Početak').getByText('14. 6. 2027.').waitFor()
    await field(page, 'Kraj').getByText('16. 6. 2027.').waitFor()
    assert.equal(reads, before)
    assert.equal(await page.getByText(/je dodano/).count(), 0)
  })
}

for (const refresh of ['failed', 'pending']) {
  test(`a late period 403 hides the same owner's fleet during a ${refresh} refresh`, async (t) => {
    const fleetApi = '/api/company/vessels/'
    const boat = { ...vessel(5), is_active: true }
    const pending = Promise.withResolvers()
    const stale = Promise.withResolvers()
    let returning = false
    let denied = false
    const { page } = await open(t, {
      url: '/tvrtka/flota',
      write: async ({ send }) => {
        await pending.promise
        denied = true
        return send(error('permission_denied', 'Nemate pristup.'), 403)
      },
      [fleetApi]: async (send) => {
        if (denied) return send({}, 400)
        if (returning) {
          if (refresh === 'failed') return send({}, 400)
          await stale.promise
        }
        return send({ count: 1, results: [boat], next: null, previous: null })
      },
    })
    const row = page.getByRole('row').filter({ hasText: boat.name })
    await row.getByRole('link', { name: 'Nedostupnost' }).click()
    await submitPendingPeriod(page)
    returning = true
    const refreshRequest = page.waitForRequest('**' + fleetApi)
    await page.getByRole('link', { name: 'Flota', exact: true }).click()
    const request = await refreshRequest
    await row.waitFor()
    if (refresh === 'failed') await page.getByText(/Flotu nije moguće osvježiti/).waitFor()
    else await button(page, 'Deaktiviraj').click()

    const recheck = page.waitForResponse('**' + fleetApi)
    pending.resolve()
    await recheck
    if (refresh === 'pending') {
      stale.resolve()
      assert.equal(await request.response(), null)
    }
    await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
    assert.equal(await page.getByText(boat.name).count(), 0)
    assert.equal(await page.getByText('150,00 €').count(), 0)
    assert.equal(await page.getByRole('link', { name: 'Izmijeni' }).count(), 0)
    assert.equal(await button(page, 'Deaktiviraj').count(), 0)

    denied = false
    returning = false
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await row.waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
  })
}
