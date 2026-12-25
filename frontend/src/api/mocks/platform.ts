// In-memory stand-in for the company administration endpoints until #228 is merged.
// Only api/platform.ts (and tests) import it. Changes live in memory and reset on page reload.

import { PAGE_SIZE, type Paginated } from '../catalog'
import { ApiError, apiGet, toQueryString } from '../client'
import type {
  CompanyDeactivationResult,
  CompanyInput,
  CompanyUpdate,
  PlatformCompany,
  PlatformCompanyDetail,
  PlatformCompanyFilters,
  PlatformCompanyOwner,
  PlatformUser,
} from '../platform'

const MAX_NAME_LENGTH = 255
const MAX_ADDRESS_LENGTH = 255
const MAX_EMAIL_LENGTH = 254
const MAX_PHONE_LENGTH = 30
const MAX_PAGE_SIZE = 100
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const OIB_RE = /^[0-9]{11}$/

const BLANK_ERROR = 'Ovo polje ne smije biti prazno.'
const INVALID_EMAIL_ERROR = 'Unesite valjanu adresu e-pošte.'
const INVALID_OIB_FORMAT_ERROR = 'OIB mora sadržavati točno 11 znamenki.'
const INVALID_OIB_CHECKSUM_ERROR = 'OIB nije ispravan (neispravna kontrolna znamenka).'
const DUPLICATE_OIB_ERROR = 'Tvrtka s ovim OIB-om već postoji.'
const OWNER_NOT_FOUND_ERROR = 'Nema korisnika s tom adresom e-pošte.'
const OWNER_OTHER_COMPANY_ERROR = 'Korisnik već pripada drugoj tvrtki.'
const OWNER_ADMIN_ERROR = 'Administrator ne može biti vlasnik tvrtke.'
const OWNER_EXISTS_DETAIL = 'Tvrtka već ima aktivnog vlasnika. Potvrdite zamjenu vlasnika.'

interface MockCompanyRecord extends PlatformCompanyDetail {
  pending_requests_count: number
}

interface MockUserRecord extends PlatformUser {
  // True only when loaded from the real backend users endpoint with an existing company,
  // whose numeric ID belongs to Django's ID space rather than mock COMPANY_SEEDS.
  externalCompany?: boolean
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

// ISO 7064 (MOD 11,10) check digit generator, matching backend/fleet/seed.py.
function oibWithCheckDigit(firstTen: string): string {
  let remainder = 10
  for (const ch of firstTen) {
    remainder = (remainder + Number(ch)) % 10
    if (remainder === 0) remainder = 10
    remainder = (remainder * 2) % 11
  }
  const check = 11 - remainder
  return `${firstTen}${check === 10 ? 0 : check}`
}

// Exact port of validate_oib_checksum in backend/companies/models.py.
function isValidOibChecksum(value: string): boolean {
  if (!OIB_RE.test(value)) return false
  let remainder = 10
  for (let i = 0; i < 10; i++) {
    remainder = (remainder + Number(value[i])) % 10
    if (remainder === 0) remainder = 10
    remainder = (remainder * 2) % 11
  }
  const check = 11 - remainder
  return (check === 10 ? 0 : check) === Number(value[10])
}

interface CompanySeed {
  id: number
  name: string
  oibPrefix: string
  address: string
  email: string
  phone: string
  is_active: boolean
  owner: PlatformCompanyOwner | null
  future_confirmed_count: number
  pending_requests_count: number
}

const COMPANY_SEEDS: CompanySeed[] = [
  {
    id: 1,
    name: 'Adria Charter d.o.o.',
    oibPrefix: '1000000001',
    address: 'Riva 1, 21000 Split',
    email: 'info@adria-charter.example',
    phone: '+38521000001',
    is_active: true,
    owner: { id: 1, first_name: 'Marko', last_name: 'Kovač', email: 'marko.kovac@example.com' },
    future_confirmed_count: 5,
    pending_requests_count: 3,
  },
  {
    id: 2,
    name: 'Kvarner Sails d.o.o.',
    oibPrefix: '1000000002',
    address: 'Obala 5, 52100 Pula',
    email: 'info@kvarner-sails.example',
    phone: '+38552000002',
    is_active: true,
    owner: { id: 2, first_name: 'Ivana', last_name: 'Babić', email: 'ivana.babic@example.com' },
    future_confirmed_count: 2,
    pending_requests_count: 1,
  },
  {
    id: 3,
    name: 'Dalmatia Yachts d.o.o.',
    oibPrefix: '1000000003',
    address: 'Poljana 3, 20000 Dubrovnik',
    email: 'info@dalmatia-yachts.example',
    phone: '+38520000003',
    is_active: true,
    owner: { id: 3, first_name: 'Luka', last_name: 'Horvat', email: 'luka.horvat@example.com' },
    future_confirmed_count: 7,
    pending_requests_count: 4,
  },
  {
    id: 4,
    name: 'Bura Nautika d.o.o.',
    oibPrefix: '1000000004',
    address: 'Obala kralja Tomislava 12, 23000 Zadar',
    email: 'info@bura-nautika.example',
    phone: '+38523000004',
    is_active: true,
    owner: { id: 4, first_name: 'Petra', last_name: 'Novak', email: 'petra.novak@example.com' },
    future_confirmed_count: 1,
    pending_requests_count: 2,
  },
  {
    id: 5,
    name: 'Bonaca Charter d.o.o.',
    oibPrefix: '1000000005',
    address: 'Obala dr. Franje Tuđmana 4, 22000 Šibenik',
    email: 'info@bonaca-charter.example',
    phone: '+38522000005',
    is_active: true,
    owner: null,
    future_confirmed_count: 0,
    pending_requests_count: 0,
  },
  {
    id: 6,
    name: 'Crikvenica Sailing d.o.o.',
    oibPrefix: '1000000006',
    address: 'Šetalište Vladimira Nazora 8, 51260 Crikvenica',
    email: 'info@crikvenica-sailing.example',
    phone: '+38551000006',
    is_active: true,
    owner: {
      id: 6,
      first_name: 'Tomislav',
      last_name: 'Jurić',
      email: 'tomislav.juric@example.com',
    },
    future_confirmed_count: 4,
    pending_requests_count: 0,
  },
  {
    id: 7,
    name: 'Elafiti Boats d.o.o.',
    oibPrefix: '1000000007',
    address: 'Obala Stjepana Radića 22, 20000 Dubrovnik',
    email: 'info@elafiti-boats.example',
    phone: '+38520000007',
    is_active: true,
    owner: { id: 7, first_name: 'Maja', last_name: 'Marić', email: 'maja.maric@example.com' },
    future_confirmed_count: 3,
    pending_requests_count: 2,
  },
  {
    id: 8,
    name: 'Fortuna Mare d.o.o.',
    oibPrefix: '1000000008',
    address: 'Obala bana Jelačića 9, 51500 Krk',
    email: 'info@fortuna-mare.example',
    phone: '+38551000008',
    is_active: false,
    owner: { id: 8, first_name: 'Filip', last_name: 'Kralj', email: 'filip.kralj@example.com' },
    future_confirmed_count: 1,
    pending_requests_count: 0,
  },
  {
    id: 9,
    name: 'Hvar Wind d.o.o.',
    oibPrefix: '1000000009',
    address: 'Riva 17, 21450 Hvar',
    email: 'info@hvar-wind.example',
    phone: '+38521000009',
    is_active: true,
    owner: { id: 9, first_name: 'Ana', last_name: 'Knežević', email: 'ana.knezevic@example.com' },
    future_confirmed_count: 6,
    pending_requests_count: 5,
  },
  {
    id: 10,
    name: 'Istra Blue d.o.o.',
    oibPrefix: '1000000010',
    address: 'Obala Maršala Tita 14, 52210 Rovinj',
    email: 'info@istra-blue.example',
    phone: '+38552000010',
    is_active: true,
    owner: { id: 10, first_name: 'Ante', last_name: 'Vuković', email: 'ante.vukovic@example.com' },
    future_confirmed_count: 2,
    pending_requests_count: 1,
  },
  {
    id: 11,
    name: 'Jugo Plovidba d.o.o.',
    oibPrefix: '1000000011',
    address: 'Obala kneza Branimira 3, 21220 Trogir',
    email: 'info@jugo-plovidba.example',
    phone: '+38521000011',
    is_active: true,
    owner: { id: 11, first_name: 'Sara', last_name: 'Barić', email: 'sara.baric@example.com' },
    future_confirmed_count: 0,
    pending_requests_count: 3,
  },
  {
    id: 12,
    name: 'Kornati Fleet d.o.o.',
    oibPrefix: '1000000012',
    address: 'Obala Jazine 6, 22243 Murter',
    email: 'info@kornati-fleet.example',
    phone: '+38522000012',
    is_active: true,
    owner: null,
    future_confirmed_count: 0,
    pending_requests_count: 0,
  },
  {
    id: 13,
    name: 'Korčula Sails d.o.o.',
    oibPrefix: '1000000013',
    address: 'Šetalište Petra Kanavelića 11, 20260 Korčula',
    email: 'info@korcula-sails.example',
    phone: '+38520000013',
    is_active: true,
    owner: { id: 13, first_name: 'Nikola', last_name: 'Šarić', email: 'nikola.saric@example.com' },
    future_confirmed_count: 3,
    pending_requests_count: 1,
  },
  {
    id: 14,
    name: 'Lavanda Yachting d.o.o.',
    oibPrefix: '1000000014',
    address: 'Obala hrvatskog narodnog preporoda 2, 21400 Supetar',
    email: 'info@lavanda-yachting.example',
    phone: '+38521000014',
    is_active: true,
    owner: { id: 14, first_name: 'Elena', last_name: 'Božić', email: 'elena.bozic@example.com' },
    future_confirmed_count: 4,
    pending_requests_count: 2,
  },
  {
    id: 15,
    name: 'Maestral Star d.o.o.',
    oibPrefix: '1000000015',
    address: 'Obala Petra Krešimira IV 19, 23210 Biograd',
    email: 'info@maestral-star.example',
    phone: '+38523000015',
    is_active: false,
    owner: null,
    future_confirmed_count: 2,
    pending_requests_count: 0,
  },
  {
    id: 16,
    name: 'Mornar Charter d.o.o.',
    oibPrefix: '1000000016',
    address: 'Riva Boduli 7, 51000 Rijeka',
    email: 'info@mornar-charter.example',
    phone: '+38551000016',
    is_active: true,
    owner: { id: 16, first_name: 'Josip', last_name: 'Tomić', email: 'josip.tomic@example.com' },
    future_confirmed_count: 1,
    pending_requests_count: 0,
  },
  {
    id: 17,
    name: 'Opatija Marine d.o.o.',
    oibPrefix: '1000000017',
    address: 'Maršala Tita 90, 51410 Opatija',
    email: 'info@opatija-marine.example',
    phone: '+38551000017',
    is_active: true,
    owner: {
      id: 17,
      first_name: 'Klara',
      last_name: 'Perković',
      email: 'klara.perkovic@example.com',
    },
    future_confirmed_count: 3,
    pending_requests_count: 2,
  },
  {
    id: 18,
    name: 'Pelješac Nautic d.o.o.',
    oibPrefix: '1000000018',
    address: 'Šetalište kralja Petra Krešimira 5, 20250 Orebić',
    email: 'info@peljesac-nautic.example',
    phone: '+38520000018',
    is_active: true,
    owner: { id: 18, first_name: 'Davor', last_name: 'Radić', email: 'davor.radic@example.com' },
    future_confirmed_count: 2,
    pending_requests_count: 0,
  },
  {
    id: 19,
    name: 'Plavi Val d.o.o.',
    oibPrefix: '1000000019',
    address: 'Obala Ante Trumbića 10, 21000 Split',
    email: 'info@plavi-val.example',
    phone: '+38521000019',
    is_active: true,
    owner: {
      id: 19,
      first_name: 'Marta',
      last_name: 'Vidović',
      email: 'marta.vidovic@example.com',
    },
    future_confirmed_count: 5,
    pending_requests_count: 3,
  },
  {
    id: 20,
    name: 'Rab Sailing d.o.o.',
    oibPrefix: '1000000020',
    address: 'Obala kralja Petra Krešimira IV 1, 51280 Rab',
    email: 'info@rab-sailing.example',
    phone: '+38551000020',
    is_active: true,
    owner: null,
    future_confirmed_count: 0,
    pending_requests_count: 0,
  },
  {
    id: 21,
    name: 'Trogir Marina Charter d.o.o.',
    oibPrefix: '1000000021',
    address: 'Obala bana Berislavića 15, 21220 Trogir',
    email: 'info@trogir-marina.example',
    phone: '+38521000021',
    is_active: true,
    owner: { id: 21, first_name: 'Karlo', last_name: 'Bilić', email: 'karlo.bilic@example.com' },
    future_confirmed_count: 4,
    pending_requests_count: 1,
  },
  {
    id: 22,
    name: 'Ugljan Boats d.o.o.',
    oibPrefix: '1000000022',
    address: 'Ulica sv. Ante 8, 23275 Ugljan',
    email: 'info@ugljan-boats.example',
    phone: '+38523000022',
    is_active: true,
    owner: {
      id: 22,
      first_name: 'Lucija',
      last_name: 'Matijević',
      email: 'lucija.matijevic@example.com',
    },
    future_confirmed_count: 2,
    pending_requests_count: 2,
  },
  {
    id: 23,
    name: 'Valamar Sea d.o.o.',
    oibPrefix: '1000000023',
    address: 'Obala Matka Laginje 13, 52440 Poreč',
    email: 'info@valamar-sea.example',
    phone: '+38552000023',
    is_active: false,
    owner: { id: 23, first_name: 'Hrvoje', last_name: 'Galić', email: 'hrvoje.galic@example.com' },
    future_confirmed_count: 0,
    pending_requests_count: 0,
  },
  {
    id: 24,
    name: 'Zlatni Rat Yachts d.o.o.',
    oibPrefix: '1000000024',
    address: 'Frane Radića 21, 21420 Bol',
    email: 'info@zlatni-rat.example',
    phone: '+38521000024',
    is_active: true,
    owner: {
      id: 24,
      first_name: 'Tena',
      last_name: 'Pavlović',
      email: 'tena.pavlovic@example.com',
    },
    future_confirmed_count: 3,
    pending_requests_count: 1,
  },
]

// Non-owner mock accounts (10 accounts + 20 owners = 30 total across all four roles).
const EXTRA_USERS: PlatformUser[] = [
  {
    id: 101,
    first_name: 'Nika',
    last_name: 'Lovrić',
    email: 'nika.lovric@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: true,
  },
  {
    id: 102,
    first_name: 'Matej',
    last_name: 'Grgić',
    email: 'matej.grgic@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: true,
  },
  {
    id: 103,
    first_name: 'Dora',
    last_name: 'Šimunović',
    email: 'dora.simunovic@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: true,
  },
  {
    id: 104,
    first_name: 'Stjepan',
    last_name: 'Perić',
    email: 'stjepan.peric@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: true,
  },
  {
    id: 105,
    first_name: 'Tea',
    last_name: 'Varga',
    email: 'neaktivni.korisnik@example.com',
    role: 'KORISNIK',
    company: null,
    is_active: false,
  },
  {
    id: 106,
    first_name: 'Igor',
    last_name: 'Matić',
    email: 'igor.djelatnik@example.com',
    role: 'DJELATNIK',
    company: { id: 1, name: 'Adria Charter d.o.o.' },
    is_active: true,
  },
  {
    id: 107,
    first_name: 'Lea',
    last_name: 'Kovačić',
    email: 'lea.djelatnik@example.com',
    role: 'DJELATNIK',
    company: { id: 2, name: 'Kvarner Sails d.o.o.' },
    is_active: true,
  },
  {
    id: 108,
    first_name: 'Dino',
    last_name: 'Blažević',
    email: 'dino.djelatnik@example.com',
    role: 'DJELATNIK',
    company: { id: 3, name: 'Dalmatia Yachts d.o.o.' },
    is_active: true,
  },
  {
    id: 109,
    first_name: 'Admin',
    last_name: 'Platforme',
    email: 'admin@chartit.example',
    role: 'ADMINISTRATOR',
    company: null,
    is_active: true,
  },
  {
    id: 110,
    first_name: 'Drugi',
    last_name: 'Admin',
    email: 'admin2@chartit.example',
    role: 'ADMINISTRATOR',
    company: null,
    is_active: true,
  },
]

let companies = new Map<number, MockCompanyRecord>()
let users = new Map<string, MockUserRecord>()
let nextCompanyId = 1

export function resetPlatformMock(): void {
  companies = new Map()
  users = new Map()

  for (const seed of COMPANY_SEEDS) {
    const record: MockCompanyRecord = {
      id: seed.id,
      name: seed.name,
      oib: oibWithCheckDigit(seed.oibPrefix),
      address: seed.address,
      email: seed.email,
      phone: seed.phone,
      is_active: seed.is_active,
      owner: seed.owner ? { ...seed.owner } : null,
      future_confirmed_count: seed.future_confirmed_count,
      pending_requests_count: seed.pending_requests_count,
    }
    companies.set(record.id, record)

    if (seed.owner) {
      users.set(normalizeEmail(seed.owner.email), {
        id: seed.owner.id,
        first_name: seed.owner.first_name,
        last_name: seed.owner.last_name,
        email: seed.owner.email,
        role: 'VLASNIK',
        company: { id: seed.id, name: seed.name },
        is_active: true,
      })
    }
  }

  for (const user of EXTRA_USERS) {
    users.set(normalizeEmail(user.email), {
      ...user,
      company: user.company ? { ...user.company } : null,
    })
  }

  nextCompanyId = Math.max(...COMPANY_SEEDS.map((seed) => seed.id)) + 1
}

resetPlatformMock()

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError')
  }
}

function toPlatformCompany(record: MockCompanyRecord): PlatformCompany {
  return {
    id: record.id,
    name: record.name,
    oib: record.oib,
    address: record.address,
    email: record.email,
    phone: record.phone,
    is_active: record.is_active,
    owner: record.owner ? { ...record.owner } : null,
  }
}

function toPlatformCompanyDetail(record: MockCompanyRecord): PlatformCompanyDetail {
  return {
    ...toPlatformCompany(record),
    future_confirmed_count: record.future_confirmed_count,
  }
}

function requireCompany(id: number): MockCompanyRecord {
  const record = companies.get(id)
  if (!record) {
    throw new ApiError(404, 'Traženi podaci nisu dostupni.', 'not_found', null)
  }
  return record
}

function addError(errors: Record<string, string[]>, field: string, message: string): void {
  if (!errors[field]) {
    errors[field] = [message]
  } else {
    errors[field].push(message)
  }
}

function validateText(
  errors: Record<string, string[]>,
  field: string,
  value: unknown,
  maxLength: number,
): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) {
    addError(errors, field, BLANK_ERROR)
    return ''
  }
  if (text.length > maxLength) {
    addError(errors, field, `Unesite najviše ${maxLength} znakova.`)
  }
  return text
}

function validateEmail(errors: Record<string, string[]>, field: string, value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) {
    addError(errors, field, BLANK_ERROR)
    return ''
  }
  if (text.length > MAX_EMAIL_LENGTH) {
    addError(errors, field, `Unesite najviše ${MAX_EMAIL_LENGTH} znakova.`)
  } else if (!EMAIL_RE.test(text)) {
    addError(errors, field, INVALID_EMAIL_ERROR)
  }
  return text
}

function validateOib(
  errors: Record<string, string[]>,
  value: unknown,
  excludeCompanyId?: number,
): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) {
    addError(errors, 'oib', BLANK_ERROR)
    return ''
  }
  if (!OIB_RE.test(text)) {
    addError(errors, 'oib', INVALID_OIB_FORMAT_ERROR)
    return text
  }
  if (!isValidOibChecksum(text)) {
    addError(errors, 'oib', INVALID_OIB_CHECKSUM_ERROR)
    return text
  }
  for (const existing of companies.values()) {
    if (existing.id !== excludeCompanyId && existing.oib === text) {
      addError(errors, 'oib', DUPLICATE_OIB_ERROR)
      break
    }
  }
  return text
}

function throwInvalid(errors: Record<string, string[]>): void {
  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, 'Uneseni podaci nisu ispravni.', 'invalid', errors)
  }
}

function buildPageUrl(params: PlatformCompanyFilters, page: number, pageSize: number): string {
  const query = toQueryString({
    search: params.search?.trim() || undefined,
    is_active: typeof params.is_active === 'boolean' ? params.is_active : undefined,
    page: page === 1 ? undefined : page,
    page_size: pageSize === PAGE_SIZE ? undefined : pageSize,
  })
  return `/api/platform/companies/${query}`
}

async function resolveOwnerCandidate(normalizedEmail: string): Promise<MockUserRecord | null> {
  const existing = users.get(normalizedEmail)
  if (existing) {
    return existing
  }

  // Fallback to the merged users endpoint (#229) so real seed_test_users accounts can be
  // assigned during local development alongside Django. Errors from the lookup propagate to
  // the caller so server/network failures are not disguised as a missing user; only an empty
  // successful search returns null. Do not cache the fetched record before assignment succeeds,
  // so status changes via #233 are picked up on the next attempt.
  const query = toQueryString({ search: normalizedEmail })
  const result = await apiGet<Paginated<PlatformUser>>(`/api/platform/users/${query}`)
  const match = result.results.find((user) => normalizeEmail(user.email) === normalizedEmail)
  if (!match) return null
  return {
    ...match,
    company: match.company ? { ...match.company } : null,
    externalCompany: match.company !== null,
  }
}

export const platformCompanyMock = {
  async list(
    params: PlatformCompanyFilters = {},
    signal?: AbortSignal,
  ): Promise<Paginated<PlatformCompany>> {
    checkAborted(signal)

    const search = params.search?.trim().toLowerCase() ?? ''
    const filtered = [...companies.values()]
      .filter((company) => {
        if (typeof params.is_active === 'boolean' && company.is_active !== params.is_active) {
          return false
        }
        if (search) {
          const matchesName = company.name.toLowerCase().includes(search)
          const matchesOib = company.oib.includes(search)
          if (!matchesName && !matchesOib) return false
        }
        return true
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'hr') || a.id - b.id)

    const page = params.page ?? 1
    const rawPageSize = params.page_size
    const pageSize =
      typeof rawPageSize === 'number' && Number.isInteger(rawPageSize) && rawPageSize >= 1
        ? Math.min(rawPageSize, MAX_PAGE_SIZE)
        : PAGE_SIZE
    const count = filtered.length
    const start = (page - 1) * pageSize

    if (
      !Number.isInteger(page) ||
      page < 1 ||
      (count > 0 && start >= count) ||
      (count === 0 && page > 1)
    ) {
      throw new ApiError(404, 'Neispravna stranica.', 'not_found', null)
    }

    const results = filtered.slice(start, start + pageSize).map(toPlatformCompany)
    const next = start + pageSize < count ? buildPageUrl(params, page + 1, pageSize) : null
    const previous = page > 1 ? buildPageUrl(params, page - 1, pageSize) : null

    return { count, next, previous, results }
  },

  async get(id: number, signal?: AbortSignal): Promise<PlatformCompanyDetail> {
    checkAborted(signal)
    return toPlatformCompanyDetail(requireCompany(id))
  },

  async create(data: CompanyInput): Promise<PlatformCompany> {
    const errors: Record<string, string[]> = {}
    const name = validateText(errors, 'name', data.name, MAX_NAME_LENGTH)
    const oib = validateOib(errors, data.oib)
    const address = validateText(errors, 'address', data.address, MAX_ADDRESS_LENGTH)
    const email = validateEmail(errors, 'email', data.email)
    const phone = validateText(errors, 'phone', data.phone, MAX_PHONE_LENGTH)
    throwInvalid(errors)

    const record: MockCompanyRecord = {
      id: nextCompanyId++,
      name,
      oib,
      address,
      email,
      phone,
      is_active: true,
      owner: null,
      future_confirmed_count: 0,
      pending_requests_count: 0,
    }
    companies.set(record.id, record)
    return toPlatformCompany(record)
  },

  async update(id: number, data: CompanyUpdate): Promise<PlatformCompanyDetail> {
    const record = requireCompany(id)
    const errors: Record<string, string[]> = {}

    const updates: Partial<CompanyInput> = {}
    if (data.name !== undefined) {
      updates.name = validateText(errors, 'name', data.name, MAX_NAME_LENGTH)
    }
    if (data.oib !== undefined) {
      updates.oib = validateOib(errors, data.oib, id)
    }
    if (data.address !== undefined) {
      updates.address = validateText(errors, 'address', data.address, MAX_ADDRESS_LENGTH)
    }
    if (data.email !== undefined) {
      updates.email = validateEmail(errors, 'email', data.email)
    }
    if (data.phone !== undefined) {
      updates.phone = validateText(errors, 'phone', data.phone, MAX_PHONE_LENGTH)
    }
    throwInvalid(errors)

    const nameChanged = updates.name !== undefined && updates.name !== record.name
    Object.assign(record, updates)

    if (nameChanged) {
      for (const user of users.values()) {
        if (user.company?.id === record.id) {
          user.company = { id: record.id, name: record.name }
        }
      }
    }

    return toPlatformCompanyDetail(record)
  },

  async assignOwner(id: number, email: string, replace = false): Promise<PlatformCompany> {
    requireCompany(id)
    const errors: Record<string, string[]> = {}
    const trimmedEmail = validateEmail(errors, 'email', email)
    throwInvalid(errors)

    const normalizedEmail = normalizeEmail(trimmedEmail)
    const fetchedCandidate = await resolveOwnerCandidate(normalizedEmail)
    // Re-read both company and user after awaiting the fallback lookup so concurrent calls
    // see the latest ownership state instead of a stale fetched copy.
    const record = requireCompany(id)
    const candidate = users.get(normalizedEmail) ?? fetchedCandidate
    if (!candidate || !candidate.is_active) {
      throw new ApiError(400, 'Uneseni podaci nisu ispravni.', 'invalid', {
        email: [OWNER_NOT_FOUND_ERROR],
      })
    }
    if (candidate.role === 'ADMINISTRATOR') {
      throw new ApiError(400, 'Uneseni podaci nisu ispravni.', 'invalid', {
        email: [OWNER_ADMIN_ERROR],
      })
    }
    if (
      candidate.externalCompany ||
      (candidate.company !== null && candidate.company.id !== record.id)
    ) {
      throw new ApiError(400, 'Uneseni podaci nisu ispravni.', 'invalid', {
        email: [OWNER_OTHER_COMPANY_ERROR],
      })
    }
    if (record.owner !== null && !replace) {
      throw new ApiError(409, OWNER_EXISTS_DETAIL, 'owner_exists', null)
    }

    if (record.owner !== null && normalizeEmail(record.owner.email) !== normalizedEmail) {
      const previousOwner = users.get(normalizeEmail(record.owner.email))
      if (previousOwner) {
        previousOwner.role = 'KORISNIK'
        previousOwner.company = null
        previousOwner.externalCompany = false
      }
    }

    candidate.role = 'VLASNIK'
    candidate.company = { id: record.id, name: record.name }
    candidate.externalCompany = false
    users.set(normalizedEmail, candidate)
    record.owner = {
      id: candidate.id,
      first_name: candidate.first_name,
      last_name: candidate.last_name,
      email: candidate.email,
    }

    return toPlatformCompany(record)
  },

  async deactivate(id: number): Promise<CompanyDeactivationResult> {
    const record = requireCompany(id)
    if (!record.is_active) {
      return { ...toPlatformCompany(record), rejected_requests_count: 0 }
    }
    record.is_active = false
    const rejected = record.pending_requests_count
    record.pending_requests_count = 0
    return { ...toPlatformCompany(record), rejected_requests_count: rejected }
  },

  async activate(id: number): Promise<PlatformCompany> {
    const record = requireCompany(id)
    record.is_active = true
    return toPlatformCompany(record)
  },
}
