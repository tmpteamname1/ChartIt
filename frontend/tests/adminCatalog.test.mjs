import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup, tiles } from './vesselBrowser.mjs'

const adminMe = {
  '/api/auth/me/': (send) =>
    send({
      id: 1,
      first_name: 'Admin',
      last_name: 'Korisnik',
      email: 'admin@example.com',
      role: 'ADMINISTRATOR',
    }),
}

const categoriesApi = '/api/platform/categories/'
const portsApi = '/api/platform/ports/'
const publicCategoriesApi = '/api/categories/'
const publicPortsApi = '/api/ports/'

const btn = (scope, name) => scope.getByRole('button', { name, exact: true })

test('Categories: U-01, G-02 retry, 403 hides data, and empty state', async (t) => {
  let allowSuccess = false
  const { promise: firstResponse, resolve: releaseFirst } = Promise.withResolvers()
  const page = await setup(t, {
    ...adminMe,
    [categoriesApi]: async (send) => {
      if (!allowSuccess) {
        await firstResponse
        return send({ code: 'error', detail: 'Greška', errors: null }, 500)
      }
      return send([])
    },
  })

  await page.goto('/administracija/kategorije')
  await page.getByText('Učitavanje podataka…').waitFor()
  releaseFirst()

  await page
    .getByRole('alert')
    .filter({ hasText: 'Podatke nije moguće učitati.' })
    .waitFor({ timeout: 10000 })
  allowSuccess = true
  await btn(page, 'Pokušaj ponovno').click()
  await page.getByText(/Nema dodanih kategorija/).waitFor()

  // 403 hides data.
  const deniedPage = await setup(t, {
    ...adminMe,
    [categoriesApi]: (send) =>
      send({ code: 'forbidden', detail: 'Nema ovlasti.', errors: null }, 403),
  })
  await deniedPage.goto('/administracija/kategorije')
  await deniedPage.getByRole('alert').filter({ hasText: 'Podatke nije moguće učitati.' }).waitFor()
  assert.equal(await deniedPage.getByText(/Nema dodanih kategorija/).count(), 0)
})

test('Categories: add, validate, U-03 double-submit guard, edit, delete D-02, in_use 400 and catalogue invalidation', async (t) => {
  let categories = [
    { id: 1, name: 'Jedrilica', vessel_count: 3 },
    { id: 2, name: 'Katamaran', vessel_count: 0 },
  ]
  let nextId = 3
  let publicCategoryFetches = 0
  let publicVesselsFetches = 0
  const pendingPost = Promise.withResolvers()
  let postCount = 0
  let patchCount = 0
  let deleteAttempt = 0

  const page = await setup(t, {
    ...adminMe,
    [publicCategoriesApi]: (send) => {
      publicCategoryFetches += 1
      return send(categories.map(({ id, name }) => ({ id, name })))
    },
    [publicPortsApi]: (send) => send([]),
    '/api/vessels/': (send) => {
      publicVesselsFetches += 1
      return send({ count: 0, next: null, previous: null, results: [] })
    },
    [categoriesApi]: async (send, _, route) => {
      if (route.request().method() === 'GET') return send(categories)
      postCount += 1
      const body = route.request().postDataJSON()
      if (categories.some((c) => c.name.toLowerCase() === body.name.toLowerCase())) {
        return send(
          {
            code: 'validation_error',
            detail: 'Neispravan unos.',
            errors: { name: ['Kategorija s tim nazivom već postoji.'] },
          },
          400,
        )
      }
      await pendingPost.promise
      const created = { id: nextId++, name: body.name, vessel_count: 0 }
      categories = [...categories, created]
      return send(created, 201)
    },
    '/api/platform/categories/2/': (send, _, route) => {
      const method = route.request().method()
      if (method === 'PATCH') {
        patchCount += 1
        const body = route.request().postDataJSON()
        if (
          categories.some((c) => c.id !== 2 && c.name.toLowerCase() === body.name.toLowerCase())
        ) {
          return send(
            {
              code: 'validation_error',
              detail: 'Neispravan unos.',
              errors: { name: ['Kategorija s tim nazivom već postoji.'] },
            },
            400,
          )
        }
        categories = categories.map((c) => (c.id === 2 ? { ...c, name: body.name } : c))
        return send(categories.find((c) => c.id === 2))
      }
      if (method === 'DELETE') {
        deleteAttempt += 1
        if (deleteAttempt === 1) {
          categories = categories.map((c) => (c.id === 2 ? { ...c, vessel_count: 1 } : c))
          return send(
            {
              code: 'in_use',
              detail: 'Kategoriju koristi 1 plovilo pa se ne može obrisati.',
              errors: null,
            },
            400,
          )
        }
        categories = categories.filter((c) => c.id !== 2)
        return route.fulfill({ status: 204 })
      }
      return send({}, 405)
    },
    '/api/platform/categories/3/': (send, _, route) => {
      assert.equal(route.request().method(), 'DELETE')
      categories = categories.filter((c) => c.id !== 3)
      return route.fulfill({ status: 204 })
    },
  })

  // Prime public catalogue cache first.
  await page.goto('/')
  await page.waitForFunction(() => document.querySelectorAll('a').length > 0)
  const catFetchesBefore = publicCategoryFetches
  const vesselFetchesBefore = publicVesselsFetches

  // SPA navigate to /administracija/kategorije to preserve TanStack Query cache.
  await page.getByRole('link', { name: 'Administracija' }).click()
  await page.getByRole('link', { name: 'Kategorije' }).click()
  await page.waitForURL('/administracija/kategorije')
  await page.getByRole('heading', { level: 1, name: 'Kategorije plovila' }).waitFor()

  // Used categories explain why deletion is unavailable.
  const usedRow = page.locator('tbody tr').filter({ hasText: 'Jedrilica' })
  assert.equal(await btn(usedRow, 'Obriši').count(), 0)
  await usedRow.getByText('Kategorija u uporabi ne može se obrisati.').waitFor()

  // Empty submit shows inline error and focuses input.
  await btn(page, 'Nova kategorija').click()
  const addInput = page.getByRole('dialog').getByLabel('Naziv')
  await btn(page, 'Dodaj kategoriju').click()
  await page.getByText('Unesite naziv kategorije.').waitFor()
  await page.locator('input[name="name"]:focus').waitFor()

  // Duplicate name returns 400 on field name, keeps input and focuses it.
  await addInput.fill('jedrilica')
  await btn(page, 'Dodaj kategoriju').click()
  await page.getByText('Kategorija s tim nazivom već postoji.').waitFor()
  assert.equal(await addInput.inputValue(), 'jedrilica')
  await page.locator('input[name="name"]:focus').waitFor()

  // Valid create shows U-03 loading state and blocks double submit.
  await addInput.fill('  Gumenjak  ')
  await btn(page, 'Dodaj kategoriju').click()
  const savingBtn = btn(page, 'Spremanje…')
  await savingBtn.waitFor()
  assert.equal(await savingBtn.isDisabled(), true)
  await t.waitFor(() => assert.equal(postCount, 2))
  await savingBtn.click({ force: true })
  assert.equal(postCount, 2)
  pendingPost.resolve()

  await page.getByRole('status').filter({ hasText: 'Kategorija je dodana („Gumenjak”).' }).waitFor()
  await page.locator('[role="status"]:focus').waitFor()
  assert.equal(await addInput.count(), 0)
  await page.locator('tbody tr').filter({ hasText: 'Gumenjak' }).waitFor()

  // Edit dialog: Escape returns focus, unchanged name skips PATCH, duplicate shows 400, valid rename works.
  const catRow = page.locator('tbody tr').filter({ hasText: 'Katamaran' })
  const editTrigger = btn(catRow, 'Uredi')
  await editTrigger.click()
  const editDialog = page.getByRole('dialog')
  await editDialog.getByRole('heading', { name: 'Izmjena kategorije' }).waitFor()
  await page.keyboard.press('Escape')
  await catRow.locator('button:focus').filter({ hasText: 'Uredi' }).waitFor()

  await editTrigger.click()
  await btn(editDialog, 'Spremi').click()
  assert.equal(patchCount, 0)
  await editDialog.waitFor({ state: 'hidden' })

  await editTrigger.click()
  const editInput = editDialog.getByLabel('Naziv')
  await editInput.fill('Jedrilica')
  await btn(editDialog, 'Spremi').click()
  await editDialog.getByText('Kategorija s tim nazivom već postoji.').waitFor()
  await editInput.fill('Motorni brod')
  await btn(editDialog, 'Spremi').click()
  await page
    .getByRole('status')
    .filter({ hasText: 'Kategorija je ažurirana („Motorni brod”).' })
    .waitFor()
  await page.locator('tbody tr').filter({ hasText: 'Motorni brod' }).waitFor()

  // Delete D-02: initial focus on Odustani, Escape returns focus.
  const renamedRow = page.locator('tbody tr').filter({ hasText: 'Motorni brod' })
  await btn(renamedRow, 'Obriši').click()
  const deleteDialog = page.getByRole('dialog')
  await deleteDialog.locator('button:focus').filter({ hasText: 'Odustani' }).waitFor()
  await page.keyboard.press('Escape')
  await renamedRow.locator('button:focus').filter({ hasText: 'Obriši' }).waitFor()

  // Concurrent in_use 400 shows server message and refreshes table (disabling Delete on row).
  await btn(renamedRow, 'Obriši').click()
  await btn(deleteDialog, 'Obriši').click()
  await deleteDialog
    .getByRole('alert')
    .filter({ hasText: 'Kategoriju koristi 1 plovilo' })
    .waitFor()
  await btn(deleteDialog, 'Odustani').click()
  assert.equal(await btn(renamedRow, 'Obriši').count(), 0)

  // Delete unused created category 'Gumenjak' (id 3).
  const gumenjakRow = page.locator('tbody tr').filter({ hasText: 'Gumenjak' })
  await btn(gumenjakRow, 'Obriši').click()
  await btn(page.getByRole('dialog'), 'Obriši').click()
  await page.getByRole('status').filter({ hasText: 'Kategorija „Gumenjak” je obrisana.' }).waitFor()
  await page.locator('tbody tr').filter({ hasText: 'Gumenjak' }).waitFor({ state: 'detached' })

  // Verify public catalogue cache was invalidated (back to home refetches categories & vessels).
  const [catRes, vesselRes] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === publicCategoriesApi),
    page.waitForResponse((r) => new URL(r.url()).pathname === '/api/vessels/'),
    page.getByRole('link', { name: 'Pretraga' }).click(),
  ])
  await page.waitForURL('/')
  assert.equal(catRes.status(), 200)
  assert.equal(vesselRes.status(), 200)
  assert.ok(publicCategoryFetches > catFetchesBefore, 'Expected public categories to refetch')
  assert.ok(publicVesselsFetches > vesselFetchesBefore, 'Expected public vessels to refetch')
})

test('Ports: U-01, G-02 retry, add via map click, validation, partial PATCH, and D-02 delete', async (t) => {
  let allowSuccess = false
  let ports = [
    { id: 1, name: 'Split', latitude: '43.508133', longitude: '16.440193', vessel_count: 2 },
  ]
  let nextId = 2
  const patchBodies = []
  let publicPortFetches = 0
  let deleteAttempt = 0

  const page = await setup(t, {
    ...adminMe,
    [publicCategoriesApi]: (send) => send([]),
    [publicPortsApi]: (send) => {
      publicPortFetches += 1
      return send(
        ports.map(({ id, name, latitude, longitude }) => ({ id, name, latitude, longitude })),
      )
    },
    '/api/vessels/': (send) => send({ count: 0, next: null, previous: null, results: [] }),
    [portsApi]: (send, _, route) => {
      if (route.request().method() === 'GET') {
        if (!allowSuccess) return send({ code: 'error', detail: 'Greška', errors: null }, 500)
        return send(ports)
      }
      const body = route.request().postDataJSON()
      if (ports.some((p) => p.name.toLowerCase() === body.name.toLowerCase())) {
        return send(
          {
            code: 'validation_error',
            detail: 'Neispravan unos.',
            errors: { name: ['Luka s tim nazivom već postoji.'] },
          },
          400,
        )
      }
      const created = { id: nextId++, ...body, vessel_count: 0 }
      ports = [...ports, created]
      return send(created, 201)
    },
    '/api/platform/ports/2/': (send, _, route) => {
      const method = route.request().method()
      if (method === 'PATCH') {
        const body = route.request().postDataJSON()
        patchBodies.push(body)
        ports = ports.map((p) => (p.id === 2 ? { ...p, ...body } : p))
        return send(ports.find((p) => p.id === 2))
      }
      if (method === 'DELETE') {
        deleteAttempt += 1
        if (deleteAttempt === 1) {
          ports = ports.map((p) => (p.id === 2 ? { ...p, vessel_count: 1 } : p))
          return send(
            {
              code: 'in_use',
              detail: 'Luku koristi 1 plovilo pa se ne može obrisati.',
              errors: null,
            },
            400,
          )
        }
        ports = ports.filter((p) => p.id !== 2)
        return route.fulfill({ status: 204 })
      }
      return send({}, 405)
    },
    '/api/platform/ports/3/': (send, _, route) => {
      assert.equal(route.request().method(), 'DELETE')
      ports = ports.filter((p) => p.id !== 3)
      return route.fulfill({ status: 204 })
    },
  })

  await page.goto('/')
  await page.waitForFunction(() => document.querySelectorAll('a').length > 0)
  const portFetchesBefore = publicPortFetches

  await page.getByRole('link', { name: 'Administracija' }).click()
  await page.getByRole('link', { name: 'Luke' }).click()
  await page.waitForURL('/administracija/luke')

  await page
    .getByRole('alert')
    .filter({ hasText: 'Podatke nije moguće učitati.' })
    .waitFor({ timeout: 10000 })
  allowSuccess = true
  await btn(page, 'Pokušaj ponovno').click()
  await page.getByRole('heading', { level: 1, name: 'Luke' }).waitFor()

  // First port (in use) is selected; Delete is disabled with explanation.
  assert.equal(await btn(page, 'Obriši luku').isDisabled(), true)
  await page.getByText('Luku koristi 2 plovila pa se ne može obrisati.').waitFor()

  // Switch to Nova luka and verify map click sets 6-decimal coordinates and drops marker.
  await btn(page, 'Nova luka').click()
  const map = page.locator('.leaflet-container')
  await map.locator('.leaflet-tile-loaded').first().waitFor()
  const box = await map.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)

  const latInput = page.getByLabel('Geografska širina')
  const lngInput = page.getByLabel('Geografska dužina')
  const latVal = await latInput.inputValue()
  const lngVal = await lngInput.inputValue()
  assert.match(latVal, /^-?\d+\.\d{6}$/)
  assert.match(lngVal, /^-?\d+\.\d{6}$/)
  await map.locator('.leaflet-marker-icon').waitFor()

  // Out-of-range validation keeps focus stable when fixing multiple invalid fields.
  const nameInput = page.getByLabel('Naziv')
  await nameInput.fill('Hvar')
  await latInput.fill('95')
  await lngInput.fill('-190')
  await btn(page, 'Dodaj luku').click()
  await page.getByText('Geografska širina mora biti između -90 i 90.').waitFor()
  await page.getByText('Geografska dužina mora biti između -180 i 180.').waitFor()
  await page.locator('input[name="latitude"]:focus').waitFor()
  await latInput.fill('43.172900')
  await page.locator('input[name="latitude"]:focus').waitFor()
  await lngInput.fill('16.441200')

  // Duplicate name returns server error on field name.
  await nameInput.fill('split')
  await btn(page, 'Dodaj luku').click()
  await page.getByText('Luka s tim nazivom već postoji.').waitFor()

  // Valid create.
  await nameInput.fill('Hvar')
  await btn(page, 'Dodaj luku').click()
  await page.getByRole('status').filter({ hasText: 'Luka „Hvar” je dodana.' }).waitFor()

  // No-op submit sends no PATCH.
  await btn(page, 'Spremi luku').click()
  await page.getByRole('status').filter({ hasText: 'Nema izmjena za spremanje.' }).waitFor()
  assert.equal(patchBodies.length, 0)

  // Partial PATCH sends only changed field (latitude with decimal comma).
  await latInput.fill('43,173500')
  await btn(page, 'Spremi luku').click()
  await page.getByRole('status').filter({ hasText: 'Luka „Hvar” je ažurirana.' }).waitFor()
  assert.deepEqual(patchBodies, [{ latitude: '43.173500' }])

  // D-02 delete: Escape returns focus, concurrent in_use 400 shows message and refreshes.
  const delBtn = btn(page, 'Obriši luku')
  await delBtn.click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('button:focus').filter({ hasText: 'Odustani' }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('button:focus').filter({ hasText: 'Obriši luku' }).waitFor()

  await delBtn.click()
  await btn(dialog, 'Obriši').click()
  await dialog.getByRole('alert').filter({ hasText: 'Luku koristi 1 plovilo' }).waitFor()
  await btn(dialog, 'Odustani').click()
  assert.equal(await delBtn.isDisabled(), true)

  // Add and successfully delete an unused port ('Trogir', id 3).
  await btn(page, 'Nova luka').click()
  await nameInput.fill('Trogir')
  await latInput.fill('43.512500')
  await lngInput.fill('16.251200')
  await btn(page, 'Dodaj luku').click()
  await page.getByRole('status').filter({ hasText: 'Luka „Trogir” je dodana.' }).waitFor()
  await btn(page, 'Obriši luku').click()
  await btn(page.getByRole('dialog'), 'Obriši').click()
  await page.getByRole('status').filter({ hasText: 'Luka „Trogir” je obrisana.' }).waitFor()
  await page.locator('tbody tr').filter({ hasText: 'Trogir' }).waitFor({ state: 'detached' })

  // Confirm public ports invalidated when returning to search.
  const [portRes] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === publicPortsApi),
    page.getByRole('link', { name: 'Pretraga' }).click(),
  ])
  await page.waitForURL('/')
  assert.equal(portRes.status(), 200)
  assert.ok(publicPortFetches > portFetchesBefore, 'Expected public ports to refetch')
})

test('Ports: the created port stays selected during a slow refresh and after a failed refresh', async (t) => {
  const split = {
    id: 1,
    name: 'Split',
    latitude: '43.508133',
    longitude: '16.440193',
    vessel_count: 2,
  }
  const refresh = Promise.withResolvers()
  let created
  let retry = false
  const page = await setup(t, {
    ...adminMe,
    [portsApi]: async (send, _, route) => {
      if (route.request().method() === 'POST') {
        created = { id: 2, ...route.request().postDataJSON(), vessel_count: 0 }
        return send(created, 201)
      }
      if (!created) return send([split])
      if (retry) return send([split, created])
      await refresh.promise
      return send({ code: 'error', detail: 'Greška', errors: null }, 500)
    },
  })

  await page.goto('/administracija/luke')
  await btn(page, 'Nova luka').click()
  const name = page.getByLabel('Naziv')
  await name.fill('Zadar')
  await page.getByLabel('Geografska širina').fill('44,119400')
  await page.getByLabel('Geografska dužina').fill('15,231400')
  await btn(page, 'Dodaj luku').click()
  await page.getByRole('status').filter({ hasText: 'Luka „Zadar” je dodana.' }).waitFor()
  await page.getByRole('heading', { name: 'Izmjena luke' }).waitFor()
  assert.equal(await name.inputValue(), 'Zadar')

  refresh.resolve()
  const warning = page.getByRole('alert').filter({ hasText: 'Podatke nije moguće osvježiti.' })
  await warning.waitFor({ timeout: 10000 })
  assert.equal(await name.inputValue(), 'Zadar')
  assert.equal(await page.getByLabel('Geografska širina').inputValue(), '44.119400')
  assert.equal(await page.getByLabel('Geografska dužina').inputValue(), '15.231400')
  assert.equal(await btn(page, 'Obriši luku').isEnabled(), true)

  retry = true
  await btn(warning, 'Pokušaj ponovno').click()
  await warning.waitFor({ state: 'hidden' })
  assert.equal(await name.inputValue(), 'Zadar')
  assert.equal(await page.locator('tbody tr').filter({ hasText: 'Zadar' }).count(), 1)
})

test('Ports: V-01 unavailable map still allows manual coordinate entry (comma decimal) and retry recovers map', async (t) => {
  let ports = []
  const page = await setup(t, {
    ...adminMe,
    [portsApi]: (send, _, route) => {
      if (route.request().method() === 'GET') return send(ports)
      const body = route.request().postDataJSON()
      const created = { id: 10, ...body, vessel_count: 0 }
      ports = [...ports, created]
      return send(created, 201)
    },
  })

  // Block OSM tiles to trigger V-01.
  await page.unroute(tiles)
  await page.route(tiles, (route) => route.abort())

  await page.goto('/administracija/luke')
  await page.getByText('Karta trenutačno nije dostupna.').waitFor({ timeout: 8000 })

  // Manual entry with Croatian decimal commas succeeds even without map.
  await page.getByLabel('Naziv').fill('Zadar')
  await page.getByLabel('Geografska širina').fill('44,1194')
  await page.getByLabel('Geografska dužina').fill('15,2314')
  await btn(page, 'Dodaj luku').click()
  await page.getByRole('status').filter({ hasText: 'Luka „Zadar” je dodana.' }).waitFor()
  assert.deepEqual(ports[0], {
    id: 10,
    name: 'Zadar',
    latitude: '44.1194',
    longitude: '15.2314',
    vessel_count: 0,
  })

  // Edit view remounts PortMap with tiles still blocked; wait for V-01 there, then restore & retry.
  await page.getByText('Karta trenutačno nije dostupna.').waitFor({ timeout: 8000 })
  await page.unroute(tiles)
  await page.route(tiles, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
    }),
  )
  await btn(page, 'Pokušaj ponovno').click()
  await page.locator('.leaflet-container .leaflet-tile-loaded').first().waitFor()
})

test('Categories and Ports: responsive layout without horizontal overflow on 1280, 375 and 320 px', async (t) => {
  const longName = 'VrloDugaKategorijaBezRazmaka'.repeat(3)
  const page = await setup(t, {
    ...adminMe,
    [categoriesApi]: (send) =>
      send([
        { id: 1, name: 'Jedrilica', vessel_count: 2 },
        { id: 2, name: longName, vessel_count: 0 },
      ]),
    [portsApi]: (send) =>
      send([
        {
          id: 1,
          name: longName,
          latitude: '43.508133',
          longitude: '16.440193',
          vessel_count: 0,
        },
      ]),
  })

  for (const routePath of ['/administracija/kategorije', '/administracija/luke']) {
    for (const [width, height] of [
      [1280, 800],
      [375, 812],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height })
      await page.goto(routePath)
      await page.getByRole('heading', { level: 1 }).waitFor()
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      assert.equal(
        overflow,
        0,
        `${routePath} overflows horizontally at ${width}px by ${overflow}px`,
      )
    }
  }
})

test('Reordering does not retarget a port draft, and changing selection can be cancelled', async (t) => {
  const original = {
    id: 7,
    name: 'Split',
    latitude: '43.500000',
    longitude: '16.450000',
    vessel_count: 2,
  }
  const other = {
    id: 8,
    name: 'Dubrovnik',
    latitude: '42.640000',
    longitude: '18.100000',
    vessel_count: 0,
  }
  let ports = [original]
  const patches = []
  const page = await setup(t, {
    ...adminMe,
    [portsApi]: (send) => send(ports),
    [portsApi + '7/']: (send, _, route) => {
      patches.push(route.request().postDataJSON())
      ports = [other, { ...original, name: 'Split centar' }]
      return send(ports[1])
    },
  })
  await page.goto('/administracija/luke')
  const name = page.getByLabel('Naziv')
  await name.fill('Split centar')
  ports = [other, original]
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await page.getByRole('row').filter({ hasText: 'Dubrovnik' }).waitFor()
  await btn(page.getByRole('row').filter({ hasText: 'Split' }), 'Odabrano').waitFor()
  await btn(page, 'Spremi luku').click()
  await page.getByText('Luka „Split centar” je ažurirana.').waitFor()
  assert.deepEqual(patches, [{ name: 'Split centar' }])
  await btn(page, 'Nova luka').click()
  await name.fill('Šibenik')
  await btn(page.getByRole('row').filter({ hasText: 'Dubrovnik' }), 'Uredi').click()
  await btn(page, 'Zadrži unos').click()
  assert.equal(await name.inputValue(), 'Šibenik')
})

test('A lost category response triggers a read without repeating the write', async (t) => {
  const rows = []
  const page = await setup(t, {
    ...adminMe,
    [categoriesApi]: (send, _, route) => {
      if (route.request().method() === 'GET') return send(rows)
      rows.push({ id: 9, vessel_count: 0, ...route.request().postDataJSON() })
      return route.abort()
    },
  })
  await page.goto('/administracija/kategorije')
  await btn(page, 'Nova kategorija').click()
  await page.getByLabel('Naziv').fill('Testna brodica')
  await btn(page, 'Dodaj kategoriju').click()
  await page.getByRole('row').filter({ hasText: 'Testna brodica' }).waitFor()
  await page.getByText(/nalazi se na popisu/).waitFor()
  assert.equal(rows.length, 1)
})

test('Category manual check after lost POST and failed auto-check reports missing category on page', async (t) => {
  let posted = false
  let failNextGet = false
  const page = await setup(t, {
    ...adminMe,
    [categoriesApi]: (send, _, route) => {
      if (route.request().method() === 'POST') {
        posted = true
        failNextGet = true
        return route.abort()
      }
      if (posted && failNextGet) {
        failNextGet = false
        return send({}, 500)
      }
      return send([])
    },
  })
  await page.goto('/administracija/kategorije')
  await btn(page, 'Nova kategorija').click()
  await page.getByLabel('Naziv').fill('Nepostojeća')
  await btn(page, 'Dodaj kategoriju').click()
  await page.getByRole('dialog').getByText('Ishod spremanja nije poznat.').waitFor()
  await btn(page.getByRole('dialog'), 'Odustani').click()
  await btn(page, 'Provjeri popis').click()
  await page
    .getByRole('alert')
    .filter({ hasText: 'Kategorija „Nepostojeća” nije pronađena na osvježenom popisu.' })
    .waitFor()
})

test('Port no-op save clears dirty prompt, location reset stays disabled on name edit, and missing port recovers cleanly', async (t) => {
  const original = {
    id: 7,
    name: 'Split',
    latitude: '43.500000',
    longitude: '16.450000',
    vessel_count: 2,
  }
  const other = {
    id: 8,
    name: 'Dubrovnik',
    latitude: '42.640000',
    longitude: '18.100000',
    vessel_count: 0,
  }
  let ports = [original, other]
  const page = await setup(t, {
    ...adminMe,
    [portsApi]: (send) => send(ports),
  })
  await page.goto('/administracija/luke')
  const name = page.getByLabel('Naziv')
  await name.fill('Split 2')
  assert.equal(await btn(page, 'Vrati početnu lokaciju').isDisabled(), true)
  await name.fill('Split')
  await btn(page, 'Spremi luku').click()
  await page.getByText('Nema izmjena za spremanje.').waitFor()
  await btn(page.getByRole('row').filter({ hasText: 'Dubrovnik' }), 'Uredi').click()
  assert.equal(await page.getByRole('dialog').count(), 0)
  await name.fill('Dubrovnik 2')
  ports = [original]
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await page.getByText('Odabrana luka više nije dostupna.').waitFor()
  await btn(page, 'Vrati se na popis').click()
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await name.inputValue(), 'Split')
})

test('Delayed manual category check disables opening another edit dialog and keeps existing category intact', async (t) => {
  const categoryA = { id: 1, name: 'Jedrilica', vessel_count: 1 }
  let rows = [categoryA]
  let failAutoGet = false
  const manualGet = Promise.withResolvers()
  let waitManual = false
  const page = await setup(t, {
    ...adminMe,
    [categoriesApi]: async (send, _, route) => {
      if (route.request().method() === 'POST') {
        rows = [categoryA, { id: 2, name: 'Katamaran B', vessel_count: 0 }]
        failAutoGet = true
        return route.abort()
      }
      if (failAutoGet) {
        failAutoGet = false
        return send({}, 500)
      }
      if (waitManual) {
        waitManual = false
        await manualGet.promise
      }
      return send(rows)
    },
  })
  await page.goto('/administracija/kategorije')
  await page.getByRole('row').filter({ hasText: 'Jedrilica' }).waitFor()
  await btn(page, 'Nova kategorija').click()
  await page.getByLabel('Naziv').fill('Katamaran B')
  await btn(page, 'Dodaj kategoriju').click()
  await page.getByRole('dialog').getByText('Ishod spremanja nije poznat.').waitFor()
  await btn(page.getByRole('dialog'), 'Odustani').click()
  waitManual = true
  await btn(page, 'Provjeri popis').click()
  assert.equal(
    await btn(page.getByRole('row').filter({ hasText: 'Jedrilica' }), 'Uredi').isDisabled(),
    true,
  )
  assert.equal(await btn(page, 'Nova kategorija').isDisabled(), true)
  manualGet.resolve()
  await page.getByText('Kategorija „Katamaran B” nalazi se na popisu.').waitFor()
  await page.getByRole('row').filter({ hasText: 'Jedrilica' }).waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
})
