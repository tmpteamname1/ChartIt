import type { CompanyStatistics } from '../statistics'

// Use the figures from wireframe 12 for any period that includes a day in June.
export function mockStatistics(from: string, to: string): CompanyStatistics {
  const year = Number(from.slice(0, 4))
  const june = from.slice(5, 7) > '06' ? year + 1 : year
  if (to < `${String(june).padStart(4, '0')}-06-01`) {
    return {
      from,
      to,
      occupancy_percent: 0,
      reservation_count: 0,
      revenue: '0.00',
      services: [],
      categories: [],
    }
  }

  return {
    from,
    to,
    occupancy_percent: 72,
    reservation_count: 24,
    revenue: '18420.00',
    services: [
      { name: 'Završno čišćenje', count: 19 },
      { name: 'Paket ručnika', count: 12 },
      { name: 'Daska za veslanje', count: 7 },
    ],
    categories: [
      { name: 'Jedrilica', count: 15 },
      { name: 'Katamaran', count: 6 },
      { name: 'Motorna jahta', count: 3 },
    ],
  }
}

export function mockStatisticsCsv(from: string, to: string) {
  const report = mockStatistics(from, to)
  const rows = [
    'Pokazatelj;Vrijednost',
    `Zauzetost plovila (%);${report.occupancy_percent}`,
    `Broj rezervacija;${report.reservation_count}`,
    `Ostvareni prihod (EUR);${report.revenue.replace('.', ',')}`,
    '',
    'Usluga;Broj odabira',
    ...report.services.map(({ name, count }) => `${name};${count}`),
    '',
    'Kategorija;Broj rezervacija',
    ...report.categories.map(({ name, count }) => `${name};${count}`),
  ]
  return new Blob(['\uFEFF', rows.join('\r\n')], { type: 'text/csv;charset=utf-8' })
}
