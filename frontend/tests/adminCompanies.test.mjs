import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup } from './vesselBrowser.mjs'

const adminUser = {
  id: 109,
  first_name: 'Admin',
  last_name: 'Platforme',
  email: 'admin@chartit.example',
  role: 'ADMINISTRATOR',
}

function oibWithCheckDigit(firstTen) {
  let remainder = 10
  for (const ch of firstTen) {
    remainder = (remainder + Number(ch)) % 10
    if (remainder === 0) remainder = 10
    remainder = (remainder * 2) % 11
  }
  const check = 11 - remainder
  return `${firstTen}${check === 10 ? 0 : check}`
}

const savedCompany = {
  id: 8,
  name: 'Zadar Nautika',
  oib: oibWithCheckDigit('3000000008'),
  address: 'Riva 8, Zadar',
  email: 'info@zadar.example',
  phone: '+38523000008',
  is_active: true,
  owner: null,
  future_confirmed_count: 0,
  pending_requests_count: 0,
}

function openPage(t, routes) {
  return setup(t, { '/api/auth/me/': (send) => send(adminUser), ...routes })
}

function list(results, count = results.length) {
  return { count, next: null, previous: null, results }
}

function companySummary({ future_confirmed_count: _ignored, owner, ...rest }) {
  return {
    ...rest,
    owner: owner
      ? {
          id: owner.id,
          first_name: owner.first_name,
          last_name: owner.last_name,
          email: owner.email,
        }
      : null,
  }
}

test('Company list supports pagination, search by name and OIB, status filter, URL sync and empty filter recovery', async (t) => {
  const companies = Array.from({ length: 24 }, (_, i) =>
    companySummary({
      ...savedCompany,
      id: i + 1,
      name: ['Adria Charter d.o.o.', 'Kvarner Sails d.o.o.'][i] ?? 'Tvrtka ' + i,
      oib: oibWithCheckDigit(String(1000000001 + i)),
      is_active: i < 21,
    }),
  )
  const page = await openPage(t, {
    '/api/platform/companies/': (send, params) => {
      const search = params.get('search') ?? ''
      const active = params.get('is_active')
      const matches = companies.filter(
        (company) =>
          (active === null || String(company.is_active) === active) &&
          (company.name.toLowerCase().includes(search) || company.oib.includes(search)),
      )
      const start = (Number(params.get('page') ?? 1) - 1) * 20
      return send(list(matches.slice(start, start + 20), matches.length))
    },
  })
  await page.goto('/administracija/tvrtke')
  await page.getByRole('heading', { name: 'Tvrtke' }).waitFor()
  const table = page.getByRole('table', { name: 'Tvrtke' })
  await table.waitFor()
  assert.equal(await table.getByRole('rowgroup').last().getByRole('row').count(), 20)
  await table.getByText('Nema vlasnika').first().waitFor()

  // Pagination page 2 updates URL and shows remaining 4 companies.
  await page
    .getByRole('navigation', { name: 'Stranice tvrtki' })
    .getByText('2', { exact: true })
    .click()
  await page.waitForURL('/administracija/tvrtke?page=2')
  const rows = table.getByRole('rowgroup').last().getByRole('row')
  await rows.nth(3).waitFor()
  await page.waitForFunction(
    () => document.querySelectorAll('table[aria-label="Tvrtke"] tbody tr').length === 4,
  )
  assert.equal(await rows.count(), 4)

  // Search by name resets page to 1.
  const searchInput = page.getByLabel('Pretraga')
  await searchInput.fill('adria')
  await page.waitForURL('/administracija/tvrtke?search=adria')
  await page.waitForFunction(
    () => document.querySelectorAll('table[aria-label="Tvrtke"] tbody tr').length === 1,
  )
  assert.equal(await rows.count(), 1)
  await table.getByText('Adria Charter d.o.o.').waitFor()

  // Search by OIB.
  const kvarnerOib = oibWithCheckDigit('1000000002')
  await searchInput.fill(kvarnerOib)
  await table.getByText('Kvarner Sails d.o.o.').waitFor()

  // Status filter for inactive companies.
  await page.getByRole('button', { name: 'Poništi pretragu' }).click()
  await page.waitForURL('/administracija/tvrtke')
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Neaktivne' }).click()
  await page.waitForURL('/administracija/tvrtke?is_active=false')
  await page.waitForFunction(
    () => document.querySelectorAll('table[aria-label="Tvrtke"] tbody tr').length === 3,
  )
  assert.equal(await rows.count(), 3)

  // Changing either filter keeps the other one, including when clearing search.
  await searchInput.fill('adri')
  await page.waitForURL('/administracija/tvrtke?search=adri&is_active=false')
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Aktivne', exact: true }).click()
  await searchInput.fill('adria')
  await page.waitForURL('/administracija/tvrtke?search=adria&is_active=true')
  await table.getByText('Adria Charter d.o.o.').waitFor()
  await page.getByRole('button', { name: 'Poništi pretragu' }).click()
  await page.waitForURL('/administracija/tvrtke?is_active=true')

  // Empty filtered result + Ukloni filtre.
  await searchInput.fill('nepostojeca-tvrtka-xyz')
  await page.getByText('Nema tvrtki za odabrane kriterije').waitFor()
  await page.getByRole('button', { name: 'Ukloni filtre' }).click()
  await page.waitForURL('/administracija/tvrtke')
  await page.waitForFunction(
    () => document.querySelectorAll('table[aria-label="Tvrtke"] tbody tr').length === 20,
  )
  assert.equal(await rows.count(), 20)
})

test('Company form handles duplicate OIB, creation, edits and owner assignment/replacement', async (t) => {
  const user = { id: 1, role: 'KORISNIK', company: null, is_active: true }
  const candidates = [
    { ...user, ...adminUser },
    {
      ...user,
      id: 2,
      email: 'igor.djelatnik@example.com',
      role: 'DJELATNIK',
      company: { id: 1, name: 'Adria' },
    },
    { ...user, id: 3, email: 'nika.lovric@example.com', first_name: 'Nika', last_name: 'Lovrić' },
    { ...user, id: 4, email: 'matej.grgic@example.com', first_name: 'Matej', last_name: 'Grgić' },
    { ...user, id: 5, email: 'neaktivni.korisnik@example.com', is_active: false },
    {
      ...user,
      id: 6,
      email: 'aktivni.korisnik@example.com',
      first_name: 'Ivan',
      last_name: 'Ivić',
    },
  ]
  let company
  const page = await openPage(t, {
    '/api/platform/companies/': (send, _, route) => {
      if (route.request().method() === 'GET')
        return send(list([{ ...savedCompany, id: 1, oib: oibWithCheckDigit('1000000001') }]))
      const data = route.request().postDataJSON()
      if (data.oib === oibWithCheckDigit('1000000001')) {
        return send(
          {
            code: 'invalid',
            detail: 'Uneseni podaci nisu ispravni.',
            errors: { oib: ['Tvrtka s ovim OIB-om već postoji.'] },
          },
          400,
        )
      }
      company = { ...savedCompany, ...data }
      return send(companySummary(company), 201)
    },
    '/api/platform/companies/8/': (send, _, route) => {
      if (route.request().method() === 'PATCH') {
        const changes = route.request().postDataJSON()
        assert.deepEqual(changes, { original: { phone: company.phone }, phone: '+385 21 999 999' })
        company = { ...company, ...changes }
      }
      return send(company)
    },
    '/api/platform/users/': (send, params) => {
      const search = (params.get('search') ?? '').toLowerCase()
      const active = params.get('is_active')
      return send(
        list(
          candidates.filter(
            (candidate) =>
              (active === null || String(candidate.is_active) === active) &&
              candidate.email.toLowerCase().includes(search),
          ),
        ),
      )
    },
    '/api/platform/companies/8/owner/': (send, _, route) => {
      const { email, replace } = route.request().postDataJSON()
      assert.equal(replace, company.owner !== null)
      if (email === 'aktivni.korisnik@example.com') {
        return send(
          {
            code: 'invalid',
            detail: 'Uneseni podaci nisu ispravni.',
            errors: {
              email: [
                'Korisnik ima aktivne rezervacije ili zahtjeve na čekanju i ne može postati vlasnik.',
              ],
            },
          },
          400,
        )
      }
      company = { ...company, owner: candidates.find((candidate) => candidate.email === email) }
      return send(companySummary(company))
    },
  })
  await page.goto('/administracija/tvrtke/nova')
  await page.getByRole('heading', { name: 'Nova tvrtka' }).waitFor()
  await page.getByText('OIB ima 11 znamenki i jedinstven je u sustavu.').waitFor()

  await page.getByLabel('Naziv').fill('Test Nautika d.o.o.')
  await page.getByLabel('OIB').fill(oibWithCheckDigit('1000000001'))
  await page.getByLabel('Adresa').fill('Obala 10, 21000 Split')
  await page.getByLabel('E-pošta').fill('test@nautika.example')
  await page.getByLabel('Telefon').fill('+385 21 123 456')

  await page.getByRole('button', { name: 'Spremi tvrtku' }).click()
  await page.getByText('Tvrtka s ovim OIB-om već postoji.').waitFor()
  await page.locator('input[name="oib"]:focus').waitFor()
  // Other fields remain intact.
  assert.equal(await page.getByLabel('Naziv').inputValue(), 'Test Nautika d.o.o.')
  assert.equal(await page.getByLabel('Adresa').inputValue(), 'Obala 10, 21000 Split')

  // Fix OIB and create.
  await page.getByRole('link', { name: /Otvori tvrtku/ }).waitFor()
  const oib = oibWithCheckDigit('3000000001')
  await page.getByLabel('OIB').fill(' ' + oib.slice(0, 5) + ' ' + oib.slice(5))
  assert.equal(await page.getByLabel('OIB').inputValue(), oib)
  await page.getByRole('button', { name: 'Spremi tvrtku' }).click()
  await page.waitForURL(/\/administracija\/tvrtke\/\d+$/)
  await page
    .getByRole('status')
    .filter({ hasText: 'Tvrtka je spremljena. Sada možete dodijeliti vlasnika.' })
    .waitFor()

  assert.equal(await page.getByRole('button', { name: 'Spremi podatke tvrtke' }).isDisabled(), true)
  await page.getByLabel('Telefon').fill('+385 21 999 999')
  await page.getByRole('button', { name: 'Spremi podatke tvrtke' }).click()
  await page.getByRole('status').filter({ hasText: 'Podaci tvrtke su spremljeni.' }).waitFor()
  await page.reload()
  await page.getByRole('heading', { name: 'Test Nautika d.o.o.' }).waitFor()
  assert.equal(await page.getByLabel('Telefon').inputValue(), '+385 21 999 999')

  // Owner lookup errors: missing, inactive, admin, other company.
  const ownerEmail = page.getByLabel('E-pošta korisnika')
  const searchBtn = page.getByRole('button', { name: 'Traži' })

  await ownerEmail.fill('nepostojeci@example.com')
  await searchBtn.click()
  await page.getByText('Nije pronađen aktivan korisnik s tom adresom.').waitFor()
  await ownerEmail.and(page.locator(':focus')).waitFor()

  await ownerEmail.fill('neaktivni.korisnik@example.com')
  await searchBtn.click()
  await page.getByText('Nije pronađen aktivan korisnik s tom adresom.').waitFor()

  await ownerEmail.fill('admin@chartit.example')
  await searchBtn.click()
  await page.getByText('Administrator ne može biti vlasnik tvrtke.').waitFor()

  await ownerEmail.fill('igor.djelatnik@example.com')
  await searchBtn.click()
  await page.getByText('Korisnik već pripada drugoj tvrtki.').waitFor()

  // Valid owner assignment.
  await ownerEmail.fill('nika.lovric@example.com')
  await searchBtn.click()
  await page.getByText('Nika Lovrić').waitFor()
  await page.getByRole('button', { name: 'Dodijeli kao vlasnika' }).click()
  await page.getByRole('status').filter({ hasText: 'Vlasnik tvrtke je dodijeljen.' }).waitFor()

  // Replace owner requires confirmation with exact text and supports Escape cancel.
  await page.getByRole('button', { name: 'Promijeni vlasnika' }).click()
  await page.getByLabel('E-pošta korisnika').fill('matej.grgic@example.com')
  await page.getByRole('button', { name: 'Traži' }).click()
  await page.getByText('Matej Grgić').waitFor()
  await page.getByRole('button', { name: 'Promijeni vlasnika' }).click()

  const dialog = page.getByRole('dialog')
  await dialog
    .getByText('Novi vlasnik zamjenjuje dosadašnjeg, koji gubi pristup panelu tvrtke.')
    .waitFor()
  await dialog.getByRole('button', { name: 'Odustani' }).and(page.locator(':focus')).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })

  await page.getByRole('button', { name: 'Promijeni vlasnika' }).click()
  await dialog.getByRole('button', { name: 'Promijeni vlasnika' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('status').filter({ hasText: 'Vlasnik tvrtke je promijenjen.' }).waitFor()
  await page.getByText('Matej Grgić', { exact: true }).waitFor()

  // Server-side 400 from POST /owner/ during replacement closes modal, clears candidate and focuses email.
  await page.getByRole('button', { name: 'Promijeni vlasnika' }).click()
  const replaceEmail = page.getByLabel('E-pošta korisnika')
  await replaceEmail.fill('aktivni.korisnik@example.com')
  await page.getByRole('button', { name: 'Traži' }).click()
  await page.getByText('Ivan Ivić').waitFor()
  await page.getByRole('button', { name: 'Promijeni vlasnika' }).click()
  await dialog.waitFor()
  await dialog.getByRole('button', { name: 'Promijeni vlasnika' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page
    .getByText(
      'Korisnik ima aktivne rezervacije ili zahtjeve na čekanju i ne može postati vlasnik.',
    )
    .waitFor()
  await replaceEmail.and(page.locator(':focus')).waitFor()
  assert.equal(await page.getByText('Ivan Ivić').count(), 0)
  await page.getByText('Matej Grgić', { exact: true }).waitFor()
})

test('Company deactivation D-02 shows future confirmed count, focuses Odustani and activates without confirmation', async (t) => {
  const company = {
    ...savedCompany,
    id: 1,
    name: 'Adria Charter d.o.o.',
    future_confirmed_count: 5,
    pending_requests_count: 3,
  }
  const page = await openPage(t, {
    '/api/platform/companies/1/': (send) => send(company),
    '/api/platform/companies/1/deactivate/': (send) => {
      company.is_active = false
      return send({ ...companySummary(company), rejected_requests_count: 3 })
    },
    '/api/platform/companies/1/activate/': (send) => {
      company.is_active = true
      return send(companySummary(company))
    },
  })
  await page.goto('/administracija/tvrtke/1')
  await page.getByRole('heading', { name: 'Adria Charter d.o.o.' }).waitFor()

  const deactivateTrigger = page.getByRole('button', { name: 'Deaktiviraj tvrtku' })
  await deactivateTrigger.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Deaktivirati tvrtku?').waitFor()
  await dialog.getByText('Adria Charter d.o.o.').waitFor()
  await dialog.getByText('Zahtjevi na čekanju: 3').waitFor()
  await dialog.getByText('Buduće potvrđene rezervacije: 5').waitFor()
  await dialog.getByText('Tvrtka i njezina plovila nestaju iz javne pretrage.').waitFor()
  await dialog
    .getByText('Svi zahtjevi na čekanju bit će odbijeni. Ponovna aktivacija neće ih vratiti.')
    .waitFor()
  await dialog.getByText('Postojeće rezervacije i povijest ostaju sačuvani.').waitFor()
  await dialog.getByRole('button', { name: 'Odustani' }).and(page.locator(':focus')).waitFor()

  await page.keyboard.press('Escape')
  await deactivateTrigger.and(page.locator(':focus')).waitFor()

  await deactivateTrigger.click()
  await dialog.getByRole('button', { name: 'Deaktiviraj' }).click()
  await page
    .getByRole('status')
    .filter({ hasText: 'Tvrtka je deaktivirana. Odbijeno zahtjeva na čekanju: 3.' })
    .waitFor()
  await page.getByText('Neaktivna', { exact: true }).waitFor()

  // Activation happens directly without confirmation modal.
  await page.getByRole('button', { name: 'Aktiviraj tvrtku' }).click()
  await page.getByRole('status').filter({ hasText: 'Tvrtka je aktivirana.' }).waitFor()
  await page.getByText('Aktivna', { exact: true }).waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
})

test('Responsive layout fits long company names from 320 px to 1280 px without horizontal overflow', async (t) => {
  const long = 'X'.repeat(247)
  const company = {
    id: 1,
    name: `Charter ${long}`,
    oib: oibWithCheckDigit('1000000001'),
    address: `Obala ${long}`,
    email: 'dugi@example.com',
    phone: '+38521000001',
    is_active: true,
    owner: { id: 1, first_name: 'Marko', last_name: long, email: 'marko@example.com' },
    future_confirmed_count: 2,
    pending_requests_count: 1,
  }
  const page = await openPage(t, {
    '/api/platform/companies/': (send) =>
      send({ count: 1, next: null, previous: null, results: [companySummary(company)] }),
    '/api/platform/companies/1/': (send) => send(company),
  })

  await page.goto('/administracija/tvrtke')
  for (const width of [320, 375, 767, 768, 820, 991, 992, 1280]) {
    await page.setViewportSize({ width, height: 720 })
    await page.getByRole(width < 992 ? 'article' : 'table').waitFor()
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `list overflow at ${width}`,
    )
  }

  await page.goto('/administracija/tvrtke/1')
  await page.getByRole('heading', { name: company.name }).waitFor()
  for (const width of [320, 375, 768, 992, 1280]) {
    await page.setViewportSize({ width, height: 720 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `form overflow at ${width}`,
    )
  }
  await page.setViewportSize({ width: 320, height: 720 })
  await page.getByRole('button', { name: 'Deaktiviraj tvrtku' }).click()
  const modal = page.getByRole('dialog')
  await modal.getByText(company.name).waitFor()
  assert.ok(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth))
  const close = await modal.getByRole('button', { name: 'Zatvori dijalog' }).boundingBox()
  assert.ok(close.x + close.width <= 320)
})

test('Company creation announces success once, even after reloading the edit page', async (t) => {
  const page = await openPage(t, {
    '/api/platform/companies/': (send) => send(companySummary(savedCompany), 201),
    '/api/platform/companies/8/': (send) => send(savedCompany),
  })
  await page.goto('/administracija/tvrtke/nova')
  for (const field of ['name', 'oib', 'address', 'email', 'phone']) {
    await page.locator(`input[name="${field}"]`).fill(savedCompany[field])
  }
  await page.getByRole('button', { name: 'Spremi tvrtku' }).click()
  await page.waitForURL('/administracija/tvrtke/8')
  const notice = page.getByRole('status').filter({ hasText: 'Tvrtka je spremljena.' })
  await notice.and(page.locator(':focus')).waitFor()
  await page.reload()
  await page.getByRole('heading', { name: savedCompany.name }).waitFor()
  assert.equal(await notice.count(), 0)
})

test('Owner lookup skips partial matches and finds the exact email on the next page', async (t) => {
  const pages = []
  const owner = {
    id: 42,
    first_name: 'Ana',
    last_name: 'Anić',
    email: 'Ana@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: true,
  }
  const page = await openPage(t, {
    '/api/platform/companies/8/': (send) => send(savedCompany),
    '/api/platform/users/': (send, params) => {
      const current = Number(params.get('page') ?? 1)
      pages.push([params.get('search'), params.get('is_active'), current])
      const partial = { ...owner, id: 41, email: 'ivana@example.com' }
      return send({
        count: 2,
        next: current === 1 ? '/api/platform/users/?page=2' : null,
        previous: current === 1 ? null : '/api/platform/users/',
        results: [current === 1 ? partial : owner],
      })
    },
  })
  await page.goto('/administracija/tvrtke/8')
  await page.getByLabel('E-pošta korisnika').fill('ANA@example.com')
  await page.getByRole('button', { name: 'Traži' }).click()
  await page.getByRole('button', { name: 'Dodijeli kao vlasnika' }).waitFor()
  assert.deepEqual(pages, [
    ['ana@example.com', 'true', 1],
    ['ana@example.com', 'true', 2],
  ])
})

test('Simulated HTTP handles U-01, G-02 retry, 404 recovery, 409 owner_exists, and 500 with preserved input', async (t) => {
  const pendingList = Promise.withResolvers()
  let failList = true
  const replacePayloads = []
  const sample = {
    id: 7,
    name: 'Jugo Sails',
    oib: oibWithCheckDigit('1000000007'),
    address: 'Riva 7, Split',
    email: 'jugo@example.com',
    phone: '+38521000007',
    is_active: true,
    owner: null,
    future_confirmed_count: 1,
  }
  const page = await openPage(t, {
    '/api/platform/companies/': async (send, params) => {
      if (params.get('page') === '99')
        return send({ detail: 'Not found', code: 'not_found', errors: null }, 404)
      await pendingList.promise
      return failList
        ? send({ detail: 'Greška', code: 'error', errors: null }, 400)
        : send({ count: 1, next: null, previous: null, results: [companySummary(sample)] })
    },
    '/api/platform/companies/7/': (send, _, route) => {
      if (route.request().method() === 'PATCH') {
        return send({ detail: 'Server error', code: 'error', errors: null }, 500)
      }
      return send(sample)
    },
    '/api/platform/companies/999/': (send) =>
      send({ detail: 'Traženi podaci nisu dostupni.', code: 'not_found', errors: null }, 404),
    '/api/platform/users/': (send) =>
      send({
        count: 1,
        next: null,
        previous: null,
        results: [
          {
            id: 50,
            first_name: 'Nika',
            last_name: 'Lovrić',
            email: 'nika@example.com',
            role: 'KORISNIK',
            company: null,
            is_active: true,
          },
        ],
      }),
    '/api/platform/companies/7/owner/': (send, _, route) => {
      const body = route.request().postDataJSON()
      replacePayloads.push(body)
      if (!body.replace) {
        sample.owner = {
          id: 61,
          first_name: 'Luka',
          last_name: 'Krstić',
          email: 'luka@example.com',
        }
        return send({ detail: 'Tvrtka već ima vlasnika.', code: 'owner_exists', errors: null }, 409)
      }
      return send(
        companySummary({
          ...sample,
          owner: { id: 50, first_name: 'Nika', last_name: 'Lovrić', email: 'nika@example.com' },
        }),
      )
    },
  })

  await page.goto('/administracija/tvrtke')
  await page.getByRole('status').filter({ hasText: 'Učitavanje podataka…' }).waitFor()
  pendingList.resolve()
  await page.getByRole('alert').filter({ hasText: 'Podatke nije moguće učitati.' }).waitFor()
  failList = false
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).click()
  await page.getByRole('table', { name: 'Tvrtke' }).getByText('Jugo Sails').waitFor()

  // Out-of-range page recovers to page 1.
  await page.goto('/administracija/tvrtke?page=99')
  await page.getByRole('table', { name: 'Tvrtke' }).getByText('Jugo Sails').waitFor()
  assert.equal(new URL(page.url()).search, '')

  // Invalid company ID and 404 show G-04 and keep default title.
  await page.goto('/administracija/tvrtke/abc')
  await page.getByText('Traženi podaci nisu dostupni.').waitFor()
  assert.equal(await page.title(), 'Tvrtka – ChartIt')

  await page.goto('/administracija/tvrtke/999')
  await page.getByText('Traženi podaci nisu dostupni.').waitFor()
  assert.equal(await page.title(), 'Tvrtka – ChartIt')

  // 500 error on PATCH preserves draft input.
  await page.goto('/administracija/tvrtke/7')
  await page.getByRole('heading', { name: 'Jugo Sails' }).waitFor()
  await page.getByLabel('Telefon').fill('+385 21 999 999')
  await page.getByRole('button', { name: 'Spremi podatke tvrtke' }).click()
  await page
    .getByRole('alert')
    .filter({ hasText: 'Ne možemo potvrditi jesu li promjene spremljene.' })
    .waitFor()
  assert.equal(await page.getByLabel('Telefon').inputValue(), '+385 21 999 999')

  // 409 owner_exists triggers replace confirmation modal.
  await page.getByLabel('E-pošta korisnika').fill('nika@example.com')
  await page.getByRole('button', { name: 'Traži' }).click()
  await page.getByRole('button', { name: 'Dodijeli kao vlasnika' }).click()
  const dialog = page.getByRole('dialog')
  await page.getByText('Luka Krstić', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Promijeni vlasnika' }).click()
  await dialog.getByText(/Luka Krstić/).waitFor()
  await dialog.getByText('Promijeniti vlasnika tvrtke?').waitFor()
  await dialog.getByRole('button', { name: 'Promijeni vlasnika' }).click()
  await page.getByRole('status').filter({ hasText: 'Vlasnik tvrtke je promijenjen.' }).waitFor()
  assert.deepEqual(replacePayloads, [
    { email: 'nika@example.com', replace: false },
    { email: 'nika@example.com', replace: true, expected_owner_id: 61 },
  ])
})

test('Deactivation handles pending_changed 409 and lost response by closing modal and refreshing company', async (t) => {
  let company = {
    ...savedCompany,
    id: 1,
    name: 'Adria Charter d.o.o.',
    future_confirmed_count: 0,
    pending_requests_count: 1,
  }
  let attempt = 0
  const page = await openPage(t, {
    '/api/platform/companies/1/': (send) => send(company),
    '/api/platform/companies/1/deactivate/': (send, _, route) => {
      attempt++
      if (attempt === 1) {
        company = { ...company, pending_requests_count: 2 }
        return send(
          {
            detail: 'Broj zahtjeva se promijenio. Ponovno provjerite tvrtku.',
            code: 'pending_changed',
            errors: null,
          },
          409,
        )
      }
      company = { ...company, is_active: false, pending_requests_count: 0 }
      return route.abort()
    },
  })
  await page.goto('/administracija/tvrtke/1')
  await page.getByRole('button', { name: 'Deaktiviraj tvrtku' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Deaktiviraj' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page
    .getByRole('alert')
    .filter({ hasText: 'Broj zahtjeva se promijenio. Ponovno provjerite tvrtku.' })
    .waitFor()
  await page.getByRole('button', { name: 'Deaktiviraj tvrtku' }).click()
  await dialog.getByText('Zahtjevi na čekanju: 2').waitFor()
  await dialog.getByRole('button', { name: 'Deaktiviraj' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('alert').filter({ hasText: 'Ishod deaktivacije nije potvrđen.' }).waitFor()
  await page.getByRole('button', { name: 'Aktiviraj tvrtku' }).waitFor()
})

test('Lost deactivation and activation responses lock status actions until verification succeeds', async (t) => {
  let company = {
    ...savedCompany,
    id: 1,
    name: 'Adria Charter d.o.o.',
    future_confirmed_count: 0,
    pending_requests_count: 3,
  }
  let failGet = false
  let deactivateCalls = 0
  let activateCalls = 0
  const page = await openPage(t, {
    '/api/platform/companies/1/': (send) => (failGet ? send({}, 500) : send(company)),
    '/api/platform/companies/1/deactivate/': (_send, _, route) => {
      deactivateCalls++
      failGet = true
      company = { ...company, is_active: false, pending_requests_count: 0 }
      return route.abort()
    },
    '/api/platform/companies/1/activate/': (_send, _, route) => {
      activateCalls++
      failGet = true
      company = { ...company, is_active: true, pending_requests_count: 0 }
      return route.abort()
    },
  })
  await page.goto('/administracija/tvrtke/1')
  await page.getByRole('button', { name: 'Deaktiviraj tvrtku' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Deaktiviraj' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page
    .getByRole('alert')
    .filter({ hasText: 'Status tvrtke nije moguće provjeriti.' })
    .waitFor()
  assert.equal(await page.getByRole('button', { name: 'Deaktiviraj tvrtku' }).isDisabled(), true)
  failGet = false
  await page.getByRole('button', { name: 'Provjeri status' }).click()
  await page.getByRole('button', { name: 'Aktiviraj tvrtku' }).waitFor()
  await page.getByRole('alert').filter({ hasText: 'Ishod deaktivacije nije potvrđen.' }).waitFor()
  assert.equal(deactivateCalls, 1)

  await page.getByRole('button', { name: 'Aktiviraj tvrtku' }).click()
  await page
    .getByRole('alert')
    .filter({ hasText: 'Status tvrtke nije moguće provjeriti.' })
    .waitFor()
  assert.equal(await page.getByRole('button', { name: 'Aktiviraj tvrtku' }).isDisabled(), true)
  failGet = false
  await page.getByRole('button', { name: 'Provjeri status' }).click()
  await page.getByRole('button', { name: 'Deaktiviraj tvrtku' }).waitFor()
  await page.getByRole('alert').filter({ hasText: 'Ishod aktivacije nije potvrđen.' }).waitFor()
  assert.equal(activateCalls, 1)
})

test('Lost first-owner assignment blocks retries until verification shows the saved owner', async (t) => {
  const candidate = {
    id: 77,
    first_name: 'Nika',
    last_name: 'Lovrić',
    email: 'nika.lovric@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: true,
  }
  let company = {
    ...savedCompany,
    id: 1,
    name: 'Adria Charter d.o.o.',
    owner: null,
    future_confirmed_count: 0,
    pending_requests_count: 0,
  }
  let failGet = false
  let ownerCalls = 0
  const page = await openPage(t, {
    '/api/platform/companies/1/': (send) => (failGet ? send({}, 500) : send(company)),
    '/api/platform/users/': (send, params) =>
      send({
        count: params.get('search') === candidate.email ? 1 : 0,
        next: null,
        previous: null,
        results: params.get('search') === candidate.email ? [candidate] : [],
      }),
    '/api/platform/companies/1/owner/': (_send, _, route) => {
      ownerCalls++
      failGet = true
      company = {
        ...company,
        owner: {
          id: candidate.id,
          first_name: candidate.first_name,
          last_name: candidate.last_name,
          email: candidate.email,
        },
      }
      return route.abort()
    },
  })
  await page.goto('/administracija/tvrtke/1')
  await page.getByLabel('E-pošta korisnika').fill(candidate.email)
  await page.getByRole('button', { name: 'Traži' }).click()
  await page.getByRole('button', { name: 'Dodijeli kao vlasnika' }).click()
  await page.getByRole('alert').filter({ hasText: 'Vlasnika nije moguće provjeriti.' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Dodijeli kao vlasnika' }).count(), 0)
  failGet = false
  await page.getByRole('button', { name: 'Učitaj ponovno' }).click()
  await page
    .getByRole('status')
    .filter({ hasText: 'Provjera potvrđuje da je vlasnik tvrtke spremljen:' })
    .waitFor()
  await page.getByText('Nika Lovrić').waitFor()
  assert.equal(await page.getByText('Vlasnik nije dodijeljen.').count(), 0)
  assert.equal(ownerCalls, 1)
})
