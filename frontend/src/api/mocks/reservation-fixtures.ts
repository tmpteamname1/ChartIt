import type { Role } from '../../auth/roles'
import type { NamedRef } from '../catalog'
import type { CompanyReservation, CustomerLookup, VesselService } from '../reservations'

// Match the creation order in backend/fleet/seed.py on a fresh demo database.
const demoCompanies: CompanyReservation['company'][] = [
  {
    id: 1,
    name: 'Adria Charter d.o.o.',
    email: 'info@adria-charter.example',
    phone: '+38521000001',
  },
  {
    id: 2,
    name: 'Kvarner Sails d.o.o.',
    email: 'info@kvarner-sails.example',
    phone: '+38552000002',
  },
  {
    id: 3,
    name: 'Dalmatia Yachts d.o.o.',
    email: 'info@dalmatia-yachts.example',
    phone: '+38520000003',
  },
]

const ports = ['Pula', 'Zadar', 'Šibenik', 'Trogir', 'Split', 'Dubrovnik'].map((name, index) => ({
  id: index + 1,
  name,
}))

export interface DemoVessel extends NamedRef {
  company: CompanyReservation['company']
  home_port: NamedRef
  max_people: number
  daily_price: string
  is_active: boolean
}

const vesselRows: [name: string, company: number, port: number, people: number, price: string][] = [
  ['Bonaca', 1, 5, 8, '250.00'],
  ['Maestral', 1, 4, 6, '190.00'],
  ['Jugo', 1, 5, 10, '420.00'],
  ['Burin', 1, 5, 8, '650.00'],
  ['Tramontana', 1, 4, 8, '180.00'],
  ['Levanat', 2, 1, 7, '220.00'],
  ['Kornat', 2, 1, 10, '390.00'],
  ['Istra', 2, 1, 8, '580.00'],
  ['Kvarner', 2, 2, 6, '150.00'],
  ['Zadranka', 2, 2, 6, '160.00'],
  ['Lavanda', 3, 6, 9, '300.00'],
  ['Elafiti', 3, 6, 12, '480.00'],
  ['Pelješac', 3, 6, 10, '800.00'],
  ['Šibenka', 3, 3, 7, '200.00'],
  ['Krka', 3, 3, 7, '170.00'],
]

export const demoVessels: DemoVessel[] = vesselRows.map(
  ([name, company, port, max_people, daily_price], index) => ({
    id: index + 1,
    name,
    company: demoCompanies[company - 1],
    home_port: ports[port - 1],
    max_people,
    daily_price,
    is_active: name !== 'Zadranka',
  }),
)

const serviceRows: [name: string, description: string, prices: [string, string, string]][] = [
  ['Skiper', 'Iskusni skiper za cijelo vrijeme najma.', ['1200.00', '1100.00', '1300.00']],
  ['Završno čišćenje', 'Čišćenje plovila nakon povratka.', ['150.00', '120.00', '180.00']],
  ['Posteljina i ručnici', 'Komplet za sve osobe na plovilu.', ['60.00', '50.00', '70.00']],
]

export const demoServices = new Map<number, VesselService[]>(
  demoCompanies.map(({ id }, companyIndex) => [
    id,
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

// /api/auth/me/ does not expose a company ID yet. Map the real test logins to demo fleets.
export const demoCompanyByStaffEmail = new Map([
  ['test-djelatnik@example.com', 1],
  ['test-vlasnik@example.com', 1],
  ['test-vlasnik-2@example.com', 2],
])

export const demoAccounts = new Map<string, { role: Role; customer?: CustomerLookup }>([
  [demoCustomer.email, { role: 'KORISNIK', customer: demoCustomer }],
  [otherCustomer.email, { role: 'KORISNIK', customer: otherCustomer }],
  ['neaktivan@example.com', { role: 'KORISNIK' }],
  ['test-djelatnik@example.com', { role: 'DJELATNIK' }],
  ['test-vlasnik@example.com', { role: 'VLASNIK' }],
  ['test-vlasnik-2@example.com', { role: 'VLASNIK' }],
  ['test-administrator@example.com', { role: 'ADMINISTRATOR' }],
])
