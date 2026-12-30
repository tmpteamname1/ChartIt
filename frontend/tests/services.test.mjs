import assert from 'node:assert/strict'
import { test } from 'node:test'
import { button, setup, vessel } from './vesselBrowser.mjs'

const path = '/tvrtka/usluge'
const api = '/api/company/services/'
const cleaning = {
  id: 1,
  name: 'Završno čišćenje',
  description: 'Čišćenje plovila nakon povrata',
  price: '85.00',
  is_active: true,
}
const board = {
  id: 2,
  name: 'Daska za veslanje',
  description: '',
  price: '45.50',
  is_active: false,
}
const list = (results, count = results.length) => ({ count, results, next: null, previous: null })
const role = (value) => ({
  '/api/auth/me/': (send) =>
    send({ id: 1, first_name: 'Ana', last_name: 'Test', email: 'ana@example.com', role: value }),
})
const field = (page, name) => page.getByRole('dialog').locator(`[name="${name}"]`)
const save = (page) => button(page, 'Spremi uslugu')
const row = (page, name) => page.getByRole('row').filter({ hasText: name })

// Keeps the price list like the server would and records every write.
async function open(t, { services = [cleaning, board], write, read, ...overrides } = {}) {
  const writes = []
  let rows = services
  const handle = async (send, params, route) => {
    const request = route.request()
    const method = request.method()
    if (method === 'GET') return read ? read(send, params, rows) : send(list(rows))
    const id = Number(new URL(request.url()).pathname.split('/').at(-2))
    const body = request.postDataJSON()
    writes.push({ method, id: method === 'PATCH' ? id : undefined, body })
    const apply = () => {
      const saved =
        method === 'POST'
          ? { id: 9, description: '', is_active: true, ...body }
          : { ...rows.find((service) => service.id === id), ...body }
      rows = [...rows.filter((service) => service.id !== saved.id), saved]
      return saved
    }
    if (write) return write({ send, route, apply, attempt: writes.length })
    return send(apply(), method === 'POST' ? 201 : 200)
  }
  const page = await setup(t, {
    ...role('VLASNIK'),
    [api]: handle,
    [`${api}1/`]: handle,
    [`${api}2/`]: handle,
    ...overrides,
  })
  await page.goto(path)
  return { page, writes }
}

test('the price list shows the same data in the table and cards without overflow', async (t) => {
  const name = 'Š'.repeat(120)
  const { page } = await open(t, {
    services: [{ ...cleaning, name, description: name, price: '99999999.99' }, board],
  })
  await page.getByText('Katalog vrijedi za sva plovila vaše tvrtke.').waitFor()
  for (const width of [320, 375, 767, 768, 991, 992, 1280]) {
    await page.setViewportSize({ width, height: 700 })
    const table = page.getByRole('table')
    const cards = page.getByRole('article')
    const rows = width < 992 ? cards : table.locator('tbody').getByRole('row')
    await rows.nth(1).waitFor()
    assert.equal(await (width < 992 ? table : cards).count(), 0)
    await rows.first().getByText('99.999.999,99 €').waitFor()
    await rows.first().getByText('Aktivna', { exact: true }).waitFor()
    if (width < 992) {
      const title = await rows.first().getByText(name, { exact: true }).first().boundingBox()
      const status = await rows.first().getByText('Aktivna', { exact: true }).boundingBox()
      assert(status.y >= title.y + title.height - 1, `Status uz dugačak naziv na ${width}px`)
    }
    await rows.last().getByText('45,50 €').waitFor()
    await rows.last().getByText('Neaktivna', { exact: true }).waitFor()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width)
  }
})

test('the owner adds a service and the price stays a string', async (t) => {
  const { page, writes } = await open(t, { services: [] })
  await page.getByText('Još nemate dodatnih usluga').waitFor()
  await button(page, 'Dodaj uslugu').click()
  const dialog = page.getByRole('dialog', { name: 'Dodaj uslugu' })
  await dialog.getByText('Usluga vrijedi za sva plovila vaše tvrtke.').waitFor()
  assert.equal(await dialog.getByText(/Nova cijena/).count(), 0)
  await field(page, 'name').fill('  Paket ručnika ')
  await field(page, 'price').fill('0030,5')
  await field(page, 'description').fill('Komplet za posadu')
  await save(page).click()

  const notice = page.getByRole('status').filter({ hasText: 'Usluga „Paket ručnika” je dodana.' })
  await notice.waitFor()
  assert(await notice.evaluate((element) => element === document.activeElement))
  assert.equal(await dialog.count(), 0)
  await row(page, 'Paket ručnika').getByText('30,50 €').waitFor()
  assert.deepEqual(writes, [
    {
      method: 'POST',
      id: undefined,
      body: {
        name: 'Paket ručnika',
        price: '30.50',
        description: 'Komplet za posadu',
        is_active: true,
      },
    },
  ])
})

test('editing sends only changed fields and a service can be deactivated', async (t) => {
  const { page, writes } = await open(t)
  const edit = button(page, 'Izmijeni uslugu Završno čišćenje')
  await edit.click()
  await page.getByRole('dialog', { name: 'Izmijeni uslugu' }).waitFor()
  assert.equal(await field(page, 'name').inputValue(), 'Završno čišćenje')
  assert.equal(await field(page, 'price').inputValue(), '85,00')
  // Nothing changed, so nothing is sent and focus returns to the button.
  await field(page, 'price').fill('85')
  await save(page).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await edit.and(page.locator(':focus')).waitFor()
  assert.deepEqual(writes, [])

  await edit.click()
  await field(page, 'is_active').selectOption('false')
  await save(page).click()
  await page.getByText('Promjene usluge „Završno čišćenje” su spremljene.').waitFor()
  await row(page, 'Završno čišćenje').getByText('Neaktivna', { exact: true }).waitFor()
  assert.deepEqual(writes, [{ method: 'PATCH', id: 1, body: { is_active: false } }])
})

test('invalid values stay in the form with an error beside the first field', async (t) => {
  const { page, writes } = await open(t)
  await button(page, 'Dodaj uslugu').click()
  await save(page).click()
  await field(page, 'name').and(page.locator(':focus')).waitFor()
  assert.equal(await page.getByText('Ovo je polje obvezno.').count(), 2)

  await field(page, 'name').fill('Kajak')
  for (const price of ['-1', '1,234', '1.000,00', 'abc', '123456789', ',5']) {
    await field(page, 'price').fill(price)
    await save(page).click()
    await page.getByText(/^Unesite cijenu od 0 do/).waitFor()
    await field(page, 'price').and(page.locator(':focus')).waitFor()
    assert.equal(await field(page, 'price').inputValue(), price)
  }
  assert.equal(await field(page, 'name').inputValue(), 'Kajak')
  assert.deepEqual(writes, [])
})

test('server field errors keep the input and a corrected form is saved', async (t) => {
  const { page } = await open(t, {
    write: ({ send, apply, attempt }) =>
      attempt === 1
        ? send(
            {
              detail: 'Uneseni podaci nisu ispravni.',
              code: 'invalid',
              errors: { name: ['Odaberite drugi naziv.'] },
            },
            400,
          )
        : send(apply(), 201),
  })
  await button(page, 'Dodaj uslugu').click()
  await field(page, 'name').fill('Kajak')
  await field(page, 'price').fill('20')
  await save(page).click()
  await page.getByText('Odaberite drugi naziv.').waitFor()
  await field(page, 'name').and(page.locator(':focus')).waitFor()
  assert.equal(await field(page, 'price').inputValue(), '20')
  await field(page, 'name').fill('Kajak za dvoje')
  await save(page).click()
  await page.getByText('Usluga „Kajak za dvoje” je dodana.').waitFor()
})

test('a double submit sends one request and the button is disabled meanwhile', async (t) => {
  const pending = Promise.withResolvers()
  const { page, writes } = await open(t, {
    write: async ({ send, apply }) => {
      await pending.promise
      return send(apply(), 201)
    },
  })
  await button(page, 'Dodaj uslugu').click()
  await field(page, 'name').fill('Kajak')
  await field(page, 'price').fill('20')
  await save(page).evaluate((element) => {
    element.click()
    element.click()
  })
  await page.waitForFunction(() => document.querySelector('[role=dialog] [type=submit]').disabled)
  await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('dialog').count(), 1)
  pending.resolve()
  await page.getByText('Usluga „Kajak” je dodana.').waitFor()
  assert.equal(writes.length, 1)
})

test('a lost response keeps the input, asks for a check and refreshes the list', async (t) => {
  const { page, writes } = await open(t, {
    write: ({ route, apply }) => {
      apply()
      return route.abort('connectionreset')
    },
  })
  await button(page, 'Dodaj uslugu').click()
  await field(page, 'name').fill('Kajak')
  await field(page, 'price').fill('20')
  await save(page).click()
  await page
    .getByRole('alert')
    .getByText(/Ne možemo potvrditi je li usluga spremljena/)
    .waitFor()
  assert.equal(await field(page, 'name').inputValue(), 'Kajak')
  assert(await save(page).isDisabled())
  await field(page, 'name').press('Enter')
  await button(page, 'Odustani').click()
  await row(page, 'Kajak').waitFor()
  assert.equal(writes.length, 1)
})

test('a lost PATCH response requires reopening the refreshed service before saving again', async (t) => {
  const { page, writes } = await open(t, {
    write: ({ route, apply, send, attempt }) => {
      const saved = apply()
      return attempt === 1 ? route.abort('connectionreset') : send(saved)
    },
  })
  const edit = button(page, 'Izmijeni uslugu Završno čišćenje')
  await edit.click()
  await field(page, 'price').fill('90')
  await save(page).click()
  await page
    .getByRole('alert')
    .getByText(/Ne možemo potvrditi/)
    .waitFor()
  assert.equal(await field(page, 'price').inputValue(), '90')
  assert(await save(page).isDisabled())
  // A form submit must not bypass the disabled button or close as an unchanged edit.
  await field(page, 'price').fill('85')
  await field(page, 'price').evaluate((input) => input.form.requestSubmit())
  await button(page, 'Odustani').click()
  await row(page, cleaning.name).getByText('90,00 €').waitFor()

  await edit.click()
  assert.equal(await field(page, 'price').inputValue(), '90,00')
  await field(page, 'price').fill('85')
  await field(page, 'is_active').selectOption('false')
  await save(page).click()
  await row(page, cleaning.name).getByText('Neaktivna', { exact: true }).waitFor()
  await row(page, cleaning.name).getByText('85,00 €').waitFor()
  assert.deepEqual(writes, [
    { method: 'PATCH', id: 1, body: { price: '90.00' } },
    { method: 'PATCH', id: 1, body: { price: '85.00', is_active: false } },
  ])
})

test('an uncertain save and failed refresh cannot reopen a stale service', async (t) => {
  let failing = false
  const { page } = await open(t, {
    write: ({ send, apply }) => {
      apply()
      failing = true
      return send({ detail: 'Greška.', code: 'error', errors: null }, 500)
    },
    read: (send, _, rows) =>
      failing ? send({ detail: 'Greška.', code: 'error', errors: null }, 400) : send(list(rows)),
  })
  const edit = button(page, 'Izmijeni uslugu Završno čišćenje')
  await edit.click()
  await field(page, 'price').fill('90')
  await save(page).click()
  await page
    .getByRole('dialog')
    .getByText(/Ne možemo potvrditi/)
    .waitFor()
  await button(page, 'Odustani').click()
  await button(page, 'Pokušaj ponovno').waitFor()
  assert.equal(await edit.count(), 0)
  failing = false
  await button(page, 'Pokušaj ponovno').click()
  await edit.click()
  assert.equal(await field(page, 'price').inputValue(), '90,00')
})

test('a failed load can be retried and a page past the end returns to the first page', async (t) => {
  let fail = true
  const { page } = await open(t, {
    read: (send, params, rows) => {
      if (fail) return send({ detail: 'Greška.', code: 'error', errors: null }, 400)
      if (params.get('page') === '7')
        return send({ detail: 'Nema stranice.', code: 'not_found', errors: null }, 404)
      return send(list(params.get('page') === '2' ? [rows[1]] : [rows[0]], 21))
    },
  })
  await page.getByRole('alert').getByText('Usluge nije moguće učitati.').waitFor()
  fail = false
  await button(page, 'Pokušaj ponovno').click()
  await row(page, 'Završno čišćenje').waitFor()
  await button(page, 'Stranica 2').click()
  await row(page, 'Daska za veslanje').waitFor()
  assert.match(page.url(), /\?page=2$/)
  await page.goto(`${path}?page=7`)
  await row(page, 'Završno čišćenje').waitFor()
  assert.doesNotMatch(page.url(), /page=/)
})

test('lost access hides the price list and employees cannot open it', async (t) => {
  let forbidden = false
  let failing = false
  const { page } = await open(t, {
    read: (send, _, rows) =>
      failing
        ? send({ detail: 'Greška.', code: 'error', errors: null }, 400)
        : forbidden
          ? send({ detail: 'Nemate pristup.', code: 'permission_denied', errors: null }, 403)
          : send(list(rows)),
  })
  await button(page, 'Izmijeni uslugu Završno čišćenje').click()
  await field(page, 'price').fill('90')
  forbidden = true
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  assert.equal(await page.getByText('Završno čišćenje').count(), 0)
  // A later failure must not bring the cached list back.
  failing = true
  const refresh = page.waitForResponse((response) => response.url().includes(api))
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await refresh
  await page.waitForTimeout(150)
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  assert.equal(await page.getByText('Završno čišćenje').count(), 0)

  // A restored login must not bring back the previous edit target.
  failing = false
  forbidden = false
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await row(page, 'Završno čišćenje').waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)

  const employee = await open(t, role('DJELATNIK'))
  await employee.page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
})

test('a denied save hides the price list even if the refresh fails', async (t) => {
  let failing = false
  const { page } = await open(t, {
    read: (send, _, rows) =>
      failing ? send({ detail: 'Greška.', code: 'error', errors: null }, 400) : send(list(rows)),
    write: ({ send }) => {
      failing = true
      return send({ detail: 'Nemate pristup.', code: 'permission_denied', errors: null }, 403)
    },
  })
  await button(page, 'Izmijeni uslugu Završno čišćenje').click()
  await field(page, 'price').fill('90')
  await save(page).click()
  await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  await page.waitForTimeout(150)
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await page.getByText('Završno čišćenje').count(), 0)
})

for (const refresh of ['failed', 'pending']) {
  test(`a late service 403 hides the open fleet after Back with a ${refresh} refresh`, async (t) => {
    const fleetApi = '/api/company/vessels/'
    const boat = { ...vessel(1), is_active: true }
    const patch = Promise.withResolvers()
    const stale = Promise.withResolvers()
    let returned = false
    let denied = false
    const page = await setup(t, {
      ...role('VLASNIK'),
      [api]: (send) => send(list([cleaning])),
      [`${api}1/`]: async (send) => {
        await patch.promise
        denied = true
        return send({ detail: 'Nemate pristup.', code: 'permission_denied', errors: null }, 403)
      },
      [fleetApi]: async (send) => {
        if (denied) return send({}, 400)
        if (returned) {
          if (refresh === 'failed') return send({}, 400)
          await stale.promise
        }
        return send(list([boat]))
      },
    })
    await page.goto('/tvrtka/flota')
    await row(page, boat.name).waitFor()
    await page.getByRole('link', { name: 'Dodatne usluge' }).click()
    await button(page, 'Izmijeni uslugu Završno čišćenje').click()
    await field(page, 'price').fill('90')
    const started = page.waitForRequest((request) => request.method() === 'PATCH')
    await save(page).click()
    await started
    returned = true
    const refreshRequest = page.waitForRequest('**' + fleetApi)
    await page.goBack()
    const request = await refreshRequest
    await row(page, boat.name).waitFor()
    if (refresh === 'failed') {
      await page.getByText(/Flotu nije moguće osvježiti/).waitFor()
    } else {
      await button(page, 'Deaktiviraj').click()
      await page.getByRole('dialog').waitFor()
    }

    const recheck = page.waitForResponse('**' + fleetApi)
    patch.resolve()
    await recheck
    if (refresh === 'pending') {
      stale.resolve()
      assert.equal(await request.response(), null)
    }
    await page.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.equal(await page.getByText(boat.name).count(), 0)
    assert.equal(await page.getByText('150,00 €').count(), 0)
    assert.equal(await page.getByRole('link', { name: 'Izmijeni' }).count(), 0)
    assert.equal(await button(page, 'Deaktiviraj').count(), 0)

    // Only a new, successful GET may restore the fleet.
    denied = false
    returned = false
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await row(page, boat.name).waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
  })
}

for (const status of [200, 403]) {
  test(`a late PATCH ${status} leaves the next owner's list and draft intact`, async (t) => {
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
      read: (send) => {
        reads++
        return send(list(user === 1 ? [cleaning] : [board]))
      },
      write: async ({ send, apply }) => {
        await pending.promise
        if (status === 403)
          return send({ detail: 'Nemate pristup.', code: 'permission_denied', errors: null }, 403)
        return send(apply())
      },
    })
    await button(page, 'Izmijeni uslugu Završno čišćenje').click()
    await field(page, 'price').fill('90')
    const started = page.waitForRequest((request) => request.method() === 'PATCH')
    await save(page).click()
    await started
    user = 2
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await row(page, 'Daska za veslanje').waitFor()
    await button(page, 'Dodaj uslugu').click()
    await field(page, 'name').fill('Kajak')
    const before = reads
    const late = page.waitForResponse((response) => response.request().method() === 'PATCH')
    pending.resolve()
    await (await late).finished()
    await page.waitForTimeout(150)
    assert.equal(await field(page, 'name').inputValue(), 'Kajak')
    assert.equal(reads, before)
    assert.equal(await page.getByText('Završno čišćenje').count(), 0)
  })
}

test('Escape keeps the draft and a duplicate requires a conscious decision', async (t) => {
  const { page, writes } = await open(t, {
    write: ({ send, apply, attempt }) =>
      attempt === 1
        ? send({ code: 'service_name_exists', detail: 'Isti naziv', matches: [cleaning] }, 409)
        : send(apply(), 201),
  })
  await button(page, 'Dodaj uslugu').click()
  await field(page, 'name').fill(cleaning.name)
  await field(page, 'price').fill('50')
  await page.keyboard.press('Escape')
  await button(page, 'Nastavi uređivati').click()
  await page.getByRole('dialog', { name: 'Odbaciti izmjene usluge?' }).waitFor({ state: 'hidden' })
  assert.equal(await field(page, 'name').inputValue(), cleaning.name)
  await save(page).click()
  await page
    .getByRole('alert')
    .getByText(/85,00.*Aktivna.*Čišćenje/)
    .waitFor()
  assert(await save(page).isDisabled())
  await field(page, 'name').press('Enter')
  assert.equal(writes.length, 1)
  await page.getByRole('checkbox').check()
  await save(page).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.deepEqual(writes[1].body.reviewed_services, [cleaning])
})
