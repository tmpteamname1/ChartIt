import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canPickUp,
  conflict,
  extendedLimit,
  firstFreePickupDate,
  hasFreeDates,
  lastReturn,
  latestReturn,
  periodDays,
  searchPeriod,
} from '../src/utils/rentalPeriod.ts'
import {
  clearPublicSelection,
  clearReservationDraft,
  readHistoryReservationDraft,
  readPublicSelection,
  readReservationDraft,
  reservationDraftKey,
  savePublicSelection,
  saveReservationDraft,
} from '../src/utils/reservationDraft.ts'
import {
  appliedFilters,
  MAX_DAILY_PRICE,
  parsePriceParam,
  resultRangeSummary,
} from '../src/utils/vesselSearch.ts'

const period = (start_date, end_date) => ({ start_date, end_date })
const today = '2027-06-01'
const busy = [period('2027-06-08', '2027-06-12'), period('2027-06-17', '2027-06-21')]

test('a return can coincide with the next pickup, including a one-day rental', () => {
  assert.equal(canPickUp('2027-06-08', busy), false)
  assert.equal(canPickUp('2027-06-11', busy), false)
  assert.equal(canPickUp('2027-06-12', busy), true)
  assert.equal(conflict(period('2027-06-12', '2027-06-17'), busy), undefined)
  assert.equal(conflict(period('2027-06-16', '2027-06-17'), busy), undefined)
})

test('free endpoints do not make a range spanning a busy period available', () => {
  assert.equal(conflict(period('2027-06-07', '2027-06-12'), busy), busy[0])
  assert.equal(conflict(period('2027-06-12', '2027-06-18'), busy), busy[1])
})

test('the calendar detects full coverage even for unsorted and overlapping periods', () => {
  const through = lastReturn(today)
  const full = [period('2027-06-12', through), period('2027-05-30', '2027-06-12'), ...busy]
  assert.equal(hasFreeDates(today, full), false)
  assert.equal(hasFreeDates(today, [period(today, '2028-05-31')]), true)
  assert.equal(hasFreeDates(today, []), true)
  assert.equal(lastReturn('2028-02-29'), '2029-02-28')
})

test('real, ordered search dates can extend beyond the busy-period window', () => {
  const read = (start, end) => searchPeriod(new URLSearchParams(period(start, end)), today)
  assert.deepEqual(read(today, '2028-06-01'), period(today, '2028-06-01'))
  assert.deepEqual(read(today, '2028-06-02'), period(today, '2028-06-02'))
  assert.deepEqual(read('2029-01-01', '2029-01-04'), period('2029-01-01', '2029-01-04'))
  for (const [start, end] of [
    ['2027-05-31', '2027-06-02'],
    [today, today],
    ['2027-06-03', today],
    [today, '2027-06-31'],
    [today, ''],
  ])
    assert.deepEqual(read(start, end), period('', ''))
})

test('reservation drafts contain only the dates and service IDs for that vessel', () => {
  const saved = new Map()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      setItem: (key, value) => saved.set(key, JSON.parse(value)),
      getItem: (key) => (saved.has(key) ? JSON.stringify(saved.get(key)) : null),
      removeItem: (key) => saved.delete(key),
    },
  })
  saveReservationDraft({ vessel: 5, ...busy[0], services: [3, 7] })
  saveReservationDraft({ vessel: 8, ...busy[1] })
  assert.deepEqual(saved.get(reservationDraftKey(5)), { ...busy[0], services: [3, 7] })
  assert.deepEqual(saved.get(reservationDraftKey(8)), { ...busy[1], services: [] })
  assert.deepEqual(readReservationDraft(5, today), { ...busy[0], services: [3, 7] })
  assert.equal(readReservationDraft(5, '2027-06-09'), null)
  clearReservationDraft(5)
  assert.equal(readReservationDraft(5, today), null)
})

test('readReservationDraft ignores invalid, malformed or inaccessible storage', () => {
  const raw = new Map([
    [reservationDraftKey(1), '{bad json'],
    [
      reservationDraftKey(2),
      JSON.stringify({ start_date: '2027-06-12', end_date: '2027-06-12', services: [] }),
    ],
    [
      reservationDraftKey(3),
      JSON.stringify({
        start_date: '2027-06-12',
        end_date: '2027-06-13',
        services: [2, -1, 2, 'x'],
      }),
    ],
  ])
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key) => raw.get(key) ?? null,
      removeItem: (key) => raw.delete(key),
    },
  })
  assert.equal(readReservationDraft(1, today), null)
  assert.equal(readReservationDraft(2, today), null)
  assert.deepEqual(readReservationDraft(3, today), {
    start_date: '2027-06-12',
    end_date: '2027-06-13',
    services: [2],
  })
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    },
  })
  assert.equal(readReservationDraft(3, today), null)
  assert.doesNotThrow(() => clearReservationDraft(3))
})

test('readHistoryReservationDraft validates vessel identity and draft fields', () => {
  const valid = {
    reservationDraft: {
      vessel: 5,
      start_date: '2027-06-12',
      end_date: '2027-06-13',
      services: [1, 3, 1],
    },
  }
  assert.deepEqual(readHistoryReservationDraft(valid, 5, today), {
    start_date: '2027-06-12',
    end_date: '2027-06-13',
    services: [1, 3],
  })
  assert.equal(readHistoryReservationDraft(valid, 6, today), null)
  assert.equal(readHistoryReservationDraft(valid, 5, '2027-06-13'), null)
  assert.equal(readHistoryReservationDraft({ reservationDraft: 'invalid' }, 5, today), null)
  assert.equal(readHistoryReservationDraft(null, 5, today), null)
})

test('only a valid price snapshot for an unchanged draft survives history restoration', () => {
  const snapshot = { price: '15000/3500/18500', changed: true }
  const draft = {
    vessel: 5,
    start_date: '2027-06-12',
    end_date: '2027-06-13',
    services: [1],
    snapshot,
  }
  const restore = (changes) =>
    readHistoryReservationDraft({ reservationDraft: { ...draft, ...changes } }, 5, today)
  assert.deepEqual(restore({}).snapshot, snapshot)
  assert.equal(restore({ services: [1, -2] }).snapshot, undefined)
  assert.equal(restore({ end_date: '' }).snapshot, undefined)
  assert.equal(restore({ snapshot: { price: 'invalid', changed: true } }).snapshot, undefined)
  assert.equal(restore({ snapshot: { ...snapshot, changed: 'false' } }).snapshot, undefined)
})

test('firstFreePickupDate, periodDays and extendedLimit cover PR 4 calendar helpers', () => {
  assert.equal(firstFreePickupDate(today, busy), today)
  assert.equal(
    firstFreePickupDate('2027-06-08', [period('2027-06-08', '2027-06-12')]),
    '2027-06-12',
  )
  assert.equal(periodDays('2027-06-12', '2027-06-17'), 5)
  assert.equal(periodDays('2027-06-12', '2027-06-12'), 0)
  assert.equal(extendedLimit(today, period('2027-06-12', '2027-06-17')), lastReturn(today))
  assert.equal(extendedLimit(today, period('2029-01-04', '2029-01-05')), '2029-03-01')
})

test('parsePriceParam validates decimals, scientific notation and maximum amount', () => {
  assert.deepEqual(parsePriceParam(''), {})
  assert.deepEqual(parsePriceParam('250,75'), { value: 250.75, raw: '250.75' })
  assert.deepEqual(parsePriceParam(String(MAX_DAILY_PRICE)), {
    value: MAX_DAILY_PRICE,
    raw: '99999999.99',
  })
  assert.ok(parsePriceParam('1e10').error)
  assert.ok(parsePriceParam('100000000').error)
  assert.ok(parsePriceParam('-5').error)
  assert.ok(parsePriceParam('12.345').error)
})

test('appliedFilters merges price range and labels missing lookup ids clearly', () => {
  const chips = appliedFilters(
    { port: 99, category: 88, company: 77, min_price: 100, max_price: 300 },
    [{ id: 1, name: 'Split' }],
    [{ id: 2, name: 'Jedrilica' }],
    [{ id: 3, name: 'Jadran' }],
  )
  assert.deepEqual(
    chips.map((c) => [c.key, c.label]),
    [
      ['port', 'Nedostupna luka'],
      ['category', 'Nedostupna kategorija'],
      ['company', 'Nedostupna tvrtka'],
      ['price_range', '100,00\u00a0€ – 300,00\u00a0€ / dan'],
    ],
  )
  assert.equal(resultRangeSummary(44, 1, 24), '1–24 od 44 plovila')
  assert.equal(resultRangeSummary(44, 2, 24), '25–44 od 44 plovila')
  assert.equal(resultRangeSummary(10, 1, 24), '10 plovila')
})

test('public selection saves and restores vessel name, dates and services', () => {
  const saved = new Map()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      setItem: (key, value) => saved.set(key, value),
      getItem: (key) => saved.get(key) ?? null,
      removeItem: (key) => saved.delete(key),
    },
  })
  savePublicSelection({
    vessel: 5,
    vesselName: 'Bonaca',
    start_date: '2027-06-12',
    end_date: '2027-06-15',
    services: [2, 2, -1],
  })
  assert.deepEqual(readPublicSelection(5, today), {
    vessel: 5,
    vesselName: 'Bonaca',
    start_date: '2027-06-12',
    end_date: '2027-06-15',
    services: [2],
  })
  clearPublicSelection(5)
  assert.equal(readPublicSelection(5, today), null)
})

test('search and drafts stop at the same inclusive return boundary as the busy calendar', () => {
  const limit = latestReturn(today)
  assert.equal(limit, '2032-05-30')
  const accepted = period('2032-05-29', limit)
  const outside = period(limit, '2032-05-31')
  assert.deepEqual(searchPeriod(new URLSearchParams(accepted), today), accepted)
  assert.equal(extendedLimit(today, accepted), limit)
  assert.deepEqual(searchPeriod(new URLSearchParams(outside), today), period('', ''))
  assert.equal(
    readHistoryReservationDraft(
      { reservationDraft: { vessel: 5, ...outside, services: [] } },
      5,
      today,
    ),
    null,
  )
})

test('savePublicSelection returns false and clears stale entries on QuotaExceededError', () => {
  const saved = new Map()
  let failWrites = false
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      setItem: (key, value) => {
        if (failWrites) throw new DOMException('Quota exceeded', 'QuotaExceededError')
        saved.set(key, value)
      },
      getItem: (key) => saved.get(key) ?? null,
      removeItem: (key) => saved.delete(key),
    },
  })
  assert.equal(
    savePublicSelection({
      vessel: 5,
      vesselName: 'Bonaca',
      start_date: '2027-06-12',
      end_date: '2027-06-13',
      services: [],
      originSearch: 'start_date=2027-06-12&end_date=2027-06-13&people=2',
    }),
    true,
  )
  assert.equal(
    readPublicSelection(5, today)?.originSearch,
    'start_date=2027-06-12&end_date=2027-06-13&people=2',
  )
  failWrites = true
  assert.equal(
    savePublicSelection({
      vessel: 5,
      vesselName: 'Bonaca',
      start_date: '2027-06-14',
      end_date: '2027-06-15',
      services: [1],
    }),
    false,
  )
  assert.equal(readPublicSelection(5, today), null)
})
