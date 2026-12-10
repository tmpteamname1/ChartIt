import type { Role } from '../../auth/roles'
import type { CustomerLookup, VesselService } from '../reservations'

// Match the companies in backend/fleet/seed.py by contact email. Database IDs can change.
export const demoCompanyEmails = {
  adria: 'info@adria-charter.example',
  kvarner: 'info@kvarner-sails.example',
  dalmatia: 'info@dalmatia-yachts.example',
} as const

const serviceRows: [name: string, description: string, prices: [string, string, string]][] = [
  ['Skiper', 'Iskusni skiper za cijelo vrijeme najma.', ['1200.00', '1100.00', '1300.00']],
  ['Završno čišćenje', 'Čišćenje plovila nakon povratka.', ['150.00', '120.00', '180.00']],
  ['Posteljina i ručnici', 'Komplet za sve osobe na plovilu.', ['60.00', '50.00', '70.00']],
]

// Service IDs are local fixture IDs until the backend exposes vessel services (#156).
export const demoServices = new Map<string, VesselService[]>(
  Object.values(demoCompanyEmails).map((email, companyIndex) => [
    email,
    serviceRows.map(([name, description, prices], index) => ({
      id: companyIndex * serviceRows.length + index + 1,
      name,
      description,
      price: prices[companyIndex],
    })),
  ]),
)

export const demoCustomer: CustomerLookup = {
  id: 10001,
  first_name: 'Test',
  last_name: 'Korisnik',
  email: 'test-korisnik@example.com',
}

export const otherCustomer: CustomerLookup = {
  id: 10002,
  first_name: 'Ana',
  last_name: 'Kovač',
  email: 'ana@example.com',
}

export const demoAccounts = new Map<string, { role: Role; customer?: CustomerLookup }>([
  [demoCustomer.email, { role: 'KORISNIK', customer: demoCustomer }],
  [otherCustomer.email, { role: 'KORISNIK', customer: otherCustomer }],
  ['neaktivan@example.com', { role: 'KORISNIK' }],
  ['test-djelatnik@example.com', { role: 'DJELATNIK' }],
  ['test-vlasnik@example.com', { role: 'VLASNIK' }],
  ['test-vlasnik-2@example.com', { role: 'VLASNIK' }],
  ['test-administrator@example.com', { role: 'ADMINISTRATOR' }],
])
