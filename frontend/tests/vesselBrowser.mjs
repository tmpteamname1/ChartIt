// Run from frontend with npm test after npx playwright install --only-shell chromium.
import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { chromium } from 'playwright'
import { build } from 'vite'
import { formatDate } from '../src/utils/format.ts'

export const origin = 'http://localhost:5173'
export const detail = '/plovila/5'
export const dates = '?start_date=2027-06-12&end_date=2027-06-13'
export const service = { id: 1, name: 'Završno čišćenje', price: '35.00' }
export const tiles = 'https://tile.openstreetmap.org/**'
export function forecast(params, until = '2027-06-20') {
  const start = params.get('start_date') ?? '2027-06-05'
  const end = params.get('end_date') ?? '2027-06-11'
  const days = []
  for (let time = Date.parse(start); time <= Date.parse(end); time += 86400000) {
    const date = new Date(time).toISOString().slice(0, 10)
    days.push({
      date,
      temperature_max: date <= until ? '27.5' : null,
      temperature_min: date <= until ? '19.0' : null,
      wind_speed_max: date <= until ? '12.0' : null,
      condition: date <= until ? 'sunčano' : null,
    })
  }
  return {
    port: { id: 1, name: 'Split' },
    forecast_until: start > until ? null : end < until ? end : until,
    days,
  }
}
const serveTile = (route) =>
  route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
  })
const list = (results) => ({ results, count: 41, next: null, previous: null })
export const vessel = (id) => ({
  id,
  name: 'Plovilo ' + id,
  category: { name: 'Jedrilica' },
  home_port: { id: 1, name: 'Split', latitude: '43.508133', longitude: '16.440193' },
  company: { id, name: 'Tvrtka ' + id, email: id + '@example.com', phone: '12345' },
  length_m: '12.50',
  daily_price: '150.00',
  year_built: 2020,
  cabins: 1,
  max_people: 4,
  photos: [],
  thumbnail: null,
  description: 'Opis',
  equipment: 'GPS',
})

let browser
const assets = new Map()
before(async () => {
  // Replace only the pending reservation endpoints in the test build. Keep the
  // real API client, query keys, routing and mounted application throughout.
  const bundle = await build({
    logLevel: 'silent',
    // Include React's development checks for duplicate sibling keys.
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    build: { write: false },
    plugins: [
      {
        name: 'reservation-test-api',
        enforce: 'pre',
        load(id) {
          if (!id.replaceAll('\\', '/').endsWith('/src/api/mocks/reservations.ts')) return
          return `import {apiGet,apiPost,toQueryString} from '../client'
        export const reservationMock = {
          createReservationRequest: (data) => apiPost('/api/reservation-requests/',data),
          getMyReservations: (filters, page, signal) => apiGet('/api/my-reservations/'+toQueryString({...filters,page}),signal),
          getMyReservation: (id, signal) => apiGet('/api/my-reservations/'+id+'/',signal),
          cancelMyReservation: (id) => apiPost('/api/my-reservations/'+id+'/cancel/',{}),
          getBusyPeriods: (id, signal) => apiGet('/api/vessels/'+id+'/busy-periods/',signal),
          getVesselServices: (id, signal) => apiGet('/api/vessels/'+id+'/services/',signal),
          getQuote: (params, signal) => apiGet('/api/reservation-quotes/?'+new URLSearchParams(params),signal),
          getSchedule: async () => [],
        }`
        },
      },
    ],
  })
  for (const file of bundle.output) assets.set('/' + file.fileName, file.code ?? file.source)
  browser = await chromium.launch()
})
after(async () => browser?.close())

export async function setup(t, overrides = {}) {
  const page = await browser.newPage({ baseURL: origin })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (/same key/.test(message.text())) errors.push(message.text())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.clock.setFixedTime(new Date('2027-06-05T12:00:00Z'))
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (!path.startsWith('/api/')) {
      const contentType = path.endsWith('.js')
        ? 'text/javascript'
        : path.endsWith('.css')
          ? 'text/css'
          : 'text/html'
      return route.fulfill({ contentType, body: assets.get(path) ?? assets.get('/index.html') })
    }
    const send = (json, status = 200) => route.fulfill({ status, json })
    if (overrides[path]) return overrides[path](send, url.searchParams, route)
    if (path.endsWith('/weather/')) return send(forecast(url.searchParams))
    switch (path) {
      case '/api/auth/me/':
        return send({}, 401)
      case '/api/vessels/':
        return send(list([vessel(5), vessel(6)]))
      case '/api/companies/':
        return send(list([]))
      case '/api/vessels/5/':
        return send(vessel(5))
      case '/api/vessels/6/':
        return send(vessel(6))
      case '/api/companies/5/':
        return send({ ...vessel(5).company, address: 'Split' })
      case '/api/vessels/5/services/':
        return send([service])
      case '/api/reservation-quotes/': {
        const selected = url.searchParams.get('services')
        return send({
          available: true,
          days: 1,
          daily_price: '150.00',
          services_total: selected ? '35.00' : '0.00',
          total: selected ? '185.00' : '150.00',
        })
      }
      default:
        return send([])
    }
  })
  await page.route(tiles, serveTile)
  return page
}

export const button = (page, name) => page.getByRole('button', { name })
export const action = (page) => button(page, 'Nastavi na zahtjev')
export const day = (page, n) =>
  button(page, new RegExp('^' + formatDate('2027-06-' + String(n).padStart(2, '0')) + ' ·'))
