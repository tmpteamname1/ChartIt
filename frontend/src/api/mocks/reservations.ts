import { COMPANY_ROLES } from '../../auth/roles'
import { getCurrentUser } from '../auth'
import { PAGE_SIZE, type Paginated } from '../catalog'
import { ApiError, toQueryString } from '../client'
import type {
  BusyPeriod,
  CompanyReservation,
  CompanyReservationCreate,
  CompanyReservationFilters,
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
  demoAccounts,
  demoCompanyByStaffEmail,
  demoCustomer,
  demoServices,
  demoVessels,
  otherCustomer,
  type DemoVessel,
} from './reservation-fixtures'

type StoredReservation = Omit<CompanyReservation, 'can_cancel'>
type CompanyAction = 'confirm' | 'reject' | 'cancel' | 'pickup' | 'return'
type BookingInput = Omit<ReservationRequestCreate, 'expected_total'>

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
  const companyId = demoCompanyByStaffEmail.get(email.toLowerCase())
  if (!COMPANY_ROLES.includes(role) || companyId === undefined) forbidden()
  return { companyId, employee: { first_name, last_name } }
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

function activeVessel(id: number): DemoVessel | undefined {
  return demoVessels.find((vessel) => vessel.id === id && vessel.is_active)
}

function servicesFor(vessel: DemoVessel): VesselService[] {
  return demoServices.get(vessel.company.id) ?? []
}

function selectedServices(vessel: DemoVessel, ids: number[]): VesselService[] {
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

function calculatePrice(vessel: DemoVessel, period: BusyPeriod, services: VesselService[]) {
  const days = daysBetween(period.start_date, period.end_date)
  const servicesTotal = services.reduce((total, service) => total + cents(service.price), 0n)
  const total = cents(vessel.daily_price) * BigInt(days) + servicesTotal
  return {
    days,
    daily_price: vessel.daily_price,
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
const unavailability = {
  vessel: 4,
  start_date: addDays(seedDay, 30),
  end_date: addDays(seedDay, 37),
}
const reservations: StoredReservation[] = []
let nextId = 1

function busyPeriodsFor(vesselId: number): BusyPeriod[] {
  const periods = reservations.filter((row) => row.vessel.id === vesselId && isActive(row.status))
  return unavailability.vessel === vesselId ? [...periods, unavailability] : periods
}

function isAvailable(vesselId: number, period: BusyPeriod): boolean {
  return !busyPeriodsFor(vesselId).some(
    (busy) => period.start_date < busy.end_date && busy.start_date < period.end_date,
  )
}

function saveReservation(
  vessel: DemoVessel,
  data: BusyPeriod & Pick<BookingInput, 'number_of_people'>,
  services: VesselService[],
  customer: CustomerLookup,
  employee: StoredReservation['processed_by'] = null,
): StoredReservation {
  const price = calculatePrice(vessel, data, services)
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
  vessel: number,
  status: ReservationStatus,
  startOffset: number,
  pickedUp?: boolean,
  customer?: CustomerLookup,
]

const seedRows: SeedRow[] = [
  [1, 'CONFIRMED', 0],
  [2, 'CONFIRMED', -1, true],
  [3, 'REQUESTED', 2],
  [4, 'CONFIRMED', 5],
  [5, 'REQUESTED', 8, false, otherCustomer],
  [6, 'CONFIRMED', 0],
  [7, 'REQUESTED', 4, false, otherCustomer],
  [8, 'COMPLETED', -6, true],
  [9, 'REJECTED', -12, false, otherCustomer],
  [6, 'CANCELLED', -18],
]

const historyStatuses = ['COMPLETED', 'REJECTED', 'CANCELLED'] as const
for (let index = 0; index < 17; index++) {
  seedRows.push([(index % 5) + 1, historyStatuses[index % 3], -7 - index * 3])
}

for (const [vesselId, status, startOffset, pickedUp, customer = demoCustomer] of seedRows) {
  const vessel = activeVessel(vesselId) ?? notFound()
  const start = addDays(seedDay, startOffset)
  const end = addDays(start, 3)
  const services = servicesFor(vessel).slice(1, 2)
  const row = saveReservation(
    vessel,
    { start_date: start, end_date: end, number_of_people: 4 },
    services,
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

function forCompany(companyId: number): StoredReservation[] {
  return reservations.filter((row) => row.company.id === companyId)
}

function findReservation(rows: StoredReservation[], id: number): StoredReservation {
  return rows.find((row) => row.id === id) ?? notFound()
}

function validateBooking(data: BookingInput, companyId?: number) {
  const vessel = activeVessel(data.vessel)
  if (!vessel || (companyId !== undefined && vessel.company.id !== companyId)) {
    invalid(
      'vessel',
      companyId === undefined
        ? 'Odaberite aktivno plovilo.'
        : 'Odaberite aktivno plovilo svoje tvrtke.',
    )
  }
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
  return { vessel, services }
}

function reasonText(reason: string): string {
  if (typeof reason !== 'string') invalid('reason', 'Unesite razlog kao tekst.')
  return reason.trim()
}

function checkExpectedTotal(
  vessel: DemoVessel,
  data: ReservationRequestCreate,
  services: VesselService[],
) {
  const expected = typeof data.expected_total === 'string' ? data.expected_total.trim() : ''
  if (!/^\d+(?:\.\d{1,2})?$/.test(expected)) {
    invalid('expected_total', 'Unesite ispravan iznos s najviše dvije decimale.')
  }

  // Bonaca's price changes on the first attempt at the quoted rate. Later quotes and retries
  // use the new rate, while existing bookings retain their stored prices.
  const quotedTotal = calculatePrice(vessel, data, services).total
  const expectedTotal = amount(cents(expected))
  if (vessel.id === 1 && vessel.daily_price === '250.00' && expectedTotal === quotedTotal) {
    vessel.daily_price = '275.00'
  }
  const { total } = calculatePrice(vessel, data, services)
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
    await delay(signal)
    const vessel = activeVessel(vesselId) ?? notFound()
    const start = today()
    const horizon = addCalendarYear(start)
    return busyPeriodsFor(vessel.id)
      .filter(({ start_date, end_date }) => end_date > start && start_date < horizon)
      .map(({ start_date, end_date }) => ({ start_date, end_date }))
      .sort((a, b) => a.start_date.localeCompare(b.start_date))
  },

  async getVesselServices(vesselId: number, signal?: AbortSignal): Promise<VesselService[]> {
    await delay(signal)
    return structuredClone(servicesFor(activeVessel(vesselId) ?? notFound()))
  },

  async getQuote(data: QuoteParams, signal?: AbortSignal): Promise<Quote> {
    await delay(signal)
    const vessel = activeVessel(data.vessel) ?? notFound()
    validatePeriod(data)
    const services = selectedServices(vessel, data.services ?? [])
    return { available: isAvailable(vessel.id, data), ...calculatePrice(vessel, data, services) }
  },

  async createReservationRequest(data: ReservationRequestCreate): Promise<MyReservation> {
    const customer = await requireCustomer()
    const { vessel, services } = validateBooking(data)
    checkExpectedTotal(vessel, data, services)
    return myReservation(saveReservation(vessel, data, services, customer))
  },

  async getMyReservations(
    filters: MyReservationFilters = {},
    page = 1,
    signal?: AbortSignal,
  ): Promise<Paginated<MyReservation>> {
    const customer = await requireCustomer(signal)
    const rows = forCustomer(customer)
      .filter((row) => !filters.status || row.status === filters.status)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
    const result = paginate(rows, '/api/my-reservations/', filters, page)
    return { ...result, results: result.results.map(myReservation) }
  },

  async getMyReservation(id: number, signal?: AbortSignal): Promise<MyReservation> {
    const customer = await requireCustomer(signal)
    return myReservation(findReservation(forCustomer(customer), id))
  },

  async cancelMyReservation(id: number, reason = ''): Promise<MyReservation> {
    const customer = await requireCustomer()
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
    const { companyId } = await requireCompany(signal)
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
      .sort((a, b) => (descending ? -1 : 1) * a[field].localeCompare(b[field]) || a.id - b.id)
    const result = paginate(rows, '/api/company/reservations/', filters, page)
    return { ...result, results: result.results.map(companyReservation) }
  },

  async getCompanyReservation(id: number, signal?: AbortSignal): Promise<CompanyReservation> {
    const { companyId } = await requireCompany(signal)
    return companyReservation(findReservation(forCompany(companyId), id))
  },

  async companyAction(id: number, action: CompanyAction, reason = ''): Promise<CompanyReservation> {
    const { companyId, employee } = await requireCompany()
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
    const { companyId, employee } = await requireCompany()
    const customer = findCustomer(data.customer_email, 'customer_email')
    const { vessel, services } = validateBooking(data, companyId)
    return companyReservation(saveReservation(vessel, data, services, customer, employee))
  },

  async lookupCustomer(email: string, signal?: AbortSignal): Promise<CustomerLookup> {
    await requireCompany(signal)
    return structuredClone(findCustomer(email, 'email'))
  },

  async getSchedule(from: string, to: string, signal?: AbortSignal): Promise<ScheduleEvent[]> {
    const { companyId } = await requireCompany(signal)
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
