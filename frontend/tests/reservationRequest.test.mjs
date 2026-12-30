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
const expected_offer = {
  vessel_name: 'Plovilo 5',
  pickup_port: 1,
  port_name: 'Split',
  daily_price: '150.00',
  services: [{ ...service, description: '' }],
}
const saved = {
  ...draft,
  services: [{ ...service, price_at_booking: service.price }],
  pickup_port: { id: 1, name: 'Split' },
  number_of_people: 4,
  id: 92,
  vessel: vessel(5),
  total_price: '197.50',
  status: 'REQUESTED',
}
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

async function restore(p, selection = draft, offer = expected_offer) {
  await p.goto('/')
  await p.evaluate(
    (data) => {
      sessionStorage.setItem('chartit:reservation:5', JSON.stringify(data))
      sessionStorage.setItem('chartit:reservation:6', 'other')
    },
    {
      ...selection,
      offer: offer && {
        ...offer,
        services: selection.services.map(
          (id) =>
            offer.services.find((item) => item.id === id) ?? {
              id,
              name: 'Ručnici',
              description: '',
              price: '20.50',
            },
        ),
      },
    },
  )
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
    // The 375 px case blocked storage before navigation.
    assert.equal(await cleaning(p).isChecked(), width !== 375)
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
  await people(p).fill('2')
  assert(await action(p).isDisabled())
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
  await p.getByRole('heading', { name: 'Čeka odluku tvrtke' }).waitFor()
  await total(p, '197,50')
  await p.getByText('Zahtjev je poslan. Čeka se odgovor tvrtke.').waitFor()
  assert.deepEqual(calls, [
    {
      ...draft,
      vessel: 5,
      expected_customer_id: 862,
      number_of_people: 4,
      expected_offer,
      expected_total: '185.00',
    },
  ])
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
  await p.getByText('Čeka odluku tvrtke').waitFor()
  assert.deepEqual(body, {
    vessel: 5,
    start_date: '2027-06-13',
    end_date: '2027-06-14',
    services: [1],
    number_of_people: 3,
    expected_customer_id: 862,
    expected_offer,
    expected_total: '185.00',
  })
})

test('a late conflict keeps the calendar five months ahead on the occupied day', async (t) => {
  const november = { ...draft, start_date: '2027-11-12', end_date: '2027-11-13' }
  let occupied = false
  const p = await customer(t, {
    [busy]: (send) => send(occupied ? [november] : []),
    [post]: (send) => {
      occupied = true
      return send({ code: 'period_unavailable', detail: 'Zauzeto.' }, 409)
    },
  })
  await restore(p, november)
  await people(p).fill('3')
  await action(p).click()
  await p.getByText(/Termin je u međuvremenu zauzet/).waitFor()
  const month = p.getByRole('combobox', { name: 'Odaberi mjesec' })
  assert.equal(await month.inputValue(), '2027-11')
  await p
    .locator('p[aria-live="polite"]')
    .filter({ hasText: /studeni 2027/i })
    .waitFor()
  assert.ok(await button(p, /12.*Zauzeto/).isDisabled())
  assert.ok(await action(p).isDisabled())
})

test('each price change requires explicit approval, editing the selection discards that price', async (t) => {
  const totals = []
  const repeated = Promise.withResolvers()
  const p = await customer(t, {
    [quote]: (send, params) => {
      const withService = !!params.get('services')
      const daily =
        !withService || !totals.length ? '150.00' : totals.length === 1 ? '170.50' : '187.00'
      return send({
        available: true,
        days: 1,
        daily_price: daily,
        services_total: withService ? '35.00' : '0.00',
        total: !withService
          ? '150.00'
          : !totals.length
            ? '185.00'
            : totals.length === 1
              ? '205.50'
              : '222.00',
      })
    },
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
  await people(p).fill('2')
  await p.getByText(/Najam · 1 dan/).waitFor()
  await action(p).click()
  await total(p, '205,50')
  const change = p.getByRole('alert').filter({ hasText: 'Ponuda se promijenila' })
  assert.match(await change.innerText(), /150,00.*170,50/s)
  assert.equal(await p.getByText(/Najam ·/).count(), 1)
  await people(p).press('Enter')
  assert.deepEqual(totals, ['185.00'])
  await button(p, /Potvrdi ponudu/).click()
  await button(p, /Slanje zahtjeva/).waitFor()
  await total(p, '205,50')
  assert.equal(await p.getByText(/Najam ·/).count(), 1)
  repeated.resolve()
  await total(p, '222,00')
  assert.match(await change.innerText(), /170,50.*187,00/s)
  await cleaning(p).uncheck()
  await total(p, '150,00')
  await action(p).click()
  await p.getByText('Čeka odluku tvrtke').waitFor()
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
      return send({
        available: true,
        days: 1,
        daily_price: quotes === 1 ? '150.00' : '170.50',
        services_total: '35.00',
        total: quotes === 1 ? '185.00' : '205.50',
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
  await p.getByText('Provjera termina…').waitFor()
  await people(p).fill('3')
  assert(await action(p).isDisabled())
  refresh.resolve()
  await p.getByText('Termin je dostupan.').waitFor()
  await people(p).fill('')
  assert(await button(p, /Potvrdi ponudu/).isDisabled())
  await people(p).fill('3')
  await people(p).press('Enter')
  await total(p, '205,50')
  assert.equal(quotes, 2)
  assert.equal(requests.length, 1)
  await button(p, /Potvrdi ponudu/).click()
  await p.getByText('Čeka odluku tvrtke').waitFor()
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
  await people(p).fill('2')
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
      await people(p).fill('2')
      await action(p).click()
      const alert = p.getByRole('alert').filter({ hasText: 'Prije ponovnog slanja' })
      await alert.and(p.locator(':focus')).waitFor()
      assert(await action(p).isDisabled())
      await people(p).fill('3')
      await people(p).press('Enter')
      await cleaning(p).uncheck()
      assert.equal(await p.getByText(/Odaberite drugi termin/).count(), 0)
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
  await people(p).fill('2')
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
  await people(p).fill('2')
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
  await people(p).fill('2')
  await action(p).click()
  const heading = p.getByRole('heading', { name: 'Čeka odluku tvrtke' })
  await heading.waitFor()
  const refreshed = p.waitForResponse(
    (res) => res.url().endsWith('/api/vessels/5/') && res.status() === 404,
  )
  await p.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await refreshed
  assert(await heading.isVisible())
  assert(await p.getByText('Zahtjev #92', { exact: true }).isVisible())
  assert(await p.getByRole('main').getByRole('link', { name: 'Moje rezervacije' }).isVisible())
  assert.equal(await p.getByText('Traženi podaci nisu dostupni.').count(), 0)
})

for (const change of ['port', 'service', 'description', 'price', 'same total']) {
  test('login preserves the original offer when changing ' + change, async (t) => {
    let loggedIn = false
    const posts = []
    const user = {
      id: 937,
      first_name: 'Iva',
      last_name: 'Test',
      email: 'iva@example.com',
      role: 'KORISNIK',
    }
    const account = { username: 'iva', name: 'Iva Test', role: user.role }
    const port = change === 'port' ? { id: 99, name: 'Pula' } : vessel(5).home_port
    const daily = change === 'price' ? '250.00' : change === 'same total' ? '160.00' : '150.00'
    const updated = {
      ...service,
      description: change === 'description' ? 'Novi opis usluge' : '',
      name: change === 'service' ? 'Mreža za djecu' : service.name,
      price: change === 'same total' ? '25.00' : '35.00',
    }
    const p = await setup(t, {
      '/api/auth/me/': (send) => (loggedIn ? send(user) : send({}, 401)),
      '/api/auth/test-login/': (send, _, route) => {
        if (route.request().method() === 'GET') return send([account])
        loggedIn = true
        return send(account)
      },
      '/api/vessels/5/': (send) =>
        send(loggedIn ? { ...vessel(5), home_port: port, daily_price: daily } : vessel(5)),
      '/api/vessels/5/services/': (send) => send([loggedIn ? updated : service]),
      [quote]: (send, params) => {
        const rate = loggedIn ? daily : '150.00'
        const extra = params.has('services') ? (loggedIn ? updated.price : service.price) : '0.00'
        return send({
          available: true,
          days: 1,
          daily_price: rate,
          services_total: extra,
          total: (Number(rate) + Number(extra)).toFixed(2),
        })
      },
      [post]: (send, _, route) => {
        const body = route.request().postDataJSON()
        posts.push(body)
        return send(
          {
            ...saved,
            pickup_port: port,
            number_of_people: 3,
            total_price: body.expected_total,
            services: [{ ...updated, price_at_booking: updated.price }],
          },
          201,
        )
      },
    })
    await p.setViewportSize({ width: 320, height: 740 })
    await p.goto(detail + dates)
    await cleaning(p).check()
    await p.getByText(/185,00/).waitFor()
    await continueToRequest(p).click()
    await p.waitForURL('/prijava')
    await p.getByPlaceholder('Testni korisnik').click()
    await p.getByRole('option', { name: /Iva Test/ }).click()
    await p.waitForURL(path)
    const alert = p.getByRole('alert').filter({ hasText: 'Ponuda se promijenila' })
    await alert.waitFor()
    await people(p).fill('3')
    await people(p).press('Enter')
    await p.reload()
    await alert.waitFor()
    if (change === 'port') await alert.getByText(/Split.*Pula/).waitFor()
    if (change === 'service') await alert.getByText(/Završno čišćenje.*Mreža za djecu/).waitFor()
    if (change === 'description') await alert.getByText(/Novi opis usluge/).waitFor()
    if (change === 'price') await alert.getByText(/150,00.*250,00/).waitFor()
    if (change === 'same total') {
      await alert.getByText(/150,00.*160,00/).waitFor()
      await alert.getByText(/35,00.*25,00/).waitFor()
    }
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
    await people(p).press('Enter')
    assert.equal(posts.length, 0)
    await button(p, /Potvrdi ponudu/).click()
    await p.getByRole('link', { name: 'Otvori zahtjev #92' }).waitFor()
    assert.deepEqual(posts, [
      {
        ...draft,
        vessel: 5,
        number_of_people: 3,
        expected_customer_id: 937,
        expected_total: change === 'price' ? '285.00' : '185.00',
        expected_offer: {
          ...expected_offer,
          daily_price: daily,
          pickup_port: port.id,
          port_name: port.name,
          services: [updated],
        },
      },
    ])
  })
}

for (const mode of ['changed', 'legacy']) {
  test('passenger correction retains offer review after validation: ' + mode, async (t) => {
    const posts = []
    const p = await customer(t, {
      '/api/vessels/5/': (send) => send({ ...vessel(5), home_port: { id: 99, name: 'Pula' } }),
      [post]: (send, _, route) => {
        posts.push(route.request().postDataJSON())
        if (posts.length === 1)
          return send(
            {
              code: 'invalid',
              detail: 'Provjerite unos.',
              errors: { number_of_people: ['Smanjite broj putnika.'] },
            },
            400,
          )
        return send({ ...saved, pickup_port: { id: 99, name: 'Pula' }, number_of_people: 2 }, 201)
      },
    })
    await restore(p, draft, mode === 'changed' ? expected_offer : null)
    const review = p.getByText(
      mode === 'changed' ? /Split.*Pula/ : /Prethodnu ponudu nije moguće usporediti/,
    )
    await review.waitFor()
    await people(p).fill('4')
    await button(p, /Potvrdi ponudu/).click()
    const error = p.getByText('Smanjite broj putnika.')
    await error.waitFor()
    await review.waitFor()
    await people(p).fill('2')
    await error.waitFor({ state: 'hidden' })
    await review.waitFor()
    await people(p).press('Enter')
    assert.equal(posts.length, 1)
    await button(p, /Potvrdi ponudu/).click()
    await p.getByRole('link', { name: 'Otvori zahtjev #92' }).waitFor()
    assert.deepEqual(
      posts.map((body) => body.number_of_people),
      [4, 2],
    )
  })
}

test('403 after a switch to an employee rechecks the session and clears the customer draft', async (t) => {
  let switched = false
  let posts = 0
  const p = await customer(t, {
    '/api/auth/me/': (send) =>
      send({
        id: switched ? 973 : 862,
        first_name: 'Eva',
        last_name: 'Test',
        email: 'eva@example.com',
        role: switched ? 'DJELATNIK' : 'KORISNIK',
      }),
    [post]: (send) => {
      posts++
      switched = true
      return send({ code: 'permission_denied', detail: 'Nemate ovlasti.' }, 403)
    },
  })
  await restore(p)
  await people(p).fill('3')
  await action(p).click()
  await p.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  assert.equal(await people(p).count(), 0)
  assert.equal(
    await p.evaluate(() =>
      Object.keys(sessionStorage).some((k) => k.startsWith('chartit:request:862:')),
    ),
    false,
  )
  assert.equal(posts, 1)
})

test('legacy login draft without offer requires a review even after reload', async (t) => {
  const posts = []
  const p = await customer(t, {
    [post]: (send, _, route) => {
      posts.push(route.request().postDataJSON())
      return send(saved, 201)
    },
  })
  await restore(p, draft, null)
  const alert = p.getByText(/Prethodnu ponudu nije moguće usporediti/)
  await alert.waitFor()
  await people(p).fill('4')
  await p.reload()
  await alert.waitFor()
  await people(p).press('Enter')
  assert.equal(posts.length, 0)
  await button(p, /Potvrdi ponudu/).click()
  await p.getByRole('link', { name: 'Otvori zahtjev #92' }).waitFor()
  assert.deepEqual(
    posts.map((body) => body.expected_offer),
    [expected_offer],
  )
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
  await p.getByRole('heading', { name: 'Čeka odluku tvrtke' }).waitFor()
  await p.getByText(/čeka odluku tvrtke/i).waitFor()
  assert.deepEqual(body, {
    ...draft,
    vessel: 5,
    number_of_people: 3,
    expected_customer_id: 862,
    expected_offer,
    expected_total: '185.00',
  })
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
  await people(p).fill('2')
  await action(p).click()
  await p.getByText(/Termin nije dostupan/).waitFor()
  assert.equal(await p.getByRole('alert').filter({ hasText: 'Ponuda se promijenila' }).count(), 0)
  assert.equal(await button(p, /Potvrdi ponudu/).count(), 0)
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

test('reload and Back/Forward restore the draft only to its author, with a new availability check', async (t) => {
  let active = 862
  let quotes = 0
  const p = await customer(t, {
    '/api/auth/me/': (send) =>
      send({
        id: active,
        first_name: 'Ana',
        last_name: 'Test',
        email: 'ana@example.com',
        role: 'KORISNIK',
      }),
    [quote]: (send) => {
      quotes++
      return send({
        available: true,
        days: 1,
        daily_price: '150.00',
        services_total: '35.00',
        total: '185.00',
      })
    },
  })
  await restore(p)
  assert.equal(await people(p).inputValue(), '')
  await p.getByRole('link', { name: /Unesite broj putnika od 1 do 4/ }).click()
  assert(await people(p).evaluate((el) => document.activeElement === el))
  await people(p).fill('3')
  await total(p, '185,00')
  const before = quotes
  await p.reload()
  await total(p, '185,00')
  assert(quotes > before)
  assert.equal(await people(p).inputValue(), '3')
  await p.getByRole('link', { name: /Natrag na plovilo/ }).click()
  await p.waitForURL(detail)
  await p.goBack()
  await total(p, '185,00')
  assert.equal(await people(p).inputValue(), '3')
  await p.goForward()
  await p.waitForURL(detail)
  await p.goBack()
  await cleaning(p).waitFor()
  assert(await cleaning(p).isChecked())
  active = 995
  await p.reload()
  await cleaning(p).waitFor()
  assert.equal(await people(p).inputValue(), '')
  assert(!(await cleaning(p).isChecked()))
  assert(await action(p).isDisabled())
})

for (const change of ['port', 'service']) {
  test(
    'a failed quote before reload preserves the original ' + change + ' for review',
    async (t) => {
      let refreshed = false
      const posts = []
      const p = await customer(t, {
        '/api/vessels/5/': (send) =>
          send(
            refreshed && change === 'port'
              ? { ...vessel(5), home_port: { id: 99, name: 'Pula' } }
              : vessel(5),
          ),
        '/api/vessels/5/services/': (send) =>
          send([
            refreshed && change === 'service' ? { ...service, name: 'Mreža za djecu' } : service,
          ]),
        [quote]: (send, params, route) => {
          const extra = params.get('services')
          if (!refreshed && (change === 'port' || extra)) return route.abort()
          return send({
            available: true,
            days: 1,
            daily_price: '150.00',
            services_total: extra ? '35.00' : '0.00',
            total: extra ? '185.00' : '150.00',
          })
        },
        [post]: (send, _, route) => {
          posts.push(route.request().postDataJSON())
          return send(saved, 201)
        },
      })
      const failed = p.waitForEvent('requestfailed', { predicate: (r) => r.url().includes(quote) })
      await restore(p, { ...draft, services: [] })
      await p.getByText('Split', { exact: true }).waitFor()
      await people(p).fill('3')
      if (change === 'service') {
        await total(p, '150,00')
        await cleaning(p).check()
      }
      await failed
      await p
        .getByRole('button', { name: /Pokušaj ponovno/ })
        .first()
        .waitFor()
      refreshed = true
      await p.reload()
      await total(p, change === 'port' ? '150,00' : '185,00')
      await p
        .getByText(change === 'port' ? /Split.*Pula/ : /Završno čišćenje.*Mreža za djecu/)
        .waitFor()
      await people(p).press('Enter')
      assert.equal(posts.length, 0)
      await button(p, /Potvrdi ponudu/).click()
      await p.getByRole('link', { name: 'Otvori zahtjev #92' }).waitFor()
      assert.equal(posts.length, 1)
      assert.equal(posts[0].number_of_people, 3)
      if (change === 'port') assert.equal(posts[0].expected_offer.pickup_port, 99)
      else assert.equal(posts[0].expected_offer.services[0].name, 'Mreža za djecu')
    },
  )
}

test('port and service changes at the same price need a deliberate second decision', async (t) => {
  const posts = []
  const p = await customer(t, {
    '/api/vessels/5/': (send) =>
      send(posts.length ? { ...vessel(5), home_port: { id: 99, name: 'Pula' } } : vessel(5)),
    '/api/vessels/5/services/': (send) =>
      send([posts.length ? { ...service, name: 'Mreža za djecu' } : service]),
    [post]: (send, _, route) => {
      posts.push(route.request().postDataJSON())
      if (posts.length === 1)
        return send({ detail: 'Ponuda se promijenila.', code: 'offer_changed' }, 409)
      return send(
        {
          ...saved,
          pickup_port: { id: 99, name: 'Pula' },
          services: [{ id: 1, name: 'Mreža za djecu', price_at_booking: '35.00' }],
        },
        201,
      )
    },
  })
  await restore(p)
  await people(p).fill('4')
  await action(p).click()
  const changed = p.getByRole('alert').filter({ hasText: 'Ponuda se promijenila' })
  await changed.getByText(/Split.*Pula/).waitFor()
  await changed.getByText(/Završno čišćenje.*Mreža za djecu/).waitFor()
  await changed.and(p.locator(':focus')).waitFor()
  await p.reload()
  await changed.getByText(/Split.*Pula/).waitFor()
  await changed.getByText(/Završno čišćenje.*Mreža za djecu/).waitFor()
  await people(p).press('Enter')
  assert.equal(posts.length, 1)
  await button(p, /Potvrdi ponudu/).click()
  await p.getByRole('link', { name: 'Otvori zahtjev #92' }).waitFor()
  assert.equal(posts[1].expected_offer.pickup_port, 99)
  assert.equal(posts[1].expected_offer.services[0].name, 'Mreža za djecu')
  assert.equal(posts[1].expected_total, posts[0].expected_total)
  assert.ok(
    await p.evaluate(
      () => !Object.keys(sessionStorage).some((key) => key.startsWith('chartit:request:862:5:')),
    ),
  )
})

test('a lost success response followed by occupied dates never suggests another rental', async (t) => {
  let sent = false
  const p = await customer(t, {
    [busy]: (send) => send(sent ? [draft] : []),
    [post]: (_, __, route) => {
      sent = true
      return route.abort()
    },
  })
  await restore(p)
  await people(p).fill('2')
  await action(p).click()
  await p.getByText(/Nije poznato je li zahtjev spremljen/).waitFor()
  await p.reload()
  await p.getByText(/Nije poznato je li zahtjev spremljen/).waitFor()
  assert.doesNotMatch(await p.getByRole('main').innerText(), /Odaberite (novi|drugi) termin/)
  assert(await action(p).isDisabled())
})

test('another service toggled during refresh cannot accept a changed port or service', async (t) => {
  const posts = []
  const hold = Promise.withResolvers()
  const skipper = { id: 2, name: 'Skiper', price: '12.00' }
  const p = await customer(t, {
    '/api/vessels/5/': async (send) => {
      if (!posts.length) return send(vessel(5))
      await hold.promise
      return send({ ...vessel(5), home_port: { id: 99, name: 'Pula' } })
    },
    '/api/vessels/5/services/': async (send) => {
      if (!posts.length) return send([service, skipper])
      await hold.promise
      return send([{ ...service, name: 'Dječja mreža' }, skipper])
    },
    [quote]: async (send, params) => {
      if (posts.length) await hold.promise
      const both = params.get('services') === '1,2'
      return send({
        available: true,
        days: 1,
        daily_price: '150.00',
        services_total: both ? '47.00' : '35.00',
        total: both ? '197.00' : '185.00',
      })
    },
    [post]: (send, _, route) => {
      posts.push(route.request().postDataJSON())
      if (posts.length === 1) return send({ detail: 'Promjena', code: 'offer_changed' }, 409)
      return send(
        {
          ...saved,
          pickup_port: { id: 99, name: 'Pula' },
          services: [{ ...service, name: 'Dječja mreža' }],
        },
        201,
      )
    },
  })
  t.after(() => hold.resolve())
  await restore(p)
  await people(p).fill('3')
  await action(p).click()
  await p.getByText('Provjera termina…').waitFor()
  const extra = p.getByRole('checkbox', { name: /Skiper/ })
  await extra.check()
  hold.resolve()
  const alert = p.getByRole('alert').filter({ hasText: 'Ponuda se promijenila' })
  await alert.getByText(/Split.*Pula/).waitFor()
  await extra.uncheck()
  await total(p, '185,00')
  await alert.getByText(/Završno čišćenje.*Dječja mreža/).waitFor()
  await people(p).press('Enter')
  assert.equal(posts.length, 1)
  await p.reload()
  await alert.getByText(/Split.*Pula/).waitFor()
  await alert.getByText(/Završno čišćenje.*Dječja mreža/).waitFor()
  await button(p, /Potvrdi ponudu/).click()
  await p.getByRole('heading', { name: 'Čeka odluku tvrtke' }).waitFor()
  assert.equal(posts.length, 2)
  assert.equal(posts[1].expected_offer.pickup_port, 99)
  assert.deepEqual(posts[1].services, [1])
})

async function resumeRequest(p) {
  await p.getByRole('link', { name: /Natrag na plovilo/ }).click()
  await p.waitForURL(detail)
  await continueToRequest(p).click()
  await p.waitForURL(path)
  await people(p).waitFor()
}

test('resuming a request after 504 keeps the warning and blocks Enter for the same dates', async (t) => {
  let posts = 0
  const p = await customer(t, {
    [post]: (send) => {
      posts++
      return send({ code: 'timeout', detail: 'Prekid' }, 504)
    },
  })
  await restore(p)
  await people(p).fill('3')
  await action(p).click()
  const warning = p.getByText(/Nije poznato je li zahtjev spremljen/)
  await warning.waitFor()
  await resumeRequest(p)
  await warning.waitFor()
  await p.reload()
  await warning.waitFor()
  assert.equal(await people(p).inputValue(), '3')
  await people(p).press('Enter')
  assert(await action(p).isDisabled())
  assert.equal(posts, 1)
  await p.getByRole('link', { name: /Natrag na plovilo/ }).click()
  await p.waitForURL(detail)
  await day(p, 21).click()
  await day(p, 22).click()
  await continueToRequest(p).click()
  await p.waitForURL(path)
  assert.equal(await people(p).inputValue(), '')
  await people(p).fill('2')
  await action(p).and(p.locator(':enabled')).waitFor()
  assert.equal(await warning.count(), 0)
  assert.equal(posts, 1)
})

test('Back after a 504 on a resumed request does not unlock its original copy', async (t) => {
  let posts = 0
  const p = await customer(t, {
    [post]: (send) => {
      posts++
      return send({ code: 'timeout', detail: 'Prekid' }, 504)
    },
  })
  await restore(p)
  await people(p).fill('3')
  await resumeRequest(p)
  await action(p).click()
  const warning = p.getByText(/Nije poznato je li zahtjev spremljen/)
  await warning.waitFor()
  await p.goBack()
  await p.waitForURL(detail)
  await p.goBack()
  await p.waitForURL(path)
  await warning.waitFor()
  await people(p).press('Enter')
  assert(await action(p).isDisabled())
  assert.equal(posts, 1)
})

test('successful resumed submission clears its history copies but keeps another rental', async (t) => {
  const p = await customer(t, { [post]: (send) => send(saved, 201) })
  await restore(p)
  await people(p).fill('2')
  await p.goto(detail + '?start_date=2027-06-21&end_date=2027-06-22')
  await continueToRequest(p).click()
  await people(p).fill('4')
  await resumeRequest(p)
  await p.reload()
  assert.equal(await people(p).inputValue(), '4')
  await action(p).click()
  await p.getByRole('link', { name: 'Otvori zahtjev #92' }).waitFor()
  await p.goBack()
  await p.waitForURL(detail)
  await p.goBack()
  await p.waitForURL(path)
  assert.equal(await people(p).inputValue(), '')
  await p.goBack()
  await p.waitForURL('**/plovila/5?*')
  await p.goBack()
  await p.waitForURL(path)
  assert.equal(await people(p).inputValue(), '2')
  assert(await cleaning(p).isChecked())
})

test('a different rental on the same vessel requires a fresh passenger count', async (t) => {
  const p = await customer(t)
  await restore(p)
  await people(p).fill('1')
  await total(p, '185,00')
  await p.goto(detail + '?start_date=2027-06-21&end_date=2027-06-22&people=6')
  await continueToRequest(p).click()
  await total(p, '150,00')
  assert.equal(await people(p).inputValue(), '')
  assert.ok(await action(p).isDisabled())
  await people(p).fill('3')
  await p.reload()
  await total(p, '150,00')
  assert.equal(await people(p).inputValue(), '3')
  assert.ok(await action(p).isEnabled())
})

test('tapping the mobile estimate cannot toggle a service behind it', async (t) => {
  const catalog = Array.from({ length: 15 }, (_, i) => ({
    ...service,
    id: i + 1,
    name: 'Usluga ' + (i + 1),
  }))
  const p = await customer(t, { '/api/vessels/5/services/': (send) => send(catalog) })
  await p.setViewportSize({ width: 320, height: 680 })
  await restore(p)
  await total(p, '185,00')
  const estimate = p.getByText(/Procjena cijene ·/)
  const options = p.getByRole('checkbox')
  await estimate.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 76))
  const list = p.getByRole('group', { name: 'Odabir dodatnih usluga' })
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  assert.ok(await list.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollTop > 0))
  const box = await estimate.boundingBox()
  assert.ok(box.y >= 60)
  const target = await options.last().boundingBox()
  assert.ok(target.y >= box.y + box.height && target.y + target.height <= 680)
  await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  assert.equal(await p.getByRole('checkbox', { checked: true }).count(), 1)
  assert.ok(await options.first().isChecked())
  await total(p, '185,00')
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('switching accounts while the form is open blocks submission and drops the incoming selection', async (t) => {
  let active = 862
  let gate
  let posts = 0
  const p = await customer(t, {
    '/api/auth/me/': async (send) => {
      if (gate) await gate.promise
      return send({
        id: active,
        first_name: active === 862 ? 'Eva' : 'Mia',
        last_name: 'Test',
        email: active + '@example.com',
        role: 'KORISNIK',
      })
    },
    [post]: (send) => {
      posts++
      return send(saved, 201)
    },
  })
  await p.goto(detail + dates)
  await cleaning(p).check()
  await continueToRequest(p).click()
  await total(p, '185,00')
  await people(p).fill('3')
  assert.ok(await action(p).isEnabled())
  gate = Promise.withResolvers()
  active = 995
  const check = p.waitForRequest('**/api/auth/me/')
  await p.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await check
  try {
    await action(p).and(p.locator(':disabled')).waitFor()
    await people(p).press('Enter')
  } finally {
    gate.resolve()
  }
  await p.getByText('Mia Test', { exact: true }).waitFor()
  for (const reload of [false, true]) {
    if (reload) await p.reload()
    await cleaning(p).waitFor()
    assert.equal(await people(p).inputValue(), '')
    assert.ok(!(await cleaning(p).isChecked()))
    assert.equal(await p.getByText('Termin je dostupan.').count(), 0)
    assert.ok(await action(p).isDisabled())
  }
  assert.equal(posts, 0)
})

test('an account conflict refreshes the session and a new submission uses the new customer ID', async (t) => {
  let active = 862
  const ids = []
  const p = await customer(t, {
    '/api/auth/me/': (send) =>
      send({
        id: active,
        first_name: active === 862 ? 'Eva' : 'Mia',
        last_name: 'Test',
        email: active + '@example.com',
        role: 'KORISNIK',
      }),
    [post]: (send, _, route) => {
      const id = route.request().postDataJSON().expected_customer_id
      ids.push(id)
      return id === active
        ? send(saved, 201)
        : send({ code: 'account_changed', detail: 'Prijavljeni račun se promijenio.' }, 409)
    },
  })
  await restore(p)
  await people(p).fill('4')
  await total(p, '185,00')
  active = 995
  await action(p).click()
  await p.getByText('Mia Test', { exact: true }).waitFor()
  await cleaning(p).waitFor()
  assert.equal(await people(p).inputValue(), '')
  assert.ok(!(await cleaning(p).isChecked()))
  await day(p, 12).click()
  await day(p, 13).click()
  await people(p).fill('4')
  await action(p).click()
  await p.getByRole('link', { name: 'Otvori zahtjev #92' }).waitFor()
  assert.deepEqual(ids, [862, 995])
})

test('two request history entries for one vessel keep independent edits through Back, reload and Forward', async (t) => {
  const p = await customer(t)
  await p.goto(detail + dates)
  await continueToRequest(p).click()
  await p.waitForURL(path)
  await total(p, '150,00')
  await cleaning(p).check()
  await people(p).fill('2')
  await total(p, '185,00')
  await p.goto(detail + '?start_date=2027-06-21&end_date=2027-06-22')
  await continueToRequest(p).click()
  await people(p).fill('4')
  await total(p, '150,00')
  await p.goBack()
  await p.waitForURL('**/plovila/5?*')
  await p.goBack()
  for (const reload of [false, true]) {
    if (reload) await p.reload()
    await total(p, '185,00')
    assert.equal(await people(p).inputValue(), '2')
    assert.ok(await cleaning(p).isChecked())
    assert.match(await button(p, /Datum preuzimanja/).innerText(), /12\. lip/)
  }
  await p.goForward()
  await p.waitForURL('**/plovila/5?*')
  await p.goForward()
  await total(p, '150,00')
  assert.equal(await people(p).inputValue(), '4')
  assert.ok(!(await cleaning(p).isChecked()))
  assert.match(await button(p, /Datum preuzimanja/).innerText(), /21\. lip/)
})

test('the mobile total stays visible when the header covers the upper estimate and services change', async (t) => {
  const catalog = Array.from({ length: 3 }, (_, i) => ({
    ...service,
    id: i + 1,
    name: 'Dodatna usluga ' + (i + 1),
    description: 'Usluga za sve putnike tijekom cijeloga najma.',
  }))
  const p = await customer(t, {
    '/api/vessels/5/services/': (send) => send(catalog),
    [quote]: (send, params) => {
      const price = 35 * params.get('services').split(',').length
      return send({
        available: true,
        days: 1,
        daily_price: '150.00',
        services_total: price.toFixed(2),
        total: (150 + price).toFixed(2),
      })
    },
  })
  await p.setViewportSize({ width: 320, height: 568 })
  await restore(p)
  await total(p, '185,00')
  await p
    .getByRole('group', { name: 'Odabir dodatnih usluga' })
    .evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 78))
  await p.getByRole('checkbox').nth(1).check()
  await total(p, '220,00')
  await p.getByRole('checkbox').last().check()
  await total(p, '255,00')
  const box = await p.getByText(/Ukupno 255/).boundingBox()
  assert.ok(box.y >= 60 && box.y + box.height <= 568)
})

for (const [status, edited] of [
  [201, false],
  [400, false],
  [400, true],
]) {
  test(
    'linked drafts handle a late ' +
      status +
      ' after returning to the original form' +
      (edited ? ' with changed passengers' : ''),
    async (t) => {
      const gate = Promise.withResolvers()
      const p = await customer(t, {
        [post]: async (send) => {
          await gate.promise
          return status === 201
            ? send(saved, 201)
            : send(
                {
                  code: 'invalid',
                  detail: 'Provjerite unos.',
                  errors: { number_of_people: ['Smanjite broj putnika.'] },
                },
                400,
              )
        },
      })
      t.after(() => gate.resolve())
      await restore(p)
      await people(p).fill('4')
      await resumeRequest(p)
      const started = p.waitForRequest((req) => new URL(req.url()).pathname === post)
      await action(p).click()
      await started
      await p.goBack()
      await p.waitForURL(detail)
      await p.goBack()
      await p.waitForURL(path)
      await p.getByText(/Nije poznato je li zahtjev spremljen/).waitFor()
      if (edited) await people(p).fill('2')
      gate.resolve()
      if (status === 201) {
        await p.getByRole('link', { name: 'Otvori zahtjev #92' }).waitFor()
        assert.equal(
          await p.evaluate(
            () =>
              Object.keys(sessionStorage).filter((key) => key.startsWith('chartit:request:862:5:'))
                .length,
          ),
          0,
        )
      } else {
        await action(p).and(p.locator(':enabled')).waitFor()
        assert.equal(await people(p).inputValue(), edited ? '2' : '4')
        assert.equal(await p.getByText(/Nije poznato je li zahtjev spremljen/).count(), 0)
        const message = p.getByText('Smanjite broj putnika.', { exact: true })
        if (edited) {
          await p.getByText(/Zahtjev nije spremljen/).waitFor()
          assert.equal(await message.count(), 0)
          assert.notEqual(await people(p).getAttribute('aria-invalid'), 'true')
        } else {
          await message.waitFor()
          await people(p).and(p.locator(':focus')).waitFor()
          assert.equal(await people(p).getAttribute('aria-invalid'), 'true')
        }
        await people(p).fill('3')
        await message.waitFor({ state: 'hidden' })
        assert.equal(await p.getByText(/Zahtjev nije spremljen/).count(), 0)
      }
    },
  )
}

for (const pending of [true, false]) {
  const scenario = pending ? 'Back during submission' : 'Forward after 504'
  test('linked drafts prevent duplicate submission on ' + scenario, async (t) => {
    const posts = []
    const gate = Promise.withResolvers()
    const p = await customer(t, {
      [post]: async (send, _, route) => {
        posts.push(route.request().postDataJSON())
        if (pending && posts.length === 1) await gate.promise
        return send({ code: 'timeout', detail: 'Prekid' }, 504)
      },
    })
    const warning = p.getByText(/Nije poznato je li zahtjev spremljen/)
    async function moveTwice(direction) {
      await p[direction]()
      await p.waitForURL(detail)
      await p[direction]()
      await p.waitForURL(path)
      await people(p).waitFor()
    }
    try {
      await restore(p)
      await people(p).fill('3')
      await resumeRequest(p)
      await total(p, '185,00')
      if (!pending) await moveTwice('goBack')
      const first = p.waitForRequest((req) => new URL(req.url()).pathname === post)
      await action(p).click()
      await first
      if (!pending) await warning.waitFor()
      await moveTwice(pending ? 'goBack' : 'goForward')
      await p
        .getByText(/Ukupno 185,00|Nije poznato je li zahtjev spremljen|Slanje zahtjeva…/)
        .first()
        .waitFor()
      const submit = button(p, /Pošalji zahtjev|Slanje zahtjeva…/)
      assert.ok(await submit.isDisabled(), scenario + ' re-enabled the linked draft')
      if (!pending) await warning.waitFor()
      if (await people(p).isEnabled()) await people(p).press('Enter')
      assert.equal(posts.length, 1)
    } finally {
      gate.resolve()
    }
  })
}
