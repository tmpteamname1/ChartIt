import { mockStatistics, mockStatisticsCsv } from './mocks/statistics'

export interface CompanyStatistics {
  from: string
  to: string
  occupancy_percent: number
  reservation_count: number
  revenue: string
  services: { name: string; count: number }[]
  categories: { name: string; count: number }[]
}

// GET /api/company/statistics/ and /api/company/statistics/export/ (pending #225).
export async function getCompanyStatistics(from: string, to: string): Promise<CompanyStatistics> {
  return mockStatistics(from, to)
}

export async function downloadStatisticsCsv(from: string, to: string): Promise<Blob> {
  return mockStatisticsCsv(from, to)
}
