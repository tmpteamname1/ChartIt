import { PAGE_SIZE } from '../catalog'
import { ApiError } from '../client'
import type { CompanyProfileUpdate, Employee, EmployeeUpdate } from '../company'

// Single demo company. Reloading the tab resets its staff and available Google accounts.
const profile = {
  id: 1,
  name: 'Jadran Charter',
  oib: '69435151530',
  address: 'Obala 1, Split',
  email: 'info@example.com',
  phone: '+38521000000',
}
const employees: Employee[] = [
  { id: 3, first_name: 'Marin', last_name: 'Jurić', email: 'marin@example.com', is_active: true },
  { id: 7, first_name: 'Petra', last_name: 'Perić', email: 'petra@example.com', is_active: false },
  { id: 9, first_name: 'Iva', last_name: 'Lončar', email: 'iva@example.com', is_active: false },
]
const candidates = [
  { id: 12, first_name: 'Ana', last_name: 'Babić', email: 'ana@example.com' },
  { id: 17, first_name: 'Test', last_name: 'Korisnik', email: 'test-korisnik@example.com' },
]
const unavailable = [
  'test-administrator@example.com',
  'test-vlasnik@example.com',
  'test-vlasnik-2@example.com',
  'test-djelatnik@example.com',
]
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function invalid(errors: Record<string, string[]>): never {
  throw new ApiError(400, 'Uneseni podaci nisu ispravni.', 'invalid', errors)
}

function missing(): never {
  throw new ApiError(404, 'Traženi podaci nisu dostupni.', 'not_found')
}

export const companyMock = {
  getEmployees(page: number) {
    const start = (page - 1) * PAGE_SIZE
    if (page < 1 || (page > 1 && start >= employees.length)) missing()
    const sorted = [...employees].sort(
      (a, b) =>
        a.last_name.localeCompare(b.last_name, 'hr') ||
        a.first_name.localeCompare(b.first_name, 'hr') ||
        a.id - b.id,
    )
    const link = (n: number) => '/api/company/employees/?page=' + n
    return {
      count: employees.length,
      previous: page > 1 ? link(page - 1) : null,
      next: start + PAGE_SIZE < employees.length ? link(page + 1) : null,
      results: sorted.slice(start, start + PAGE_SIZE),
    }
  },
  addEmployee(input: string) {
    const email = input.trim().toLowerCase()
    if (!email) invalid({ email: ['Unesite adresu e-pošte.'] })
    if (!emailPattern.test(email)) invalid({ email: ['Unesite ispravnu e-mail adresu.'] })
    const existing = employees.find((e) => e.email === email)
    if (existing?.is_active || unavailable.includes(email))
      invalid({ email: ['Račun već pripada tvrtki ili je administrator.'] })
    const candidate = candidates.find((e) => e.email === email)
    if (!candidate || existing)
      invalid({
        email: [
          'Korisnik s tom adresom nije registriran. Osoba se prvo mora prijaviti Google računom.',
        ],
      })
    const employee = { ...candidate, is_active: true }
    employees.push(employee)
    return employee
  },
  updateEmployee(id: number, data: EmployeeUpdate) {
    const index = employees.findIndex((e) => e.id === id)
    if (index < 0) missing()
    if (id === 9 && data.is_active)
      invalid({
        is_active: [
          'Račun je deaktivirao administrator platforme i samo ga administrator može ponovno aktivirati.',
        ],
      })
    const updated = { ...employees[index] }
    for (const key of ['first_name', 'last_name'] as const) {
      if (data[key] !== undefined) updated[key] = data[key].trim()
      if (updated[key].length > 150) invalid({ [key]: ['Unesite najviše 150 znakova.'] })
    }
    if (data.is_active !== undefined) updated.is_active = data.is_active
    employees[index] = updated
    return updated
  },
  getCompanyProfile: () => ({ ...profile }),
  updateCompanyProfile(data: CompanyProfileUpdate) {
    const updated = { ...profile }
    const errors: Record<string, string[]> = {}
    const limits = { address: 255, phone: 30, email: 254 }
    for (const key of ['address', 'phone', 'email'] as const) {
      const value = data[key]?.trim()
      if (value === undefined) continue
      if (!value) errors[key] = ['Ovo polje ne smije biti prazno.']
      else if (value.length > limits[key]) errors[key] = [`Unesite najviše ${limits[key]} znakova.`]
      else if (key === 'email' && !emailPattern.test(value))
        errors.email = ['Unesite valjanu adresu e-pošte.']
      updated[key] = value
    }
    if (Object.keys(errors).length) invalid(errors)
    Object.assign(profile, updated)
    return updated
  },
}
