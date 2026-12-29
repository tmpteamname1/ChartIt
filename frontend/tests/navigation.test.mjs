import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup, vessel, day, service } from './vesselBrowser.mjs'

// Only this test process builds the local test login into the app.
process.env.VITE_ENABLE_TEST_LOGIN = 'true'

const account = (role, extra = {}) => ({
  id: 1,
  first_name: 'Marija',
  last_name: 'Kovačević-Horvat',
  email: 'marija@example.com',
  role,
  ...extra,
})
const session = (role, extra = {}) => ({
  '/api/auth/me/': (send) => send(account(role, extra)),
})
const menu = (page) => page.getByRole('button', { name: 'Izbornik', exact: true })
const link = (page, name) => page.getByRole('link', { name, exact: true })
const staff = ['Zahtjevi', 'Raspored', 'Rezervacije']
const owner = [...staff, 'Flota', 'Dodatne usluge', 'Djelatnici', 'Podaci o tvrtki', 'Statistika']
const admin = ['Tvrtke', 'Korisnici', 'Kategorije', 'Luke']

test('opening a new company screen offline waits for connectivity before importing it', async (t) => {
  const page = await setup(t, {
    ...session('VLASNIK'),
    '/api/company/vessels/': (send) => send({ count: 0, results: [], next: null, previous: null }),
  })
  await page.goto('/tvrtka/raspored')
  await link(page, 'Flota').waitFor()
  const scripts = []
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(request.url())
  })
  await page.context().setOffline(true)
  await link(page, 'Flota').click()
  await page.getByText(/Nema internetske veze/).waitFor()
  assert.deepEqual(scripts, [])
  await link(page, 'Zahtjevi').waitFor()
  await page.context().setOffline(false)
  await page.getByText('Još nemate plovila').waitFor()
  assert.ok(scripts.length > 0)
})

test('leaving an offline company route cancels background chunk loading on reconnect', async (t) => {
  const page = await setup(t, {
    ...session('VLASNIK'),
    '/api/company/vessels/': (send) => send({ count: 0, results: [], next: null, previous: null }),
  })
  await page.goto('/tvrtka/raspored')
  await link(page, 'Flota').waitFor()
  const scripts = []
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(request.url())
  })
  await page.context().setOffline(true)
  await link(page, 'Flota').click()
  await page.getByText(/Nema internetske veze/).waitFor()
  await link(page, 'Raspored').click()
  await page.getByRole('heading', { name: 'Raspored preuzimanja i povrata' }).waitFor()
  await page.context().setOffline(false)
  await page.waitForFunction(() => navigator.onLine)
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 150)))
  assert.deepEqual(scripts, [])
  await link(page, 'Flota').click()
  await page.getByText('Još nemate plovila').waitFor()
  assert.ok(scripts.length > 0)
})

test('a failed company chunk load recovers inside the layout by retry or revisiting', async (t) => {
  const page = await setup(t, {
    ...session('VLASNIK'),
    '/api/company/vessels/': (send) => send({ count: 0, results: [], next: null, previous: null }),
  })
  let failChunk = true
  const download = Promise.withResolvers()
  await page.route('**/assets/*FleetRoute*.js', async (route) => {
    if (failChunk) return route.abort('failed')
    await download.promise
    return route.fallback()
  })
  await page.goto('/tvrtka/raspored')
  await link(page, 'Flota').waitFor()
  await link(page, 'Flota').click()
  await page.getByRole('button', { name: 'Pokušaj ponovno' }).waitFor()
  await link(page, 'Raspored').waitFor()

  // Revisiting after navigating away should also retry instead of caching the failure.
  await page.goBack()
  await page.getByRole('heading', { name: 'Raspored preuzimanja i povrata' }).waitFor()
  await link(page, 'Flota').click()
  const retry = page.getByRole('button', { name: 'Pokušaj ponovno' })
  await retry.waitFor()

  failChunk = false
  await retry.press('Enter')
  await page.getByText('Učitavanje podataka…').waitFor()
  const main = page.getByRole('main')
  assert.ok(await main.evaluate((element) => element === document.activeElement))
  download.resolve()
  await page.getByText('Još nemate plovila').waitFor()
  assert.ok(await main.evaluate((element) => element === document.activeElement))
})

test('account menu hides decorative avatar initials from its accessible name', async (t) => {
  const page = await setup(t, session('VLASNIK'))
  await page.setViewportSize({ width: 375, height: 600 })
  await page.goto('/')
  const account = page.getByRole('button', { name: /Izbornik računa/ })
  await account.waitFor()
  assert.equal(await account.evaluate((el) => el.textContent.includes('MK')), true)
  const mobileSnapshot = await account.ariaSnapshot()
  assert.doesNotMatch(mobileSnapshot, /\bMK\b/)
  assert.match(mobileSnapshot, /button "Izbornik računa"/)

  await page.setViewportSize({ width: 1280, height: 600 })
  const desktopSnapshot = await account.ariaSnapshot()
  assert.doesNotMatch(desktopSnapshot, /\bMK\b/)
  assert.match(desktopSnapshot, /Izbornik računa Marija Kovačević-Horvat/)
})

for (const [role, path, header, side] of [
  [null, '/prijava', [], []],
  ['KORISNIK', '/', ['Moje rezervacije'], []],
  ['DJELATNIK', '/tvrtka', ['Panel tvrtke'], staff],
  ['VLASNIK', '/tvrtka', ['Panel tvrtke'], owner],
  ['ADMINISTRATOR', '/administracija', ['Administracija'], admin],
]) {
  test(`navigation for ${role ?? 'visitor'} across the mobile breakpoint`, async (t) => {
    const page = await setup(t, role ? session(role) : {})
    await page.setViewportSize({ width: 767, height: 600 })
    await page.goto(path)
    if (!role) {
      // Guest on /prijava has no active Prijava link (#165) and no redundant mobile burger (#032).
      await page.getByRole('heading', { name: 'Prijava' }).waitFor()
      assert.equal(await link(page, 'Prijava').count(), 0)
      assert.equal(await menu(page).count(), 0)
      await page.setViewportSize({ width: 768, height: 600 })
      await link(page, 'Pretraga').waitFor()
      assert.equal(await link(page, 'Prijava').count(), 0)
      return
    }
    await page.getByRole('button', { name: 'Izbornik računa' }).waitFor()
    if (side.length)
      await page.waitForURL(path + (role === 'ADMINISTRATOR' ? '/tvrtke' : '/zahtjevi'))
    const nav = page
      .getByRole('navigation', { name: /^(Glavna|Bočna) navigacija$/ })
      .getByRole('link')
    assert.equal(await nav.count(), 0)
    await menu(page).click()
    await link(page, 'Pretraga').waitFor()
    // Active panel name is rendered as a static group label on mobile, not a duplicate link (#033).
    assert.deepEqual(
      await nav.allInnerTexts(),
      side.length ? ['Pretraga', ...side] : ['Pretraga', ...header],
    )
    await page.setViewportSize({ width: 768, height: 600 })
    await page
      .locator('#app-navigation')
      .getByRole('link', { name: 'Pretraga' })
      .waitFor({ state: 'detached' })
    await menu(page).waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: /Izbornik računa.*Marija Kovačević-Horvat/ }).waitFor()
    await link(page, 'Pretraga').waitFor()
    assert.deepEqual(await nav.allInnerTexts(), ['Pretraga', ...header, ...side])
    await page.setViewportSize({ width: 375, height: 600 })
    await menu(page).waitFor()
    await link(page, 'Pretraga').waitFor({ state: 'hidden' })
    assert.equal(await menu(page).getAttribute('aria-expanded'), 'false')
  })
}

test('the owner can reach the last item on a short screen and dismiss the menu by keyboard', async (t) => {
  const page = await setup(t, session('VLASNIK'))
  await page.setViewportSize({ width: 320, height: 480 })
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('heading', { name: 'Zahtjevi za rezervaciju' }).waitFor()
  await menu(page).press('Enter')
  const last = link(page, 'Statistika')
  await last.waitFor()
  await last.focus()
  await page.waitForFunction(
    () => document.activeElement.getBoundingClientRect().bottom <= innerHeight,
  )
  assert(
    await last.evaluate(
      (el) => el === document.activeElement && getComputedStyle(el).outlineStyle !== 'none',
    ),
  )
  await page.keyboard.press('Escape')
  assert.equal(await menu(page).getAttribute('aria-expanded'), 'false')
  assert(await menu(page).evaluate((el) => document.activeElement === el))
  await menu(page).press('Space')
  await last.click()
  await page.waitForURL('/tvrtka/statistika')
  assert.equal(await menu(page).getAttribute('aria-expanded'), 'false')
  await page.getByRole('heading', { name: 'Statistika' }).waitFor()
  assert.equal(await page.locator('head title').count(), 1)
  assert.equal(await page.title(), 'Statistika – ChartIt')
  await menu(page).click()
  assert.equal(await last.getAttribute('aria-current'), 'page')
})

test('login fits 320 px and restores the requested address after signing in', async (t) => {
  let signedIn = false
  const user = { username: 'marija', name: 'Marija Kovačević', role: 'VLASNIK' }
  const page = await setup(t, {
    '/api/auth/me/': (send) => (signedIn ? send(account(user.role)) : send({}, 401)),
    '/api/auth/test-login/': (send, params, route) => {
      if (route.request().method() === 'GET') return send([user])
      signedIn = true
      return send(user)
    },
  })
  await page.setViewportSize({ width: 320, height: 480 })
  const path = '/tvrtka/raspored?dan=2027-06-05'
  await page.goto(path)
  await page.waitForURL('/prijava')
  const select = page.getByPlaceholder('Testni korisnik')
  await select.waitFor()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  // Prijava button is hidden while already on /prijava (#165).
  assert.equal(await link(page, 'Prijava').count(), 0)
  await page.getByText('Nakon prijave vratit ćete se na panel tvrtke.').waitFor()
  await select.click()
  await page.getByRole('option', { name: /Marija/ }).click()
  await page.waitForURL(path)
  await page.getByRole('heading', { name: 'Raspored preuzimanja i povrata' }).waitFor()
  assert.equal(await page.title(), 'Raspored preuzimanja i povrata – ChartIt')
})

test('forbidden routes, unknown addresses and logout show the correct page', async (t) => {
  let logouts = 0
  const page = await setup(t, {
    ...session('DJELATNIK'),
    '/api/auth/logout/': (send) => {
      logouts++
      return send({})
    },
  })
  await page.goto('/tvrtka/flota')
  await page.getByText('Nemate pristup', { exact: true }).waitFor()
  assert.equal(await page.title(), 'Nemate pristup – ChartIt')
  assert.equal(await link(page, 'Flota').count(), 0)
  await page.goto('/tvrtka/nepoznato')
  await page.getByText('Stranica ne postoji', { exact: true }).waitFor()
  assert.equal(await page.title(), 'Stranica ne postoji – ChartIt')
  await page.getByRole('button', { name: 'Izbornik računa' }).click()
  await page.getByRole('button', { name: 'Odjava' }).click()
  await page.waitForURL('/')
  await page.getByRole('heading', { name: 'Pronađite plovilo' }).waitFor()
  await link(page, 'Prijava').waitFor()
  assert.equal(logouts, 1)
  assert.equal(await link(page, 'Panel tvrtke').count(), 0)
  assert.equal(await page.title(), 'Pretraga plovila – ChartIt')
})

test('public detail titles share the completed requests with the detail pages', async (t) => {
  const page = await setup(t, {
    '/api/vessels/5/': (send) => send({ ...vessel(5), name: 'Bonaca' }),
    '/api/companies/5/': (send) => send({ ...vessel(5).company, name: 'Jadran', address: 'Split' }),
  })
  // StrictMode can cancel the first request while remounting the page in development.
  const completed = []
  page.on('requestfinished', (request) => {
    const path = new URL(request.url()).pathname
    if (path === '/api/vessels/5/' || path === '/api/companies/5/') completed.push(path)
  })
  await page.goto('/plovila/5')
  await page.waitForFunction(() => document.title === 'Bonaca – ChartIt')
  await page.goto('/tvrtke/5')
  await page.waitForFunction(() => document.title === 'Jadran – ChartIt')
  assert.deepEqual(completed, ['/api/vessels/5/', '/api/companies/5/'])
})

test('admin navigation keeps the section active for a new company and updates on Back', async (t) => {
  const page = await setup(t, session('ADMINISTRATOR'))
  await page.goto('/administracija/tvrtke/nova')
  const companies = link(page, 'Tvrtke')
  await page.getByRole('heading', { name: 'Nova tvrtka' }).waitFor()
  assert.equal(await companies.getAttribute('aria-current'), 'location')
  assert.equal(await page.title(), 'Nova tvrtka – ChartIt')
  for (const [section, title] of [
    ['Korisnici', 'Korisnici'],
    ['Kategorije', 'Kategorije plovila'],
    ['Luke', 'Luke'],
  ]) {
    const target = link(page, section)
    await target.press('Enter')
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    assert.equal(await page.title(), title + ' – ChartIt')
    assert.equal(await target.getAttribute('aria-current'), 'page')
    assert.equal(await companies.getAttribute('aria-current'), null)
    await page.goBack()
    await page.getByRole('heading', { name: 'Nova tvrtka' }).waitFor()
    assert.equal(await page.title(), 'Nova tvrtka – ChartIt')
  }
})

test('a session expiring on a private page removes the previous account and closes navigation', async (t) => {
  const gate = Promise.withResolvers()
  const page = await setup(t, {
    ...session('KORISNIK'),
    '/api/my-reservations/': async (send) => {
      await gate.promise
      return send({}, 401)
    },
  })
  await page.setViewportSize({ width: 375, height: 640 })
  await page.goto('/moje-rezervacije')
  try {
    await page.getByRole('status').waitFor()
    await menu(page).click()
    await link(page, 'Moje rezervacije').waitFor()
  } finally {
    gate.resolve()
  }
  await page.getByRole('heading', { name: 'Prijava' }).waitFor()
  // Guests on /prijava do not have a redundant mobile menu button (#032).
  assert.equal(await menu(page).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Izbornik računa' }).count(), 0)
  assert.equal(await page.title(), 'Prijava – ChartIt')
  await page.getByRole('status').filter({ hasText: 'Prijava je istekla' }).waitFor()
})

test('a failed logout warns that the server session may still exist', async (t) => {
  const page = await setup(t, {
    ...session('VLASNIK'),
    '/api/auth/logout/': (send) => send({}, 503),
  })
  await page.goto('/tvrtka/raspored')
  await page.getByRole('button', { name: 'Izbornik računa' }).click()
  await page.getByRole('button', { name: 'Odjava' }).click()
  await page.getByRole('alert').filter({ hasText: 'Odjava nije potvrđena' }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/')
  await link(page, 'Prijava').waitFor()
  await page.reload()
  await page.getByRole('button', { name: 'Izbornik računa' }).waitFor()
  assert.equal(await page.getByText('Odjava nije potvrđena').count(), 0)
})

for (const width of [375, 1280]) {
  test(`a failed logout brings the warning into view above a scrolled catalogue at ${width}px`, async (t) => {
    const results = Array.from({ length: 14 }, (_, i) => vessel(i + 1))
    const page = await setup(t, {
      ...session('KORISNIK'),
      '/api/vessels/': (send) =>
        send({ results, count: results.length, next: null, previous: null }),
      '/api/auth/logout/': (send) => send({}, 503),
    })
    await page.setViewportSize({ width, height: 640 })
    await page.goto('/')
    await link(page, 'Plovilo 14').waitFor()
    await page.evaluate(() => window.scrollTo(0, 1600))
    await page.getByRole('button', { name: 'Izbornik računa' }).click()
    assert.ok(await page.evaluate(() => scrollY >= 1500))
    await page.getByRole('button', { name: 'Odjava' }).click()
    const warning = page.getByRole('alert').filter({ hasText: 'Odjava nije potvrđena' })
    await warning.waitFor()
    const bounds = await warning.evaluate((el) => ({
      top: el.getBoundingClientRect().top,
      bottom: el.getBoundingClientRect().bottom,
      header: document.querySelector('header').getBoundingClientRect().bottom,
      height: innerHeight,
      focused: document.activeElement === el,
    }))
    assert.ok(bounds.top >= bounds.header && bounds.bottom <= bounds.height, JSON.stringify(bounds))
    assert.ok(bounds.focused)
  })
}

test('a failed test login allows another attempt with the same account', async (t) => {
  let attempts = 0
  const user = { username: 'ana', name: 'Ana Test', role: 'KORISNIK' }
  const page = await setup(t, {
    '/api/auth/me/': (send) => (attempts === 2 ? send(account(user.role)) : send({}, 401)),
    '/api/auth/test-login/': (send, params, route) => {
      if (route.request().method() === 'GET') return send([user])
      return ++attempts === 1 ? send({}, 503) : send(user)
    },
  })
  await page.goto('/prijava')
  for (let i = 0; i < 2; i++) {
    await page.getByPlaceholder('Testni korisnik').click()
    await page.getByRole('option', { name: /Ana Test/ }).click()
    if (i === 0) await page.getByText('Prijava nije uspjela. Pokušajte ponovno.').waitFor()
  }
  await page.getByRole('button', { name: 'Izbornik računa' }).waitFor()
  assert.equal(attempts, 2)
})

test('opening the account menu closes the mobile menu so Escape dismisses only the account menu', async (t) => {
  const page = await setup(t, session('VLASNIK'))
  await page.setViewportSize({ width: 375, height: 640 })
  await page.goto('/tvrtka/zahtjevi')
  await page.getByRole('heading', { name: 'Zahtjevi za rezervaciju' }).waitFor()
  await menu(page).click()
  await link(page, 'Pretraga').waitFor()
  const accountButton = page.getByRole('button', { name: 'Izbornik računa' })
  await accountButton.click()
  const logoutItem = page.getByRole('button', { name: 'Odjava' })
  await logoutItem.waitFor()
  assert.equal(await menu(page).getAttribute('aria-expanded'), 'false')
  await page.keyboard.press('Escape')
  await logoutItem.waitFor({ state: 'hidden' })
  assert.equal(await menu(page).getAttribute('aria-expanded'), 'false')
  assert(await accountButton.evaluate((el) => document.activeElement === el))
})

test('Escape closes the mobile menu after focus drops to body on an empty navbar click', async (t) => {
  const page = await setup(t, session('KORISNIK'))
  await page.setViewportSize({ width: 375, height: 640 })
  await page.goto('/')
  await page.getByRole('heading', { name: 'Pronađite plovilo' }).waitFor()
  await menu(page).click()
  await link(page, 'Pretraga').waitFor()
  const box = await page.locator('#app-navigation').boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 20)
  assert.equal(await page.locator('main').evaluate((el) => el.inert), true)
  assert(await page.evaluate(() => document.activeElement === document.body))
  await page.evaluate(() =>
    document.addEventListener('keydown', (event) => event.preventDefault(), { once: true }),
  )
  await page.keyboard.press('Escape')
  assert.equal(await menu(page).getAttribute('aria-expanded'), 'true')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('main').evaluate((el) => el.inert), false)
  assert.equal(await menu(page).getAttribute('aria-expanded'), 'false')
  assert(await menu(page).evaluate((el) => document.activeElement === el))
})

for (const path of ['/tvrtka/flota/', '/TVRTKA/FLOTA']) {
  test(`navigation matches the router at ${path}`, async (t) => {
    const page = await setup(t, {
      ...session('VLASNIK'),
      '/api/company/vessels/': (send) =>
        send({ results: [], count: 0, next: null, previous: null }),
    })
    await page.goto(path)
    await page.getByRole('heading', { name: 'Flota', exact: true }).waitFor()
    assert.equal(await link(page, 'Flota').getAttribute('aria-current'), 'page')
    assert.equal(await link(page, 'Panel tvrtke').getAttribute('aria-current'), 'location')
    assert.equal(await link(page, 'Pretraga').getAttribute('aria-current'), null)
  })
}

test('keyboard users can skip the header and sidebar', async (t) => {
  const page = await setup(t, {
    ...session('VLASNIK'),
    '/api/company/services/': (send) => send({ count: 0, results: [], next: null, previous: null }),
  })
  await page.goto('/tvrtka/usluge')
  await page.getByText('Još nemate dodatnih usluga').waitFor()
  await page.keyboard.press('Tab')
  await page
    .getByRole('button', { name: 'Preskoči na sadržaj' })
    .and(page.locator(':focus'))
    .waitFor()
  await page.keyboard.press('Enter')
  await page.locator('main:focus').waitFor()
  await page.keyboard.press('Tab')
  await page.getByRole('button', { name: 'Dodaj uslugu' }).and(page.locator(':focus')).waitFor()
  await page.keyboard.press('Enter')
  await page.getByRole('dialog', { name: 'Dodaj uslugu' }).waitFor()
})

test('PR 4: guest on home has no mobile burger (#032), and owner sees company context (#168)', async (t) => {
  const guest = await setup(t)
  await guest.setViewportSize({ width: 375, height: 640 })
  await guest.goto('/')
  await guest.getByRole('heading', { name: 'Pronađite plovilo' }).waitFor()
  assert.equal(await menu(guest).count(), 0)

  const ownerPage = await setup(
    t,
    session('VLASNIK', { company_id: 7, company_name: 'Jadran Charter' }),
  )
  await ownerPage.setViewportSize({ width: 1280, height: 720 })
  await ownerPage.goto('/tvrtka/zahtjevi')
  await ownerPage.getByRole('heading', { name: 'Zahtjevi za rezervaciju' }).waitFor()
  await ownerPage.getByText('Jadran Charter').first().waitFor()
  await ownerPage.getByRole('button', { name: /Izbornik računa/ }).click()
  const logout = ownerPage.getByRole('button', { name: 'Odjava' })
  await logout.waitFor()
  assert.equal(await ownerPage.getByRole('menuitem').count(), 0)
  await ownerPage.keyboard.press('Tab')
  await logout.waitFor({ state: 'hidden' })
})

test('PR 4: test login shows company names (#167) and login preserves vessel return context (#166, #268)', async (t) => {
  const users = [
    { username: 'vlasnik1', name: 'Ivan', role: 'VLASNIK', company_name: 'Adria Charter' },
    { username: 'vlasnik2', name: 'Marko', role: 'VLASNIK', company_name: 'Bura Sailing' },
  ]
  const page = await setup(t, {
    '/api/auth/test-login/': (send) => send(users),
    '/api/vessels/5/': (send) => send({ ...vessel(5), name: 'Bonaca' }),
  })
  await page.goto('/plovila/5?start_date=2027-06-12&end_date=2027-06-15')
  await page.getByRole('button', { name: 'Prijavi se i nastavi' }).click()
  await page.waitForURL('/prijava')
  await page.getByText('Nakon prijave nastavit ćete zahtjev za plovilo Bonaca.').waitFor()
  await page.getByText(/Odabrani termin:.*12\..*15\..*2027\./).waitFor()
  assert.equal(
    await page.getByRole('link', { name: 'Natrag na Bonaca' }).getAttribute('href'),
    '/plovila/5?start_date=2027-06-12&end_date=2027-06-15&resume=1',
  )
  assert.equal(await page.getByText('Prijava je istekla').count(), 0)
  await page.getByText('Odabir računa odmah prijavljuje korisnika.').waitFor()
  await page.getByPlaceholder('Testni korisnik').click()
  await page.getByRole('option', { name: 'Vlasnik · Adria Charter (Ivan)' }).waitFor()
  await page.getByRole('option', { name: 'Vlasnik · Bura Sailing (Marko)' }).waitFor()
})

test('PR 4: deactivated account explains contact path and links to search (#169)', async (t) => {
  const page = await setup(t)
  await page.goto('/prijava?greska=racun_deaktiviran')
  await page.getByRole('alert').filter({ hasText: 'Vaš je račun deaktiviran.' }).waitFor()
  await page
    .getByRole('alert')
    .filter({ hasText: /charter tvrtki|Kontakt podrške/ })
    .waitFor()
  assert.equal(await page.getByRole('link', { name: 'Pretraži plovila' }).getAttribute('href'), '/')
})

test('header login resumes edited dates and services without changing the original results', async (t) => {
  let signedIn = false
  const user = { username: 'marija', name: 'Marija', role: 'KORISNIK' }
  const page = await setup(t, {
    '/api/auth/me/': (send) => (signedIn ? send(account(user.role)) : send({}, 401)),
    '/api/auth/test-login/': (send, params, route) => {
      if (route.request().method() === 'GET') return send([user])
      signedIn = true
      return send(user)
    },
  })
  const results = '/?start_date=2027-06-12&end_date=2027-06-13'
  await page.goto('/plovila/5' + results.slice(1) + '&from=search')
  await day(page, 14).click()
  await day(page, 15).click()
  await page.getByText(service.name, { exact: true }).click()
  await page.getByText(/185,00/).waitFor()
  await link(page, 'Prijava').click()
  await page.getByText(/Odabrani termin:.*14\..*15\..*2027\./).waitFor()
  await page.getByPlaceholder('Testni korisnik').click()
  await page.getByRole('option', { name: /Marija/ }).click()
  await page.getByRole('button', { name: 'Nastavi na zahtjev' }).waitFor()
  await page.getByText(/185,00/).waitFor()
  assert.ok(await page.getByRole('checkbox').isChecked())
  assert.match(
    await page.getByRole('button', { name: /Datum preuzimanja/ }).innerText(),
    /14\..*2027/,
  )
  assert.match(await page.getByRole('button', { name: /Datum povrata/ }).innerText(), /15\..*2027/)
  assert.equal(await link(page, 'Natrag na rezultate').getAttribute('href'), results)
  await link(page, 'Natrag na rezultate').click()
  await page.getByRole('link', { name: /Plovilo 5/ }).click()
  await page.getByText('Ukupno').waitFor()
  assert.equal(await page.getByRole('checkbox').isChecked(), false)
})

test('restoring a protected page from the browser cache rechecks its session', async (t) => {
  let loggedIn = true
  const p = await setup(t, {
    '/api/auth/me/': (send) => (loggedIn ? send(account('KORISNIK')) : send({}, 401)),
    '/api/my-reservations/': (send) => send({ count: 0, results: [], next: null, previous: null }),
  })
  await p.goto('/moje-rezervacije')
  await p.getByRole('button', { name: /Izbornik računa/ }).waitFor()
  loggedIn = false
  await p.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  )
  await p.waitForURL('/prijava')
  await p.getByRole('status').filter({ hasText: 'Prijava je istekla' }).waitFor()
})

test('PR 4: expired session notice clears before a later direct guest visit (#276)', async (t) => {
  let loggedIn = true
  const p = await setup(t, {
    '/api/auth/me/': (send) => (loggedIn ? send(account('KORISNIK')) : send({}, 401)),
    '/api/my-reservations/': (send) => send({ count: 0, results: [], next: null, previous: null }),
  })
  await p.goto('/moje-rezervacije')
  await p.getByRole('button', { name: /Izbornik računa/ }).waitFor()
  loggedIn = false
  await p.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  )
  await p.waitForURL('/prijava')
  await p.getByRole('status').filter({ hasText: 'Prijava je istekla' }).waitFor()
  await link(p, 'Pretraga').click()
  await p.waitForURL('/')
  await p.getByRole('heading', { name: 'Pronađite plovilo' }).waitFor()
  // Trigger a fresh SPA visit to a protected route as a guest.
  await p.evaluate(() => {
    window.history.pushState({}, '', '/moje-rezervacije')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await p.waitForURL('/prijava')
  await p.getByRole('heading', { name: 'Prijava' }).waitFor()
  assert.equal(await p.getByRole('status').filter({ hasText: 'Prijava je istekla' }).count(), 0)
})

test('PR 4: header login blocks navigation with alert when storage fails or exceeds quota (#268)', async (t) => {
  // Case 1: initial save succeeds, then subsequent writes throw QuotaExceededError.
  const page = await setup(t)
  await page.goto('/plovila/5?start_date=2027-06-12&end_date=2027-06-13&from=search')
  await page.getByText('Ukupno').waitFor()
  await page.evaluate(() => {
    const origSetItem = Storage.prototype.setItem
    window.__failQuota = true
    Storage.prototype.setItem = function (key, value) {
      if (window.__failQuota && key.startsWith('chartit:selection:')) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      }
      return origSetItem.call(this, key, value)
    }
  })
  await day(page, 14).click()
  await day(page, 15).click()
  await page.getByText(service.name, { exact: true }).click()
  await page.getByText(/185,00/).waitFor()
  await link(page, 'Prijava').click()
  const alert = page.getByRole('alert').filter({ hasText: 'Odabir nije moguće spremiti.' })
  await alert.waitFor()
  assert.equal(new URL(page.url()).pathname, '/plovila/5')
  assert.ok(await alert.evaluate((el) => document.activeElement === el))
  assert.equal(await page.evaluate(() => sessionStorage.getItem('chartit:selection:5')), null)

  // Case 2: storage completely blocked from the very beginning.
  const blocked = await setup(t)
  await blocked.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new Error('blocked')
    }
  })
  await blocked.goto('/plovila/5?start_date=2027-06-12&end_date=2027-06-13&from=search')
  await blocked.getByText('Ukupno').waitFor()
  await link(blocked, 'Prijava').click()
  await blocked.getByRole('alert').filter({ hasText: 'Odabir nije moguće spremiti.' }).waitFor()
  assert.equal(new URL(blocked.url()).pathname, '/plovila/5')
})

test('PR 4: login and login cancellation preserve originSearch through company profile (#134, #264, #268)', async (t) => {
  let signedIn = false
  const user = { username: 'marija', name: 'Marija', role: 'KORISNIK' }
  const page = await setup(t, {
    '/api/auth/me/': (send) => (signedIn ? send(account(user.role)) : send({}, 401)),
    '/api/auth/test-login/': (send, params, route) => {
      if (route.request().method() === 'GET') return send([user])
      signedIn = true
      return send(user)
    },
  })
  const search = '/?start_date=2027-06-12&end_date=2027-06-13&people=2'
  await page.goto(search)
  await page.getByRole('link', { name: 'Tvrtka 5', exact: true }).click()
  await page.getByRole('link', { name: 'Plovilo 5', exact: true }).click()
  await page.getByText('Ukupno').waitFor()
  await page.getByText(service.name, { exact: true }).click()
  await page.getByText(/185,00/).waitFor()

  // First cancel login from vessel page and confirm company -> results origin is preserved.
  await link(page, 'Prijava').click()
  await page.getByRole('link', { name: 'Natrag na Plovilo 5' }).click()
  await page.getByText(/185,00/).waitFor()
  await link(page, 'Natrag na tvrtku').click()
  assert.equal(await link(page, 'Natrag na rezultate').getAttribute('href'), search)

  // Now complete login from vessel page via header Prijava.
  await page.getByRole('link', { name: 'Plovilo 5', exact: true }).click()
  await page.getByText('Ukupno').waitFor()
  await link(page, 'Prijava').click()
  await page.getByPlaceholder('Testni korisnik').click()
  await page.getByRole('option', { name: /Marija/ }).click()
  await page.getByRole('button', { name: 'Nastavi na zahtjev' }).waitFor()
  await link(page, 'Natrag na tvrtku').click()
  await link(page, 'Natrag na rezultate').click()
  await page.waitForURL((url) => url.pathname + url.search === search)
})
