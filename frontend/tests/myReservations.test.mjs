import assert from 'node:assert/strict'
import { test } from 'node:test'
import { button, setup } from './vesselBrowser.mjs'

const list = '/moje-rezervacije'
const detail = list + '/829'
const api = '/api/my-reservations/'
const item = api + '829/'
const cancel = item + 'cancel/'
const user = {
  id: 401,
  first_name: 'Eva',
  last_name: 'Test',
  email: 'eva@example.com',
  role: 'KORISNIK',
}
const reservation = {
  id: 829,
  status: 'CONFIRMED',
  status_note: '',
  start_date: '2027-06-12',
  end_date: '2027-06-15',
  created_at: '2027-06-01T10:00:00Z',
  picked_up_at: null,
  returned_at: null,
  number_of_people: 4,
  vessel: { id: 427, name: 'Adria 38' },
  pickup_port: { id: 401, name: 'Trogir' },
  company: { id: 681, name: 'Mali val', phone: '+385123456', email: 'info@malival.example' },
  services: [{ id: 512, name: 'Ručnici', price_at_booking: '29.95' }],
  daily_price: '100.00',
  total_price: '329.95',
  can_cancel: true,
}
const result = (results) => ({ results, count: results.length, next: null, previous: null })
const customer = (t, handlers) => setup(t, { '/api/auth/me/': (send) => send(user), ...handlers })
const filter = (p) => p.getByLabel('Filtriraj prema statusu')
const open = (p) => button(p, 'Otkaži rezervaciju')
const back = (p) => p.getByRole('main').getByRole('link', { name: 'Moje rezervacije' })

test('offline list and detail explain the pause and resume without a reload', async (t) => {
  const p = await customer(t, {
    [api]: (send) => send(result([reservation])),
    [item]: (send) => send(reservation),
  })
  await p.goto('/')
  const my = p.getByRole('link', { name: 'Moje rezervacije' })
  await my.waitFor()
  const paused = p.getByText(
    'Nema internetske veze. Učitavanje će se nastaviti kad se veza obnovi.',
  )
  for (const link of [my, p.getByRole('link', { name: /Detalji rezervacije #829/ })]) {
    await link.waitFor()
    await p.context().setOffline(true)
    await link.click()
    await paused.waitFor()
    assert.equal(await p.getByText(/Učitavanje podataka/).count(), 0)
    await p.context().setOffline(false)
    await paused.waitFor({ state: 'hidden' })
  }
  await open(p).waitFor()
})

test('filter and page survive reload and details, changing status resets the page', async (t) => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ ...reservation, id: 809 + i }))
  const p = await customer(t, {
    [api]: (send, params) => {
      const start = (Number(params.get('page')) - 1) * 20
      if (params.get('status') === 'REJECTED') return send(result([]))
      return send({ ...result(rows), results: rows.slice(start, start + 20) })
    },
    [item]: (send) => send(reservation),
  })
  await p.goto(list)
  await filter(p).selectOption('CONFIRMED')
  await button(p, 'Sljedeća stranica').click()
  await p.waitForURL('**/moje-rezervacije?status=CONFIRMED&page=2')
  await p.reload()
  await p.getByRole('row', { name: /Adria 38.*Potvrđena.*329,95/ }).waitFor()
  assert.equal(await filter(p).inputValue(), 'CONFIRMED')
  await p.getByRole('link', { name: /Detalji rezervacije #829/ }).click()
  await open(p).waitFor()
  await back(p).click()
  assert.equal(new URL(p.url()).search, '?status=CONFIRMED&page=2')
  await filter(p).selectOption('REJECTED')
  await button(p, 'Prikaži sve statuse').click()
  await p.getByRole('table').waitFor()
  assert.equal(new URL(p.url()).search, '')
  assert.equal(await p.getByRole('row').count(), 21)
})

test('mobile cards, stored prices and contacts, dialog focus, single POST and refreshed status', async (t) => {
  let booking = reservation
  let posts = 0
  const response = Promise.withResolvers()
  const p = await customer(t, {
    [api]: (send) => send(result([booking])),
    [item]: (send) => send(booking),
    [cancel]: async (send, _, route) => {
      assert.equal(route.request().method(), 'POST')
      posts++
      await response.promise
      booking = { ...booking, status: 'CANCELLED', can_cancel: false }
      return send(booking)
    },
  })
  await p.setViewportSize({ width: 320, height: 710 })
  await p.goto(list)
  const card = p.getByRole('article')
  await card.getByText('Potvrđena').waitFor()
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
  await card.getByRole('link').click()
  await open(p).waitFor()
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
  await p.getByText('3 dana × 100,00 € = 300,00 €').waitFor()
  const content = await p.getByRole('main').innerText()
  assert.doesNotMatch(content, /Cijena po danu|Datum izrade/)
  for (const value of [
    '#829',
    'Trogir',
    'Broj putnika',
    'Ručnici',
    '29,95',
    '329,95',
    'Mali val',
    'info@malival.example',
    '+385123456',
  ])
    assert(content.includes(value))
  assert.equal(
    await p.locator('dl div').filter({ hasText: 'Broj putnika' }).locator('dd').innerText(),
    '4',
  )
  await open(p).click()
  const dialog = p.getByRole('dialog')
  await dialog.getByText('Rezervacija #829').waitFor()
  await dialog.getByText('Adria 38').waitFor()
  for (const name of ['Zadrži rezervaciju', 'Da, otkaži']) {
    // The opening animation scales the dialog, but does not change the button layout.
    const [width, height] = await button(p, name).evaluate((el) => [
      el.offsetWidth,
      el.offsetHeight,
    ])
    assert(width >= 44 && height >= 44)
  }
  await dialog.getByText(/12\..*15\./).waitFor()
  await p.waitForFunction(() => document.activeElement.textContent === 'Zadrži rezervaciju')
  await p.keyboard.press('Enter')
  await p.waitForFunction(() => document.activeElement.textContent === 'Otkaži rezervaciju')
  assert.equal(posts, 0)
  await open(p).click()
  await button(p, 'Da, otkaži').evaluate((b) => {
    b.click()
    b.click()
  })
  await button(p, /Slanje zahtjeva/).waitFor()
  assert(await button(p, /Slanje zahtjeva/).isDisabled())
  await p.setViewportSize({ width: 320, height: 340 })
  response.resolve()
  const feedback = p.locator(':focus').getByText('Rezervacija je otkazana.')
  await feedback.waitFor()
  const box = await feedback.boundingBox()
  assert(box.y >= 0 && box.y + box.height <= 340)
  await p.getByText('Otkazana', { exact: true }).waitFor()
  assert.equal(posts, 1)
  assert.equal(await open(p).count(), 0)
  await back(p).click()
  await card.getByText('Otkazana').waitFor()
})

test('a concurrent rejection displays the server message and refetches the reservation', async (t) => {
  let booking = { ...reservation, status: 'REQUESTED' }
  const message = 'Tvrtka je u međuvremenu odbila zahtjev.'
  const p = await customer(t, {
    [item]: (send) => send(booking),
    [cancel]: (send) => {
      booking = { ...booking, status: 'REJECTED', status_note: 'Kvar motora', can_cancel: false }
      return send({ code: 'invalid_status_transition', detail: message, errors: null }, 409)
    },
  })
  await p.goto(detail)
  await p.getByText(/Zahtjev čeka odluku tvrtke/).waitFor()
  await button(p, 'Povuci zahtjev').click()
  await p.getByRole('dialog', { name: 'Povuci zahtjev' }).waitFor()
  await button(p, 'Da, povuci').click()
  await p.getByText('Odbijena', { exact: true }).waitFor()
  await p.getByText(message).waitFor()
  await p.getByText('Kvar motora').waitFor()
  assert.equal(await open(p).count(), 0)
})

test('a failed cancellation refreshes the status and requires a new confirmation', async (t) => {
  let posts = 0
  let refreshed = false
  const p = await customer(t, {
    [item]: (send) => {
      if (posts) refreshed = true
      return send(reservation)
    },
    [cancel]: (send) => {
      posts++
      return send({}, 500)
    },
  })
  await p.setViewportSize({ width: 320, height: 340 })
  await p.goto(detail)
  await open(p).scrollIntoViewIfNeeded()
  await open(p).click()
  await button(p, 'Da, otkaži').click()
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  const feedback = p
    .locator(':focus')
    .getByRole('alert')
    .filter({ hasText: /Otkazivanje nije potvrđeno/ })
  await feedback.waitFor()
  const box = await feedback.boundingBox()
  assert(box.y >= 0 && box.y + box.height <= 340)
  await open(p).click()
  await button(p, 'Zadrži rezervaciju').click()
  await p.waitForFunction(() => document.activeElement?.textContent === 'Otkaži rezervaciju')
  assert.equal(posts, 1)
  assert(refreshed)
})

test('a fast device clock cannot override the server allowing cancellation', async (t) => {
  let booking = reservation
  let posts = 0
  const p = await customer(t, {
    [item]: (send) => send(booking),
    [cancel]: (send) => {
      posts++
      booking = { ...booking, status: 'CANCELLED', can_cancel: false }
      return send(booking)
    },
  })
  await p.clock.setFixedTime(new Date('2027-06-12T10:00:00Z'))
  await p.goto(detail)
  await open(p).click()
  await button(p, 'Da, otkaži').click()
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(posts, 1)
  await p.getByText('Otkazana', { exact: true }).waitFor()
})

test('a temporary refresh failure retains details until retry, a 404 hides them', async (t) => {
  let status = 200
  const p = await customer(t, {
    [item]: (send) => send(status === 200 ? reservation : {}, status),
  })
  const refresh = () => p.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await p.goto(detail)
  await open(p).click()
  await button(p, 'Da, otkaži').waitFor()
  status = 503
  await refresh()
  await button(p, 'Pokušaj ponovno').waitFor()
  assert(await p.getByText(/Prikazani su posljednji poznati podaci/).isVisible())
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  assert(await p.getByText(reservation.company.email).isVisible())
  assert(await p.getByText(/329,95/).isVisible())
  assert.equal(await open(p).count(), 0)
  status = 200
  await button(p, 'Pokušaj ponovno').click()
  await open(p).waitFor()
  assert.equal(await p.getByRole('dialog').count(), 0)
  status = 404
  await refresh()
  await p.getByText('Traženi podaci nisu dostupni.').waitFor()
  assert.equal(await p.getByText(reservation.company.email).count(), 0)
  status = 503
  await refresh()
  await button(p, 'Pokušaj ponovno').waitFor()
  assert.equal(await p.getByText(reservation.company.email).count(), 0)
})

test('a dialog left open until Zagreb midnight closes without submitting a cancellation', async (t) => {
  let canCancel = true
  let posts = 0
  const p = await customer(t, {
    [item]: (send) => send({ ...reservation, can_cancel: canCancel }),
    [cancel]: (send) => {
      posts++
      return send({}, 409)
    },
  })
  await p.clock.install({ time: new Date('2027-06-11T21:59:30Z') })
  await p.goto(detail)
  await open(p).click()
  await button(p, 'Da, otkaži').waitFor()
  canCancel = false
  await p.clock.fastForward(35_000)
  await p.getByText(/Počelo je ugovoreno razdoblje/).waitFor()
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await open(p).count(), 0)
  assert.equal(posts, 0)
})

test('pickup day, collected vessel and terminal states have no cancellation button', async (t) => {
  let booking = { ...reservation, start_date: '2027-06-05', can_cancel: false, services: [] }
  const p = await customer(t, { [item]: (send) => send(booking) })
  await p.goto(detail)
  await p.getByText(/Počelo je ugovoreno razdoblje/).waitFor()
  await p.getByText('Nema odabranih usluga.').waitFor()
  assert.equal(await open(p).count(), 0)
  booking = { ...booking, picked_up_at: '2027-06-05T11:00:00Z' }
  await p.reload()
  await p.getByText(/Otkazivanje nije dostupno nakon preuzimanja/).waitFor()
  assert(await p.getByText('Plovilo preuzeto', { exact: true }).isVisible())
  assert.doesNotMatch(await p.getByRole('main').innerText(), /\d{2}:\d{2}/)
  assert.equal(await open(p).count(), 0)
  booking = { ...booking, status: 'COMPLETED', returned_at: '2027-06-15T10:00:00Z' }
  await p.reload()
  await p.getByText('Završeni najam').waitFor()
  assert.doesNotMatch(
    await p.getByRole('main').innerText(),
    /Plovilo preuzeto|Plovilo vraćeno|\d{2}:\d{2}/,
  )
  booking = {
    ...reservation,
    status: 'CANCELLED',
    can_cancel: false,
    status_note: 'Promjena plana',
  }
  await p.reload()
  await p.getByText('Promjena plana').waitFor()
  assert.equal(await p.getByText('Otkazivanje nije dostupno.').count(), 0)
  assert.equal(await open(p).count(), 0)
})

test('unavailable IDs, failed loads and empty data are distinct', async (t) => {
  let failed = true
  const p = await customer(t, {
    [api]: (send, params) => {
      if (params.get('page') === '2') return send({}, 404)
      if (failed) return send({}, 500)
      return send(result([]))
    },
    [item]: (send) => send({}, 404),
  })
  await p.goto(list + '?page=2')
  await button(p, 'Pokušaj ponovno').waitFor()
  assert.equal(new URL(p.url()).search, '')
  failed = false
  await button(p, 'Pokušaj ponovno').click()
  await p.getByRole('link', { name: 'Pretraži plovila' }).waitFor()
  for (const path of [detail, list + '/1e3']) {
    await p.goto(path)
    await p.getByText('Traženi podaci nisu dostupni.').waitFor()
    assert.equal(await p.getByRole('heading', { level: 1 }).count(), 1)
    assert.equal(await p.getByRole('heading', { level: 1, name: 'Detalji rezervacije' }).count(), 1)
    assert.equal(await open(p).count(), 0)
  }
})

test('all statuses and actions fit across breakpoints even with unbroken vessel names', async (t) => {
  const labels = {
    REQUESTED: 'Zahtjev',
    CONFIRMED: 'Potvrđena',
    REJECTED: 'Odbijena',
    CANCELLED: 'Otkazana',
    COMPLETED: 'Završeni najam',
  }
  const rows = Object.keys(labels).map((status, i) => ({
    ...reservation,
    status,
    id: 1000000 + i,
    vessel: { ...reservation.vessel, name: 'A'.repeat(80) },
    total_price: '99999999.99',
  }))
  const p = await customer(t, { [api]: (send) => send(result(rows)) })
  await p.goto(list)
  for (const width of [320, 375, 576, 767, 768, 820, 991, 992, 1280]) {
    await p.setViewportSize({ width, height: 720 })
    const entries = width < 768 ? p.getByRole('article') : p.locator('tbody tr')
    for (const [i, label] of Object.values(labels).entries()) {
      const row = entries.nth(i)
      const badge = row.getByText(label, { exact: true })
      await badge.waitFor()
      assert(await badge.evaluate((el) => el.scrollWidth <= el.clientWidth), label)
      const action = await row.getByRole('link').boundingBox()
      assert(action.x + action.width <= width && action.height >= 44, String(width))
    }
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width)
  }
})

test('tablet table keeps full status, dates and prices, mobile cards and details fit long values', async (t) => {
  const long = {
    ...reservation,
    status: 'COMPLETED',
    can_cancel: false,
    vessel: { id: 728, name: 'Bavaria Cruiser 46 – Sea Breeze' },
    total_price: '12255.00',
    services: [
      { id: 892, name: 'Posteljina i ručnici za sve putnike', price_at_booking: '150.00' },
    ],
    company: { ...reservation.company, email: 'rezervacije@jadran-charter.example' },
  }
  const p = await customer(t, {
    [api]: (send) => send(result([long])),
    [item]: (send) => send(long),
  })
  await p.goto(list)
  await p.setViewportSize({ width: 768, height: 720 })
  const row = p.getByRole('row', { name: /Bavaria/ })
  await row.waitFor()
  assert(await row.getByText('Završeni najam').evaluate((el) => el.scrollWidth <= el.clientWidth))
  for (const column of [1, 3]) {
    const lines = await row
      .locator('th,td')
      .nth(column)
      .evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return range.getClientRects().length
      })
    assert.equal(lines, 1)
  }
  await p.setViewportSize({ width: 320, height: 710 })
  await p.getByRole('article').getByRole('link').click()
  await p.getByText(long.company.email).waitFor()
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 320)
  const service = await p.getByText(long.services[0].name).boundingBox()
  const price = await p.getByText(/150,00/).boundingBox()
  assert.equal(service.y, price.y)
  assert(service.x + service.width <= price.x)
})

for (const status of [200, 409, 404, 403]) {
  test('cancellation response ' + status + ' survives a failed refresh', async (t) => {
    let posted = false
    const p = await customer(t, {
      [item]: (send) => (posted ? send({}, 500) : send(reservation)),
      [cancel]: (send) => {
        posted = true
        if (status === 200) return send({ ...reservation, status: 'CANCELLED', can_cancel: false })
        if (status === 404 || status === 403) return send({}, status)
        return send(
          {
            code: 'invalid_status_transition',
            detail: 'Status rezervacije se promijenio.',
            errors: null,
          },
          409,
        )
      },
    })
    await p.goto(detail)
    await open(p).click()
    await button(p, 'Da, otkaži').click()
    if (status === 404 || status === 403) {
      await p.getByText('Traženi podaci nisu dostupni.').waitFor()
      assert.equal(await p.getByText(reservation.company.email).count(), 0)
    } else {
      await button(p, 'Pokušaj ponovno').waitFor()
      if (status === 200) await p.getByText('Otkazana', { exact: true }).waitFor()
      await p
        .getByText(
          status === 200 ? 'Rezervacija je otkazana.' : 'Status rezervacije se promijenio.',
        )
        .waitFor()
    }
    assert.equal(await open(p).count(), 0)
  })
}

test('returning to the same details while cancellation is pending cannot submit again', async (t) => {
  let booking = reservation
  const response = Promise.withResolvers()
  const p = await customer(t, {
    [api]: (send) => send(result([booking])),
    [item]: (send) => send(booking),
    [cancel]: async (send) => {
      await response.promise
      booking = { ...reservation, status: 'CANCELLED', can_cancel: false }
      return send(booking)
    },
  })
  const link = p.getByRole('link', { name: /Detalji rezervacije #829/ })
  await p.goto(list)
  await link.click()
  await open(p).click()
  await button(p, 'Da, otkaži').click()
  await button(p, /Slanje zahtjeva/).waitFor()
  await p.goBack()
  await link.click()
  await button(p, /Slanje zahtjeva/).waitFor()
  assert(await button(p, /Slanje zahtjeva/).isDisabled())
  response.resolve()
  await p.getByText('Otkazana', { exact: true }).waitFor()
  assert.equal(await open(p).count(), 0)
})

test('a late first list response cannot overwrite a cancellation', async (t) => {
  const post = Promise.withResolvers()
  const reading = Promise.withResolvers()
  const oldList = Promise.withResolvers()
  let booking = reservation
  const p = await customer(t, {
    [item]: (send) => send(booking),
    [cancel]: async (send) => {
      await post.promise
      booking = { ...reservation, status: 'CANCELLED', can_cancel: false }
      return send(booking)
    },
    [api]: async (send, params) => {
      const snapshot = booking
      if (!params.has('status')) return send(result([snapshot]))
      if (snapshot === reservation) {
        reading.resolve()
        await oldList.promise
        return send(result([]))
      }
      return send(result([snapshot]))
    },
  })
  await p.goto(list)
  await p.getByRole('link', { name: /Detalji rezervacije #829/ }).click()
  await open(p).click()
  await button(p, 'Da, otkaži').click()
  await button(p, /Slanje zahtjeva/).waitFor()
  await p.goBack()
  await filter(p).selectOption('CANCELLED')
  await reading.promise
  post.resolve()
  try {
    await p.getByRole('row', { name: /Otkazana/ }).waitFor()
  } finally {
    oldList.resolve()
  }
  assert.equal(await p.getByRole('row', { name: /Potvrđena/ }).count(), 0)
})

test('details restore focus to the same entry and a rejected rental offers a valid search', async (t) => {
  const booking = {
    ...reservation,
    status: 'REJECTED',
    can_cancel: false,
    vessel: { ...reservation.vessel, current_name: 'Maestral' },
  }
  const p = await customer(t, {
    [api]: (send) => send(result([booking])),
    [item]: (send) => send(booking),
  })
  await p.goto(list + '?status=REJECTED')
  const openRow = p.getByRole('link', { name: /Detalji rezervacije #829/ })
  await openRow.click()
  await p.getByText(/Današnji naziv: Maestral/).waitFor()
  await p.getByText('Iznos iz zahtjeva').waitFor()
  assert.equal(
    await p.getByRole('link', { name: 'Pronađi drugo plovilo' }).getAttribute('href'),
    '/?start_date=2027-06-12&end_date=2027-06-15',
  )
  await p.getByRole('main').getByRole('link', { name: 'Moje rezervacije' }).click()
  await openRow.and(p.locator(':focus')).waitFor()
  assert.equal(new URL(p.url()).search, '?status=REJECTED')
})

test('a stale withdrawal leaves the confirmed booking until a separate cancellation', async (t) => {
  let booking = { ...reservation, status: 'REQUESTED' }
  const statuses = []
  const p = await customer(t, {
    [item]: (send) => send(booking),
    [cancel]: (send, _, route) => {
      statuses.push(route.request().postDataJSON().expected_status)
      if (statuses.length === 1) {
        booking = reservation
        return send(
          {
            code: 'invalid_status_transition',
            current_status: 'CONFIRMED',
            detail: 'Tvrtka je u međuvremenu potvrdila zahtjev. Rezervacija nije otkazana.',
          },
          409,
        )
      }
      booking = { ...booking, status: 'CANCELLED', withdrawn: false, can_cancel: false }
      return send(booking)
    },
  })
  await p.goto(detail)
  await button(p, 'Povuci zahtjev').click()
  await button(p, 'Da, povuci').click()
  await p.getByText(/Rezervacija nije otkazana/).waitFor()
  await p.getByText('Potvrđena', { exact: true }).waitFor()
  assert.deepEqual(statuses, ['REQUESTED'])
  assert.equal(await p.getByText('Zahtjev je povučen.').count(), 0)
  await open(p).click()
  await button(p, 'Da, otkaži').click()
  await p.getByText('Rezervacija je otkazana.').waitFor()
  assert.deepEqual(statuses, ['REQUESTED', 'CONFIRMED'])
})

test('background confirmation closes a withdrawal dialog without reusing the decision', async (t) => {
  let booking = { ...reservation, status: 'REQUESTED' }
  let posts = 0
  const p = await customer(t, {
    [item]: (send) => send(booking),
    [cancel]: (send) => {
      posts++
      return send({}, 409)
    },
  })
  await p.goto(detail)
  await button(p, 'Povuci zahtjev').click()
  await button(p, 'Da, povuci').waitFor()
  await p.context().setOffline(true)
  await p.waitForFunction(() => !navigator.onLine)
  booking = reservation
  await p.context().setOffline(false)
  await p.getByText('Potvrđena', { exact: true }).waitFor()
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(posts, 0)
  assert.ok(await open(p).isEnabled())
})
