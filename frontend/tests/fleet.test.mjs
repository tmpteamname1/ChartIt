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
  for (const width of [320, 375, 767, 768, 820, 991, 992, 1024, 1199, 1200, 1280]) {
    await page.setViewportSize({ width, height: 640 })
    const table = page.getByRole('table')
    const cards = page.getByRole('article')
    const rows = width < 992 ? cards : table.getByRole('rowgroup').last().getByRole('row')
    await rows.nth(1).waitFor()
    assert.equal(await (width < 992 ? table : cards).count(), 0)
    await rows.first().getByText('U ponudi', { exact: true }).waitFor()
    await rows.last().getByText('Izvan ponude', { exact: true }).waitFor()
    for (const row of [rows.first(), rows.last()]) {
      const labels = row.locator('.mantine-Button-label')
      assert(
        await labels.evaluateAll((items) =>
          items.every((label) => label.scrollWidth <= label.clientWidth),
        ),
        `Gumbi flote na ${width}px`,
      )
    }
    await rows.first().getByText('99.999.999,99 €').waitFor()
    assert(
      await rows.first().evaluate((el) => el.getBoundingClientRect().right <= innerWidth),
      `${width}px`,
    )
    if (width >= 992) {
      // Font metrics vary across platforms. Check the card itself, since it can clip the table.
      for (const spacing of [0, 1, 2]) {
        const sizes = await table.evaluate((el, px) => {
          el.style.letterSpacing = px + 'px'
          const sizes = [el.offsetWidth, el.parentElement.clientWidth]
          const clipped = [...el.querySelectorAll('.mantine-Badge-label')].some(
            (label) =>
              label.scrollWidth > label.clientWidth || label.scrollHeight > label.clientHeight,
          )
          el.style.letterSpacing = ''
          if (clipped)
            throw new Error(`Status flote nije vidljiv na ${innerWidth}px uz razmak ${px}px`)
          return sizes
        }, spacing)
        assert(
          sizes[0] <= sizes[1],
          `Tablica na ${width}px, razmak ${spacing}px: ${sizes.join(' > ')}`,
        )
      }
    }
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
  const paused = page.getByText(/Nema internetske veze. Prikazani su prethodni rezultati/)
  await paused.waitFor()
  assert.equal(await page.getByText('Učitavanje stranice…').count(), 0)
  assert.equal(
    await page.getByRole('table').getByRole('button', { name: 'Deaktiviraj' }).first().isDisabled(),
    true,
  )
  await page.context().setOffline(false)
  await page.getByRole('table').getByText('Flota 21', { exact: true }).waitFor()
  assert.equal(await paused.count(), 0)
  assert.equal(
    await page.getByRole('table').getByRole('button', { name: 'Deaktiviraj' }).first().isDisabled(),
    false,
  )
})

const companyVessel = (id, overrides = {}) => ({
  id,
  name: `Adria ${id}`,
  manufacturer: 'Bavaria',
  model_name: 'Cruiser 37',
  description: 'Opis plovila',
  equipment: 'GPS, autopilot',
  category: { id: 3, name: 'Jedrilica' },
  home_port: { id: 7, name: 'Split' },
  length_m: '11.60',
  max_people: 8,
  cabins: 3,
  berths: 6,
  year_built: 2021,
  daily_price: '190.00',
  is_active: true,
  photos: [],
  ...overrides,
})

const ownerWithCatalog = {
  ...owner,
  '/api/categories/': (send) =>
    send([
      { id: 3, name: 'Jedrilica' },
      { id: 4, name: 'Katamaran' },
    ]),
  '/api/ports/': (send) =>
    send([
      { id: 7, name: 'Split' },
      { id: 8, name: 'Trogir' },
    ]),
}

test('creating a vessel sends manufacturer, model_name and berths and validates invalid berths', async (t) => {
  const posts = []
  const saved = companyVessel(10, {
    name: 'Školjić',
    manufacturer: 'Beneteau',
    model_name: 'Oceanis 40',
    berths: 8,
  })
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send, _, route) => {
      if (route.request().method() === 'GET') return send(list([saved]))
      posts.push(route.request().postDataJSON())
      return send(saved, 201)
    },
  })
  await page.goto(form)
  await fillForm(page)
  await field(page, 'manufacturer').fill('Beneteau')
  await field(page, 'model_name').fill('Oceanis 40')
  await field(page, 'berths').fill('-2')
  await save(page).click()
  const berths = field(page, 'berths')
  await berths.and(page.locator(':focus')).waitFor()
  await page.getByText('Unesite cijeli broj od 0 do 32767.').waitFor()
  assert.equal(posts.length, 0)

  await berths.fill('8')
  await save(page).click()
  await page.waitForURL(fleet)
  assert.equal(posts.length, 1)
  assert.equal(posts[0].manufacturer, 'Beneteau')
  assert.equal(posts[0].model_name, 'Oceanis 40')
  assert.equal(posts[0].berths, 8)
})

test('fleet rows link to edit and unavailability and toggle active/inactive across breakpoints', async (t) => {
  const results = [
    companyVessel(1, { name: 'Adria 38', is_active: true }),
    companyVessel(2, { name: 'Val 30', is_active: false }),
  ]
  const page = await setup(t, { ...ownerWithCatalog, [api]: (send) => send(list(results)) })
  await page.goto(fleet)
  await page.getByRole('heading', { name: 'Plovila vaše tvrtke (2)' }).waitFor()

  for (const width of [320, 375, 767, 768, 820, 991, 992, 1280]) {
    await page.setViewportSize({ width, height: 640 })
    const rows =
      width < 992
        ? page.getByRole('article')
        : page.getByRole('table').getByRole('rowgroup').last().getByRole('row')
    const activeRow = rows.first()
    const inactiveRow = rows.last()
    assert.equal(
      await activeRow.getByRole('link', { name: 'Izmijeni' }).getAttribute('href'),
      '/tvrtka/flota/1',
    )
    assert.equal(
      await activeRow.getByRole('link', { name: 'Nedostupnost' }).getAttribute('href'),
      '/tvrtka/flota/1/nedostupnost',
    )
    await activeRow.getByRole('button', { name: 'Deaktiviraj', exact: true }).waitFor()
    assert.equal(await activeRow.getByRole('button', { name: 'Aktiviraj', exact: true }).count(), 0)
    await inactiveRow.getByRole('button', { name: 'Aktiviraj', exact: true }).waitFor()
    assert.equal(
      await inactiveRow.getByRole('button', { name: 'Deaktiviraj', exact: true }).count(),
      0,
    )
    await noOverflow(page)
  }

  await page.getByRole('table').getByRole('link', { name: 'Nedostupnost' }).first().click()
  await page.waitForURL('/tvrtka/flota/1/nedostupnost')
})

test('editing a vessel prefills fields, sends only changed fields and shows updated data after reload', async (t) => {
  let current = companyVessel(1)
  const patches = []
  const pending = Promise.withResolvers()
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([current])),
    '/api/company/vessels/1/': async (send, _, route) => {
      if (route.request().method() === 'GET') return send(current)
      const body = route.request().postDataJSON()
      patches.push(body)
      await pending.promise
      current = {
        ...current,
        ...body,
        home_port: body.home_port === 8 ? { id: 8, name: 'Trogir' } : current.home_port,
      }
      return send(current)
    },
  })
  await page.goto('/tvrtka/flota/1')
  await field(page, 'name').waitFor()
  assert.equal(await page.title(), 'Izmjena plovila – Adria 1 – ChartIt')
  assert.equal(await field(page, 'name').inputValue(), 'Adria 1')
  assert.equal(await field(page, 'manufacturer').inputValue(), 'Bavaria')
  assert.equal(await field(page, 'model_name').inputValue(), 'Cruiser 37')
  assert.equal(await field(page, 'category').inputValue(), '3')
  assert.equal(await field(page, 'home_port').inputValue(), '7')
  assert.equal(await field(page, 'daily_price').inputValue(), '190,00')
  assert.equal(await field(page, 'length_m').inputValue(), '11,60')
  assert.equal(await field(page, 'berths').inputValue(), '6')

  await field(page, 'daily_price').fill('215,50')
  await field(page, 'model_name').fill('Cruiser 40')
  await field(page, 'home_port').selectOption('8')
  await field(page, 'berths').fill('')
  await button(page, 'Spremi promjene').click()
  const saving = button(page, 'Spremanje…')
  await saving.waitFor()
  assert(await saving.isDisabled())
  pending.resolve()

  await page.waitForURL(fleet)
  const notice = page.getByRole('status').filter({ hasText: 'Promjene su spremljene.' })
  await notice.and(page.locator(':focus')).waitFor()
  assert.match(await notice.innerText(), /Adria 1/)
  assert.deepEqual(patches, [
    {
      expected: { model_name: 'Cruiser 37', home_port: 7, berths: 6, daily_price: '190.00' },
      model_name: 'Cruiser 40',
      home_port: 8,
      berths: null,
      daily_price: '215.50',
    },
  ])

  await page.reload()
  const row = page.getByRole('table').getByRole('rowgroup').last().getByRole('row').first()
  await row.getByText('215,50 €').waitFor()
  await row.getByText('Trogir').waitFor()
  assert.equal(await notice.count(), 0)
})

test('edit form shows client and server field errors without losing user input', async (t) => {
  const current = companyVessel(1)
  const patches = []
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([current])),
    '/api/company/vessels/1/': (send, _, route) => {
      if (route.request().method() === 'GET') return send(current)
      patches.push(route.request().postDataJSON())
      return send(
        {
          code: 'validation_error',
          detail: 'Provjerite unos.',
          errors: { daily_price: ['Dnevna cijena nije dopuštena.'] },
        },
        400,
      )
    },
  })
  await page.goto('/tvrtka/flota/1')
  await field(page, 'name').fill('Adria Nova')
  await field(page, 'daily_price').fill('-10,00')
  await button(page, 'Spremi promjene').click()
  const price = field(page, 'daily_price')
  await price.and(page.locator(':focus')).waitFor()
  await page.getByText('Unesite cijenu od 0 € ili više.').waitFor()
  assert.equal(await field(page, 'name').inputValue(), 'Adria Nova')
  assert.equal(patches.length, 0)

  await price.fill('999,00')
  await button(page, 'Spremi promjene').click()
  await page.getByText('Dnevna cijena nije dopuštena.').waitFor()
  await price.and(page.locator(':focus')).waitFor()
  assert.equal(await field(page, 'name').inputValue(), 'Adria Nova')
  assert.equal(await price.inputValue(), '999,00')
  assert.equal(patches.length, 1)
})

test('nonexistent or foreign vessel (404) and invalid id show not found state', async (t) => {
  const page = await setup(t, {
    ...ownerWithCatalog,
    '/api/company/vessels/99/': (send) =>
      send({ code: 'not_found', detail: 'Nije pronađeno.' }, 404),
  })
  await page.goto('/tvrtka/flota/99')
  await page.getByRole('alert').filter({ hasText: 'Traženi podaci nisu dostupni.' }).waitFor()
  assert.equal(
    await page.getByRole('link', { name: 'Povratak na flotu' }).getAttribute('href'),
    fleet,
  )

  await page.goto('/tvrtka/flota/abc')
  await page.getByRole('alert').filter({ hasText: 'Traženi podaci nisu dostupni.' }).waitFor()
  await page.getByRole('link', { name: 'Povratak na flotu' }).click()
  await page.waitForURL(fleet)
})

test('deactivation confirms with focus on Odustani and activation runs without confirmation', async (t) => {
  let vesselState = companyVessel(1, { name: 'Adria 38', is_active: true })
  const patches = []
  const deactivatePending = Promise.withResolvers()
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([vesselState])),
    '/api/company/vessels/1/': async (send, _, route) => {
      if (route.request().method() === 'GET') return send(vesselState)
      const body = route.request().postDataJSON()
      patches.push(body)
      if (body.is_active === false) await deactivatePending.promise
      vesselState = { ...vesselState, is_active: body.is_active }
      return send(vesselState)
    },
  })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(fleet)
  await page
    .getByRole('article', { name: 'Adria 38' })
    .getByRole('button', { name: 'Deaktiviraj' })
    .click()

  const dialog = page.getByRole('dialog', { name: 'Deaktivirati plovilo Adria 38?' })
  await dialog.waitFor()
  await dialog.getByText('Plovilo se više neće nuditi u javnoj pretrazi.').waitFor()
  await dialog.getByText('Postojeće rezervacije i povijest ostaju dostupne.').waitFor()
  const cancel = dialog.getByRole('button', { name: 'Odustani' })
  await cancel.and(page.locator(':focus')).waitFor()
  await noOverflow(page)

  await cancel.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(patches.length, 0)
  await page
    .getByRole('article', { name: 'Adria 38' })
    .getByRole('button', { name: 'Deaktiviraj' })
    .and(page.locator(':focus'))
    .waitFor()

  await page
    .getByRole('article', { name: 'Adria 38' })
    .getByRole('button', { name: 'Deaktiviraj' })
    .click()
  await dialog.waitFor()
  await dialog.getByRole('button', { name: 'Deaktiviraj' }).click()
  const busy = dialog.getByRole('button', { name: 'Deaktivacija…' })
  await busy.waitFor()
  assert(await busy.isDisabled())
  deactivatePending.resolve()

  await dialog.waitFor({ state: 'hidden' })
  const deactivatedNotice = page.getByRole('status').filter({ hasText: 'Plovilo je deaktivirano.' })
  await deactivatedNotice.and(page.locator(':focus')).waitFor()
  assert.deepEqual(patches, [{ is_active: false }])
  const card = page.getByRole('article', { name: 'Adria 38' })
  await card.getByText('Izvan ponude', { exact: true }).waitFor()

  await card.getByRole('button', { name: 'Aktiviraj', exact: true }).click()
  assert.equal(await page.getByRole('dialog').count(), 0)
  const activatedNotice = page.getByRole('status').filter({ hasText: 'Plovilo je aktivirano.' })
  await activatedNotice.and(page.locator(':focus')).waitFor()
  assert.deepEqual(patches, [{ is_active: false }, { is_active: true }])
  await card.getByText('U ponudi', { exact: true }).waitFor()
})

test('cached edit revisit shows load error instead of stale data and resets title on 404', async (t) => {
  let current = companyVessel(1, { name: 'Adria 1' })
  let failDetail = false
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([current])),
    '/api/company/vessels/1/': (send) =>
      failDetail ? send({ code: 'forbidden', detail: 'Greška.' }, 403) : send(current),
    '/api/company/vessels/99/': (send) =>
      send({ code: 'not_found', detail: 'Nije pronađeno.' }, 404),
  })
  await page.goto('/tvrtka/flota/1')
  await field(page, 'name').waitFor()
  assert.equal(await page.title(), 'Izmjena plovila – Adria 1 – ChartIt')

  await button(page, 'Odustani').click()
  await page.waitForURL(fleet)

  failDetail = true
  await page.getByRole('table').getByRole('link', { name: 'Izmijeni' }).first().click()
  await page
    .getByRole('alert')
    .filter({ hasText: 'Podatke o plovilu nije moguće učitati.' })
    .waitFor()
  assert.equal(await field(page, 'name').count(), 0)
  assert.equal(await page.title(), 'Izmjena plovila – ChartIt')

  failDetail = false
  current = companyVessel(1, { name: 'Adria Osvježena' })
  await button(page, 'Pokušaj ponovno').click()
  assert.equal(await field(page, 'name').inputValue(), 'Adria Osvježena')
  assert.equal(await page.title(), 'Izmjena plovila – Adria Osvježena – ChartIt')

  await page.evaluate(() => {
    window.history.pushState({}, '', '/tvrtka/flota/99')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await page.getByRole('alert').filter({ hasText: 'Traženi podaci nisu dostupni.' }).waitFor()
  assert.equal(await page.title(), 'Izmjena plovila – ChartIt')
})

test('404 during deactivation closes the modal and shows a focused page error', async (t) => {
  const vesselState = companyVessel(1, { name: 'Adria 38', is_active: true })
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([vesselState])),
    '/api/company/vessels/1/': (send) =>
      send({ code: 'not_found', detail: 'Nije pronađeno.' }, 404),
  })
  await page.goto(fleet)
  await page.getByRole('table').getByRole('button', { name: 'Deaktiviraj' }).click()
  const dialog = page.getByRole('dialog', { name: 'Deaktivirati plovilo Adria 38?' })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: 'Deaktiviraj' }).click()
  await dialog.waitFor({ state: 'hidden' })
  const alert = page.getByRole('alert').filter({ hasText: 'Plovilo više nije dostupno.' })
  await alert.and(page.locator(':focus')).waitFor()
})

test('reconciles uncertain PATCH fields against fresh GET before retrying edit', async (t) => {
  let current = companyVessel(1, {
    name: 'Adria 1',
    daily_price: '190.00',
    description: 'Početni opis',
  })
  const patches = []
  let failGet = false
  let firstPatch = true

  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([current])),
    '/api/company/vessels/1/': (send, _, route) => {
      if (route.request().method() === 'GET') {
        if (failGet) {
          return send({ code: 'error', detail: 'Poslužitelj nije dostupan.' }, 500)
        }
        return send(current)
      }
      const body = route.request().postDataJSON()
      patches.push(body)
      if (firstPatch) {
        firstPatch = false
        // Server saves the new price and another tab updates description, then returns 500.
        current = { ...current, ...body, description: 'Opis s druge kartice' }
        return send({ code: 'error', detail: 'Neočekivana pogreška.' }, 500)
      }
      current = { ...current, ...body }
      return send(current)
    },
  })

  await page.goto('/tvrtka/flota/1')
  await field(page, 'daily_price').waitFor()
  await field(page, 'daily_price').fill('215,50')
  await button(page, 'Spremi promjene').click()

  const uncertainAlert = page
    .getByRole('alert')
    .filter({ hasText: 'Ne možemo potvrditi jesu li promjene spremljene.' })
  await uncertainAlert.and(page.locator(':focus')).waitFor()
  assert.equal(new URL(page.url()).pathname, '/tvrtka/flota/1')
  assert.equal(await field(page, 'daily_price').inputValue(), '215,50')
  assert.deepEqual(patches, [{ daily_price: '215.50', expected: { daily_price: '190.00' } }])

  // Revert price to original value and change name.
  await field(page, 'daily_price').fill('190,00')
  await field(page, 'name').fill('Adria 2')

  // If the reconciliation GET fails, no second PATCH is sent and save is not confirmed.
  failGet = true
  await button(page, 'Spremi promjene').click()
  await uncertainAlert.and(page.locator(':focus')).waitFor()
  assert.equal(patches.length, 1)
  assert.equal(new URL(page.url()).pathname, '/tvrtka/flota/1')
  assert.equal(
    await page.getByRole('status').filter({ hasText: 'Promjene su spremljene.' }).count(),
    0,
  )
  assert.equal(await field(page, 'name').inputValue(), 'Adria 2')
  assert.equal(await field(page, 'daily_price').inputValue(), '190,00')

  // Once GET succeeds, retry sends both name and reverted daily_price without touching description.
  failGet = false
  await button(page, 'Spremi promjene').click()
  await page.waitForURL(fleet)
  const notice = page.getByRole('status').filter({ hasText: 'Promjene su spremljene.' })
  await notice.and(page.locator(':focus')).waitFor()
  assert.deepEqual(patches, [
    { daily_price: '215.50', expected: { daily_price: '190.00' } },
    {
      name: 'Adria 2',
      daily_price: '190.00',
      expected: { name: 'Adria 1', daily_price: '215.50' },
    },
  ])
  const row = page.getByRole('table').getByRole('rowgroup').last().getByRole('row').first()
  await row.getByText('Adria 2').waitFor()
  await row.getByText('190,00 €').waitFor()
  assert.equal(current.description, 'Opis s druge kartice')
})

test('after a lost PATCH response, retry reverts only the field changed back by the owner', async (t) => {
  let current = companyVessel(1)
  const patches = []
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([current])),
    '/api/company/vessels/1/': (send, _, route) => {
      if (route.request().method() === 'GET') return send(current)
      const patch = route.request().postDataJSON()
      patches.push(patch)
      current = { ...current, ...patch }
      if (patches.length === 1) return route.abort('connectionreset')
      return send(current)
    },
  })

  await page.goto('/tvrtka/flota/1')
  await field(page, 'name').fill('Adria 2')
  await field(page, 'daily_price').fill('215,50')
  await button(page, 'Spremi promjene').click()
  await page.getByRole('alert').filter({ hasText: 'Ne možemo potvrditi' }).waitFor()
  assert.equal(await field(page, 'daily_price').inputValue(), '215,50')

  await field(page, 'name').fill('Adria 1')
  await button(page, 'Spremi promjene').click()
  await page.waitForURL(fleet)
  assert.deepEqual(patches, [
    {
      name: 'Adria 2',
      daily_price: '215.50',
      expected: { name: 'Adria 1', daily_price: '190.00' },
    },
    { name: 'Adria 1', expected: { name: 'Adria 2' } },
  ])
})

const photoFile = (name) => ({
  name,
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  ),
})

test('vessel photos validate files and limit before sending, even at mobile width', async (t) => {
  const page = await setup(t, owner)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(form)
  const input = page.locator('input[type=file]')
  await input.setInputFiles([
    { ...photoFile('tekst.txt'), mimeType: 'text/plain' },
    { ...photoFile('velika.png'), buffer: Buffer.alloc(5 * 1024 * 1024 + 1) },
    { ...photoFile('oštećena.png'), buffer: Buffer.from('bad') },
    photoFile('x'.repeat(100) + '.PNG'),
  ])
  const errors = page.getByRole('alert').filter({ hasText: 'oštećena.png' })
  await errors.and(page.locator(':focus')).waitFor()
  assert((await errors.boundingBox()).y >= 60)
  assert.match(await errors.innerText(), /tekst.txt/)
  assert.match(await errors.innerText(), /velika.png/)
  await page.getByText('Fotografije (1/10)').waitFor()
  await noOverflow(page)
  const files = Array.from({ length: 10 }, (_, i) => photoFile(i + '.png'))
  await input.setInputFiles(files)
  await page.getByText(/može imati najviše 10/).waitFor()
  await input.setInputFiles(files.slice(1))
  await page.getByText('Fotografije (10/10)').waitFor()
  assert(await button(page, 'Prenesi fotografije').isDisabled())
  await noOverflow(page)
})

async function setupPhotos(t, vessel, count, { beforeWrite, ...routes } = {}) {
  const detail = api + vessel.id + '/'
  const photos = detail + 'photos/'
  let nextId = 501
  const newPhoto = () => {
    const id = nextId++
    return { id, image: `/media/${id}.png`, thumbnail: null, sort_order: id - 501 }
  }
  vessel.photos = Array.from({ length: count }, newPhoto)
  const page = await setup(t, {
    ...owner,
    [detail]: (send) => send(vessel),
    [photos]: async (send, _, route) => {
      const request = route.request()
      assert.equal(request.method(), 'POST')
      assert.match(request.headers()['content-type'], /^multipart\/form-data; boundary=/)
      const name = request
        .postDataBuffer()
        .toString()
        .match(/name="image"; filename="([^"]+)"/)[1]
      if (await beforeWrite?.(send, name)) return
      const photo = newPhoto()
      vessel.photos.push(photo)
      return send(photo, 201)
    },
    [photos + 'order/']: async (send, _, route) => {
      assert.equal(route.request().method(), 'PUT')
      const { ids } = route.request().postDataJSON()
      assert.deepEqual(ids.toSorted(), vessel.photos.map((p) => p.id).sort())
      if (await beforeWrite?.(send)) return
      vessel.photos = ids.map((id, sort_order) => ({
        ...vessel.photos.find((p) => p.id === id),
        sort_order,
      }))
      return send(vessel.photos)
    },
    ...routes,
  })
  await page.route('**/media/*.png', (route) =>
    route.fulfill({ contentType: 'image/png', body: photoFile('a.png').buffer }),
  )
  await page.route(new RegExp(`${photos}\\d+/$`), async (route) => {
    assert.equal(route.request().method(), 'DELETE')
    const id = Number(new URL(route.request().url()).pathname.split('/').at(-2))
    assert(vessel.photos.some((p) => p.id === id))
    if (await beforeWrite?.((json, status) => route.fulfill({ json, status }))) return
    vessel.photos = vessel.photos.filter((p) => p.id !== id)
    await route.fulfill({ status: 204 })
  })
  return page
}

test('vessel photos use thumbnails and fall back to the original when a thumbnail fails', async (t) => {
  const vessel = companyVessel(83)
  const page = await setupPhotos(t, vessel, 2)
  const [first, second] = vessel.photos
  first.thumbnail = '/media/preview.png'
  second.thumbnail = '/media/missing.png'
  await page.route('**/media/missing.png', (route) => route.fulfill({ status: 404 }))
  const missing = page.waitForResponse('**/media/missing.png')
  await page.goto(fleet + '/83')
  assert.equal((await missing).status(), 404)
  for (const src of [first.thumbnail, second.image]) {
    const image = page.locator(`form img[src="${src}"]`)
    await image.evaluate((img) => img.decode())
  }
})

test('failed photo deletion keeps the photo and unsaved fields until a successful retry', async (t) => {
  let attempts = 0
  const page = await setupPhotos(t, companyVessel(84), 1, {
    beforeWrite: async (send) => {
      if (++attempts === 1) {
        await send({ code: 'error', detail: 'Greška' }, 500)
        return true
      }
    },
  })
  await page.goto(fleet + '/84')
  await field(page, 'name').fill('Novi naziv')
  const remove = async () => {
    await button(page, 'Ukloni fotografiju 1').click()
    await button(page.getByRole('dialog'), 'Ukloni').click()
  }
  await remove()
  const alert = page.getByRole('alert').filter({ hasText: 'Provjerite vezu i popis fotografija' })
  await alert.waitFor()
  await page.getByText('Fotografije (1/10)').waitFor()
  await remove()
  await page.getByText('Fotografije (0/10)').waitFor()
  assert.equal(await alert.count(), 0)
  assert.equal(await field(page, 'name').inputValue(), 'Novi naziv')
  assert.equal(attempts, 2)
})

test('vessel photos upload in selected order after creation, continue past failure and open edit', async (t) => {
  const saved = companyVessel(47)
  const first = Promise.withResolvers()
  let creates = 0
  const uploads = []
  const page = await setupPhotos(t, saved, 0, {
    [api]: (send) => {
      creates++
      return send(saved, 201)
    },
    beforeWrite: async (send, name) => {
      uploads.push(name)
      if (uploads.length === 1) await first.promise
      if (uploads.length === 2) {
        await send(
          { code: 'invalid', detail: 'Provjerite unos.', errors: { image: ['Prijenos odbijen.'] } },
          400,
        )
        return true
      }
    },
  })
  await page.setViewportSize({ width: 320, height: 480 })
  await page.goto(form)
  await fillForm(page)
  await page.locator('input[type=file]').setInputFiles(['a.png', 'b.png', 'c.png'].map(photoFile))
  await button(page, 'Dolje – fotografija 1').press('Enter')
  await page.getByText('1. b.png').waitFor()
  assert.equal(uploads.length, 0)
  await save(page).click()
  await page.getByText('Prijenos 1 od 3 – b.png').waitFor()
  const progress = page.locator('form').getByRole('status')
  assert.equal(await progress.innerText(), 'Prijenos 1 od 3 – b.png')
  const box = await progress.boundingBox()
  assert(box.y >= 60 && box.y + box.height <= 480)
  assert(await button(page, 'Prenesi fotografije').isDisabled())
  await page.locator('form').evaluate((f) => f.requestSubmit())
  assert.equal(uploads.length, 1)
  first.resolve()
  await page.waitForURL(fleet + '/47')
  await page.getByText('a.png – Prijenos odbijen.').waitFor()
  await page.getByText('Fotografije (2/10)').waitFor()
  assert.equal(creates, 1)
  assert.deepEqual(uploads, ['b.png', 'a.png', 'c.png'])
  assert.equal(await page.locator('form img[src^="/media/"]').count(), 2)
  assert.equal(await field(page, 'name').inputValue(), saved.name)
  await page.reload()
  await field(page, 'name').waitFor()
  assert.equal(await page.getByText(/Prijenos odbijen/).count(), 0)
})

test('vessel photos on edit preserve unsaved fields, reorder by keyboard and confirm deletion', async (t) => {
  const page = await setupPhotos(t, companyVessel(81), 1)
  await page.goto(fleet + '/81')
  await field(page, 'name').fill('Novi naziv')
  await page
    .locator('input[type=file]')
    .setInputFiles([photoFile('krma.png'), photoFile('pramac.png')])
  await page.getByText('Fotografije (3/10)').waitFor()
  const images = page.locator('form img')
  const last = await images.nth(2).getAttribute('src')
  await button(page, 'Pomakni lijevo – fotografija 3').press('Enter')
  await page.getByText('Fotografija je sada na mjestu 2.').waitFor()
  await page.getByText('Fotografija 2', { exact: true }).and(page.locator(':focus')).waitFor()
  assert.equal(await images.nth(1).getAttribute('src'), last)
  const remove = button(page, 'Ukloni fotografiju 2')
  await remove.press('Enter')
  const dialog = page.getByRole('dialog')
  await button(dialog, 'Odustani').and(page.locator(':focus')).waitFor()
  await page.keyboard.press('Escape')
  await remove.and(page.locator(':focus')).waitFor()
  await remove.press('Enter')
  await button(dialog, 'Ukloni').click()
  await page.getByText('Fotografije (2/10)').waitFor()
  assert.equal(await field(page, 'name').inputValue(), 'Novi naziv')
  await page.reload()
  await page.getByText('Fotografije (2/10)').waitFor()
  assert(
    !(await images.evaluateAll((imgs) => imgs.map((img) => img.getAttribute('src')))).includes(
      last,
    ),
  )
})

test('vessel photos reject a renamed GIF, accept 5 MB and release room after removal', async (t) => {
  const page = await setup(t, owner)
  await page.goto(form)
  const input = page.locator('input[type=file]')
  const valid = photoFile('more.png')
  const limit = Buffer.alloc(5 * 1024 * 1024)
  valid.buffer.copy(limit)
  await input.setInputFiles([
    {
      ...photoFile('lažna.png'),
      buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
    },
    { ...valid, buffer: limit },
  ])
  await page.getByText(/lažna.png – Odaberite sliku/).waitFor()
  await page.getByText('Fotografije (1/10)').waitFor()
  await button(page, 'Ukloni fotografiju 1').press('Enter')
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/more.png/).waitFor()
  await dialog.locator('img').waitFor()
  await button(dialog, 'Odustani').and(page.locator(':focus')).waitFor()
  await button(dialog, 'Ukloni').press('Enter')
  await dialog.waitFor({ state: 'hidden' })
  await button(page, 'Prenesi fotografije').and(page.locator(':focus')).waitFor()
  await page.getByText('Fotografije (0/10)').waitFor()
  await input.setInputFiles(valid)
  await page.getByText('Fotografije (1/10)').waitFor()
})

test('vessel photos clear the previous owner’s local selection on account switch', async (t) => {
  let id = 43
  const page = await setup(t, {
    ...owner,
    '/api/auth/me/': (send) =>
      send({
        id,
        first_name: 'Ana',
        last_name: String(id),
        email: 'a@example.com',
        role: 'VLASNIK',
      }),
  })
  await page.goto(form)
  await fillForm(page)
  await page.locator('input[type=file]').setInputFiles(photoFile('privatna.png'))
  await page.getByText('1. privatna.png').waitFor()
  id = 91
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByText('Fotografije (0/10)').waitFor()
  assert.equal(await field(page, 'name').inputValue(), '')
  assert.equal(await page.locator('form img').count(), 0)
})

test('vessel photos stop the batch on lost access and never submit the remaining files', async (t) => {
  let deny = false,
    requests = 0
  const page = await setup(t, {
    ...owner,
    [api + '72/']: (send) =>
      deny
        ? send({}, 403)
        : send(companyVessel(72, { photos: [{ id: 8, image: '/media/8.png', sort_order: 0 }] })),
    [api + '72/photos/']: (send) => {
      requests++
      return send({ code: 'forbidden', detail: 'Nemate pristup plovilu.' }, 403)
    },
  })
  await page.goto(fleet + '/72')
  await page.getByText('Fotografije (1/10)').waitFor()
  deny = true
  await page.locator('input[type=file]').setInputFiles(['a.png', 'b.png', 'c.png'].map(photoFile))
  await page.getByText('Podatke o plovilu nije moguće učitati.').waitFor()
  assert.equal(requests, 1)
  assert.equal(await field(page, 'name').count(), 0)
  assert.equal(await page.title(), 'Izmjena plovila – ChartIt')
  deny = false
  await button(page, 'Pokušaj ponovno').click()
  assert.equal(await field(page, 'name').inputValue(), 'Adria 72')
})

test('vessel photos keep the original order and unsaved data on server rejection', async (t) => {
  let fail = false
  const page = await setupPhotos(t, companyVessel(82), 2, {
    beforeWrite: async (send) => {
      if (!fail) return
      await send(
        { code: 'invalid', detail: 'Greška', errors: { ids: ['Provjerite redoslijed.'] } },
        400,
      )
      return true
    },
  })
  await page.goto(fleet + '/82')
  await field(page, 'name').fill('Novi naziv')
  const sources = () => page.locator('form img').evaluateAll((imgs) => imgs.map((img) => img.src))
  const before = await sources()
  assert.equal(before.length, 2)
  fail = true
  await button(page, 'Pomakni desno – fotografija 1').press('Enter')
  await page.getByText('Provjerite redoslijed.').waitFor()
  assert.deepEqual(await sources(), before)
  assert.equal(await field(page, 'name').inputValue(), 'Novi naziv')
  fail = false
  await button(page, 'Pomakni desno – fotografija 1').press('Enter')
  await page.getByText('Fotografija je sada na mjestu 2.').waitFor()
  assert.deepEqual(await sources(), before.reverse())
})

async function openFleetWithDelayedPhotoAction(t) {
  const vessel = companyVessel(82)
  const pending = Promise.withResolvers()
  let delayNext = false
  const page = await setupPhotos(t, vessel, 2, {
    [api]: (send) => send(list([vessel])),
    beforeWrite: async () => {
      if (delayNext) {
        delayNext = false
        await pending.promise
      }
    },
  })
  const edit = page.getByRole('table').getByRole('link', { name: 'Izmijeni' })
  await page.goto(fleet)
  await edit.click()
  await page.getByText('Fotografije (2/10)').waitFor()
  const delay = () => {
    delayNext = true
    return page.waitForRequest('**/api/company/vessels/82/photos/**')
  }
  return { page, edit, delay, finish: pending.resolve }
}

test('late photo upload refreshes a reopened edit form without replacing unsaved fields', async (t) => {
  const { page, edit, delay, finish } = await openFleetWithDelayedPhotoAction(t)
  const started = delay()
  await page.locator('input[type=file]').setInputFiles(photoFile('krma.png'))
  await started
  await page.goBack()
  await edit.click()
  await page.getByText('Fotografije (2/10)').waitFor()
  await field(page, 'name').fill('Nespremljeni naziv')
  finish()
  await page.getByText('Fotografije (3/10)').waitFor()
  const uploaded = page.locator('form img[src="/media/503.png"]')
  await uploaded.waitFor()
  await button(page, 'Pomakni desno – fotografija 2').click()
  await page.getByText('Fotografija je sada na mjestu 3.').waitFor()
  assert.match(await page.locator('form img').nth(1).getAttribute('src'), /503\.png$/)
  assert.equal(await field(page, 'name').inputValue(), 'Nespremljeni naziv')
})

test('a late reorder cannot change which photo the owner confirms removing', async (t) => {
  const { page, edit, delay, finish } = await openFleetWithDelayedPhotoAction(t)
  const started = delay()
  await button(page, 'Pomakni desno – fotografija 1').click()
  await started
  await page.goBack()
  await edit.click()
  await button(page, 'Ukloni fotografiju 1').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/Fotografija broj 1/).waitFor()
  const target = await dialog.locator('img').first().getAttribute('src')
  finish()
  await dialog.getByText(/Fotografija broj 2/).waitFor()
  assert.equal(await dialog.locator('img').getAttribute('src'), target)
  await button(dialog, 'Ukloni').click()
  await page.getByText('Fotografije (1/10)').waitFor()
  assert.notEqual(await page.locator('form img').getAttribute('src'), target)
})

test('late third photo after creation refreshes an already open edit form', async (t) => {
  const saved = companyVessel(94, { name: 'Školjić' })
  const pending = Promise.withResolvers()
  let creates = 0
  let uploads = 0
  const page = await setupPhotos(t, saved, 0, {
    [api]: (send, _, route) => {
      if (route.request().method() === 'POST') {
        creates++
        return send(saved, 201)
      }
      return send(list(creates ? [saved] : []))
    },
    beforeWrite: async (_, name) => {
      if (name && ++uploads === 3) await pending.promise
    },
  })
  t.after(() => pending.resolve())
  await page.goto(fleet)
  await add(page).click()
  await fillForm(page)
  await page.locator('input[type=file]').setInputFiles(['a.png', 'b.png', 'c.png'].map(photoFile))
  await page.getByText('Fotografije (3/10)').waitFor()
  await save(page).click()
  await page.getByText('Prijenos 3 od 3 – c.png').waitFor()
  await page.goBack()
  await page.getByRole('table').getByRole('link', { name: 'Izmijeni' }).click()
  await page.getByText('Fotografije (2/10)').waitFor()
  await field(page, 'name').fill('Nespremljeni naziv')
  pending.resolve()
  await page.getByText('Fotografije (3/10)').waitFor()
  const images = page.locator('form img')
  const first = await images.first().getAttribute('src')
  await button(page, 'Pomakni desno – fotografija 1').click()
  await page.getByText('Fotografija je sada na mjestu 2.').waitFor()
  assert.equal(await images.nth(1).getAttribute('src'), first)
  assert.equal(await field(page, 'name').inputValue(), 'Nespremljeni naziv')
  assert.equal(creates, 1)
})

test('owner can keep a draft, compare conflicting prices and explicitly save against the latest value', async (t) => {
  const current = companyVessel(26)
  const sent = []
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([current])),
    [api + '26/']: (send, _, route) => {
      if (route.request().method() === 'GET') return send(current)
      const body = route.request().postDataJSON()
      sent.push(body)
      if (sent.length === 1)
        return send(
          { code: 'vessel_changed', detail: 'Promjena', current: { daily_price: '210.00' } },
          409,
        )
      return send({ ...current, daily_price: body.daily_price })
    },
  })
  await page.goto(fleet + '/26')
  await field(page, 'daily_price').fill('220,00')
  await button(page, 'Odustani').click()
  await button(page, 'Ostani').and(page.locator(':focus')).press('Enter')
  assert.equal(await field(page, 'daily_price').inputValue(), '220,00')
  await button(page, 'Spremi promjene').click()
  await page.getByText('Spremljeno: 210,00 €').waitFor()
  assert.equal(sent.length, 1)
  await button(page, 'Spremi moje vrijednosti').click()
  await page.waitForURL(fleet)
  assert.deepEqual(
    sent.map((v) => v.expected.daily_price),
    ['190.00', '210.00'],
  )
})

test('name validation focuses the first field, retaining all 256 characters and local photos', async (t) => {
  const page = await setup(t, owner)
  await page.goto(form)
  await page.locator('input[type=file]').setInputFiles(photoFile('pramac.png'))
  await page.getByText('Naslovna', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: /Pomakni/ }).count(), 0)
  await field(page, 'name').fill('Š'.repeat(256))
  await save(page).click()
  await field(page, 'name').and(page.locator(':focus')).waitFor()
  assert.equal((await field(page, 'name').inputValue()).length, 256)
  const error = page.getByText('Unesite najviše 255 znakova.')
  assert.equal(
    await error.getAttribute('id'),
    await field(page, 'name').getAttribute('aria-describedby'),
  )
  await page.getByText('Fotografije (1/10)').waitFor()
})

test('lost order and delete responses refresh the gallery before allowing new actions', async (t) => {
  const vessel = companyVessel(33)
  const page = await setupPhotos(t, vessel, 2)
  await page.goto(fleet + '/33')
  await field(page, 'name').fill('Sačuvaj naziv')
  const [first, second] = vessel.photos
  await page.route('**/vessels/33/photos/order/', (route) => {
    vessel.photos = [second, first]
    return route.abort('connectionreset')
  })
  await button(page, 'Pomakni desno – fotografija 1').click()
  await page
    .locator('form img')
    .first()
    .and(page.locator(`[src="${second.image}"]`))
    .waitFor()
  await page.route('**/vessels/33/photos/' + second.id + '/', (route) => {
    vessel.photos = [first]
    return route.abort('connectionreset')
  })
  await button(page, 'Ukloni fotografiju 1').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/Nova naslovna/).waitFor()
  await button(dialog, 'Ukloni').click()
  await page.getByText('Fotografije (1/10)').waitFor()
  assert.equal(await page.locator('form img').first().getAttribute('src'), first.image)
  assert.equal(await field(page, 'name').inputValue(), 'Sačuvaj naziv')
})

test('repeated photo deletion shows the refreshed gallery and a Croatian message', async (t) => {
  const vessel = companyVessel(53)
  const page = await setupPhotos(t, vessel, 1)
  await page.goto(fleet + '/53')
  await button(page, 'Ukloni fotografiju 1').click()
  const modal = page.getByRole('dialog')
  await modal.getByText('Neće ostati nijedna fotografija.').waitFor()
  await page.route('**/vessels/53/photos/501/', (route) => {
    vessel.photos = []
    return route.fulfill({
      status: 404,
      json: { code: 'not_found', detail: 'No Photo matches the given query.' },
    })
  })
  await button(modal, 'Ukloni').click()
  await page.getByText('Fotografija više nije u galeriji. Popis je osvježen.').waitFor()
  await page.getByText('Fotografije (0/10)').waitFor()
  assert.equal(await page.getByText(/No Photo/).count(), 0)
})

test('a lost upload and failed gallery refresh block new changes until the gallery is verified', async (t) => {
  const vessel = companyVessel(54)
  const page = await setupPhotos(t, vessel, 1)
  await page.goto(fleet + '/54')
  await field(page, 'name').fill('Nacrt prije prekida')
  const uploaded = { id: 900, image: '/media/900.png', thumbnail: null, sort_order: 1 }
  await page.route('**/vessels/54/photos/', (route) => {
    vessel.photos.push(uploaded)
    return route.abort('connectionreset')
  })
  await page.route(
    '**/vessels/54/',
    (route) => route.fulfill({ status: 429, json: { code: 'busy', detail: 'Pokušajte poslije' } }),
    { times: 1 },
  )
  await page.locator('input[type=file]').setInputFiles(photoFile('krma.png'))
  const check = button(page, 'Osvježi galeriju')
  await check.waitFor()
  assert(await button(page, 'Ukloni fotografiju 1').isDisabled())
  assert(await button(page, 'Prenesi fotografije').isDisabled())
  await check.click()
  await page.getByText('Galerija je osvježena.').waitFor()
  await page.getByText('Fotografije (2/10)').waitFor()
  assert(await button(page, 'Ukloni fotografiju 2').isEnabled())
  assert.equal(await field(page, 'name').inputValue(), 'Nacrt prije prekida')
})

test('a new home port created since opening the form is usable when accepting a conflict', async (t) => {
  const original = companyVessel(55)
  const sent = []
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([original])),
    [api + '55/']: (send, _, route) => {
      if (route.request().method() === 'GET') return send(original)
      sent.push(route.request().postDataJSON())
      if (sent.length === 1)
        return send(
          {
            code: 'vessel_changed',
            detail: 'Promjena',
            current: { home_port: 99 },
            current_labels: { home_port: 'Luka Krk' },
          },
          409,
        )
      return send({ ...original, name: 'Novo ime', home_port: { id: 99, name: 'Luka Krk' } })
    },
  })
  await page.goto(fleet + '/55')
  await field(page, 'home_port').selectOption('8')
  await field(page, 'name').fill('Novo ime')
  await button(page, 'Spremi promjene').click()
  await button(page, 'Preuzmi spremljeno').click()
  assert.equal(await field(page, 'home_port').inputValue(), '99')
  assert.equal(await field(page, 'home_port').locator('option:checked').innerText(), 'Luka Krk')
  await button(page, 'Spremi promjene').click()
  await page.waitForURL(fleet)
  assert.deepEqual(sent[1], { name: 'Novo ime', expected: { name: 'Adria 55' } })
})

test('a reverted price still conflicts after a lost response and another edit', async (t) => {
  const current = companyVessel(1)
  const patches = []
  const page = await setup(t, {
    ...ownerWithCatalog,
    [api]: (send) => send(list([current])),
    [api + '1/']: (send, _, route) => {
      if (route.request().method() === 'GET') return send(current)
      const body = route.request().postDataJSON()
      patches.push(body)
      if (patches.length === 1) {
        current.daily_price = '225.00'
        return route.abort('connectionreset')
      }
      current.daily_price = body.daily_price
      return send(current)
    },
  })
  await page.goto(fleet + '/1')
  await field(page, 'daily_price').fill('215,50')
  await button(page, 'Spremi promjene').click()
  await page.getByText(/Ne možemo potvrditi jesu li promjene/).waitFor()
  await field(page, 'daily_price').fill('190,00')
  for (let i = 0; i < 2; i++) {
    await button(page, 'Spremi promjene').click()
    await page.getByText('Spremljeno: 225,00 €').waitFor()
    await page.getByText('Vaš unos: 190,00 €').waitFor()
    assert.equal(patches.length, 1)
    if (!i) {
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
    }
  }
  await button(page, 'Spremi moje vrijednosti').click()
  await page.waitForURL(fleet)
  assert.deepEqual(patches[1], { daily_price: '190.00', expected: { daily_price: '225.00' } })
})
