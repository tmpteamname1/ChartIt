import assert from 'node:assert/strict'
import { test } from 'node:test'
import { action, button, dates, day, detail, forecast, setup } from './vesselBrowser.mjs'

const endpoint = '/api/vessels/5/weather/'
const weather = (page) => page.getByRole('region', { name: 'Vremenska prognoza' })

test('seven days by default, then selected dates including return and missing days on mobile', async (t) => {
  const page = await setup(t, {
    [endpoint]: (send, params) => send(forecast(params, '2027-06-14')),
  })
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto(detail)
  const block = weather(page)
  const cards = block.getByRole('listitem')
  await cards.nth(6).waitFor()
  await block.getByText('Split · 5.–11. 6. 2027.').waitFor()
  await block.getByText(/danas i idućih šest dana/).waitFor()
  assert.equal(await cards.count(), 7)
  assert.match(await cards.first().textContent(), /5\. 6\..*27,5 °C.*12 km\/h.*sunčano/)
  assert.equal(await block.getByRole('link').getAttribute('href'), 'https://open-meteo.com/')
  assert(await block.getByRole('list').evaluate((el) => el.scrollWidth > el.clientWidth))
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  await day(page, 12).click()
  await day(page, 17).click()
  await block.getByText('Za 15.–17. 6. prognoza još nije dostupna.').waitFor()
  await block.getByText('Split · 12.–17. 6. 2027.').waitFor()
  assert.equal(await cards.count(), 6)
  assert.equal(await block.getByText('sunčano').count(), 3)
  assert.match(await cards.last().textContent(), /17\. 6\..*–.*–.*–/)
  assert.equal(await block.getByText(/danas i idućih/).count(), 0)
})

for (const { clock, until, notices } of [
  { clock: '2027-06-06', until: '2027-06-11', notices: [] },
  { clock: '2027-06-04', until: '2027-06-10', notices: ['Za 11. 6. prognoza još nije dostupna.'] },
]) {
  test('default dates follow the server when the device shows ' + clock, async (t) => {
    const page = await setup(t, {
      [endpoint]: (send, params) => send(forecast(params, until)),
    })
    await page.clock.setFixedTime(new Date(clock + 'T12:00:00Z'))
    await page.goto(detail)
    const block = weather(page)
    await block.getByRole('listitem').nth(6).waitFor()
    assert.equal(await block.getByText('Split · 5.–11. 6. 2027.').count(), 1)
    assert.deepEqual(await block.getByText(/^Za /).allTextContents(), notices)
  })
}

test('out-of-range dates are distinct from a service failure', async (t) => {
  const page = await setup(t)
  await page.goto(detail + '?start_date=2027-12-29&end_date=2028-01-03')
  const block = weather(page)
  await block.getByText('Split · 29. 12. 2027. – 3. 1. 2028.').waitFor()
  await block
    .getByRole('status')
    .filter({ hasText: 'Prognoza za odabrane datume još nije dostupna' })
    .waitFor()
  assert.equal(await block.getByRole('button').count(), 0)
  assert.equal(await block.getByRole('listitem').count(), 0)
})

test('long rentals respect the API limit and show the whole unavailable period', async (t) => {
  const page = await setup(t)
  await page.goto(detail + '?start_date=2027-06-05&end_date=2027-07-14')
  const block = weather(page)
  await block.getByText('Za 21. 6. – 14. 7. prognoza još nije dostupna.').waitFor()
  assert.equal(await block.getByRole('listitem').count(), 31)
})

for (const failure of ['503', 'network']) {
  test(
    'weather ' + failure + ' leaves booking usable and retry restores the forecast',
    async (t) => {
      let fail = true
      const page = await setup(t, {
        [endpoint]: (send, params, route) => {
          if (!fail) return send(forecast(params))
          if (failure === 'network') return route.abort()
          return send(
            { code: 'weather_unavailable', detail: 'Prognoza trenutačno nije dostupna.' },
            503,
          )
        },
      })
      await page.goto(detail + dates)
      const block = weather(page)
      await block.getByRole('alert').getByText('Prognoza trenutačno nije dostupna.').waitFor()
      await page.getByText('Procjena ukupno').waitFor()
      assert(await action(page).isEnabled())
      assert(await day(page, 14).isEnabled())
      fail = false
      await button(block, 'Pokušaj ponovno').click()
      await block.getByText('sunčano').first().waitFor()
      assert.equal(await block.getByRole('listitem').count(), 2)
    },
  )
}

test('a pending default forecast does not block date selection or overwrite newer results', async (t) => {
  const pending = Promise.withResolvers()
  const page = await setup(t, {
    [endpoint]: (send, params) => {
      if (params.has('start_date')) return send(forecast(params))
      pending.resolve(() => send(forecast(params)))
    },
  })
  await page.goto(detail)
  const block = weather(page)
  await block.getByText('Učitavanje prognoze...').waitFor()
  const finishDefault = await pending.promise
  await day(page, 12).click()
  await day(page, 13).click()
  await block.getByText('sunčano').first().waitFor()
  await finishDefault()
  assert.deepEqual(await block.locator('time').allTextContents(), ['12. 6.', '13. 6.'])
})
