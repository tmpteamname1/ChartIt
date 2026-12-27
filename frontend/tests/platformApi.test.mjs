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

test('mocked assignOwner rejects unknown accounts without querying the users API', async (t) => {
  const calls = stubBrowser(t, (url) => assert.fail(`Unexpected request to ${url}`))

  await assert.rejects(api.assignOwner(5, 'test-korisnik@example.com'), {
    status: 400,
    code: 'invalid',
    errors: { email: ['Nema korisnika s tom adresom e-pošte.'] },
  })
  assert.equal(calls.length, 0)
  assert.equal((await api.getPlatformCompany(5)).owner, null)
})

test('mocked assignOwner enforces #228 eligibility and requires confirmation to replace an owner', async () => {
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

test('mocked assignOwner can promote an employee of the same company', async () => {
  const promoted = await api.assignOwner(1, '  IGOR.Djelatnik@example.com  ', true)
  assert.equal(promoted.owner?.email, 'igor.djelatnik@example.com')
})

test('mocked assignOwner prevents concurrent assignments of one account to two companies', async () => {
  const [res1, res2] = await Promise.allSettled([
    api.assignOwner(5, 'nika.lovric@example.com'),
    api.assignOwner(12, 'nika.lovric@example.com'),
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
  assert.equal(owners.filter((email) => email === 'nika.lovric@example.com').length, 1)
  assert.equal(owners.filter((email) => email === null).length, 1)
})

test('mocked findOwnerCandidate matches active accounts case-insensitively and respects AbortSignal', async () => {
  const found = await api.findOwnerCandidate('  NIKA.Lovric@example.com  ')
  assert.ok(found)
  assert.equal(found.email, 'nika.lovric@example.com')
  assert.equal(found.role, 'KORISNIK')
  assert.equal(found.company, null)

  // Mutating the returned copy must not affect internal mock state.
  found.first_name = 'Promijenjeno'
  const refetched = await api.findOwnerCandidate('nika.lovric@example.com')
  assert.equal(refetched.first_name, 'Nika')

  // Employee match preserves company copy.
  const employee = await api.findOwnerCandidate('igor.djelatnik@example.com')
  assert.ok(employee)
  assert.deepEqual(employee.company, { id: 1, name: 'Adria Charter d.o.o.' })

  // Inactive and unknown accounts return null.
  assert.equal(await api.findOwnerCandidate('neaktivni.korisnik@example.com'), null)
  assert.equal(await api.findOwnerCandidate('nepostojeci@example.com'), null)

  const controller = new AbortController()
  controller.abort()
  const abortErr = await api
    .findOwnerCandidate('nika.lovric@example.com', controller.signal)
    .catch((e) => e)
  assert.equal(abortErr.name, 'AbortError')
})
