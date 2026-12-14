import { COMPANY_ROLES } from '../../auth/roles'
import { getCurrentUser } from '../auth'
import { PAGE_SIZE, type Paginated } from '../catalog'
import { ApiError, toQueryString } from '../client'
import type {
  BusyPeriod,
  CompanyReservation,
  CompanyReservationCreate,
  CompanyReservationFilters,
  CompanyReservationVessel,
  CustomerLookup,
  MyReservation,
  MyReservationFilters,
  Quote,
  QuoteParams,
  ReservationRequestCreate,
  ReservationStatus,
  ScheduleEvent,
  VesselService,
} from '../reservations'
import {
  getActiveReservationVessel,
  listCatalogCompanies,
  listCatalogFleet,
  reservationVessel,
  vesselOption,
  type ReservationVessel,
} from './reservation-catalog'
import {
  demoAccounts,
  demoCompanyEmails,
  demoCustomer,
  demoServices,
  otherCustomer,
} from './reservation-fixtures'

type StoredReservation = Omit<CompanyReservation, 'can_cancel'>
type CompanyAction = 'confirm' | 'reject' | 'cancel' | 'pickup' | 'return'
type BookingInput = Omit<ReservationRequestCreate, 'expected_total'>
type DemoCompanyEmail = typeof demoCompanyEmails.adria | typeof demoCompanyEmails.kvarner

const DAY_MS = 86_400_000
const zagrebDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Zagreb',
  dateStyle: 'short',
})

function today(): string {
  return zagrebDate.format(new Date())
}

function dateMillis(date: string): number {
  return Date.parse(`${date}T00:00:00Z`)
}

function addDays(date: string, days: number): string {
  return new Date(dateMillis(date) + days * DAY_MS).toISOString().slice(0, 10)
}

function addCalendarYear(date: string): string {
  const next = new Date(dateMillis(date))
  const month = next.getUTCMonth()
  next.setUTCFullYear(next.getUTCFullYear() + 1)
  if (next.getUTCMonth() !== month) next.setUTCDate(0)
  return next.toISOString().slice(0, 10)
}

function daysBetween(start: string, end: string): number {
  return (dateMillis(end) - dateMillis(start)) / DAY_MS
}

function validateDate(value: string, field: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith('0000') ||
    !Number.isFinite(dateMillis(value)) ||
    addDays(value, 0) !== value
  ) {
    invalid(field, 'Unesite ispravan datum u formatu GGGG-MM-DD.')
  }
}

function validatePeriod({ start_date, end_date }: BusyPeriod) {
  validateDate(start_date, 'start_date')
  validateDate(end_date, 'end_date')
  if (start_date < today()) invalid('start_date', 'Početak najma ne može biti u prošlosti.')
  if (start_date >= end_date) invalid('end_date', 'Povrat mora biti nakon preuzimanja.')
}

function invalid(field: string, message: string): never {
  throw new ApiError(400, 'Uneseni podaci nisu ispravni.', 'invalid', { [field]: [message] })
}

function notFound(): never {
  throw new ApiError(404, 'Traženi podaci nisu dostupni.', 'not_found')
}

function forbidden(): never {
  throw new ApiError(403, 'Nemate dopuštenje za ovu radnju.', 'permission_denied')
}

function requireTransition(allowed: boolean, message: string) {
  if (!allowed) throw new ApiError(409, message, 'invalid_status_transition')
}

async function delay(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    function abort() {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, 180)
    signal?.addEventListener('abort', abort, { once: true })
  })
  signal?.throwIfAborted()
}

async function mockUser(signal?: AbortSignal) {
  signal?.throwIfAborted()
  const [user] = await Promise.all([getCurrentUser(signal), delay(signal)])
  signal?.throwIfAborted()
  if (!user) throw new ApiError(401, 'Potrebna je prijava.', 'not_authenticated')
  return user
}

async function requireCustomer(signal?: AbortSignal): Promise<CustomerLookup> {
  const { role, ...user } = await mockUser(signal)
  if (role !== 'KORISNIK') forbidden()
  const email = user.email.toLowerCase()
  const customer = demoAccounts.get(email)?.customer
  if (customer) return customer

  // The mock has no user directory, but /api/auth/me/ can verify the active account.
  demoAccounts.set(email, { role, customer: user })
  return user
}

async function requireCompany(signal?: AbortSignal) {
  const { role, email, first_name, last_name } = await mockUser(signal)
  if (!COMPANY_ROLES.includes(role)) forbidden()
  const accountEmail = email.toLowerCase()
  demoAccounts.set(accountEmail, { role })

  // The session has no company ID yet. Use a demo company for every staff account and
  // keep the second test login on a separate demo company for isolation checks.
  const companyEmail =
    accountEmail === 'test-vlasnik-2@example.com'
      ? demoCompanyEmails.kvarner
      : demoCompanyEmails.adria
  return { companyEmail, employee: { first_name, last_name } }
}

async function requireCompanyScope(signal?: AbortSignal) {
  const { companyEmail, employee } = await requireCompany(signal)
  const companyIds = await ensureDemoReservations(signal)
  return { companyId: companyIds.get(companyEmail), employee }
}

function findCustomer(email: string, field: 'email' | 'customer_email'): CustomerLookup {
  if (typeof email !== 'string') invalid(field, 'Unesite adresu e-pošte.')
  const account = demoAccounts.get(email.trim().toLowerCase())
  if (account && account.role !== 'KORISNIK') {
    invalid(field, 'Rezervacija se može stvoriti samo za korisnički račun.')
  }
  if (!account?.customer) {
    invalid(
      field,
      'Korisnik s tom adresom nije registriran. Osoba se prvo mora prijaviti Google računom.',
    )
  }
  return account.customer
}

async function publicVessel(id: number, signal?: AbortSignal): Promise<ReservationVessel> {
  const [vessel] = await Promise.all([getActiveReservationVessel(id, signal), delay(signal)])
  return vessel ?? notFound()
}

function servicesFor(vessel: ReservationVessel): VesselService[] {
  return demoServices.get(vessel.company.email.toLowerCase()) ?? []
}

function selectedServices(vessel: ReservationVessel, ids: number[]): VesselService[] {
  if (!Array.isArray(ids)) invalid('services', 'Pošaljite popis odabranih usluga.')
  const services = servicesFor(vessel)
  return [...new Set(ids)].map((id) => {
    const service = services.find((service) => service.id === id)
    if (!service) invalid('services', 'Odaberite aktivne usluge tvrtke kojoj plovilo pripada.')
    return service
  })
}

// Keep arithmetic in integer cents, including comparison against expected_total.
function cents(price: string): bigint {
  const [whole, fraction = ''] = price.split('.')
  return BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0'))
}

function amount(value: bigint): string {
  return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`
}

function calculatePrice(dailyPrice: string, period: BusyPeriod, services: VesselService[]) {
  const days = daysBetween(period.start_date, period.end_date)
  const servicesTotal = services.reduce((total, service) => total + cents(service.price), 0n)
  const total = cents(dailyPrice) * BigInt(days) + servicesTotal
  return {
    days,
    daily_price: dailyPrice,
    services_total: amount(servicesTotal),
    total: amount(total),
  }
}

function isActive(status: ReservationStatus): boolean {
  return status === 'REQUESTED' || status === 'CONFIRMED'
}

function canCustomerCancel(reservation: Pick<StoredReservation, 'status' | 'start_date'>): boolean {
  return isActive(reservation.status) && today() < reservation.start_date
}

function canCompanyCancel(reservation: StoredReservation): boolean {
  return isActive(reservation.status) && reservation.picked_up_at === null
}

function myReservation({
  customer: _customer,
  processed_by: _processedBy,
  ...data
}: StoredReservation): MyReservation {
  return structuredClone({ ...data, can_cancel: canCustomerCancel(data) })
}

function companyReservation(data: StoredReservation): CompanyReservation {
  return structuredClone({ ...data, can_cancel: canCompanyCancel(data) })
}

const seedDay = today()
let maintenanceVesselId: number | undefined
let seededCompanyIds: Map<string, number> | undefined
const reservations: StoredReservation[] = []
let nextId = 1

function busyPeriodsFor(vesselId: number): BusyPeriod[] {
  const periods = reservations.filter((row) => row.vessel.id === vesselId && isActive(row.status))
  if (maintenanceVesselId !== vesselId) return periods
  return [...periods, { start_date: addDays(seedDay, 30), end_date: addDays(seedDay, 37) }]
}

function isAvailable(vesselId: number, period: BusyPeriod): boolean {
  return !busyPeriodsFor(vesselId).some(
    (busy) => period.start_date < busy.end_date && busy.start_date < period.end_date,
  )
}

function saveReservation(
  vessel: ReservationVessel,
  data: BusyPeriod & Pick<BookingInput, 'number_of_people'>,
  services: VesselService[],
  customer: CustomerLookup,
  employee: StoredReservation['processed_by'] = null,
): StoredReservation {
  const price = calculatePrice(vessel.daily_price, data, services)
  const reservation: StoredReservation = {
    id: nextId++,
    status: employee ? 'CONFIRMED' : 'REQUESTED',
    start_date: data.start_date,
    end_date: data.end_date,
    number_of_people: data.number_of_people,
    daily_price: price.daily_price,
    total_price: price.total,
    status_note: '',
    created_at: new Date().toISOString(),
    picked_up_at: null,
    returned_at: null,
    vessel: { id: vessel.id, name: vessel.name },
    pickup_port: vessel.home_port,
    company: vessel.company,
    services: services.map(({ id, name, price }) => ({ id, name, price_at_booking: price })),
    customer,
    processed_by: employee,
  }
  reservations.push(reservation)
  return reservation
}

type SeedRow = [
  company: DemoCompanyEmail,
  vessel: string,
  status: ReservationStatus,
  startOffset: number,
  pickedUp?: boolean,
  customer?: CustomerLookup,
]

const { adria, kvarner } = demoCompanyEmails
const seedRows: SeedRow[] = [
  [adria, 'Bonaca', 'CONFIRMED', 0],
  [adria, 'Maestral', 'CONFIRMED', -1, true],
  [adria, 'Jugo', 'REQUESTED', 2],
  [adria, 'Burin', 'CONFIRMED', 5],
  [adria, 'Tramontana', 'REQUESTED', 8, false, otherCustomer],
  [kvarner, 'Levanat', 'CONFIRMED', 0],
  [kvarner, 'Kornat', 'REQUESTED', 4, false, otherCustomer],
  [kvarner, 'Istra', 'COMPLETED', -6, true],
  [kvarner, 'Kvarner', 'REJECTED', -12, false, otherCustomer],
  [kvarner, 'Levanat', 'CANCELLED', -18],
]

const adriaVessels = ['Bonaca', 'Maestral', 'Jugo', 'Burin', 'Tramontana']
const historyStatuses = ['COMPLETED', 'REJECTED', 'CANCELLED'] as const
for (let index = 0; index < 17; index++) {
  seedRows.push([
    adria,
    adriaVessels[index % adriaVessels.length],
    historyStatuses[index % 3],
    -7 - index * 3,
  ])
}

async function ensureDemoReservations(signal?: AbortSignal): Promise<Map<string, number>> {
  signal?.throwIfAborted()
  if (seededCompanyIds) return seededCompanyIds

  const companies = await listCatalogCompanies(signal)
  const demoCompanies = companies.filter(({ email }) => {
    const normalized = email.toLowerCase()
    return normalized === adria || normalized === kvarner
  })
  const fleets = await Promise.all(
    demoCompanies.map(async (company) => {
      const vessels = await listCatalogFleet(company.id, signal)
      return [
        company.email.toLowerCase(),
        vessels.map((vessel) => reservationVessel(vessel, company)),
      ] as const
    }),
  )
  signal?.throwIfAborted()

  // Several screens may initialize at once. Only the first successful load inserts rows.
  if (seededCompanyIds) return seededCompanyIds
  const vesselsByCompany = new Map(fleets)
  maintenanceVesselId = vesselsByCompany.get(adria)?.find(({ name }) => name === 'Burin')?.id

  for (const [
    company,
    vesselName,
    status,
    startOffset,
    pickedUp,
    customer = demoCustomer,
  ] of seedRows) {
    const vessel = vesselsByCompany.get(company)?.find(({ name }) => name === vesselName)
    if (!vessel) continue

    const start = addDays(seedDay, startOffset)
    const end = addDays(start, 3)
    const row = saveReservation(
      vessel,
      { start_date: start, end_date: end, number_of_people: Math.min(4, vessel.max_people) },
      servicesFor(vessel).slice(1, 2),
      customer,
      status === 'REQUESTED' ? null : { first_name: 'Test', last_name: 'Djelatnik' },
    )
    row.status = status
    row.created_at = `${addDays(start, -21)}T08:00:00.000Z`
    if (status === 'COMPLETED' || pickedUp) row.picked_up_at = `${start}T09:00:00.000Z`
    if (status === 'COMPLETED') row.returned_at = `${end}T10:00:00.000Z`
    if (status === 'REJECTED') row.status_note = 'Nije moguće organizirati preuzimanje.'
    if (status === 'CANCELLED') row.status_note = 'Promjena plana putovanja.'
  }

  seededCompanyIds = new Map(demoCompanies.map(({ email, id }) => [email.toLowerCase(), id]))
  return seededCompanyIds
}

function paginate<T>(results: T[], path: string, filters: object, page: number): Paginated<T> {
  const lastPage = Math.max(1, Math.ceil(results.length / PAGE_SIZE))
  if (!Number.isInteger(page) || page < 1 || page > lastPage) notFound()
  const pageUrl = (target: number) =>
    path + toQueryString({ ...filters, page: target === 1 ? undefined : target })
  return {
    count: results.length,
    next: page < lastPage ? pageUrl(page + 1) : null,
    previous: page > 1 ? pageUrl(page - 1) : null,
    results: results.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
  }
}

function forCustomer({ email }: CustomerLookup): StoredReservation[] {
  return reservations.filter((row) => row.customer.email.toLowerCase() === email.toLowerCase())
}

function forCompany(companyId: number | undefined): StoredReservation[] {
  return reservations.filter((row) => row.company.id === companyId)
}

function findReservation(rows: StoredReservation[], id: number): StoredReservation {
  return rows.find((row) => row.id === id) ?? notFound()
}

function validateBooking(data: BookingInput, vessel: ReservationVessel) {
  validatePeriod(data)
  if (
    !Number.isInteger(data.number_of_people) ||
    data.number_of_people < 1 ||
    data.number_of_people > vessel.max_people
  ) {
    invalid('number_of_people', `Broj putnika mora biti od 1 do ${vessel.max_people}.`)
  }
  const services = selectedServices(vessel, data.services)
  if (!isAvailable(vessel.id, data)) {
    throw new ApiError(409, 'Plovilo nije dostupno u odabranom terminu.', 'period_unavailable')
  }
  return services
}

function reasonText(reason: string): string {
  if (typeof reason !== 'string') invalid('reason', 'Unesite razlog kao tekst.')
  return reason.trim()
}

// undefined means the demo conflict has never been shown. null means it was already confirmed.
let demoPriceChange: { bookingKey: string; quotedRate: string; newRate: string } | null | undefined

function confirmedDailyPrice(
  vessel: ReservationVessel,
  data: ReservationRequestCreate,
  services: VesselService[],
  customer: CustomerLookup,
): string {
  const expected = typeof data.expected_total === 'string' ? data.expected_total.trim() : ''
  if (!/^\d+(?:\.\d{1,2})?$/.test(expected)) {
    invalid('expected_total', 'Unesite ispravan iznos s najviše dvije decimale.')
  }

  // Match the quote inputs: changing passenger count does not change the price.
  const bookingKey = JSON.stringify([
    customer.email.toLowerCase(),
    vessel.id,
    data.start_date,
    data.end_date,
    services.map(({ id }) => id).sort((a, b) => a - b),
  ])
  const quotedRate = vessel.daily_price
  const expectedTotal = amount(cents(expected))
  const quotedTotal = calculatePrice(quotedRate, data, services).total

  // Simulate one stale quote for Bonaca without changing its catalogue price or other bookings.
  if (
    demoPriceChange === undefined &&
    vessel.name === 'Bonaca' &&
    vessel.company.email.toLowerCase() === adria &&
    expectedTotal === quotedTotal
  ) {
    demoPriceChange = { bookingKey, quotedRate, newRate: amount(cents(quotedRate) + 2_500n) }
  }
  const matchingChange =
    demoPriceChange?.bookingKey === bookingKey && demoPriceChange.quotedRate === quotedRate
      ? demoPriceChange
      : null
  const dailyPrice = matchingChange?.newRate ?? quotedRate
  const { total } = calculatePrice(dailyPrice, data, services)
  if (expectedTotal !== total) {
    throw new ApiError(
      409,
      'Cijena se promijenila. Provjerite novi iznos.',
      'price_changed',
      null,
      {
        new_total: total,
      },
    )
  }
  if (matchingChange) demoPriceChange = null
  return dailyPrice
}

function scheduleSummary(row: StoredReservation): ScheduleEvent['reservation'] {
  const { id, status, start_date, end_date, number_of_people, picked_up_at, returned_at } = row
  const { first_name, last_name, email } = row.customer
  return {
    id,
    status,
    start_date,
    end_date,
    number_of_people,
    picked_up_at,
    returned_at,
    vessel: { ...row.vessel, home_port: row.pickup_port },
    customer: { first_name, last_name, email },
  }
}

export const reservationMock = {
  async getBusyPeriods(vesselId: number, signal?: AbortSignal): Promise<BusyPeriod[]> {
    const vessel = await publicVessel(vesselId, signal)
    await ensureDemoReservations(signal)
    const start = today()
    const horizon = addCalendarYear(start)
    return busyPeriodsFor(vessel.id)
      .filter(({ start_date, end_date }) => end_date > start && start_date < horizon)
      .map(({ start_date, end_date }) => ({ start_date, end_date }))
      .sort((a, b) => a.start_date.localeCompare(b.start_date))
  },

  async getVesselServices(vesselId: number, signal?: AbortSignal): Promise<VesselService[]> {
    return structuredClone(servicesFor(await publicVessel(vesselId, signal)))
  },

  async getQuote(data: QuoteParams, signal?: AbortSignal): Promise<Quote> {
    const vessel = await publicVessel(data.vessel, signal)
    validatePeriod(data)
    const services = selectedServices(vessel, data.services ?? [])
    await ensureDemoReservations(signal)
    return {
      available: isAvailable(vessel.id, data),
      ...calculatePrice(vessel.daily_price, data, services),
    }
  },

  async createReservationRequest(data: ReservationRequestCreate): Promise<MyReservation> {
    const customer = await requireCustomer()
    const [vessel] = await Promise.all([
      getActiveReservationVessel(data.vessel),
      ensureDemoReservations(),
    ])
    if (!vessel) invalid('vessel', 'Odaberite aktivno plovilo.')
    const services = validateBooking(data, vessel)
    const daily_price = confirmedDailyPrice(vessel, data, services, customer)
    return myReservation(saveReservation({ ...vessel, daily_price }, data, services, customer))
  },

  async getMyReservations(
    filters: MyReservationFilters = {},
    page = 1,
    signal?: AbortSignal,
  ): Promise<Paginated<MyReservation>> {
    const customer = await requireCustomer(signal)
    await ensureDemoReservations(signal)
    const rows = forCustomer(customer)
      .filter((row) => !filters.status || row.status === filters.status)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
    const result = paginate(rows, '/api/my-reservations/', filters, page)
    return { ...result, results: result.results.map(myReservation) }
  },

  async getMyReservation(id: number, signal?: AbortSignal): Promise<MyReservation> {
    const customer = await requireCustomer(signal)
    await ensureDemoReservations(signal)
    return myReservation(findReservation(forCustomer(customer), id))
  },

  async cancelMyReservation(id: number, reason = ''): Promise<MyReservation> {
    const customer = await requireCustomer()
    await ensureDemoReservations()
    const row = findReservation(forCustomer(customer), id)
    requireTransition(isActive(row.status), 'Ovu rezervaciju nije moguće otkazati.')
    requireTransition(
      canCustomerCancel(row),
      'Najam je već počeo. Za otkazivanje se obratite tvrtki.',
    )
    row.status_note = reasonText(reason)
    row.status = 'CANCELLED'
    return myReservation(row)
  },

  async getCompanyReservations(
    filters: CompanyReservationFilters = {},
    page = 1,
    signal?: AbortSignal,
  ): Promise<Paginated<CompanyReservation>> {
    const { companyId } = await requireCompanyScope(signal)
    const {
      status,
      vessel,
      start_date_from: from,
      start_date_to: to,
      ordering = 'start_date',
    } = filters
    if (from) validateDate(from, 'start_date_from')
    if (to) validateDate(to, 'start_date_to')
    const descending = ordering.startsWith('-')
    const field = ordering.endsWith('created_at') ? 'created_at' : 'start_date'
    const rows = forCompany(companyId)
      .filter(
        (row) =>
          (!status || row.status === status) && (vessel === undefined || row.vessel.id === vessel),
      )
      .filter((row) => (!from || row.start_date >= from) && (!to || row.start_date <= to))
      // The backend's StableOrderingFilter appends ascending id in either direction.
      .sort((a, b) => (descending ? -1 : 1) * a[field].localeCompare(b[field]) || a.id - b.id)
    const result = paginate(rows, '/api/company/reservations/', filters, page)
    return { ...result, results: result.results.map(companyReservation) }
  },

  async getCompanyReservationVessels(signal?: AbortSignal): Promise<CompanyReservationVessel[]> {
    const { companyId } = await requireCompanyScope(signal)
    if (companyId === undefined) return []
    const vessels = await listCatalogFleet(companyId, signal)
    return vessels.map(vesselOption)
  },

  async getCompanyReservation(id: number, signal?: AbortSignal): Promise<CompanyReservation> {
    const { companyId } = await requireCompanyScope(signal)
    return companyReservation(findReservation(forCompany(companyId), id))
  },

  async companyAction(id: number, action: CompanyAction, reason = ''): Promise<CompanyReservation> {
    const { companyId, employee } = await requireCompanyScope()
    const row = findReservation(forCompany(companyId), id)
    switch (action) {
      case 'confirm':
        requireTransition(row.status === 'REQUESTED', 'Rezervaciju više nije moguće potvrditi.')
        row.status = 'CONFIRMED'
        row.processed_by = employee
        break
      case 'reject': {
        const note = reasonText(reason)
        if (!note) invalid('reason', 'Unesite razlog odbijanja.')
        requireTransition(row.status === 'REQUESTED', 'Rezervaciju više nije moguće odbiti.')
        row.status = 'REJECTED'
        row.status_note = note
        row.processed_by = employee
        break
      }
      case 'cancel':
        requireTransition(canCompanyCancel(row), 'Ovu rezervaciju nije moguće otkazati.')
        row.status_note = reasonText(reason)
        row.status = 'CANCELLED'
        break
      case 'pickup':
        requireTransition(
          row.status === 'CONFIRMED' && !row.picked_up_at,
          'Preuzimanje nije moguće evidentirati.',
        )
        row.picked_up_at = new Date().toISOString()
        break
      case 'return':
        requireTransition(
          row.status === 'CONFIRMED' && !!row.picked_up_at,
          'Povrat nije moguće evidentirati.',
        )
        row.status = 'COMPLETED'
        row.returned_at = new Date().toISOString()
        break
    }
    return companyReservation(row)
  },

  async createCompanyReservation(data: CompanyReservationCreate): Promise<CompanyReservation> {
    const { companyId, employee } = await requireCompanyScope()
    const customer = findCustomer(data.customer_email, 'customer_email')
    const vessel = await getActiveReservationVessel(data.vessel)
    if (!vessel || vessel.company.id !== companyId)
      invalid('vessel', 'Odaberite aktivno plovilo svoje tvrtke.')
    const services = validateBooking(data, vessel)
    return companyReservation(saveReservation(vessel, data, services, customer, employee))
  },

  async lookupCustomer(email: string, signal?: AbortSignal): Promise<CustomerLookup> {
    await requireCompany(signal)
    return structuredClone(findCustomer(email, 'email'))
  },

  async getSchedule(from: string, to: string, signal?: AbortSignal): Promise<ScheduleEvent[]> {
    const { companyId } = await requireCompanyScope(signal)
    validateDate(from, 'from')
    validateDate(to, 'to')
    if (from > to || daysBetween(from, to) >= 31)
      invalid('to', 'Odaberite razdoblje od najviše 31 dan.')

    const events: ScheduleEvent[] = []
    for (const row of forCompany(companyId)) {
      if (row.status === 'CONFIRMED' && row.start_date >= from && row.start_date <= to) {
        events.push({ date: row.start_date, type: 'pickup', reservation: scheduleSummary(row) })
      }
      if (
        (row.status === 'CONFIRMED' || row.status === 'COMPLETED') &&
        row.end_date >= from &&
        row.end_date <= to
      ) {
        events.push({ date: row.end_date, type: 'return', reservation: scheduleSummary(row) })
      }
    }
    return structuredClone(events.sort((a, b) => a.date.localeCompare(b.date)))
  },
}
