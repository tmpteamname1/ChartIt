import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup } from './vesselBrowser.mjs'

const path = '/administracija/korisnici'
const usersApi = '/api/platform/users/'
const admin = {
  '/api/platform/companies/': (send) =>
    send(paginated([{ id: 1, name: 'Adria Charter d.o.o.', oib: '12345678903' }])),
  '/api/auth/me/': (send) =>
    send({
      id: 109,
      first_name: 'Admin',
      last_name: 'Platforme',
      email: 'admin@chartit.example',
      role: 'ADMINISTRATOR',
    }),
}

const sampleUsers = [
  {
    id: 1,
    first_name: 'Ana',
    last_name: 'Kovač',
    email: 'ana@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: true,
  },
  {
    id: 2,
    first_name: 'Marko',
    last_name: 'Ivić',
    email: 'marko@example.com',
    role: 'VLASNIK',
    company: { id: 1, name: 'Adria Charter d.o.o.' },
    is_active: true,
  },
  {
    id: 3,
    first_name: 'Lana',
    last_name: 'Radić',
    email: 'lana@example.com',
    role: 'DJELATNIK',
    company: { id: 1, name: 'Adria Charter d.o.o.' },
    is_active: true,
  },
  {
    id: 109,
    first_name: 'Admin',
    last_name: 'Platforme',
    email: 'admin@chartit.example',
    role: 'ADMINISTRATOR',
    company: null,
    is_active: true,
  },
  {
    id: 5,
    first_name: 'Josip',
    last_name: 'Jurić',
    email: 'josip@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: false,
  },
]

const paginated = (results, count = results.length) => ({
  count,
  next: null,
  previous: null,
  results,
})

test('Search, role filter, status filter, pagination sync to URL and recover from empty/404 page', async (t) => {
  const seenQueries = []
  const page = await setup(t, {
    ...admin,
    [usersApi]: (send, params) => {
      seenQueries.push(params.toString())
      if (params.get('page') === '42') {
        return send({ detail: 'Not found', code: 'not_found', errors: null }, 404)
      }
      if (params.get('search') === 'nema-takvog') {
        return send(paginated([]))
      }
      if (params.get('page') === '2') {
        return send(paginated([sampleUsers[4]], 21))
      }
      if (params.get('role') === 'VLASNIK') {
        return send(paginated([sampleUsers[1]]))
      }
      if (params.get('is_active') === 'false') {
        return send(paginated([sampleUsers[4]]))
      }
      return send(paginated(sampleUsers, 21))
    },
  })

  await page.goto(path)
  const table = page.getByRole('table', { name: 'Korisnici' })
  await table.waitFor()

  // Pagination page 2 updates URL.
  await page
    .getByRole('navigation', { name: 'Stranice korisnika' })
    .getByText('2', { exact: true })
    .click()
  await page.waitForURL('/administracija/korisnici?page=2')
  await table.getByText('Josip Jurić').waitFor()

  // Role filter resets page to 1.
  await page.getByRole('combobox', { name: 'Uloga' }).click()
  await page.getByRole('option', { name: 'Vlasnik' }).click()
  await page.waitForURL('/administracija/korisnici?role=VLASNIK')
  await table.getByText('Marko Ivić').waitFor()

  // Typing immediately after a status change must preserve both filters.
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Neaktivni' }).click()
  await page.getByLabel('Pretraga').fill('marko')
  await page.waitForURL('/administracija/korisnici?search=marko&role=VLASNIK&is_active=false')

  // Empty search + Ukloni filtre.
  await page.getByLabel('Pretraga').fill('nema-takvog')
  await page.getByText('Nema korisnika za odabrane kriterije').waitFor()
  await page.getByRole('button', { name: 'Ukloni filtre' }).click()
  await page.waitForURL('/administracija/korisnici')
  await table.getByText('Ana Kovač').waitFor()

  // Out-of-range page recovers cleanly.
  await page.goto('/administracija/korisnici?page=42')
  await table.getByText('Ana Kovač').waitFor()
  assert.equal(new URL(page.url()).search, '')
  assert.ok(seenQueries.some((q) => q.includes('role=VLASNIK')))
})

test('Own admin row has no actions; role change handles #229 validation errors with focus and saves', async (t) => {
  let users = sampleUsers.map((u) => ({ ...u }))
  const patches = []
  let failRole = true
  const roleError =
    'Korisnik ima aktivne rezervacije ili zahtjeve na čekanju i ne može postati administrator.'

  const page = await setup(t, {
    ...admin,
    [usersApi]: (send) => send(paginated(users)),
    [`${usersApi}1/`]: (send, _, route) => {
      assert.equal(route.request().method(), 'PATCH')
      const body = route.request().postDataJSON()
      patches.push(body)
      if (failRole) {
        return send(
          {
            detail: 'Uneseni podaci nisu ispravni.',
            code: 'invalid',
            errors: { role: [roleError] },
          },
          400,
        )
      }
      users = users.map((u) => (u.id === 1 ? { ...u, ...body } : u))
      return send(users.find((u) => u.id === 1))
    },
  })

  await page.goto(path)
  const table = page.getByRole('table', { name: 'Korisnici' })
  await table.waitFor()

  // Own admin account has no Uredi / Deaktiviraj / Aktiviraj buttons.
  const ownRow = table.getByRole('row').filter({ hasText: 'admin@chartit.example' })
  await ownRow.getByText('Vlastiti račun').waitFor()
  assert.equal(await ownRow.getByRole('button').count(), 0)

  // Open Ana Kovač (KORISNIK) and try promoting to ADMINISTRATOR.
  const anaRow = table.getByRole('row').filter({ hasText: 'Ana Kovač' })
  await anaRow.getByRole('button', { name: 'Uredi' }).click()
  const dialog = page.getByRole('dialog')
  const roleSelect = dialog.getByRole('combobox', { name: 'Uloga' })
  await roleSelect.click()
  await page.getByRole('option', { name: 'Administrator' }).click()
  await dialog.getByRole('button', { name: 'Spremi' }).click()

  // #229 validation error appears on role field.
  await dialog.getByText(roleError).waitFor()
  assert.equal(await roleSelect.getAttribute('aria-invalid'), 'true')

  // Retry succeeds.
  failRole = false
  await dialog.getByRole('button', { name: 'Spremi' }).click()
  await page
    .getByRole('status')
    .filter({ hasText: 'Uloga korisnika je spremljena (ana@example.com).' })
    .waitFor()
  await anaRow.getByText('Administrator').waitFor()
  await anaRow.getByRole('button', { name: 'Uredi' }).and(page.locator(':focus')).waitFor()
  assert.deepEqual(patches, [
    { role: 'ADMINISTRATOR', expected_role: 'KORISNIK' },
    { role: 'ADMINISTRATOR', expected_role: 'KORISNIK' },
  ])
})

test('Owner and employee show read-only role/company; D-02 deactivation focuses Odustani and handles last admin error; activation skips confirm', async (t) => {
  let users = sampleUsers.map((u) => ({ ...u }))
  const patches = []
  let failDeactivate = true
  const lastAdminError = 'Sustav mora imati barem jednog aktivnog administratora.'

  const page = await setup(t, {
    ...admin,
    [usersApi]: (send) => send(paginated(users)),
    [`${usersApi}2/`]: (send, _, route) => {
      const body = route.request().postDataJSON()
      patches.push({ id: 2, body })
      if (failDeactivate) {
        return send(
          {
            detail: 'Uneseni podaci nisu ispravni.',
            code: 'invalid',
            errors: { is_active: [lastAdminError] },
          },
          400,
        )
      }
      users = users.map((u) => (u.id === 2 ? { ...u, ...body } : u))
      return send(users.find((u) => u.id === 2))
    },
    [`${usersApi}5/`]: (send, _, route) => {
      const body = route.request().postDataJSON()
      patches.push({ id: 5, body })
      users = users.map((u) => (u.id === 5 ? { ...u, ...body } : u))
      return send(users.find((u) => u.id === 5))
    },
  })

  await page.goto(path)
  const table = page.getByRole('table', { name: 'Korisnici' })
  await table.waitFor()

  // VLASNIK: role and company are read-only with skica 07 note.
  const ownerRow = table.getByRole('row').filter({ hasText: 'marko@example.com' })
  await ownerRow.getByRole('button', { name: 'Uredi' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Deaktivirani korisnik ne može se prijaviti.', { exact: true }).waitFor()
  assert.equal(await dialog.getByRole('combobox').count(), 0)
  await dialog.getByText('Uloga: Vlasnik').waitFor()
  assert.equal(
    await dialog.getByRole('link', { name: 'Adria Charter d.o.o.' }).getAttribute('href'),
    '/administracija/tvrtke/1',
  )
  await dialog
    .getByText(
      /Vlasnik se dodjeljuje u obrascu tvrtke, a djelatnike dodaje vlasnik u panelu tvrtke/,
    )
    .waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Spremi' }).count(), 0)

  // Enter D-02 confirmation; focus starts on Odustani.
  await dialog.getByRole('button', { name: 'Deaktiviraj račun' }).click()
  await dialog.getByText('Deaktivirati račun?').waitFor()
  await dialog.getByText('Pripadnost tvrtki ostaje sačuvana.').waitFor()
  await dialog.getByRole('button', { name: 'Odustani' }).and(page.locator(':focus')).waitFor()

  await dialog.getByText(/ostaje bez aktivnog vlasnika/).waitFor()
  await dialog.getByRole('button', { name: 'Odustani' }).click()
  await dialog
    .getByRole('button', { name: 'Deaktiviraj račun' })
    .and(page.locator(':focus'))
    .waitFor()
  await dialog.getByRole('button', { name: 'Deaktiviraj račun' }).click()

  // First attempt fails with is_active error inside dialog.
  await dialog.getByRole('button', { name: 'Deaktiviraj' }).click()
  await dialog.getByText(lastAdminError).waitFor()

  // Second attempt succeeds.
  failDeactivate = false
  await dialog.getByRole('button', { name: 'Deaktiviraj' }).click()
  await page
    .getByRole('status')
    .filter({ hasText: 'Račun je deaktiviran (marko@example.com).' })
    .waitFor()
  await ownerRow.getByText('Neaktivan').waitFor()

  // Inactive user activates directly without D-02 confirmation.
  const inactiveRow = table.getByRole('row').filter({ hasText: 'josip@example.com' })
  await inactiveRow.getByRole('button', { name: 'Uredi' }).click()
  await dialog.getByRole('button', { name: 'Aktiviraj račun' }).click()
  await page
    .getByRole('status')
    .filter({ hasText: 'Račun je aktiviran (josip@example.com).' })
    .waitFor()
  await inactiveRow.getByText('Aktivan').waitFor()

  assert.deepEqual(patches, [
    { id: 2, body: { is_active: false, expected_role: 'VLASNIK' } },
    { id: 2, body: { is_active: false, expected_role: 'VLASNIK' } },
    { id: 5, body: { is_active: true, expected_role: 'KORISNIK' } },
  ])
})

test('U-01 loading, G-02 retry, background refresh inside modal and responsive widths 320-1280', async (t) => {
  const pending = Promise.withResolvers()
  let fail = true
  const long = 'z'.repeat(80)
  const users = [
    {
      ...sampleUsers[0],
      first_name: `Ime${long}`,
      last_name: `Prezime${long}`,
      email: `${long}@example.com`,
    },
  ]

  const page = await setup(t, {
    ...admin,
    [usersApi]: async (send) => {
      await pending.promise
      return fail ? send({}, 400) : send(paginated(users))
    },
  })

  await page.goto(path)
  await page.getByRole('status').filter({ hasText: 'Učitavanje podataka…' }).waitFor()
  pending.resolve()
  await page.getByRole('alert').filter({ hasText: 'Podatke nije moguće učitati.' }).waitFor()

  fail = false
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await page.getByRole('table', { name: 'Korisnici' }).waitFor()

  // Background refresh error stays inside open modal.
  await page.getByRole('button', { name: 'Uredi' }).click()
  const dialog = page.getByRole('dialog')
  fail = true
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await dialog.getByRole('button', { name: 'Pokušaj ponovno' }).waitFor()
  fail = false
  await dialog.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await dialog.getByRole('button', { name: 'Pokušaj ponovno' }).waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')

  for (const width of [320, 375, 767, 768, 820, 991, 992, 1024, 1280]) {
    await page.setViewportSize({ width, height: 720 })
    await page.getByRole(width < 1200 ? 'article' : 'table').waitFor()
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `overflow at ${width}`,
    )
  }
})

test('An inactive admin cannot be activated with an unsaved role. A lost PATCH response refreshes the role', async (t) => {
  let user = { ...sampleUsers[4], role: 'ADMINISTRATOR' }
  const changes = []
  const page = await setup(t, {
    ...admin,
    [usersApi]: (send) => send(paginated([user])),
    [usersApi + '5/']: (_send, _, route) => {
      const change = route.request().postDataJSON()
      changes.push(change)
      user = { ...user, ...change }
      return route.abort()
    },
  })
  await page.goto(path)
  await page.getByRole('button', { name: 'Uredi' }).click()
  const dialog = page.getByRole('dialog')
  assert.equal(await dialog.getByRole('button', { name: 'Spremi ulogu' }).isDisabled(), true)
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Korisnik', exact: true }).click()
  assert.equal(await dialog.getByRole('button', { name: /Aktiviraj račun/ }).isDisabled(), true)
  await dialog.getByRole('button', { name: 'Spremi ulogu' }).click()
  await page.getByRole('cell', { name: 'Korisnik', exact: true }).waitFor()
  await page.getByRole('table').getByText('Neaktivan', { exact: true }).waitFor()
  assert.deepEqual(changes, [{ role: 'KORISNIK', expected_role: 'ADMINISTRATOR' }])
})

test('A slow new filter has no actions from the previous page', async (t) => {
  const pending = Promise.withResolvers()
  const page = await setup(t, {
    ...admin,
    [usersApi]: async (send, params) => {
      if (params.get('search')) await pending.promise
      return send(paginated([params.get('search') ? sampleUsers[1] : sampleUsers[0]]))
    },
  })
  await page.goto(path)
  await page.getByRole('cell', { name: 'Ana Kovač' }).waitFor()
  await page.getByLabel('Pretraga', { exact: true }).fill('Marko')
  await page.getByRole('button', { name: 'Uredi' }).waitFor({ state: 'hidden' })
  pending.resolve()
  await page.getByRole('cell', { name: 'Marko Ivić' }).waitFor()
})

test('409 role_changed shows a distinct message and invalid company query param is ignored', async (t) => {
  const requestedCompanies = []
  const page = await setup(t, {
    ...admin,
    [usersApi]: (send, params) => {
      requestedCompanies.push(params.get('company'))
      return send(paginated([sampleUsers[0]]))
    },
    [usersApi + '1/']: (send) =>
      send({ code: 'role_changed', detail: 'Uloga se promijenila.', errors: null }, 409),
  })
  await page.goto(`${path}?company=1.5`)
  await page.getByRole('cell', { name: 'Ana Kovač' }).waitFor()
  assert.ok(requestedCompanies.length > 0)
  assert.ok(requestedCompanies.every((value) => value === null))
  await page.getByRole('button', { name: 'Uredi' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Administrator', exact: true }).click()
  await dialog.getByRole('button', { name: 'Spremi ulogu' }).click()
  await page
    .getByRole('alert')
    .filter({ hasText: 'Uloga računa u međuvremenu se promijenila.' })
    .waitFor()
})

test('Successful role save updates row immediately and locks edit until list refresh finishes', async (t) => {
  let user = { ...sampleUsers[0], role: 'KORISNIK' }
  const refresh = Promise.withResolvers()
  let waitRefresh = false
  const page = await setup(t, {
    ...admin,
    [usersApi]: async (send) => {
      if (waitRefresh) {
        waitRefresh = false
        await refresh.promise
      }
      return send(paginated([user]))
    },
    [usersApi + '1/']: (send, _, route) => {
      user = { ...user, role: route.request().postDataJSON().role }
      waitRefresh = true
      return send(user)
    },
  })
  await page.goto(path)
  await page.getByRole('button', { name: 'Uredi' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Administrator', exact: true }).click()
  await dialog.getByRole('button', { name: 'Spremi ulogu' }).click()
  await page.getByRole('status').filter({ hasText: 'Uloga korisnika je spremljena' }).waitFor()
  await page.getByRole('cell', { name: 'Administrator', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Uredi' }).isDisabled(), true)
  refresh.resolve()
  await page.waitForFunction(
    () => !document.querySelector('table button')?.hasAttribute('disabled'),
  )
  await page.getByRole('button', { name: 'Uredi' }).click()
  assert.equal(await dialog.getByRole('combobox').inputValue(), 'Administrator')
})

test('Filtered role change locks edit during refresh and removes user from filtered list afterwards', async (t) => {
  let user = { ...sampleUsers[0], role: 'KORISNIK' }
  const refresh = Promise.withResolvers()
  let waitRefresh = false
  const page = await setup(t, {
    ...admin,
    [usersApi]: async (send, params) => {
      if (waitRefresh) {
        waitRefresh = false
        await refresh.promise
      }
      const roleFilter = params.get('role')
      const results = !roleFilter || user.role === roleFilter ? [user] : []
      return send(paginated(results))
    },
    [usersApi + '1/']: (send, _, route) => {
      user = { ...user, role: route.request().postDataJSON().role }
      waitRefresh = true
      return send(user)
    },
  })
  await page.goto(`${path}?role=KORISNIK`)
  await page.getByRole('cell', { name: 'Ana Kovač' }).waitFor()
  await page.getByRole('button', { name: 'Uredi' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Administrator', exact: true }).click()
  await dialog.getByRole('button', { name: 'Spremi ulogu' }).click()
  await page.getByRole('status').filter({ hasText: 'Uloga korisnika je spremljena' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Uredi' }).isDisabled(), true)
  refresh.resolve()
  await page.getByText('Nema korisnika za odabrane kriterije').waitFor()
  await page.getByRole('status').filter({ hasText: 'Uloga korisnika je spremljena' }).waitFor()
})
