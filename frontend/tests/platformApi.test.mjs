// Tests for the platform administration API module (#231): real endpoints for users (#229),
// categories and ports (#230), and the in-memory mock for companies until #228 is merged.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { before, beforeEach, test } from 'node:test'
import { build } from 'vite'

let api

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

function jsonResponse(body, status = 200) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
  })
}

function stubBrowser(t, handler) {
  const originalDocument = globalThis.document
  const originalFetch = globalThis.fetch
  const calls = []

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { cookie: 'csrftoken=test-csrf-token' },
  })
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body })
    return handler(url, init)
  }

  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else
      Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument })
    globalThis.fetch = originalFetch
  })

  return calls
}

before(async () => {
  const platformPath = path.resolve('src/api/platform.ts').replaceAll('\\', '/')
  const mockPath = path.resolve('src/api/mocks/platform.ts').replaceAll('\\', '/')
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chartit-platform-api-'))
  const entryPath = path.join(tempDir, 'entry.ts')

  // Bundle both from one entry so resetPlatformMock() clears the exact state used by platform.ts.
  let code
  try {
    fs.writeFileSync(
      entryPath,
      `export * from ${JSON.stringify(platformPath)}\nexport { resetPlatformMock } from ${JSON.stringify(mockPath)}\n`,
    )
    const bundle = await build({
      configFile: false,
      logLevel: 'silent',
      build: {
        write: false,
        lib: { entry: entryPath, formats: ['es'], fileName: 'platform-test' },
      },
    })
    code = [bundle].flat()[0].output[0].code
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
  api = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
})

beforeEach(() => {
  api.resetPlatformMock()
})

test('platformKeys builds hierarchical cache keys', () => {
  assert.deepEqual(api.platformKeys.all, ['platform'])
  assert.deepEqual(api.platformKeys.companyLists(), ['platform', 'companies'])
  assert.deepEqual(api.platformKeys.companies({ search: 'Adria', page: 2 }), [
    'platform',
    'companies',
    { search: 'Adria', page: 2 },
  ])
  assert.deepEqual(api.platformKeys.company(4), ['platform', 'company', 4])
  assert.deepEqual(api.platformKeys.userLists(), ['platform', 'users'])
  assert.deepEqual(api.platformKeys.users({ role: 'KORISNIK', is_active: true }), [
    'platform',
    'users',
    { role: 'KORISNIK', is_active: true },
  ])
  assert.deepEqual(api.platformKeys.categories(), ['platform', 'categories'])
  assert.deepEqual(api.platformKeys.ports(), ['platform', 'ports'])
})

test('getPlatformUsers and updatePlatformUser call real #229 endpoints and surface 400 errors', async (t) => {
  const sampleUser = {
    id: 7,
    first_name: 'Ana',
    last_name: 'Anić',
    email: 'ana@example.com',
    role: 'ADMINISTRATOR',
    company: null,
    is_active: true,
  }
  const calls = stubBrowser(t, (url, init) => {
    if (init.method === 'GET') {
      return jsonResponse({ count: 1, next: null, previous: null, results: [sampleUser] })
    }
    if (url === '/api/platform/users/7/' && init.method === 'PATCH') {
      return jsonResponse(sampleUser)
    }
    return jsonResponse(
      {
        detail: 'Uneseni podaci nisu ispravni.',
        code: 'invalid',
        errors: {
          role: ['Vlasnika dodjeljuje obrazac tvrtke, a djelatnika vlasnik u panelu tvrtke.'],
        },
      },
      400,
    )
  })

  await api.getPlatformUsers({ search: 'ana', role: 'KORISNIK', is_active: false, page: 1 })
  await api.getPlatformUsers({ search: '   ', page: 1 })
  await api.getPlatformUsers({ page: 2 })
  const updated = await api.updatePlatformUser(7, { role: 'ADMINISTRATOR', is_active: true })
  assert.deepEqual(updated, sampleUser)

  assert.equal(calls[0].url, '/api/platform/users/?search=ana&role=KORISNIK&is_active=false')
  assert.equal(calls[0].method, 'GET')
  assert.equal(calls[1].url, '/api/platform/users/')
  assert.equal(calls[2].url, '/api/platform/users/?page=2')
  assert.equal(calls[3].url, '/api/platform/users/7/')
  assert.equal(calls[3].method, 'PATCH')
  assert.equal(calls[3].headers['X-CSRFToken'], 'test-csrf-token')
  assert.deepEqual(JSON.parse(calls[3].body), { role: 'ADMINISTRATOR', is_active: true })

  const error = await api.updatePlatformUser(8, { role: 'ADMINISTRATOR' }).catch((e) => e)
  assert.equal(error.status, 400)
  assert.equal(error.code, 'invalid')
  assert.deepEqual(error.errors, {
    role: ['Vlasnika dodjeljuje obrazac tvrtke, a djelatnika vlasnik u panelu tvrtke.'],
  })
})

test('category and port functions call real #230 endpoints and handle 204 and in_use errors', async (t) => {
  const calls = stubBrowser(t, (url, init) => {
    if (init.method === 'DELETE' && url.endsWith('/9/')) return jsonResponse(undefined, 204)
    if (init.method === 'DELETE' && url.endsWith('/1/')) {
      return jsonResponse(
        {
          detail: 'Kategoriju koristi 4 plovila pa se ne može obrisati.',
          code: 'in_use',
          errors: null,
        },
        400,
      )
    }
    if (url === '/api/platform/categories/' && init.method === 'GET') {
      return jsonResponse([{ id: 1, name: 'Jedrilica', vessel_count: 4 }])
    }
    if (url === '/api/platform/categories/' && init.method === 'POST') {
      return jsonResponse({ id: 9, name: 'Gliser', vessel_count: 0 }, 201)
    }
    if (url === '/api/platform/categories/9/' && init.method === 'PATCH') {
      return jsonResponse({ id: 9, name: 'Brzi gliser', vessel_count: 0 })
    }
    if (url === '/api/platform/ports/' && init.method === 'GET') {
      return jsonResponse([
        { id: 2, name: 'Split', latitude: '43.508133', longitude: '16.440193', vessel_count: 3 },
      ])
    }
    if (url === '/api/platform/ports/' && init.method === 'POST') {
      return jsonResponse(
        { id: 9, name: 'Hvar', latitude: '43.172900', longitude: '16.441200', vessel_count: 0 },
        201,
      )
    }
    if (url === '/api/platform/ports/9/' && init.method === 'PATCH') {
      return jsonResponse(
        {
          detail: 'Uneseni podaci nisu ispravni.',
          code: 'invalid',
          errors: { latitude: ['Geografska širina mora biti između -90 i 90.'] },
        },
        400,
      )
    }
    return jsonResponse({ detail: 'Unexpected', code: 'error', errors: null }, 500)
  })

  assert.equal((await api.getPlatformCategories()).length, 1)
  assert.equal((await api.createCategory({ name: 'Gliser' })).id, 9)
  assert.equal((await api.updateCategory(9, { name: 'Brzi gliser' })).name, 'Brzi gliser')
  assert.equal(await api.deleteCategory(9), undefined)

  const catInUse = await api.deleteCategory(1).catch((e) => e)
  assert.equal(catInUse.status, 400)
  assert.equal(catInUse.code, 'in_use')
  assert.equal(catInUse.errors, null)

  assert.equal((await api.getPlatformPorts())[0].latitude, '43.508133')
  assert.equal(
    (await api.createPort({ name: 'Hvar', latitude: '43.172900', longitude: '16.441200' })).name,
    'Hvar',
  )
  const portBadLat = await api.updatePort(9, { latitude: '95.000000' }).catch((e) => e)
  assert.equal(portBadLat.status, 400)
  assert.deepEqual(portBadLat.errors, {
    latitude: ['Geografska širina mora biti između -90 i 90.'],
  })
  assert.equal(await api.deletePort(9), undefined)

  for (const call of calls.filter((c) => c.method !== 'GET')) {
    assert.equal(call.headers['X-CSRFToken'], 'test-csrf-token')
  }
})

test('mocked company list supports pagination, search and status filters', async () => {
  const page1 = await api.getPlatformCompanies()
  assert.equal(page1.count, 24)
  assert.equal(page1.results.length, 20)
  assert.equal(page1.previous, null)
  assert.ok(page1.next)
  assert.equal('future_confirmed_count' in page1.results[0], false)

  const page2 = await api.getPlatformCompanies({ page: 2 })
  assert.equal(page2.results.length, 4)
  assert.equal(page2.next, null)
  assert.ok(page2.previous)

  const page3Err = await api.getPlatformCompanies({ page: 3 }).catch((e) => e)
  assert.equal(page3Err.status, 404)

  const byName = await api.getPlatformCompanies({ search: 'adria' })
  assert.equal(byName.count, 1)
  assert.equal(byName.results[0].name, 'Adria Charter d.o.o.')

  const byOib = await api.getPlatformCompanies({ search: oibWithCheckDigit('1000000002') })
  assert.equal(byOib.count, 1)
  assert.equal(byOib.results[0].name, 'Kvarner Sails d.o.o.')

  const inactive = await api.getPlatformCompanies({ is_active: false })
  assert.equal(inactive.count, 3)
  assert(inactive.results.every((c) => !c.is_active))

  const active = await api.getPlatformCompanies({ is_active: true })
  assert.equal(active.count, 21)
  assert(active.results.every((c) => c.is_active))

  const detail = await api.getPlatformCompany(1)
  assert.equal(detail.future_confirmed_count, 5)
  const missingErr = await api.getPlatformCompany(9999).catch((e) => e)
  assert.equal(missingErr.status, 404)
})

test('mocked createCompany and updateCompany enforce OIB and field validation', async () => {
  const blankErr = await api
    .createCompany({ name: ' ', oib: '', address: '', email: 'not-an-email', phone: '' })
    .catch((e) => e)
  assert.equal(blankErr.status, 400)
  assert.deepEqual(blankErr.errors, {
    name: ['Ovo polje ne smije biti prazno.'],
    oib: ['Ovo polje ne smije biti prazno.'],
    address: ['Ovo polje ne smije biti prazno.'],
    email: ['Unesite valjanu adresu e-pošte.'],
    phone: ['Ovo polje ne smije biti prazno.'],
  })

  const shortOibErr = await api
    .createCompany({
      name: 'Nova d.o.o.',
      oib: '12345',
      address: 'Riva 1',
      email: 'nova@example.com',
      phone: '+38521000099',
    })
    .catch((e) => e)
  assert.deepEqual(shortOibErr.errors.oib, ['OIB mora sadržavati točno 11 znamenki.'])

  const validOib = oibWithCheckDigit('2000000001')
  const wrongCheckDigit = `${validOib.slice(0, 10)}${(Number(validOib[10]) + 1) % 10}`
  const badChecksumErr = await api
    .createCompany({
      name: 'Nova d.o.o.',
      oib: wrongCheckDigit,
      address: 'Riva 1',
      email: 'nova@example.com',
      phone: '+38521000099',
    })
    .catch((e) => e)
  assert.deepEqual(badChecksumErr.errors.oib, [
    'OIB nije ispravan (neispravna kontrolna znamenka).',
  ])

  // Duplicate OIB of an inactive company (#8) must still be rejected.
  const duplicateErr = await api
    .createCompany({
      name: 'Duplikat d.o.o.',
      oib: oibWithCheckDigit('1000000008'),
      address: 'Riva 2',
      email: 'dup@example.com',
      phone: '+38521000098',
    })
    .catch((e) => e)
  assert.deepEqual(duplicateErr.errors.oib, ['Tvrtka s ovim OIB-om već postoji.'])

  const created = await api.createCompany({
    name: '  Nova Charter d.o.o.  ',
    oib: validOib,
    address: 'Obala 9, 21000 Split',
    email: 'nova@example.com',
    phone: '+38521000099',
  })
  assert.equal(created.name, 'Nova Charter d.o.o.')
  assert.equal(created.is_active, true)
  assert.equal(created.owner, null)

  // Keeping the same OIB on update is allowed; is_active is ignored on PATCH.
  const updated = await api.updateCompany(created.id, {
    oib: validOib,
    phone: '+38521000100',
    is_active: false,
  })
  assert.equal(updated.phone, '+38521000100')
  assert.equal(updated.is_active, true)
  assert.equal(updated.name, 'Nova Charter d.o.o.')

  const updateDupErr = await api
    .updateCompany(created.id, { oib: oibWithCheckDigit('1000000001') })
    .catch((e) => e)
  assert.deepEqual(updateDupErr.errors.oib, ['Tvrtka s ovim OIB-om već postoji.'])
})

test('mocked assignOwner enforces all #228 rules, handles 409 replace and falls back to /api/platform/users/', async (t) => {
  stubBrowser(t, (url) => {
    if (url.startsWith('/api/platform/users/?search=test-korisnik%40example.com')) {
      return jsonResponse({
        count: 1,
        next: null,
        previous: null,
        results: [
          {
            id: 501,
            first_name: 'Test',
            last_name: 'Korisnik',
            email: 'test-korisnik@example.com',
            role: 'KORISNIK',
            company: null,
            is_active: true,
          },
        ],
      })
    }
    return jsonResponse({ count: 0, next: null, previous: null, results: [] })
  })

  const missingErr = await api.assignOwner(5, 'nepostoji@example.com').catch((e) => e)
  assert.equal(missingErr.status, 400)
  assert.deepEqual(missingErr.errors, { email: ['Nema korisnika s tom adresom e-pošte.'] })

  const inactiveErr = await api.assignOwner(5, 'neaktivni.korisnik@example.com').catch((e) => e)
  assert.equal(inactiveErr.status, 400)
  assert.deepEqual(inactiveErr.errors, { email: ['Nema korisnika s tom adresom e-pošte.'] })

  const adminErr = await api.assignOwner(5, 'admin@chartit.example').catch((e) => e)
  assert.equal(adminErr.status, 400)
  assert.deepEqual(adminErr.errors, { email: ['Administrator ne može biti vlasnik tvrtke.'] })

  const otherCompanyErr = await api.assignOwner(5, 'igor.djelatnik@example.com').catch((e) => e)
  assert.equal(otherCompanyErr.status, 400)
  assert.deepEqual(otherCompanyErr.errors, { email: ['Korisnik već pripada drugoj tvrtki.'] })

  // Assign a free KORISNIK to ownerless company #5.
  const assigned = await api.assignOwner(5, 'nika.lovric@example.com')
  assert.equal(assigned.owner?.email, 'nika.lovric@example.com')

  // Company #1 already has Marko Kovač as owner -> 409 owner_exists without replace.
  const conflictErr = await api.assignOwner(1, 'matej.grgic@example.com', false).catch((e) => e)
  assert.equal(conflictErr.status, 409)
  assert.equal(conflictErr.code, 'owner_exists')

  // With replace: true, Matej replaces Marko and Marko becomes free for company #12.
  const replaced = await api.assignOwner(1, 'matej.grgic@example.com', true)
  assert.equal(replaced.owner?.email, 'matej.grgic@example.com')
  const reassignedOldOwner = await api.assignOwner(12, 'marko.kovac@example.com')
  assert.equal(reassignedOldOwner.owner?.email, 'marko.kovac@example.com')

  // Fallback lookup finds a user from the real users endpoint.
  const fromRealUsers = await api.assignOwner(20, 'test-korisnik@example.com')
  assert.equal(fromRealUsers.owner?.email, 'test-korisnik@example.com')
})

test('mocked deactivateCompany and activateCompany are idempotent and preserve future bookings', async () => {
  const first = await api.deactivateCompany(1)
  assert.equal(first.is_active, false)
  assert.equal(first.rejected_requests_count, 3)

  const detail = await api.getPlatformCompany(1)
  assert.equal(detail.is_active, false)
  assert.equal(detail.future_confirmed_count, 5)

  const second = await api.deactivateCompany(1)
  assert.equal(second.is_active, false)
  assert.equal(second.rejected_requests_count, 0)

  const reactivated = await api.activateCompany(1)
  assert.equal(reactivated.is_active, true)

  const missingDeactivate = await api.deactivateCompany(9999).catch((e) => e)
  assert.equal(missingDeactivate.status, 404)
  const missingActivate = await api.activateCompany(9999).catch((e) => e)
  assert.equal(missingActivate.status, 404)
})

test('mocked company list ignores invalid page_size values and respects AbortSignal', async () => {
  for (const page_size of [Number.NaN, 0, -5, 2.5]) {
    const res = await api.getPlatformCompanies({ page_size })
    assert.equal(res.results.length, 20)
    assert.equal(res.count, 24)
  }

  const capped = await api.getPlatformCompanies({ page_size: 500 })
  assert.equal(capped.results.length, 24)
  assert.equal(capped.next, null)

  const controller = new AbortController()
  controller.abort()
  const abortErr = await api.getPlatformCompanies({}, controller.signal).catch((e) => e)
  assert.equal(abortErr.name, 'AbortError')
})

test('mocked assignOwner prevents ID/company collisions, avoids stale fallback cache, and propagates 401/403', async (t) => {
  let delayedActive = false
  let authStatus = 0
  let delayedLookups = 0

  stubBrowser(t, (url) => {
    if (authStatus) {
      return jsonResponse({ detail: 'Auth error', code: 'auth_error', errors: null }, authStatus)
    }
    if (url.startsWith('/api/platform/users/?search=real-id-one%40example.com')) {
      return jsonResponse({
        count: 1,
        next: null,
        previous: null,
        results: [
          {
            id: 1,
            first_name: 'Real',
            last_name: 'User',
            email: 'real-id-one@example.com',
            role: 'KORISNIK',
            company: null,
            is_active: true,
          },
        ],
      })
    }
    if (url.startsWith('/api/platform/users/?search=test-djelatnik%40example.com')) {
      return jsonResponse({
        count: 1,
        next: null,
        previous: null,
        results: [
          {
            id: 2,
            first_name: 'Test',
            last_name: 'Djelatnik',
            email: 'test-djelatnik@example.com',
            role: 'DJELATNIK',
            company: { id: 1, name: 'Testna tvrtka d.o.o.' },
            is_active: true,
          },
        ],
      })
    }
    if (url.startsWith('/api/platform/users/?search=delayed%40example.com')) {
      delayedLookups++
      return jsonResponse({
        count: 1,
        next: null,
        previous: null,
        results: [
          {
            id: 700,
            first_name: 'Delayed',
            last_name: 'User',
            email: 'delayed@example.com',
            role: 'KORISNIK',
            company: null,
            is_active: delayedActive,
          },
        ],
      })
    }
    return jsonResponse({ count: 0, next: null, previous: null, results: [] })
  })

  // Fallback user with numeric id=1 (same as Marko Kovač) must not overwrite Marko.
  const assigned5 = await api.assignOwner(5, 'real-id-one@example.com')
  assert.equal(assigned5.owner?.email, 'real-id-one@example.com')

  // Replacing company #1's owner must still demote Marko and keep company #5 intact.
  const replaced1 = await api.assignOwner(1, 'matej.grgic@example.com', true)
  assert.equal(replaced1.owner?.email, 'matej.grgic@example.com')
  assert.equal((await api.getPlatformCompany(5)).owner?.email, 'real-id-one@example.com')
  const reassignedMarko = await api.assignOwner(12, 'marko.kovac@example.com')
  assert.equal(reassignedMarko.owner?.email, 'marko.kovac@example.com')

  // Direct replacement of company #1's owner with an id=1 fallback user must also demote Marko.
  api.resetPlatformMock()
  const directReplace = await api.assignOwner(1, 'real-id-one@example.com', true)
  assert.equal(directReplace.owner?.email, 'real-id-one@example.com')
  const markoAfterDirect = await api.assignOwner(12, 'marko.kovac@example.com')
  assert.equal(markoAfterDirect.owner?.email, 'marko.kovac@example.com')

  // External Django company id=1 must not match mock company #1.
  const externalCompanyErr = await api
    .assignOwner(1, 'test-djelatnik@example.com', true)
    .catch((e) => e)
  assert.equal(externalCompanyErr.status, 400)
  assert.deepEqual(externalCompanyErr.errors, { email: ['Korisnik već pripada drugoj tvrtki.'] })

  // Same-company mock employee (igor.djelatnik@example.com, company #1) can be promoted.
  api.resetPlatformMock()
  const promotedEmployee = await api.assignOwner(1, 'igor.djelatnik@example.com', true)
  assert.equal(promotedEmployee.owner?.email, 'igor.djelatnik@example.com')

  // Initially inactive fallback user is re-queried and accepted once activated.
  const inactiveFirst = await api.assignOwner(5, 'delayed@example.com').catch((e) => e)
  assert.equal(inactiveFirst.status, 400)
  assert.deepEqual(inactiveFirst.errors, { email: ['Nema korisnika s tom adresom e-pošte.'] })
  delayedActive = true
  const activeSecond = await api.assignOwner(5, 'delayed@example.com')
  assert.equal(activeSecond.owner?.email, 'delayed@example.com')
  assert.equal(delayedLookups, 2)

  // Auth errors from the fallback lookup propagate instead of turning into 400 email errors.
  authStatus = 401
  const err401 = await api.assignOwner(12, 'unauth@example.com').catch((e) => e)
  assert.equal(err401.status, 401)
  authStatus = 403
  const err403 = await api.assignOwner(12, 'forbidden@example.com').catch((e) => e)
  assert.equal(err403.status, 403)
})

test('mocked assignOwner re-reads user after await for concurrent calls and propagates 500/network errors', async (t) => {
  let concurrentFetches = 0
  let releaseConcurrent
  const concurrentBarrier = new Promise((resolve) => {
    releaseConcurrent = resolve
  })

  stubBrowser(t, async (url) => {
    if (url.startsWith('/api/platform/users/?search=concurrent%40example.com')) {
      concurrentFetches += 1
      if (concurrentFetches === 2) {
        releaseConcurrent()
      }
      await concurrentBarrier
      return jsonResponse({
        count: 1,
        next: null,
        previous: null,
        results: [
          {
            id: 801,
            first_name: 'Istodobni',
            last_name: 'Korisnik',
            email: 'concurrent@example.com',
            role: 'KORISNIK',
            company: null,
            is_active: true,
          },
        ],
      })
    }
    if (url.startsWith('/api/platform/users/?search=server-err%40example.com')) {
      return jsonResponse({ detail: 'Server error', code: 'error', errors: null }, 500)
    }
    if (url.startsWith('/api/platform/users/?search=offline%40example.com')) {
      throw new TypeError('Failed to fetch')
    }
    return jsonResponse({ count: 0, next: null, previous: null, results: [] })
  })

  const [res1, res2] = await Promise.allSettled([
    api.assignOwner(5, 'concurrent@example.com'),
    api.assignOwner(12, 'concurrent@example.com'),
  ])
  const fulfilled = [res1, res2].filter((r) => r.status === 'fulfilled')
  const rejected = [res1, res2].filter((r) => r.status === 'rejected')
  assert.equal(fulfilled.length, 1)
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].reason.status, 400)
  assert.equal(rejected[0].reason.code, 'invalid')
  assert.deepEqual(rejected[0].reason.errors, { email: ['Korisnik već pripada drugoj tvrtki.'] })

  const company5 = await api.getPlatformCompany(5)
  const company12 = await api.getPlatformCompany(12)
  const owners = [company5.owner?.email ?? null, company12.owner?.email ?? null]
  assert.equal(owners.filter((email) => email === 'concurrent@example.com').length, 1)
  assert.equal(owners.filter((email) => email === null).length, 1)

  const err500 = await api.assignOwner(12, 'server-err@example.com').catch((e) => e)
  assert.equal(err500.status, 500)

  const netErr = await api.assignOwner(12, 'offline@example.com').catch((e) => e)
  assert.ok(netErr instanceof TypeError)
  assert.equal(netErr.message, 'Failed to fetch')
})
