import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { build } from 'vite'

let api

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
  const bundle = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      lib: { entry: 'src/api/platform.ts', formats: ['es'] },
    },
  })
  const code = [bundle].flat()[0].output[0].code
  api = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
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

test('company queries send filters, pagination and the abort signal to #228', async (t) => {
  const { signal } = new AbortController()
  const calls = stubBrowser(t, (url, init) => {
    assert.equal(init.signal, signal)
    assert.equal(init.method, 'GET')
    if (url.endsWith('/42/')) return jsonResponse({ id: 42, future_confirmed_count: 5 })
    return jsonResponse({ count: 0, results: [], next: null, previous: null })
  })
  await api.getPlatformCompanies({ search: '  ', page: 1 }, signal)
  await api.getPlatformCompanies(
    { search: '  A & B ', is_active: false, page: 2, page_size: 10 },
    signal,
  )
  const detail = await api.getPlatformCompany(42, signal)
  assert.equal(detail.future_confirmed_count, 5)
  assert.deepEqual(
    calls.map((call) => call.url),
    [
      '/api/platform/companies/',
      '/api/platform/companies/?search=A+%26+B&is_active=false&page=2&page_size=10',
      '/api/platform/companies/42/',
    ],
  )
})

test('company writes use CSRF and send only the relevant fields', async (t) => {
  const input = {
    name: 'Adria',
    oib: '69435151530',
    address: 'Riva 1',
    email: 'adria@example.com',
    phone: '021123456',
  }
  const company = { ...input, id: 42, owner: null, is_active: true }
  const email = 'ana@example.com'
  const calls = stubBrowser(t, (url, init) => {
    if (url.endsWith('/deactivate/')) {
      return jsonResponse({ ...company, is_active: false, rejected_requests_count: 3 })
    }
    if (url.endsWith('/owner/')) return jsonResponse({ ...company, owner: { id: 7, email } })
    if (init.method === 'PATCH')
      return jsonResponse({ ...company, phone: '123', future_confirmed_count: 2 })
    return jsonResponse(company, url.endsWith('/companies/') ? 201 : 200)
  })

  assert.deepEqual(await api.createCompany(input), company)
  assert.equal(
    (await api.updateCompany(42, { phone: '123' }, { phone: '111' })).future_confirmed_count,
    2,
  )
  assert.equal((await api.assignOwner(42, email)).owner.email, email)
  await api.assignOwner(42, email, 7)
  assert.equal((await api.deactivateCompany(42, 3)).rejected_requests_count, 3)
  assert.equal((await api.activateCompany(42)).is_active, true)

  for (const call of calls) assert.equal(call.headers['X-CSRFToken'], 'test-csrf-token')
  assert.deepEqual(
    calls.map(({ method, url, body }) => [
      method,
      url,
      body === undefined ? undefined : JSON.parse(body),
    ]),
    [
      ['POST', '/api/platform/companies/', input],
      ['PATCH', '/api/platform/companies/42/', { phone: '123', original: { phone: '111' } }],
      ['POST', '/api/platform/companies/42/owner/', { email, replace: false }],
      ['POST', '/api/platform/companies/42/owner/', { email, replace: true, expected_owner_id: 7 }],
      ['POST', '/api/platform/companies/42/deactivate/', { expected_pending_count: 3 }],
      ['POST', '/api/platform/companies/42/activate/', undefined],
    ],
  )
})

test('assignOwner preserves field errors and requires explicit confirmation after owner_exists', async (t) => {
  const errors = { email: ['Korisnik već pripada drugoj tvrtki.'] }
  const calls = stubBrowser(t, (_, init) => {
    if (JSON.parse(init.body).email === 'ana@example.com') {
      return jsonResponse({ detail: 'Tvrtka već ima vlasnika.', code: 'owner_exists' }, 409)
    }
    return jsonResponse({ detail: 'Uneseni podaci nisu ispravni.', code: 'invalid', errors }, 400)
  })
  await assert.rejects(api.assignOwner(42, 'igor@example.com'), { status: 400, errors })
  await assert.rejects(api.assignOwner(42, 'ana@example.com'), {
    status: 409,
    code: 'owner_exists',
  })
  assert.equal(calls.length, 2)
})

test('owner lookup ignores empty input, partial matches and inactive users, and forwards cancellation', async (t) => {
  const controller = new AbortController()
  const calls = stubBrowser(t, (_, { signal }) => {
    assert.equal(signal, controller.signal)
    signal.throwIfAborted()
    return jsonResponse({
      count: 2,
      next: null,
      previous: null,
      results: [
        { email: 'ivana@example.com', is_active: true },
        { email: 'ana@example.com', is_active: false },
      ],
    })
  })
  assert.equal(await api.findOwnerCandidate('  '), null)
  assert.equal(calls.length, 0)
  assert.equal(await api.findOwnerCandidate(' ANA@example.com ', controller.signal), null)
  assert.equal(
    calls[0].url,
    '/api/platform/users/?search=ana%40example.com&is_active=true&page_size=100',
  )
  controller.abort()
  await assert.rejects(api.findOwnerCandidate('ana@example.com', controller.signal), {
    name: 'AbortError',
  })
})

test('owner lookup follows pagination until it finds an exact case-insensitive active match', async (t) => {
  const match = {
    id: 42,
    first_name: 'Ana',
    last_name: 'Anić',
    email: 'Ana@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: true,
  }
  const calls = stubBrowser(t, (url) => {
    if (url.includes('page=2')) {
      return jsonResponse({ count: 3, next: null, previous: 'page=1', results: [match] })
    }
    return jsonResponse({
      count: 3,
      next: '/api/platform/users/?page=2',
      previous: null,
      results: [
        { ...match, id: 40, email: 'ivana@example.com' },
        { ...match, id: 41, email: 'ana@example.com', is_active: false },
      ],
    })
  })

  const found = await api.findOwnerCandidate(' ANA@example.com ')
  assert.deepEqual(found, match)
  assert.deepEqual(
    calls.map((call) => call.url),
    [
      '/api/platform/users/?search=ana%40example.com&is_active=true&page_size=100',
      '/api/platform/users/?search=ana%40example.com&is_active=true&page=2&page_size=100',
    ],
  )
})

test('getCompanyOptions deduplicates overlapping paginated results', async (t) => {
  const controller = new AbortController()
  const calls = stubBrowser(t, (url) => {
    if (url.includes('page=2')) {
      return jsonResponse({
        count: 3,
        next: null,
        previous: 'page=1',
        results: [
          { id: 2, name: 'Beta', oib: '12345678903' },
          { id: 3, name: 'Gama', oib: '36088071057' },
        ],
      })
    }
    return jsonResponse({
      count: 3,
      next: '/api/platform/companies/?page=2',
      previous: null,
      results: [
        { id: 1, name: 'Alfa', oib: '69435151530' },
        { id: 2, name: 'Beta', oib: '12345678903' },
      ],
    })
  })
  const options = await api.getCompanyOptions(controller.signal)
  assert.deepEqual(options, [
    { value: '1', label: 'Alfa · 69435151530' },
    { value: '2', label: 'Beta · 12345678903' },
    { value: '3', label: 'Gama · 36088071057' },
  ])
  assert.equal(calls.length, 2)
})
