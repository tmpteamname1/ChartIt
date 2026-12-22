import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { button, setup } from './vesselBrowser.mjs'

const path = '/tvrtka/statistika'
const session = (role = 'VLASNIK') => ({
  '/api/auth/me/': (send) =>
    send({ id: 1, first_name: 'Ana', last_name: 'Marić', email: 'ana@example.com', role }),
})

async function selectJuneDay(page, label, day) {
  await page.getByLabel(label, { exact: true }).press('Enter')
  await button(page, new RegExp('^' + day + ' lipnja 2027')).press('Enter')
  await page.locator('[data-dates-dropdown]').waitFor({ state: 'hidden' })
}

test('the current month, URL history and downloaded CSV follow the applied period', async (t) => {
  const page = await setup(t, session())
  await page.goto(path)
  await page.getByText('72 %').waitFor()
  await page.getByText('24', { exact: true }).waitFor()
  await page.getByText('18.420,00 €').waitFor()
  await page
    .getByRole('table', { name: 'Popularnost usluga' })
    .getByText('Završno čišćenje')
    .waitFor()
  await page
    .getByRole('table', { name: 'Najpopularnije kategorije plovila' })
    .getByText('Jedrilica')
    .waitFor()

  await selectJuneDay(page, 'Od', 12)
  await selectJuneDay(page, 'Do', 10)
  const apply = button(page, 'Prikaži razdoblje')
  await apply.press('Enter')
  const end = page.getByLabel('Do', { exact: true })
  assert(await end.evaluate((el) => el === document.activeElement))
  const error = page.getByText(/Završni datum mora biti/)
  await error.waitFor()
  assert.equal(await end.getAttribute('aria-describedby'), await error.getAttribute('id'))
  assert.equal(new URL(page.url()).search, '')

  await selectJuneDay(page, 'Do', 12)
  await error.waitFor({ state: 'hidden' })
  const downloading = page.waitForEvent('download')
  await button(page, 'Izvezi CSV').click()
  const file = await downloading
  assert.equal(file.suggestedFilename(), 'statistika-2027-06-01-2027-06-30.csv')
  const csv = await readFile(await file.path(), 'utf8')
  assert.deepEqual(csv.split('\r\n'), [
    '\uFEFFPokazatelj;Vrijednost',
    'Zauzetost plovila (%);72',
    'Broj rezervacija;24',
    'Ostvareni prihod (EUR);18420,00',
    '',
    'Usluga;Broj odabira',
    'Završno čišćenje;19',
    'Paket ručnika;12',
    'Daska za veslanje;7',
    '',
    'Kategorija;Broj rezervacija',
    'Jedrilica;15',
    'Katamaran;6',
    'Motorna jahta;3',
  ])

  await apply.click()
  await page.waitForURL(path + '?from=2027-06-12&to=2027-06-12')
  await page.reload()
  const start = page.getByLabel('Od', { exact: true })
  assert.equal(await start.innerText(), '12. 6. 2027.')
  await page.goBack()
  await page.waitForURL(path)
  assert.equal(await start.innerText(), '1. 6. 2027.')
})

test('a nonexistent date in a saved link cannot silently export the current month', async (t) => {
  const page = await setup(t, session())
  await page.goto(path + '?from=2027-02-01&to=2027-02-29')
  const apply = button(page, 'Prikaži razdoblje')
  const download = button(page, 'Izvezi CSV')
  const end = page.getByLabel('Do', { exact: true })
  assert.equal(await page.getByLabel('Od', { exact: true }).innerText(), '1. 2. 2027.')
  await page.getByText(/Odaberite završni datum/).waitFor()
  assert(await download.isDisabled())
  assert.equal(await page.getByRole('table').count(), 0)
  await apply.press('Enter')
  assert(await end.evaluate((el) => el === document.activeElement))
  await end.press('Enter')
  await button(page, '28 veljače 2027').click()
  await apply.click()
  await page.waitForURL(path + '?from=2027-02-01&to=2027-02-28')
  await page.getByText('Nema podataka za odabrano razdoblje.').waitFor()
})

test('incomplete links require confirmation before loading or exporting a corrected period', async (t) => {
  const page = await setup(t, session())
  const download = button(page, 'Izvezi CSV')
  await page.goto(path + '?from=&to=')
  await page.getByText(/Odaberite početni datum/).waitFor()
  await page.getByText(/Odaberite završni datum/).waitFor()
  assert(await download.isDisabled())

  await page.goto(path + '?to=2027-06-20')
  await page.getByText(/Odaberite početni datum/).waitFor()
  await selectJuneDay(page, 'Od', 10)
  assert(await download.isDisabled())
  assert.equal(await page.getByRole('table').count(), 0)
  await button(page, 'Prikaži razdoblje').click()
  await page.waitForURL(path + '?from=2027-06-10&to=2027-06-20')
  await page.getByText('72 %').waitFor()
  const downloading = page.waitForEvent('download')
  await download.click()
  assert.equal((await downloading).suggestedFilename(), 'statistika-2027-06-10-2027-06-20.csv')
})

test('empty periods offer a keyboard shortcut to the first field and no export', async (t) => {
  const page = await setup(t, session())
  await page.goto(path + '?from=2027-01-01&to=2027-01-31')
  await page.getByText('Nema podataka za odabrano razdoblje.').waitFor()
  assert(await button(page, 'Izvezi CSV').isDisabled())
  assert.equal(await page.getByRole('table').count(), 0)
  await button(page, 'Promijeni razdoblje').press('Enter')
  assert(
    await page
      .getByLabel('Od', { exact: true })
      .evaluate(
        (el) => el === document.activeElement && getComputedStyle(el).outlineStyle !== 'none',
      ),
  )
})

test('only owners can view statistics, for at most 366 days inclusive', async (t) => {
  const staff = await setup(t, session('DJELATNIK'))
  await staff.goto(path)
  await staff.getByRole('heading', { name: 'Nemate pristup' }).waitFor()
  const page = await setup(t, session())
  await page.goto(path + '?from=2027-01-01&to=2028-01-02')
  await page.getByText(/najviše 366 dana/).waitFor()
  assert(await button(page, 'Izvezi CSV').isDisabled())
  await page.goto(path + '?from=2027-01-01&to=2028-01-01')
  await page.getByText('72 %').waitFor()
})

test('at 320 px only the table frames scroll horizontally', async (t) => {
  const page = await setup(t, session())
  await page.setViewportSize({ width: 320, height: 680 })
  await page.goto(path)
  await page.getByText('Jedrilica').waitFor()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const frames = page.getByRole('region').filter({ has: page.getByRole('table') })
  assert.equal(await frames.count(), 2)
  for (const frame of await frames.all()) {
    assert(
      await frame.evaluate((el) => {
        el.scrollLeft = 50
        return el.scrollLeft > 0
      }),
    )
  }
  await selectJuneDay(page, 'Od', 15)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})
