import assert from 'node:assert/strict'
import { test } from 'node:test'
import { button, setup, vessel } from './vesselBrowser.mjs'

const fleet = '/tvrtka/flota'
const form = fleet + '/novo'
const api = '/api/company/vessels/'
const list = (results) => ({ count: results.length, results, next: null, previous: null })
const owner = {
  '/api/auth/me/': (send) =>
    send({
      id: 1,
      first_name: 'Ana',
      last_name: 'Test',
      email: 'ana@example.com',
      role: 'VLASNIK',
    }),
  '/api/categories/': (send) => send([{ id: 3, name: 'Jedrilica' }]),
  '/api/ports/': (send) => send([{ id: 7, name: 'Split' }]),
}
const field = (page, name) => page.locator(`[name="${name}"]`)
const save = (page) => button(page, 'Spremi plovilo')
const add = (page) => page.getByRole('link', { name: 'Novo plovilo' })
const noOverflow = async (page) =>
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

async function fillForm(page, price = '250,50') {
  await field(page, 'name').fill('Školjić')
  await field(page, 'category').selectOption('3')
  await field(page, 'home_port').selectOption('7')
  await field(page, 'daily_price').fill(price)
  await field(page, 'length_m').fill('12,50')
  await field(page, 'max_people').fill('8')
  await field(page, 'cabins').fill('2')
  await field(page, 'year_built').fill('2020')
}

test('fleet cards and table show the same statuses and fit long names across both breakpoints', async (t) => {
  const name = 'Š'.repeat(100)
  const results = [
    { ...vessel(1), name, home_port: { id: 1, name }, daily_price: '99999999.99', is_active: true },
    { ...vessel(2), is_active: false },
  ]
  const page = await setup(t, { ...owner, [api]: (send) => send(list(results)) })
  await page.goto(fleet)
  await page.getByRole('heading', { name: 'Plovila vaše tvrtke (2)' }).waitFor()
  for (const width of [320, 375, 767, 768, 820, 991, 992, 1280]) {
    await page.setViewportSize({ width, height: 640 })
    const table = page.getByRole('table')
    const cards = page.getByRole('article')
    const rows = width < 992 ? cards : table.getByRole('rowgroup').last().getByRole('row')
    await rows.nth(1).waitFor()
    assert.equal(await (width < 992 ? table : cards).count(), 0)
    await rows.first().getByText('Aktivno', { exact: true }).waitFor()
    await rows.last().getByText('Neaktivno', { exact: true }).waitFor()
    await rows.first().getByText('99.999.999,99 €').waitFor()
    assert(await rows.first().evaluate((el) => el.getBoundingClientRect().right <= innerWidth))
    await noOverflow(page)
  }
})

test('a failed fleet load retries into the empty state with a single creation link', async (t) => {
  const pending = Promise.withResolvers()
  let fail = true
  const page = await setup(t, {
    ...owner,
    [api]: async (send) => {
      await pending.promise
      return fail ? send({}, 400) : send(list([]))
    },
  })
  await page.goto(fleet)
  await page.getByRole('status').getByText('Učitavanje rezultata…').waitFor()
  pending.resolve()
  await page.getByRole('alert').filter({ hasText: 'Flotu nije moguće učitati.' }).waitFor()
  fail = false
  await button(page, 'Pokušaj ponovno').click()
  await page.getByText('Još nemate plovila').waitFor()
  await add(page).click()
  await page.waitForURL(form)
})

test('mobile form focuses the first error, describes it and preserves other fields', async (t) => {
  let posts = 0
  const page = await setup(t, {
    ...owner,
    [api]: (send) => {
      posts++
      return send({}, 400)
    },
  })
  await page.setViewportSize({ width: 320, height: 340 })
  await page.goto(form)
  for (const name of ['Osnovni podaci', 'Tehnički podaci', 'Opis i oprema']) {
    await page.getByRole('group', { name }).waitFor()
  }
  await fillForm(page, '-1')
  await save(page).press('Enter')
  const price = field(page, 'daily_price')
  await price.and(page.locator(':focus')).waitFor()
  const error = page.getByText('Unesite cijenu od 0 € ili više.')
  assert.equal(await price.getAttribute('aria-describedby'), await error.getAttribute('id'))
  assert((await price.boundingBox()).y >= 60)
  const box = await error.boundingBox()
  assert(box.y + box.height <= 340)
  assert.equal(await field(page, 'name').inputValue(), 'Školjić')
  assert.equal(await field(page, 'home_port').inputValue(), '7')
  assert.equal(posts, 0)
  await noOverflow(page)
})

test('server validation keeps the form and a corrected submission produces one confirmation', async (t) => {
  const saved = { ...vessel(1), name: 'Školjić', is_active: true }
  const pending = Promise.withResolvers()
  const posts = []
  const page = await setup(t, {
    ...owner,
    [api]: async (send, _, route) => {
      if (route.request().method() === 'GET') return send(list([saved]))
      posts.push(route.request().postDataJSON())
      if (posts.length === 1)
        return send(
          {
            code: 'validation_error',
            detail: 'Provjerite unos.',
            errors: { name: ['Odaberite drugi naziv.'] },
          },
          400,
        )
      await pending.promise
      return send(saved, 201)
    },
  })
  await page.setViewportSize({ width: 375, height: 600 })
  await page.goto(form)
  await fillForm(page)
  await field(page, 'name').fill('Bura')
  await save(page).click()
  await page.getByText('Odaberite drugi naziv.').waitFor()
  await field(page, 'name').and(page.locator(':focus')).waitFor()
  await field(page, 'name').fill(saved.name)
  await save(page).click()
  await button(page, 'Spremanje…').waitFor()
  assert(await button(page, 'Spremanje…').isDisabled())
  await page.locator('form').evaluate((form) => form.requestSubmit())
  pending.resolve()
  await page.waitForURL(fleet)
  const confirmation = page.getByRole('status').filter({ hasText: 'Plovilo je dodano u flotu.' })
  await confirmation.and(page.locator(':focus')).waitFor()
  assert.match(await confirmation.innerText(), /Školjić/)
  assert.equal(posts.length, 2)
  assert.equal(posts[1].daily_price, '250.50')
  assert.equal(posts[1].length_m, '12.50')
  const close = button(page, 'Zatvori potvrdu')
  const box = await close.boundingBox()
  assert(box.height >= 44 && box.width >= 44)
  await page.reload()
  await page.getByRole('article', { name: saved.name }).waitFor()
  assert.equal(await confirmation.count(), 0)
})

test('a failed refresh keeps the previous fleet visible until retry succeeds', async (t) => {
  let response = (send) => send(list([{ ...vessel(1), is_active: true }]))
  const page = await setup(t, { ...owner, [api]: (send) => response(send) })
  await page.goto(fleet)
  const table = page.getByRole('table')
  await table.getByText('Plovilo 1').waitFor()
  await add(page).click()
  response = (send) => send({}, 400)
  await button(page, 'Odustani').click()
  await page.getByRole('alert').filter({ hasText: 'Flotu nije moguće osvježiti.' }).waitFor()
  assert(await table.getByText('Plovilo 1').isVisible())
  response = (send) => send(list([{ ...vessel(2), is_active: false }]))
  await button(page, 'Pokušaj ponovno').click()
  await table.getByText('Plovilo 2').waitFor()
  assert.equal(await page.getByRole('alert').count(), 0)
})

test('the first successful creation never shows the cached empty state while refreshing', async (t) => {
  const saved = { ...vessel(1), name: 'Školjić', is_active: true }
  const refresh = Promise.withResolvers()
  let created = false
  const page = await setup(t, {
    ...owner,
    [api]: async (send, _, route) => {
      if (route.request().method() === 'POST') {
        created = true
        return send(saved, 201)
      }
      if (!created) return send(list([]))
      await refresh.promise
      return send(list([saved]))
    },
  })
  await page.goto(fleet)
  const empty = page.getByText('Još nemate plovila')
  await empty.waitFor()
  await add(page).click()
  await fillForm(page)
  await save(page).click()
  await page.getByText('Plovilo je dodano u flotu.').waitFor()
  assert.equal(await empty.count(), 0)
  await page.getByText('Učitavanje rezultata…').waitFor()
  refresh.resolve()
  await page.getByRole('table').getByText(saved.name).waitFor()
})

test('a lost response after saving prompts the owner to check the fleet before resubmitting', async (t) => {
  const saved = []
  const page = await setup(t, {
    ...owner,
    [api]: (send, _, route) => {
      const request = route.request()
      if (request.method() === 'GET') return send(list(saved))
      saved.push({
        ...vessel(saved.length + 1),
        name: request.postDataJSON().name,
        is_active: true,
      })
      return route.abort('connectionreset')
    },
  })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(fleet)
  await page.getByText('Još nemate plovila').waitFor()
  await add(page).click()
  await fillForm(page)
  await save(page).press('Enter')

  const alert = page.getByRole('alert')
  await alert.and(page.locator(':focus')).waitFor()
  assert.equal(await page.evaluate(() => navigator.onLine), true)
  const message = await alert.innerText()
  assert.match(message, /Ne možemo potvrditi je li plovilo dodano/)
  assert.match(message, /Prije ponovnog slanja provjerite flotu/)
  assert.doesNotMatch(message, /pokušajte ponovno/i)
  await page.keyboard.press('Tab')
  const link = alert.getByRole('link', { name: /provjerite flotu/ })
  await link.and(page.locator(':focus')).waitFor()
  assert.equal(await link.getAttribute('href'), fleet)
  assert.equal(await link.getAttribute('target'), '_blank')
  assert.equal(await field(page, 'name').inputValue(), 'Školjić')
  assert.equal(await field(page, 'daily_price').inputValue(), '250,50')
  await noOverflow(page)

  await button(page, 'Odustani').click()
  await page.getByRole('article', { name: 'Školjić' }).waitFor()
  assert.equal(saved.length, 1)
  assert.equal(await page.getByText('Plovilo je dodano u flotu.').count(), 0)
})

test('submitting a vessel offline fails immediately, preserves input and does not replay on reconnect', async (t) => {
  const saved = { ...vessel(1), name: 'Školjić', is_active: true }
  let posts = 0
  const page = await setup(t, {
    ...owner,
    [api]: (send, _, route) => {
      if (route.request().method() === 'POST') {
        posts++
        return send(saved, 201)
      }
      return send(list([saved]))
    },
  })
  await page.goto(form)
  await fillForm(page)
  await page.context().setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await save(page).click()
  const alert = page.getByRole('alert').filter({ hasText: /Mrežna veza je prekinuta/ })
  await alert.and(page.locator(':focus')).waitFor()
  assert.match(await alert.innerText(), /Zahtjev nije poslan/)
  assert.equal(posts, 0)
  assert.equal(await field(page, 'name').inputValue(), 'Školjić')
  assert.equal(await field(page, 'daily_price').inputValue(), '250,50')
  assert.equal(await save(page).isDisabled(), false)
  assert.equal(await button(page, 'Odustani').isDisabled(), false)

  await page.context().setOffline(false)
  await page.waitForFunction(() => navigator.onLine)
  assert.equal(posts, 0)
  assert.equal(new URL(page.url()).pathname, form)

  await save(page).click()
  await page.waitForURL(fleet)
  await page.getByText('Plovilo je dodano u flotu.').waitFor()
  assert.equal(posts, 1)
})

test('retrying a failed refresh of an empty fleet after creation keeps the error visible', async (t) => {
  const saved = { ...vessel(1), name: 'Školjić', is_active: true }
  const retryPending = Promise.withResolvers()
  let created = false
  let failRefresh = true
  const page = await setup(t, {
    ...owner,
    [api]: async (send, _, route) => {
      if (route.request().method() === 'POST') {
        created = true
        return send(saved, 201)
      }
      if (!created) return send(list([]))
      if (failRefresh) return send({}, 400)
      await retryPending.promise
      return send(list([saved]))
    },
  })
  await page.goto(fleet)
  const empty = page.getByText('Još nemate plovila')
  await empty.waitFor()
  await add(page).click()
  await fillForm(page)
  await save(page).click()
  await page.getByText('Plovilo je dodano u flotu.').waitFor()
  const alert = page.getByRole('alert').filter({ hasText: 'Flotu nije moguće učitati.' })
  await alert.waitFor()
  assert.equal(await empty.count(), 0)

  failRefresh = false
  await button(page, 'Pokušaj ponovno').click()
  await alert.waitFor()
  assert.equal(await page.getByText('Učitavanje rezultata…').count(), 0)
  retryPending.resolve()
  await page.getByRole('table').getByText(saved.name).waitFor()
  assert.equal(await alert.count(), 0)
})

test('switching fleet pages offline shows the paused notice instead of loading', async (t) => {
  const vessels = Array.from({ length: 21 }, (_, index) => ({
    ...vessel(index + 1),
    name: `Flota ${index + 1}`,
    is_active: true,
  }))
  const page = await setup(t, {
    ...owner,
    [api]: (send, params) => {
      const pageNumber = Number(params.get('page') ?? 1)
      const start = (pageNumber - 1) * 20
      return send({
        count: vessels.length,
        results: vessels.slice(start, start + 20),
        next: pageNumber === 1 ? '?page=2' : null,
        previous: pageNumber === 2 ? '?page=1' : null,
      })
    },
  })
  await page.goto(fleet)
  await page.getByRole('table').getByText('Flota 1', { exact: true }).waitFor()
  await page.context().setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await button(page, 'Sljedeća stranica').click()
  const paused = page.getByText(
    'Nema internetske veze. Učitavanje će se nastaviti kad se veza obnovi.',
  )
  await paused.waitFor()
  assert.equal(await page.getByText('Učitavanje stranice…').count(), 0)
  await page.context().setOffline(false)
  await page.getByRole('table').getByText('Flota 21', { exact: true }).waitFor()
  assert.equal(await paused.count(), 0)
})
