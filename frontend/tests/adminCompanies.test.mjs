import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { build } from 'vite'

const origin = 'http://localhost:5173'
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

let browser
const mockAssets = new Map()
const httpAssets = new Map()

before(async () => {
  // Build 1: real in-memory mock for companies (#228 not merged yet).
  const mockBundle = await build({
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    build: { write: false },
  })
  for (const file of mockBundle.output) {
    mockAssets.set('/' + file.fileName, file.code ?? file.source)
  }

  // Build 2: swap mocks/platform.ts to HTTP calls so we can simulate U-01, G-02, 404, 409, 500, offline.
  const httpBundle = await build({
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    build: { write: false },
    plugins: [
      {
        name: 'platform-company-test-api',
        enforce: 'pre',
        load(id) {
          if (!id.replaceAll('\\', '/').endsWith('/src/api/mocks/platform.ts')) return
          return `import { apiGet, apiPatch, apiPost, toQueryString } from '../client'
import { getPlatformUsers } from '../platform'
export const platformCompanyMock = {
  list: (params = {}, signal) => apiGet('/api/platform/companies/' + toQueryString({
    ...params,
    search: params.search?.trim() || undefined,
    page: params.page === 1 ? undefined : params.page,
  }), signal),
  get: (id, signal) => apiGet('/api/platform/companies/' + id + '/', signal),
  create: (data) => apiPost('/api/platform/companies/', data),
  update: (id, data) => apiPatch('/api/platform/companies/' + id + '/', data),
  listOwnerCandidates: (params, signal) => getPlatformUsers(params, signal),
  assignOwner: (id, email, replace = false) => apiPost('/api/platform/companies/' + id + '/owner/', { email, replace }),
  deactivate: (id) => apiPost('/api/platform/companies/' + id + '/deactivate/'),
  activate: (id) => apiPost('/api/platform/companies/' + id + '/activate/'),
}`
        },
      },
    ],
  })
  for (const file of httpBundle.output) {
    httpAssets.set('/' + file.fileName, file.code ?? file.source)
  }

  browser = await chromium.launch()
})

after(async () => browser?.close())

async function openPage(t, assets, overrides = {}) {
  const page = await browser.newPage({ baseURL: origin })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (/same key/.test(message.text())) errors.push(message.text())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    const pathname = url.pathname
    if (!pathname.startsWith('/api/')) {
      const contentType = pathname.endsWith('.js')
        ? 'text/javascript'
        : pathname.endsWith('.css')
          ? 'text/css'
          : 'text/html'
      return route.fulfill({ contentType, body: assets.get(pathname) ?? assets.get('/index.html') })
    }
    const send = (json, status = 200) => route.fulfill({ status, json })
    if (overrides[pathname]) return overrides[pathname](send, url.searchParams, route)
    if (pathname === '/api/auth/me/') return send(adminUser)
    return send([])
  })
  return page
}

test('Mock list supports pagination, search by name and OIB, status filter, URL sync and empty filter recovery', async (t) => {
  const page = await openPage(t, mockAssets)
  await page.goto('/administracija/tvrtke')
  await page.getByRole('heading', { name: 'Tvrtke' }).waitFor()
  const table = page.getByRole('table', { name: 'Tvrtke' })
  await table.waitFor()
  assert.equal(await table.getByRole('rowgroup').last().getByRole('row').count(), 20)
  await table.getByText('Nije dodijeljen').first().waitFor()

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

test('Mock create validates duplicate OIB with focus return, creates company, edits and assigns/replaces owner', async (t) => {
  const page = await openPage(t, mockAssets)
  await page.goto('/administracija/tvrtke/nova')
  await page.getByRole('heading', { name: 'Nova tvrtka' }).waitFor()
  await page.getByText('OIB ima 11 znamenki i jedinstven je u sustavu.').waitFor()

  await page.getByLabel('Naziv').fill('Test Nautika d.o.o.')
  await page.getByLabel('OIB').fill(oibWithCheckDigit('1000000001')) // duplicate of Adria Charter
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
  await page.getByLabel('OIB').fill(oibWithCheckDigit('3000000001'))
  await page.getByRole('button', { name: 'Spremi tvrtku' }).click()
  await page.waitForURL(/\/administracija\/tvrtke\/\d+$/)
  await page
    .getByRole('status')
    .filter({ hasText: 'Tvrtka je spremljena. Sada možete dodijeliti vlasnika.' })
    .waitFor()

  // No-op submit shows info notice.
  await page.getByRole('button', { name: 'Spremi promjene' }).click()
  await page.getByRole('status').filter({ hasText: 'Nema izmjena za spremanje.' }).waitFor()

  // Owner lookup errors: missing, inactive, admin, other company.
  const ownerEmail = page.getByLabel('E-pošta korisnika')
  const searchBtn = page.getByRole('button', { name: 'Traži' })

  await ownerEmail.fill('nepostojeci@example.com')
  await searchBtn.click()
  await page.getByText('Nema korisnika s tom adresom e-pošte.').waitFor()
  await ownerEmail.and(page.locator(':focus')).waitFor()

  await ownerEmail.fill('neaktivni.korisnik@example.com')
  await searchBtn.click()
  await page.getByText('Nema korisnika s tom adresom e-pošte.').waitFor()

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
})

test('Mock deactivation D-02 shows future confirmed count, focuses Odustani and activates without confirmation', async (t) => {
  const page = await openPage(t, mockAssets)
  await page.goto('/administracija/tvrtke/1')
  await page.getByRole('heading', { name: 'Adria Charter d.o.o.' }).waitFor()

  const deactivateTrigger = page.getByRole('button', { name: 'Deaktiviraj tvrtku' })
  await deactivateTrigger.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Deaktivirati tvrtku Adria Charter d.o.o.?').waitFor()
  await dialog.getByText('Buduće potvrđene rezervacije: 5').waitFor()
  await dialog.getByText('Tvrtka i njezina plovila nestaju iz javne pretrage.').waitFor()
  await dialog
    .getByText('Potvrđene rezervacije ostaju važeće, a zahtjevi na čekanju se odbijaju.')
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
  const long = 'X'.repeat(80)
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
  }
  const page = await openPage(t, httpAssets, {
    '/api/platform/companies/': (send) =>
      send({ count: 1, next: null, previous: null, results: [company] }),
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
})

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
}

test('Company creation announces success once, even after reloading the edit page', async (t) => {
  const page = await openPage(t, httpAssets, {
    '/api/platform/companies/': (send) => send(savedCompany, 201),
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
  const page = await openPage(t, httpAssets, {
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

test('Simulated HTTP handles U-01, G-02 retry, 404 recovery, 409 owner_exists, 500 preserve and offline state', async (t) => {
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
  const page = await openPage(t, httpAssets, {
    '/api/platform/companies/': async (send, params) => {
      if (params.get('page') === '99')
        return send({ detail: 'Not found', code: 'not_found', errors: null }, 404)
      await pendingList.promise
      return failList
        ? send({ detail: 'Greška', code: 'error', errors: null }, 400)
        : send({ count: 1, next: null, previous: null, results: [sample] })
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
        return send(
          { detail: 'Tvrtka već ima aktivnog vlasnika.', code: 'owner_exists', errors: null },
          409,
        )
      }
      return send({
        ...sample,
        owner: { id: 50, first_name: 'Nika', last_name: 'Lovrić', email: 'nika@example.com' },
      })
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
  await page.getByRole('button', { name: 'Spremi promjene' }).click()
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
  await dialog.getByText('Promijeniti vlasnika tvrtke?').waitFor()
  await dialog.getByRole('button', { name: 'Promijeni vlasnika' }).click()
  await page.getByRole('status').filter({ hasText: 'Vlasnik tvrtke je promijenjen.' }).waitFor()
  assert.deepEqual(replacePayloads, [
    { email: 'nika@example.com', replace: false },
    { email: 'nika@example.com', replace: true },
  ])
})
