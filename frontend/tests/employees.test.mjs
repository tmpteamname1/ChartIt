import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup } from './vesselBrowser.mjs'

const path = '/tvrtka/djelatnici'
const api = '/api/company/employees/'
const owner = {
  '/api/auth/me/': (send) =>
    send({
      id: 42,
      first_name: 'Ana',
      last_name: 'Anić',
      email: 'ana@example.com',
      role: 'VLASNIK',
    }),
  '/api/company/profile/': (send) => send({ id: 58, name: 'Jadran Charter' }),
}
const employee = {
  id: 73,
  first_name: 'Marko',
  last_name: 'Marić',
  email: 'marko@example.com',
  is_active: true,
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const list = (results, count = results.length) => ({ count, results, next: null, previous: null })

test('Empty list, inline validation, name-only edit and confirmed status changes', async (t) => {
  let current
  const changes = []
  const page = await setup(t, {
    ...owner,
    [api]: (send, _, route) => {
      const req = route.request()
      if (req.method() === 'GET') return send(list(current ? [current] : []))
      assert.deepEqual(Object.keys(req.postDataJSON()), ['email'])
      if (req.postDataJSON().email !== employee.email)
        return send(
          {
            code: 'invalid',
            detail: 'Pogreška',
            errors: { email: ['Račun već pripada tvrtki ili je administrator.'] },
          },
          400,
        )
      current = employee
      return send(current, 201)
    },
    [api + '73/']: (send, _, route) => {
      assert.equal(route.request().method(), 'PATCH')
      const data = route.request().postDataJSON()
      changes.push(data)
      current = { ...current, ...data }
      return send(current)
    },
  })
  await page.goto(path)
  await page.getByText('Još nemate djelatnika').waitFor()
  await button(page, 'Dodaj djelatnika').click()
  const dialog = page.getByRole('dialog')
  const email = dialog.getByLabel('E-pošta')
  await button(dialog, 'Dodaj').click()
  await dialog.getByText('Unesite adresu e-pošte.').waitFor()
  await dialog.locator('input[name=email]:focus').waitFor()
  await email.fill('ana@example.com')
  await button(dialog, 'Dodaj').click()
  await dialog.getByText(/Račun već pripada/).waitFor()
  assert.equal(await email.getAttribute('aria-invalid'), 'true')
  await email.fill(employee.email)
  await button(dialog, 'Dodaj').click()
  const row = page.getByRole('row').filter({ hasText: employee.email })
  await button(row, 'Uredi ime i prezime').click()
  assert.equal(await email.isEditable(), false)
  await dialog.getByLabel('Prezime').fill('Novak')
  await button(dialog, 'Spremi').click()
  await row.getByText('Marko Novak').waitFor()
  await button(row, 'Ukloni pristup tvrtki').click()
  await dialog.locator('button:focus').filter({ hasText: 'Odustani' }).waitFor()
  await page.keyboard.press('Escape')
  await row.locator('button:focus').filter({ hasText: 'Ukloni pristup tvrtki' }).waitFor()
  assert.deepEqual(changes, [{ last_name: 'Novak' }])
  await button(row, 'Ukloni pristup tvrtki').click()
  await button(dialog, 'Ukloni pristup tvrtki').click()
  await row.getByText('Neaktivan').waitFor()
  await page.setViewportSize({ width: 320, height: 680 })
  const card = page.getByRole('article', { name: 'Marko Novak' })
  await button(card, 'Aktiviraj').click()
  await card.getByText('Aktivan', { exact: true }).waitFor()
  assert.deepEqual(changes, [{ last_name: 'Novak' }, { is_active: false }, { is_active: true }])
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('Retry, second page and blocked reactivation', async (t) => {
  let failed = true
  const message =
    'Račun je deaktivirao administrator platforme i samo ga administrator može ponovno aktivirati.'
  const page = await setup(t, {
    ...owner,
    [api]: (send, params) =>
      failed
        ? send({}, 403)
        : send(
            list(
              [
                params.get('page') === '2'
                  ? { ...employee, is_active: false }
                  : { ...employee, id: 81, first_name: 'Ivo' },
              ],
              21,
            ),
          ),
    [api + '73/']: (send) =>
      send({ code: 'invalid', detail: 'Pogreška', errors: { is_active: [message] } }, 400),
  })
  await page.goto(path)
  const retry = button(page, 'Pokušaj ponovno')
  await retry.waitFor()
  failed = false
  await retry.click()
  await page
    .getByRole('navigation', { name: 'Stranice djelatnika' })
    .getByText('2', { exact: true })
    .click()
  const row = page.getByRole('row').filter({ hasText: 'Marko Marić' })
  await button(row, 'Aktiviraj').click()
  await row.getByText(message).waitFor()
  await row.getByText('Neaktivan').waitFor()
})

test('A failed background refresh keeps the edit form and retries only the list', async (t) => {
  let failed = false
  let profiles = 0
  const page = await setup(t, {
    ...owner,
    '/api/company/profile/': (send) => {
      profiles++
      return send({ id: 58, name: 'Jadran Charter' })
    },
    [api]: (send) => (failed ? send({}, 400) : send(list([employee]))),
  })
  await page.goto(path)
  await button(page, 'Uredi ime i prezime').click()
  const dialog = page.getByRole('dialog')
  const field = dialog.getByLabel('Prezime')
  await field.fill('Novo prezime')
  failed = true
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  const retry = button(dialog, 'Pokušaj ponovno')
  await retry.waitFor()
  const before = profiles
  failed = false
  await retry.click()
  await retry.waitFor({ state: 'hidden' })
  assert.equal(await field.inputValue(), 'Novo prezime')
  assert.equal(profiles, before)
})

test('Out-of-range page recovers and long account data fits on narrow screens', async (t) => {
  const long = 'a'.repeat(150)
  const page = await setup(t, {
    ...owner,
    [api]: (send, params) =>
      params.has('page')
        ? send({}, 404)
        : send(
            list([
              { ...employee, first_name: long, last_name: long, email: long + '@example.com' },
            ]),
          ),
  })
  await page.goto(path + '?page=42')
  await page.getByRole('table').waitFor()
  assert.equal(new URL(page.url()).search, '')
  for (const width of [320, 375, 768, 992, 1280]) {
    await page.setViewportSize({ width, height: 720 })
    await page.getByRole(width < 1200 ? 'article' : 'table').waitFor()
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      String(width),
    )
  }
})

test('Employee search and reactivation recover the persisted state after a lost response', async (t) => {
  let active = false
  let writes = 0
  const page = await setup(t, {
    ...owner,
    [api]: (send, params) =>
      send(
        list(params.get('search') === employee.email ? [{ ...employee, is_active: active }] : []),
      ),
    [api + '73/']: (_send, _, route) => {
      active = true
      writes++
      return route.abort()
    },
  })
  await page.goto(path)
  await page.getByRole('heading', { level: 1, name: 'Djelatnici' }).waitFor()
  const headingBeforeSearch = await page.evaluate(() => {
    const h1 = document.querySelector('h1')
    const input = document.querySelector('input[placeholder="Ime, prezime ili e-pošta"]')
    return Boolean(
      h1 && input && h1.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })
  assert.equal(headingBeforeSearch, true)
  await page.getByLabel('Pretraga djelatnika').fill(employee.email)
  await button(page, 'Aktiviraj').click()
  await page.getByRole('row').getByText('Aktivan', { exact: true }).waitFor()
  assert.equal(writes, 1)
  await page.getByLabel('Pretraga djelatnika').fill('nema-takvog')
  await page.getByText('Nema djelatnika za tu pretragu').waitFor()
  await page.locator('button', { hasText: 'Poništi pretragu' }).click()
  assert.equal(await page.getByLabel('Pretraga djelatnika').inputValue(), '')
})
