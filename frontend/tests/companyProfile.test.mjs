import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup } from './vesselBrowser.mjs'

const path = '/tvrtka/podaci'
const profileApi = '/api/company/profile/'
const owner = {
  '/api/auth/me/': (send) =>
    send({
      id: 42,
      first_name: 'Ana',
      last_name: 'Anić',
      email: 'ana@example.com',
      role: 'VLASNIK',
    }),
}

const initialProfile = {
  id: 58,
  name: 'Jadran Charter',
  oib: '69435151530',
  address: 'Obala 12, 21000 Split',
  email: 'ured@example.com',
  phone: '+385 21 555 010',
}

test('leaving a changed profile requires a decision and Escape keeps the draft', async (t) => {
  const page = await setup(t, { ...owner, [profileApi]: (send) => send(initialProfile) })
  await page.goto(path)
  await page.getByLabel('Adresa').fill('Novi trg 12')
  const browse = page.getByRole('link', { name: 'Pretraga', exact: true })
  await browse.click()
  await page.getByRole('button', { name: 'Ostani' }).and(page.locator(':focus')).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.getByLabel('Adresa').inputValue(), 'Novi trg 12')
  await browse.click()
  await page.getByRole('button', { name: 'Odbaci i izađi' }).click()
  await page.waitForURL('/')
})

test('Read-only fields, no-op submit, partial PATCH with U-03 guard, O-01 notice and catalogue invalidation', async (t) => {
  let profile = { ...initialProfile }
  const patchRequests = []
  let publicCompanyFetches = 0
  const pendingPatch = Promise.withResolvers()

  const page = await setup(t, {
    ...owner,
    [profileApi]: async (send, _, route) => {
      if (route.request().method() === 'GET') {
        return send(profile)
      }
      assert.equal(route.request().method(), 'PATCH')
      const body = route.request().postDataJSON()
      patchRequests.push(body)
      await pendingPatch.promise
      profile = { ...profile, ...body }
      return send(profile)
    },
    '/api/companies/58/': (send) => {
      publicCompanyFetches += 1
      return send({
        id: profile.id,
        name: profile.name,
        address: profile.address,
        email: profile.email,
        phone: profile.phone,
      })
    },
    '/api/vessels/': (send) => send({ count: 0, next: null, previous: null, results: [] }),
  })

  // Load the public company page first to populate catalogKeys.all.
  await page.goto('/tvrtke/58')
  await page.getByText(initialProfile.address).waitFor()
  const fetchesBefore = publicCompanyFetches

  // Navigate to company profile via SPA navigation so query cache is preserved.
  await page.getByRole('link', { name: 'Panel tvrtke' }).click()
  await page.getByRole('link', { name: 'Podaci o tvrtki' }).click()
  await page.waitForURL(path)
  await page.getByRole('heading', { name: 'Podaci o tvrtki' }).waitFor()

  const nameInput = page.getByLabel('Naziv tvrtke')
  const oibInput = page.getByLabel('OIB')
  const addressInput = page.getByLabel('Adresa')
  const emailInput = page.getByLabel('E-pošta')
  const phoneInput = page.getByLabel('Telefon')
  const submitButton = page.getByRole('button', { name: 'Spremi promjene' })

  assert.equal(await nameInput.inputValue(), initialProfile.name)
  assert.equal(await nameInput.isEditable(), false)
  assert.equal(await oibInput.inputValue(), initialProfile.oib)
  assert.equal(await oibInput.isEditable(), false)
  await page.getByText('OIB ažurira administrator.').waitFor()
  assert.equal(await addressInput.inputValue(), initialProfile.address)
  assert.equal(await emailInput.inputValue(), initialProfile.email)
  assert.equal(await phoneInput.inputValue(), initialProfile.phone)

  assert.equal(await submitButton.isDisabled(), true)
  await addressInput.fill('Riva')
  assert.equal(await submitButton.isEnabled(), true)
  await addressInput.fill(initialProfile.address)
  assert.equal(await submitButton.isDisabled(), true)
  assert.equal(patchRequests.length, 0)

  // Change only address and phone (with surrounding whitespace to verify trim).
  await addressInput.fill('  Riva 5, 21000 Split  ')
  await phoneInput.fill('  +385 21 555 099  ')
  await submitButton.click()

  // U-03: button disabled with loading label and fields locked while request is in flight.
  const savingButton = page.getByRole('button', { name: 'Spremanje…' })
  await savingButton.waitFor()
  assert.equal(await savingButton.isDisabled(), true)
  assert.equal(await addressInput.isDisabled(), true)
  assert.equal(await emailInput.isDisabled(), true)
  assert.equal(await phoneInput.isDisabled(), true)
  await t.waitFor(() => assert.equal(patchRequests.length, 1))
  await savingButton.click({ force: true })
  assert.equal(patchRequests.length, 1)
  assert.deepEqual(patchRequests[0], {
    original: { address: initialProfile.address, phone: initialProfile.phone },
    address: 'Riva 5, 21000 Split',
    phone: '+385 21 555 099',
  })

  pendingPatch.resolve()

  // O-01: success notice is displayed and focused.
  const notice = page.getByRole('status').filter({ hasText: 'Promjene su spremljene.' })
  await notice.waitFor()
  await page.locator('[role="status"]:focus').waitFor()
  assert.equal(await addressInput.inputValue(), 'Riva 5, 21000 Split')
  assert.equal(await phoneInput.inputValue(), '+385 21 555 099')

  // Public company page refetches fresh data because catalogKeys.all was invalidated.
  await page.evaluate(() => {
    window.history.go(-2)
  })
  await page.waitForURL('/tvrtke/58')
  await page.getByText('Riva 5, 21000 Split').waitFor()
  assert.ok(publicCompanyFetches > fetchesBefore)
})

test('A PATCH response for another company preserves the draft and does not confirm success', async (t) => {
  const page = await setup(t, {
    ...owner,
    [profileApi]: (send, _, route) => {
      if (route.request().method() === 'GET') return send(initialProfile)
      return send({ ...initialProfile, id: 99, name: 'Druga tvrtka' })
    },
  })

  await page.goto(path)
  const address = page.getByLabel('Adresa')
  await address.fill('Riva 5, 21000 Split')
  await address.press('Enter')

  await page.getByRole('alert').filter({ hasText: 'Ne možemo potvrditi' }).waitFor()
  assert.equal(await page.getByText('Promjene su spremljene.').count(), 0)
  assert.equal(await page.getByLabel('Naziv tvrtke').inputValue(), initialProfile.name)
  assert.equal(await address.inputValue(), 'Riva 5, 21000 Split')
  assert.equal(await address.isEditable(), true)
})

test('Client and server validation (G-01) preserve input and focus the invalid field', async (t) => {
  let patchCount = 0
  const page = await setup(t, {
    ...owner,
    [profileApi]: (send, _, route) => {
      if (route.request().method() === 'GET') return send(initialProfile)
      patchCount += 1
      return send(
        {
          code: 'invalid',
          detail: 'Uneseni podaci nisu ispravni.',
          errors: {
            phone: ['Broj telefona nije dopušten.'],
            non_field_errors: ['Provjerite kontaktne podatke tvrtke.'],
          },
        },
        400,
      )
    },
  })

  await page.goto(path)
  const addressInput = page.getByLabel('Adresa')
  const emailInput = page.getByLabel('E-pošta')
  const phoneInput = page.getByLabel('Telefon')
  const submitButton = page.getByRole('button', { name: 'Spremi promjene' })

  // Alternative state 11: invalid email while keeping other edited fields.
  await addressInput.fill('Nova adresa 10, Split')
  await phoneInput.fill('+385 21 999 000')
  await emailInput.fill('ured@')
  await submitButton.click()

  await page.getByText('Unesite valjanu adresu e-pošte.').waitFor()
  assert.equal(await emailInput.getAttribute('aria-invalid'), 'true')
  await page.locator('input[name="email"]:focus').waitFor()
  assert.equal(await addressInput.inputValue(), 'Nova adresa 10, Split')
  assert.equal(await phoneInput.inputValue(), '+385 21 999 000')
  assert.equal(patchCount, 0)

  // Empty required address.
  await emailInput.fill('novi@example.com')
  await addressInput.fill('   ')
  await submitButton.click()
  await page.getByText('Ovo polje ne smije biti prazno.').waitFor()
  assert.equal(await addressInput.getAttribute('aria-invalid'), 'true')
  await page.locator('input[name="address"]:focus').waitFor()
  assert.equal(patchCount, 0)

  // Server 400 validation with field error and non_field_errors.
  await addressInput.fill('Nova adresa 10, Split')
  await submitButton.click()
  await page.getByText('Broj telefona nije dopušten.').waitFor()
  await page
    .getByRole('alert')
    .filter({ hasText: 'Provjerite kontaktne podatke tvrtke.' })
    .waitFor()
  assert.equal(await phoneInput.getAttribute('aria-invalid'), 'true')
  await page.locator('input[name="phone"]:focus').waitFor()
  assert.equal(await addressInput.inputValue(), 'Nova adresa 10, Split')
  assert.equal(await emailInput.inputValue(), 'novi@example.com')
  assert.equal(await phoneInput.inputValue(), '+385 21 999 000')
  assert.equal(patchCount, 1)
})

test('Editing invalid fields preserves focus across multiple client/server errors, length limit and PATCH 403', async (t) => {
  let patchMode = 'validation'
  let patchCount = 0
  const page = await setup(t, {
    ...owner,
    [profileApi]: (send, _, route) => {
      if (route.request().method() === 'GET') return send(initialProfile)
      patchCount += 1
      if (patchMode === 'forbidden') {
        return send({ code: 'permission_denied', detail: 'Zabranjeno.' }, 403)
      }
      return send(
        {
          code: 'invalid',
          detail: 'Uneseni podaci nisu ispravni.',
          errors: {
            phone: ['Broj telefona nije dopušten.'],
            non_field_errors: ['Provjerite kontaktne podatke tvrtke.'],
          },
        },
        400,
      )
    },
  })

  await page.goto(path)
  const addressInput = page.getByLabel('Adresa')
  const emailInput = page.getByLabel('E-pošta')
  const phoneInput = page.getByLabel('Telefon')
  const submitButton = page.getByRole('button', { name: 'Spremi promjene' })

  // Two invalid fields at once: typing in the first must not steal focus to the second.
  await addressInput.fill('')
  await emailInput.fill('ured@')
  await submitButton.click()
  await page.locator('input[name="address"]:focus').waitFor()
  await page.keyboard.type('Nova')
  assert.equal(await addressInput.inputValue(), 'Nova')
  assert.equal(await emailInput.inputValue(), 'ured@')
  await page.locator('input[name="address"]:focus').waitFor()
  assert.equal(await addressInput.getAttribute('aria-invalid'), null)
  assert.equal(await emailInput.getAttribute('aria-invalid'), 'true')
  assert.equal(patchCount, 0)

  // Length limit on phone (> 30 characters).
  await addressInput.fill('Nova adresa 10, Split')
  await emailInput.fill('novi@example.com')
  const longPhone = '1'.repeat(31)
  await phoneInput.fill(longPhone)
  await submitButton.click()
  await page.getByText('Unesite najviše 30 znakova.').waitFor()
  await page.locator('input[name="phone"]:focus').waitFor()
  assert.equal(await phoneInput.inputValue(), longPhone)
  assert.equal(patchCount, 0)

  // Server 400 with field error + non_field_errors: typing in phone keeps focus on phone.
  await phoneInput.fill('+385 21 999 000')
  await submitButton.click()
  await page.getByText('Broj telefona nije dopušten.').waitFor()
  await page
    .getByRole('alert')
    .filter({ hasText: 'Provjerite kontaktne podatke tvrtke.' })
    .waitFor()
  await page.locator('input[name="phone"]:focus').waitFor()
  await page.keyboard.type('1')
  assert.equal(await phoneInput.inputValue(), '+385 21 999 0001')
  await page.locator('input[name="phone"]:focus').waitFor()
  assert.equal(await phoneInput.getAttribute('aria-invalid'), null)
  assert.equal(patchCount, 1)

  // Server 403 on PATCH shows forbidden alert and preserves entered values.
  patchMode = 'forbidden'
  await submitButton.click()
  await page.getByRole('alert').filter({ hasText: 'Zabranjeno.' }).waitFor()
  await page.locator('[role="alert"]:focus').waitFor()
  assert.equal(await addressInput.inputValue(), 'Nova adresa 10, Split')
  assert.equal(await emailInput.inputValue(), 'novi@example.com')
  assert.equal(await phoneInput.inputValue(), '+385 21 999 0001')
  assert.equal(patchCount, 2)
})

test('Loading U-01, G-02 retry, 403 block, failed background refresh, offline submit and 500 error', async (t) => {
  // 1. U-01 loading and G-02 error with retry.
  let getStatus = 500
  let patchStatus = 500
  let getCount = 0
  let releaseFirstGet
  const firstGetGate = new Promise((resolve) => {
    releaseFirstGet = resolve
  })

  const page = await setup(t, {
    ...owner,
    [profileApi]: async (send, _, route) => {
      if (route.request().method() === 'GET') {
        getCount += 1
        if (getCount === 1) {
          await firstGetGate
        }
        if (getStatus !== 200) {
          return send({ code: 'error', detail: 'Pogreška' }, getStatus)
        }
        return send(initialProfile)
      }
      return send({ code: 'error', detail: 'Pogreška' }, patchStatus)
    },
  })

  await page.goto(path)
  await page.getByRole('status').filter({ hasText: 'Učitavanje podataka…' }).waitFor()
  assert.equal(await page.getByLabel('Adresa').count(), 0)
  releaseFirstGet()

  // React Query retries up to 3 times on 500; let it settle onto LoadError.
  const retryButton = page.getByRole('button', { name: 'Pokušaj ponovno' })
  await retryButton.waitFor({ timeout: 15000 })

  // Switch GET to 200 and retry.
  getStatus = 200
  await retryButton.click()
  const addressInput = page.getByLabel('Adresa')
  await addressInput.waitFor()
  assert.equal(await addressInput.inputValue(), initialProfile.address)

  // Failed background refresh keeps unsaved input and offers retry.
  await addressInput.fill('Nespremljena adresa')
  getStatus = 500
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  const refreshRetry = page.getByRole('button', { name: 'Pokušaj ponovno' })
  await refreshRetry.waitFor({ timeout: 15000 })
  assert.equal(await addressInput.inputValue(), 'Nespremljena adresa')
  getStatus = 200
  await refreshRetry.click()
  await refreshRetry.waitFor({ state: 'hidden' })
  assert.equal(await addressInput.inputValue(), 'Nespremljena adresa')

  // Offline submit shows a single offline error alert (no duplicate PausedLoad) and keeps input.
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.getByRole('button', { name: 'Spremi promjene' }).click()
  await page
    .getByRole('alert')
    .filter({ hasText: 'Mrežna veza je prekinuta. Promjene nisu poslane.' })
    .waitFor()
  assert.equal(await page.getByText('Nema internetske veze.').count(), 0)
  assert.equal(await addressInput.inputValue(), 'Nespremljena adresa')
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))

  // 500 on PATCH shows uncertain outcome message, focuses alert and keeps input.
  patchStatus = 500
  await page.getByRole('button', { name: 'Spremi promjene' }).click()
  const uncertainAlert = page
    .getByRole('alert')
    .filter({ hasText: 'Ne možemo potvrditi jesu li promjene spremljene.' })
  await uncertainAlert.waitFor()
  await page.locator('[role="alert"]:focus').waitFor()
  assert.equal(await addressInput.inputValue(), 'Nespremljena adresa')

  // 2. 403 on GET hides form and company data.
  const forbiddenPage = await setup(t, {
    ...owner,
    [profileApi]: (send) => send({ code: 'permission_denied', detail: 'Zabranjeno.' }, 403),
  })
  await forbiddenPage.goto(path)
  await forbiddenPage
    .getByRole('alert')
    .filter({ hasText: 'Nemate pristup podacima tvrtke.' })
    .waitFor()
  assert.equal(await forbiddenPage.getByLabel('Adresa').count(), 0)
  assert.equal(await forbiddenPage.getByText(initialProfile.oib).count(), 0)
})

test('Keyboard Enter submission and responsive layout with long values', async (t) => {
  const longProfile = {
    id: 58,
    name: 'VrloDugiNazivCharterTvrtkeBezRazmaka'.repeat(4),
    oib: '69435151530',
    address: 'UlicaVrloDugogNazivaBezRazmaka1234567890'.repeat(4),
    email: 'vrlo.duga.adresa.tvrtke@primjer-charter-tvrtka.example.com',
    phone: '+385 21 555 010 999 888',
  }
  const sent = []
  const page = await setup(t, {
    ...owner,
    [profileApi]: (send, _, route) => {
      if (route.request().method() === 'GET') return send(longProfile)
      const body = route.request().postDataJSON()
      sent.push(body)
      return send({ ...longProfile, ...body })
    },
  })

  await page.goto(path)
  const phoneInput = page.getByLabel('Telefon')
  await phoneInput.waitFor()
  await phoneInput.fill('+385 21 123 456')
  await phoneInput.press('Enter')
  await page.getByRole('status').filter({ hasText: 'Promjene su spremljene.' }).waitFor()
  assert.deepEqual(sent, [{ original: { phone: longProfile.phone }, phone: '+385 21 123 456' }])

  for (const width of [320, 375, 768, 992, 1280]) {
    await page.setViewportSize({ width, height: 720 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Horizontal overflow detected at width ${width}px`,
    )
  }
})

test('Leaving the form before PATCH finishes still invalidates public company data and updates profile cache', async (t) => {
  let profile = { ...initialProfile }
  let publicCompanyFetches = 0
  const patchStarted = Promise.withResolvers()
  const releasePatch = Promise.withResolvers()

  const page = await setup(t, {
    ...owner,
    [profileApi]: async (send, _, route) => {
      if (route.request().method() === 'GET') {
        return send(profile)
      }
      const body = route.request().postDataJSON()
      patchStarted.resolve()
      await releasePatch.promise
      profile = { ...profile, ...body }
      return send(profile)
    },
    '/api/companies/58/': (send) => {
      publicCompanyFetches += 1
      return send({
        id: profile.id,
        name: profile.name,
        address: profile.address,
        email: profile.email,
        phone: profile.phone,
      })
    },
    '/api/vessels/': (send) => send({ count: 0, next: null, previous: null, results: [] }),
  })

  await page.goto('/tvrtke/58')
  await page.getByText(initialProfile.address).waitFor()

  await page.getByRole('link', { name: 'Panel tvrtke' }).click()
  await page.getByRole('link', { name: 'Podaci o tvrtki' }).click()
  await page.waitForURL(path)
  await page.getByLabel('Adresa').fill('Riva 5, 21000 Split')
  await page.getByRole('button', { name: 'Spremi promjene' }).click()
  await patchStarted.promise

  // With staleTime: 0 the cached address can render before the public page finishes its refetch.
  const refetch = page.waitForResponse('**/api/companies/58/')
  await page.evaluate(() => {
    window.history.go(-2)
  })
  await page.waitForURL('/tvrtke/58')
  await (await refetch).finished()
  await page.getByText(initialProfile.address).waitFor()
  const fetchesBeforeRelease = publicCompanyFetches

  releasePatch.resolve()

  await page.getByText('Riva 5, 21000 Split').waitFor()
  assert.ok(publicCompanyFetches > fetchesBeforeRelease)

  await page.getByRole('link', { name: 'Panel tvrtke' }).click()
  await page.getByRole('link', { name: 'Podaci o tvrtki' }).click()
  await page.waitForURL(path)
  await page.getByLabel('Adresa').waitFor()
  assert.equal(await page.getByLabel('Adresa').inputValue(), 'Riva 5, 21000 Split')
})

test('Delayed PATCH response from previous user does not overwrite new user company profile cache', async (t) => {
  let profile58 = { ...initialProfile }
  const profile99 = {
    id: 99,
    name: 'Druga Charter',
    oib: '11111111119',
    address: 'Druga obala 99, 51000 Rijeka',
    email: 'druga@example.com',
    phone: '+385 51 999 111',
  }
  let currentUser = {
    id: 42,
    first_name: 'Ana',
    last_name: 'Anić',
    email: 'ana@example.com',
    role: 'VLASNIK',
  }
  let authChecksForNewUser = 0
  let publicCompanyFetches = 0
  const patchStarted = Promise.withResolvers()
  const releasePatch = Promise.withResolvers()
  const newUserChecked = Promise.withResolvers()
  const releaseRefresh = Promise.withResolvers()
  let holdRefresh = false

  const page = await setup(t, {
    '/api/auth/me/': (send) => {
      if (currentUser.id === 99) {
        authChecksForNewUser += 1
        newUserChecked.resolve()
      }
      return send(currentUser)
    },
    [profileApi]: async (send, _, route) => {
      if (route.request().method() === 'GET') {
        if (holdRefresh) await releaseRefresh.promise
        return send(currentUser.id === 99 ? profile99 : profile58)
      }
      const body = route.request().postDataJSON()
      patchStarted.resolve()
      await releasePatch.promise
      profile58 = { ...profile58, ...body }
      return send(profile58)
    },
    '/api/companies/58/': (send) => {
      publicCompanyFetches += 1
      return send({
        id: profile58.id,
        name: profile58.name,
        address: profile58.address,
        email: profile58.email,
        phone: profile58.phone,
      })
    },
    '/api/vessels/': (send) => send({ count: 0, next: null, previous: null, results: [] }),
  })

  await page.goto('/tvrtke/58')
  await page.getByText(initialProfile.address).waitFor()

  await page.getByRole('link', { name: 'Panel tvrtke' }).click()
  await page.getByRole('link', { name: 'Podaci o tvrtki' }).click()
  await page.waitForURL(path)
  await page.getByLabel('Adresa').fill('Riva 5, 21000 Split')
  await page.getByRole('button', { name: 'Spremi promjene' }).click()
  await patchStarted.promise

  // Navigate away and switch session in another tab to owner #99 (company #99).
  await page.evaluate(() => {
    window.history.go(-2)
  })
  await page.waitForURL('/tvrtke/58')
  currentUser = {
    id: 99,
    first_name: 'Drugi',
    last_name: 'Vlasnik',
    email: 'drugi@example.com',
    role: 'VLASNIK',
  }
  const authRefetch = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/auth/me/' && response.status() === 200,
  )
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await newUserChecked.promise
  const authBody = await (await authRefetch).json()
  assert.equal(authBody.id, 99)
  assert.ok(authChecksForNewUser >= 1)

  async function checkNewProfile() {
    assert.equal(await page.getByLabel('Naziv tvrtke').inputValue(), profile99.name)
    assert.equal(await page.getByLabel('Adresa').inputValue(), profile99.address)
  }

  // Open company profile for user #99 and verify company #99 is displayed.
  await page.getByRole('link', { name: 'Panel tvrtke' }).click()
  await page.getByRole('link', { name: 'Podaci o tvrtki' }).click()
  await page.waitForURL(path)
  await page.getByLabel('Naziv tvrtke').waitFor()
  await checkNewProfile()

  // Release user #42's delayed PATCH response; company #99 stays intact in the cache and UI.
  const fetchesBeforeRelease = publicCompanyFetches
  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === profileApi && response.request().method() === 'PATCH',
  )
  releasePatch.resolve()
  const savedProfile = await (await saved).json()
  assert.equal(savedProfile.address, 'Riva 5, 21000 Split')
  // Let the page process the response and paint before checking the mounted form.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  await checkNewProfile()

  // Public company #58 page still reflects the saved update because catalogKeys.all was invalidated.
  await page.evaluate(() => {
    window.history.go(-2)
  })
  await page.waitForURL('/tvrtke/58')
  await page.getByText('Riva 5, 21000 Split').waitFor()
  assert.ok(publicCompanyFetches > fetchesBeforeRelease)

  // A fresh GET must not mask a stale PATCH overwriting the new user's cached profile.
  holdRefresh = true
  try {
    await page.getByRole('link', { name: 'Panel tvrtke' }).click()
    await page.getByRole('link', { name: 'Podaci o tvrtki' }).click()
    await page.waitForURL(path)
    await checkNewProfile()
  } finally {
    releaseRefresh.resolve()
  }
})

test('Conflicting phone changes need a new decision and the request carries the displayed owner and company', async (t) => {
  const writes = []
  const page = await setup(t, {
    '/api/auth/me/': (send) =>
      send({
        id: 42,
        company_id: 58,
        role: 'VLASNIK',
        first_name: 'Ana',
        last_name: 'Anić',
        email: 'ana@example.com',
      }),
    [profileApi]: (send, _, route) => {
      if (route.request().method() === 'GET') return send(initialProfile)
      writes.push([route.request().headers()['x-chartit-context'], route.request().postDataJSON()])
      if (writes.length === 1)
        return send(
          { code: 'company_changed', detail: 'Sukob', current: { phone: '0123456' }, errors: null },
          409,
        )
      return send({ ...initialProfile, phone: '0987654' })
    },
  })
  await page.goto(path)
  const input = page.getByLabel('Telefon')
  const submit = page.getByRole('button', { name: 'Spremi promjene' })
  await input.fill('nije broj')
  await submit.click()
  await page.getByText(/Unesite telefonski broj/).waitFor()
  await input.fill('0987654')
  await submit.click()
  const conflictAlert = page.getByRole('alert').filter({ hasText: /Spremljeno: 0123456/ })
  await conflictAlert.waitFor()
  await conflictAlert.and(page.locator(':focus')).waitFor()
  assert.equal(await submit.isDisabled(), true)
  await page.getByRole('button', { name: 'Zadrži moj unos za spremanje' }).click()
  await submit.click()
  await page.getByText('Promjene su spremljene.').waitFor()
  assert.deepEqual(writes, [
    ['42:VLASNIK:58', { phone: '0987654', original: { phone: initialProfile.phone } }],
    ['42:VLASNIK:58', { phone: '0987654', original: { phone: '0123456' } }],
  ])
})
