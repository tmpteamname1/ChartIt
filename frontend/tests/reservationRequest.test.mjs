import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  action as continueToRequest,
  button,
  dates,
  day,
  detail,
  service,
  setup,
  vessel,
} from './vesselBrowser.mjs'

// Exercise the real login redirect with the test account picker in this build only.
process.env.VITE_ENABLE_TEST_LOGIN = 'true'

const action = (page) => button(page, 'Pošalji zahtjev')
const path = detail + '/rezervacija'
const post = '/api/reservation-requests/'
const quote = '/api/reservation-quotes/'
const busy = '/api/vessels/5/busy-periods/'
const draft = { start_date: '2027-06-12', end_date: '2027-06-13', services: [1] }
const saved = { ...draft, id: 92, vessel: vessel(5), total_price: '197.50', status: 'REQUESTED' }
const people = (p) => p.getByRole('spinbutton', { name: /Broj putnika/ })
const cleaning = (p) => p.getByRole('checkbox', { name: /Završno čišćenje/ })
const total = (p, value) => p.getByText('Ukupno ' + value, { exact: false }).waitFor()

async function customer(t, overrides = {}) {
  return setup(t, {
    '/api/auth/me/': (send) =>
      send({
        id: 862,
        first_name: 'Eva',
        last_name: 'Test',
        email: 'eva@example.com',
        role: 'KORISNIK',
      }),
    ...overrides,
  })
}

async function restore(p, selection = draft) {
  await p.goto('/')
  await p.evaluate((data) => {
    sessionStorage.setItem('chartit:reservation:5', JSON.stringify(data))
    sessionStorage.setItem('chartit:reservation:6', 'other')
  }, selection)
  await p.goto(path)
  await people(p).waitFor()
}

for (const width of [320, 375, 1280]) {
  test('details hand off the selection once at ' + width + ' px', async (t) => {
    const p = await customer(t)
    await p.setViewportSize({ width, height: 730 })
    await p.goto(detail + dates)
    await cleaning(p).check()
    await p.getByText(/185,00/).waitFor()
    if (width === 375)
      await p.evaluate(() => {
        Storage.prototype.setItem = () => {
          throw new Error('blocked')
        }
      })
    await continueToRequest(p).click()
    await total(p, '185,00')
    assert(await cleaning(p).isChecked())
    assert.equal(await p.evaluate(() => sessionStorage.getItem('chartit:reservation:5')), null)
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width)
    if (width < 768) {
      assert.equal(await day(p, 12).count(), 0)
      await button(p, /Promijeni termin/).click()
    }
    const first = await day(p, 12).boundingBox()
    const second = await day(p, 13).boundingBox()
    assert.notEqual(first.x, second.x)
    assert.equal(first.y, second.y)
    assert(first.height >= 44 && first.width >= 44)
    if (width < 768) {
      await button(p, /Sakrij kalendar/).click()
      await total(p, '185,00')
      assert(await cleaning(p).isChecked())
    }
    await p.reload()
    await cleaning(p).waitFor()
    assert(!(await cleaning(p).isChecked()))
    assert(await action(p).isDisabled())
  })
}

test('mobile calendar folds after a full selection and can be reopened to change the return', async (t) => {
  const p = await customer(t)
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto(path)
  await day(p, 26).click()
  await day(p, 27).click()
  const toggle = button(p, /Promijeni termin/)
  await toggle.waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert(
    await toggle.evaluate(
      (el) => document.activeElement === el && el.getBoundingClientRect().top >= 60,
    ),
  )
  await toggle.click()
  await button(p, /Datum povrata/).click()
  await day(p, 28).click()
  await total(p, '150,00')
  assert.match(await toggle.innerText(), /28\./)
  assert.equal(await day(p, 27).count(), 0)
})

for (const width of [375, 1280]) {
  test(
    'service stays in place at the bottom during a quote update at ' + width + ' px',
    async (t) => {
      const refresh = Promise.withResolvers()
      const p = await customer(t, {
        [quote]: async (send, params) => {
          const selected = params.get('services')
          if (!selected) await refresh.promise
          return send({
            available: true,
            days: 1,
            daily_price: '150.00',
            services_total: selected ? '35.00' : '0.00',
            total: selected ? '185.00' : '150.00',
          })
        },
      })
      await p.setViewportSize({ width, height: 640 })
      await restore(p)
      await total(p, '185,00')
      await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const position = () => cleaning(p).evaluate((el) => el.getBoundingClientRect().top)
      const before = await position()
      await cleaning(p).uncheck()
      await p.getByText('Izračun iznosa…').waitFor()
      const during = await position()
      assert.equal(await p.getByText('Termin je dostupan.').count(), 0)
      await p.getByText('Provjera termina…').waitFor()
      assert(await action(p).isDisabled())
      refresh.resolve()
      await total(p, '150,00')
      assert.equal(during, before)
      assert.equal(await position(), before)
    },
  )
}

test('a service update can revoke availability for the same dates', async (t) => {
  const p = await customer(t, {
    [quote]: (send, params) =>
      send(
        params.get('services')
          ? { available: false }
          : {
              available: true,
              days: 1,
              daily_price: '150.00',
              services_total: '0.00',
              total: '150.00',
            },
      ),
  })
  await restore(p, { ...draft, services: [] })
  await total(p, '150,00')
  await cleaning(p).check()
  await p.getByText(/Termin nije dostupan/).waitFor()
  assert.equal(await p.getByText('Termin je dostupan.').count(), 0)
  assert(await action(p).isDisabled())
})

test('breakdown itemizes matching prices and uses the quote when the catalogue lags', async (t) => {
  const refresh = Promise.withResolvers()
  let delayRefresh = false
  const p = await customer(t, {
    '/api/vessels/5/services/': async (send) => {
      if (delayRefresh) await refresh.promise
      return send([service, { id: 42, name: 'Ručnici', price: '20.50' }])
    },
    [quote]: (send, params) => {
      const both = params.get('services') === '1,42'
      return send({
        available: true,
        days: 3,
        daily_price: '100.15',
        services_total: both ? '55.50' : '39.00',
        total: both ? '355.95' : '339.45',
      })
    },
  })
  await restore(p, { ...draft, end_date: '2027-06-15', services: [1, 42] })
  const lines = p.getByLabel('Stavke iznosa')
  await total(p, '355,95')
  assert.match(await lines.innerText(), /3 dana × 100,15/)
  assert.deepEqual(
    await lines
      .locator('dd')
      .allTextContents()
      .then((values) => values.map((value) => value.split(/\s/)[0])),
    ['300,45', '35,00', '20,50'],
  )
  delayRefresh = true
  const refreshing = p.waitForRequest('**/api/vessels/5/services/')
  await p.getByRole('checkbox', { name: /Ručnici/ }).uncheck()
  await refreshing
  await p.getByText('Izračun iznosa…').waitFor()
  assert.equal(await p.getByText('Termin je dostupan.').count(), 0)
  await p.getByText('Provjera termina…').waitFor()
  assert(await action(p).isDisabled())
  refresh.resolve()
  await total(p, '339,45')
  assert.match(await lines.innerText(), /39,00/)
  assert.equal(await p.getByText(/35,00/).count(), 0)
})

test('direct return from login restores only this vessel, sends once and displays the saved total', async (t) => {
  const calls = []
  const response = Promise.withResolvers()
  const p = await customer(t, {
    '/api/my-reservations/': (send) =>
      send({ count: 1, results: [saved], next: null, previous: null }),
    [post]: async (send, _, route) => {
      calls.push(route.request().postDataJSON())
      await response.promise
      return send(saved, 201)
    },
  })
  await restore(p)
  await total(p, '185,00')
  assert.deepEqual(
    await p.evaluate(() => [5, 6].map((id) => sessionStorage.getItem('chartit:reservation:' + id))),
    [null, 'other'],
  )
  for (const invalid of ['', '0', '1.5', '5']) {
    await people(p).fill(invalid)
    assert(await action(p).isDisabled())
  }
  await people(p).fill('4')
  await action(p).evaluate((b) => {
    b.click()
    b.click()
  })
  await button(p, /Slanje zahtjeva/).waitFor()
  assert(await people(p).isDisabled())
  assert(await cleaning(p).isDisabled())
  response.resolve()
  await p.getByRole('heading', { name: 'Zahtjev poslan' }).waitFor()
  await total(p, '197,50')
  await p.getByText('Status: Zahtjev').waitFor()
  assert.deepEqual(calls, [{ ...draft, vessel: 5, number_of_people: 4, expected_total: '185.00' }])
  await p.getByRole('main').getByRole('link', { name: 'Moje rezervacije' }).click()
  assert.equal(new URL(p.url()).pathname, '/moje-rezervacije')
  await p.getByRole('row', { name: /Plovilo 5.*Zahtjev.*197,50/ }).waitFor()
})

test('incomplete and unavailable periods cannot send, stale quotes cannot unlock submission', async (t) => {
  const calls = []
  const slow = Promise.withResolvers()
  const p = await customer(t, {
    [busy]: (send) => send([{ start_date: '2027-06-14', end_date: '2027-06-17' }]),
    [quote]: async (send, params) => {
      calls.push(params.get('services'))
      if (params.get('end_date') === '2027-06-13') return send({ available: false })
      if (params.get('services')) await slow.promise
      return send({
        available: true,
        days: 2,
        daily_price: '150.00',
        services_total: params.get('services') ? '35.00' : '0.00',
        total: params.get('services') ? '335.00' : '300.00',
      })
    },
  })
  await p.goto(path)
  assert(await day(p, 4).isDisabled())
  assert(await day(p, 15).isDisabled())
  await day(p, 12).click()
  assert(await day(p, 17).isDisabled())
  assert(await action(p).isDisabled())
  assert.deepEqual(calls, [])
  await day(p, 13).click()
  await p.getByText(/Termin nije dostupan/).waitFor()
  assert(await action(p).isDisabled())
  await button(p, /Datum povrata/).click()
  await day(p, 14).click()
  await total(p, '300,00')
  const started = p.waitForRequest(/reservation-quotes.*services=1/)
  await cleaning(p).check()
  await started
  assert(await action(p).isDisabled())
  await cleaning(p).uncheck()
  slow.resolve()
  await total(p, '300,00')
  assert.deepEqual(calls, [null, null, '1', null])
})

test('period conflict refreshes the calendar and preserves services and passengers', async (t) => {
  let occupied = false
  let body
  const p = await customer(t, {
    [busy]: (send) => send(occupied ? [draft] : []),
    [post]: (send, _, route) => {
      if (occupied) {
        body = route.request().postDataJSON()
        return send(saved, 201)
      }
      occupied = true
      return send({ code: 'period_unavailable', detail: 'Zauzeto.' }, 409)
    },
  })
  await restore(p)
  await people(p).fill('3')
  await action(p).click()
  await p.getByText(/Termin je u međuvremenu zauzet/).waitFor()
  await button(p, /12.*Zauzeto/).waitFor()
  assert(await day(p, 12).isDisabled())
  assert(await cleaning(p).isChecked())
  assert.equal(await people(p).inputValue(), '3')
  assert(await action(p).isDisabled())
  await day(p, 13).click()
  await day(p, 14).click()
  await action(p).click()
  await p.getByText('Zahtjev poslan').waitFor()
  assert.deepEqual(body, {
    vessel: 5,
    start_date: '2027-06-13',
    end_date: '2027-06-14',
    services: [1],
    number_of_people: 3,
    expected_total: '185.00',
  })
})

test('each price change requires explicit approval, editing the selection discards that price', async (t) => {
  const totals = []
  const repeated = Promise.withResolvers()
  const p = await customer(t, {
    [post]: async (send, _, route) => {
      totals.push(route.request().postDataJSON().expected_total)
      if (totals.length === 2) await repeated.promise
      if (totals.length === 3) return send(saved, 201)
      return send(
        {
          code: 'price_changed',
          detail: 'Nova cijena',
          new_total: totals.length === 1 ? '205.50' : '222.00',
        },
        409,
      )
    },
  })
  await restore(p)
  await p.getByText(/Najam · 1 dan/).waitFor()
  await action(p).click()
  await total(p, '205,50')
  const change = p.getByRole('alert').filter({ hasText: 'Cijena se promijenila' })
  assert.match(await change.innerText(), /185,00.*205,50/s)
  assert.equal(await p.getByText(/Najam ·/).count(), 0)
  await people(p).press('Enter')
  assert.deepEqual(totals, ['185.00'])
  await button(p, /Potvrdi iznos/).click()
  await button(p, /Slanje zahtjeva/).waitFor()
  await total(p, '205,50')
  assert.equal(await p.getByText(/Najam ·/).count(), 0)
  repeated.resolve()
  await total(p, '222,00')
  assert.match(await change.innerText(), /205,50.*222,00/s)
  await cleaning(p).uncheck()
  await total(p, '150,00')
  await action(p).click()
  await p.getByText('Zahtjev poslan').waitFor()
  assert.deepEqual(totals, ['185.00', '205.50', '150.00'])
})

test('changing passengers after a price conflict keeps the new price and requires confirmation', async (t) => {
  const requests = []
  const refresh = Promise.withResolvers()
  let quotes = 0
  const p = await customer(t, {
    [quote]: async (send) => {
      quotes++
      if (quotes > 1) await refresh.promise
      // The public quote can still lag behind the price returned at submission.
      return send({
        available: true,
        days: 1,
        daily_price: '150.00',
        services_total: '35.00',
        total: '185.00',
      })
    },
    [post]: (send, _, route) => {
      requests.push(route.request().postDataJSON())
      if (requests.length === 1) {
        return send({ code: 'price_changed', detail: 'Nova cijena', new_total: '205.50' }, 409)
      }
      return send({ ...saved, total_price: '205.50' }, 201)
    },
  })
  await restore(p)
  await people(p).fill('2')
  await action(p).click()
  await total(p, '205,50')
  await people(p).fill('3')
  assert(await button(p, /Potvrdi iznos/).isDisabled())
  refresh.resolve()
  await p.getByText('Termin je dostupan.').waitFor()
  await people(p).fill('')
  assert(await button(p, /Potvrdi iznos/).isDisabled())
  await people(p).fill('3')
  await people(p).press('Enter')
  await total(p, '205,50')
  assert.equal(quotes, 2)
  assert.equal(requests.length, 1)
  await button(p, /Potvrdi iznos/).click()
  await p.getByText('Zahtjev poslan').waitFor()
  assert.deepEqual(
    requests.map(({ number_of_people, expected_total }) => [number_of_people, expected_total]),
    [
      [2, '185.00'],
      [3, '205.50'],
    ],
  )
})

test('server validation focuses the first invalid input and renders field and form errors', async (t) => {
  const p = await customer(t, {
    [post]: (send) =>
      send(
        {
          code: 'invalid',
          detail: 'Greška',
          errors: {
            number_of_people: ['Smanjite broj putnika.'],
            services: ['Provjerite usluge.'],
            non_field_errors: ['Provjerite obrazac.'],
          },
        },
        400,
      ),
  })
  await restore(p)
  await action(p).click()
  for (const message of ['Smanjite broj putnika.', 'Provjerite usluge.', 'Provjerite obrazac.'])
    await p.getByText(message).waitFor()
  assert.equal(
    await cleaning(p).evaluate(
      (el) => document.getElementById(el.getAttribute('aria-describedby'))?.textContent,
    ),
    'Provjerite usluge.',
  )
  assert(await people(p).evaluate((el) => el === document.activeElement))
})

test('a failed service lookup keeps the draft until retry and unavailable services require review', async (t) => {
  let failed = true
  const p = await customer(t, {
    '/api/vessels/5/services/': (send) => (failed ? send({}, 500) : send([service])),
  })
  await p.setViewportSize({ width: 320, height: 640 })
  await restore(p, { ...draft, services: [1, 93] })
  assert(await action(p).isDisabled())
  failed = false
  await button(p, 'Pokušaj ponovno').click()
  await p.getByText(/Odabrana usluga više nije dostupna/).waitFor()
  assert(await action(p).isDisabled())
  assert(await cleaning(p).isChecked())
  const remove = button(p, 'Ukloni nedostupne usluge')
  const box = await remove.boundingBox()
  assert(box.width >= 44 && box.height >= 44)
  assert(await remove.evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
  await remove.click()
  await total(p, '185,00')
})

test('a quote validation error stays with the date and a corrected period gets a new total', async (t) => {
  const p = await customer(t, {
    [quote]: (send, params) =>
      params.get('end_date') === draft.end_date
        ? send(
            { code: 'invalid', detail: 'Greška', errors: { end_date: ['Povrat nije moguć.'] } },
            400,
          )
        : send({
            available: true,
            days: 2,
            daily_price: '150.00',
            services_total: '35.00',
            total: '335.00',
          }),
  })
  await restore(p)
  await p.getByText('Povrat nije moguć.').waitFor()
  const end = button(p, /Datum povrata/)
  assert.equal(await end.getAttribute('aria-invalid'), 'true')
  await end.click()
  assert(await action(p).isDisabled())
  await day(p, 14).click()
  await total(p, '335,00')
  assert.equal(await p.getByText('Povrat nije moguć.').count(), 0)
})

test('missing vessel and invalid route never open a form', async (t) => {
  const p = await customer(t, { '/api/vessels/5/': (send) => send({}, 404) })
  for (const url of [path, '/plovila/bad/rezervacija']) {
    await p.goto(url)
    await p.getByText('Traženi podaci nisu dostupni.').waitFor()
    assert.equal(await p.getByRole('heading', { level: 1 }).count(), 1)
    assert.equal(
      await p.getByRole('heading', { level: 1, name: 'Zahtjev za rezervaciju' }).count(),
      1,
    )
    assert.equal(await action(p).count(), 0)
  }
})

for (const failure of ['network', 'server']) {
  test(
    'uncertain ' + failure + ' result requires checking reservations even after editing the form',
    async (t) => {
      let calls = 0
      let checksAfterSubmission = 0
      const p = await customer(t, {
        [busy]: (send) => {
          if (calls > 0) checksAfterSubmission++
          return send([])
        },
        [post]: (send, _, route) => {
          calls++
          return failure === 'network' ? route.abort() : send({}, 500)
        },
      })
      await restore(p)
      await action(p).click()
      const alert = p.getByRole('alert').filter({ hasText: 'Prije ponovnog slanja' })
      await alert.and(p.locator(':focus')).waitFor()
      assert(await action(p).isDisabled())
      await people(p).fill('3')
      await people(p).press('Enter')
      await cleaning(p).uncheck()
      await total(p, '150,00')
      assert.equal(checksAfterSubmission, 1)
      assert(await action(p).isDisabled())
      assert.equal(await p.getByText('Termin je dostupan.').count(), 0)
      await alert.getByRole('link', { name: 'Moje rezervacije' }).click()
      assert.equal(calls, 1)
    },
  )
}

test('a 404 on the calendar refresh after a 504 keeps the warning and reservation link', async (t) => {
  let posts = 0
  const refresh = Promise.withResolvers()
  const p = await customer(t, {
    [post]: (send) => {
      posts++
      return send({}, 504)
    },
    [busy]: async (send) => {
      if (!posts) return send([])
      await refresh.promise
      return send({}, 404)
    },
    '/api/my-reservations/': (send) => send({ results: [], count: 0, next: null, previous: null }),
  })
  await p.setViewportSize({ width: 320, height: 640 })
  await restore(p)
  await action(p).click()
  const warning = p.getByRole('alert').filter({ hasText: 'Nije poznato je li zahtjev spremljen' })
  await warning.and(p.locator(':focus')).waitFor()
  refresh.resolve()
  await p.getByText('Traženi podaci nisu dostupni.').waitFor()
  assert(await warning.isVisible())
  const link = warning.getByRole('link', { name: 'Moje rezervacije' })
  assert(await link.isVisible())
  await warning.and(p.locator(':focus')).waitFor()
  await p.keyboard.press('Tab')
  await link.and(p.locator(':focus')).waitFor()
  await p.keyboard.press('Enter')
  await p.waitForURL('/moje-rezervacije')
  assert.equal(posts, 1)
})

test('a 404 on vessel refresh after an uncertain submit keeps the warning and reservation link', async (t) => {
  let posts = 0
  const p = await customer(t, {
    '/api/vessels/5/': (send) => (posts ? send({}, 404) : send(vessel(5))),
    [post]: (send) => {
      posts++
      return send({}, 504)
    },
    [busy]: (send) => send([]),
    '/api/my-reservations/': (send) => send({ results: [], count: 0, next: null, previous: null }),
  })
  await restore(p)
  await action(p).click()
  const warning = p.getByRole('alert').filter({ hasText: 'Nije poznato je li zahtjev spremljen' })
  await warning.and(p.locator(':focus')).waitFor()
  await p.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await p.getByText('Traženi podaci nisu dostupni.').waitFor()
  assert(await warning.isVisible())
  const link = warning.getByRole('link', { name: 'Moje rezervacije' })
  assert(await link.isVisible())
  await warning.and(p.locator(':focus')).waitFor()
  await p.keyboard.press('Tab')
  await link.and(p.locator(':focus')).waitFor()
  await p.keyboard.press('Enter')
  await p.waitForURL('/moje-rezervacije')
  assert.equal(posts, 1)
})

test('a 404 on vessel refresh after a successful submit keeps the confirmation', async (t) => {
  let submitted = false
  const p = await customer(t, {
    '/api/vessels/5/': (send) => (submitted ? send({}, 404) : send(vessel(5))),
    [post]: (send) => {
      submitted = true
      return send(saved, 201)
    },
    [busy]: (send) => send([]),
  })
  await restore(p)
  await action(p).click()
  const heading = p.getByRole('heading', { name: 'Zahtjev poslan' })
  await heading.waitFor()
  const refreshed = p.waitForResponse(
    (res) => res.url().endsWith('/api/vessels/5/') && res.status() === 404,
  )
  await p.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await refreshed
  assert(await heading.isVisible())
  assert(await p.getByText('Zahtjev #92').isVisible())
  assert(await p.getByRole('main').getByRole('link', { name: 'Moje rezervacije' }).isVisible())
  assert.equal(await p.getByText('Traženi podaci nisu dostupni.').count(), 0)
})

test('signing in from vessel details restores the dates and services and reaches the pending request', async (t) => {
  let loggedIn = false
  let body
  const user = {
    id: 862,
    first_name: 'Eva',
    last_name: 'Test',
    email: 'eva@example.com',
    role: 'KORISNIK',
  }
  const account = { username: 'eva', name: 'Eva Test', role: user.role }
  const p = await setup(t, {
    '/api/auth/me/': (send) => (loggedIn ? send(user) : send({}, 401)),
    '/api/auth/test-login/': (send, _, route) => {
      if (route.request().method() === 'GET') return send([account])
      loggedIn = true
      return send(account)
    },
    [post]: (send, _, route) => {
      body = route.request().postDataJSON()
      return send({ ...saved, total_price: '185.00' }, 201)
    },
    '/api/my-reservations/': (send) =>
      send({
        results: [{ ...saved, total_price: '185.00' }],
        count: 1,
        next: null,
        previous: null,
      }),
  })
  await p.setViewportSize({ width: 375, height: 640 })
  await p.goto(detail + dates)
  await cleaning(p).check()
  await p.getByText(/185,00/).waitFor()
  await button(p, 'Prijavi se i nastavi').click()
  await p.waitForURL('/prijava')
  await p.getByPlaceholder('Testni korisnik').click()
  await p.getByRole('option', { name: /Eva Test/ }).click()
  await p.waitForURL(path)
  await total(p, '185,00')
  assert(await cleaning(p).isChecked())
  await people(p).fill('3')
  await action(p).click()
  await p.getByRole('heading', { name: 'Zahtjev poslan' }).waitFor()
  await p.getByText(/čeka odluku tvrtke/i).waitFor()
  assert.deepEqual(body, { ...draft, vessel: 5, number_of_people: 3, expected_total: '185.00' })
  await p.getByRole('main').getByRole('link', { name: 'Moje rezervacije' }).click()
  await p.getByRole('article').getByText('Zahtjev', { exact: true }).waitFor()
})

test('offline and reconnecting hide the previous availability until the new quote arrives', async (t) => {
  const refresh = Promise.withResolvers()
  let reconnecting = false
  const p = await customer(t, {
    [quote]: async (send) => {
      if (reconnecting) {
        await refresh.promise
        return send({ available: false })
      }
      return send({
        days: 1,
        available: true,
        daily_price: '150.00',
        services_total: '35.00',
        total: '185.00',
      })
    },
  })
  await restore(p)
  await total(p, '185,00')
  await people(p).fill('3')
  await p.context().setOffline(true)
  await p.getByText(/Veza je prekinuta/).waitFor()
  await p.getByText(/potrebna je internetska veza/).waitFor()
  const available = p.getByText('Termin je dostupan.')
  assert.equal(await available.count(), 0)
  assert(await action(p).isDisabled())
  reconnecting = true
  await p.context().setOffline(false)
  await p.getByText('Provjera termina…').waitFor()
  assert.equal(await available.count(), 0)
  assert(await action(p).isDisabled())
  refresh.resolve()
  await p.getByText(/Termin nije dostupan/).waitFor()
  assert(await action(p).isDisabled())
  assert(await cleaning(p).isChecked())
  assert.equal(await people(p).inputValue(), '3')
})

test('price change followed by unavailable quote shows the default disabled submit label', async (t) => {
  let unavailable = false
  const p = await customer(t, {
    [quote]: (send) =>
      send(
        unavailable
          ? { available: false }
          : {
              days: 1,
              available: true,
              daily_price: '150.00',
              services_total: '35.00',
              total: '185.00',
            },
      ),
    [post]: (send) => {
      unavailable = true
      return send({ code: 'price_changed', detail: 'Nova cijena', new_total: '205.50' }, 409)
    },
  })
  await restore(p)
  await total(p, '185,00')
  await action(p).click()
  await p.getByText(/Termin nije dostupan/).waitFor()
  assert.equal(await p.getByRole('alert').filter({ hasText: 'Cijena se promijenila' }).count(), 0)
  assert.equal(await button(p, /Potvrdi iznos/).count(), 0)
  assert(await action(p).isDisabled())
  assert.equal(await action(p).innerText(), 'Pošalji zahtjev')
})

test('long service names wrap cleanly at 320 px with right-aligned price', async (t) => {
  const longName = 'Prijevoz putnika iz zračne luke do marine i natrag s dodatnom prtljagom'
  const p = await customer(t, {
    '/api/vessels/5/services/': (send) => send([{ id: 1, name: longName, price: '125.00' }]),
  })
  await p.setViewportSize({ width: 320, height: 640 })
  await restore(p, { ...draft, services: [] })
  const label = p.locator('label', { hasText: longName })
  await label.waitFor()
  const price = label.getByText('125,00 €')
  const labelBox = await label.boundingBox()
  const priceBox = await price.boundingBox()
  const paddingRight = await label.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).paddingRight),
  )
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
  assert(priceBox.x + priceBox.width <= 320)
  assert(labelBox.height >= 44)
  assert(Math.abs(priceBox.x + priceBox.width - (labelBox.x + labelBox.width - paddingRight)) <= 2)
  assert(priceBox.y + priceBox.height <= labelBox.y + labelBox.height - 5)
})
