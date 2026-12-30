import { apiGet, apiGetCsv, toQueryString } from './client'

export interface CompanyStatistics {
  from: string
  to: string
  active_vessels: number
  occupied_days: number
  period_days: number
  occupancy_percent: number
  reservation_count: number
  revenue: string
  services: { name: string; count: number }[]
  categories: { name: string; count: number }[]
}

const statisticsUrl = '/api/company/statistics/'

export function getCompanyStatistics(from: string, to: string, signal?: AbortSignal) {
  return apiGet<CompanyStatistics>(statisticsUrl + toQueryString({ from, to }), signal)
}

export function downloadStatisticsCsv(from: string, to: string, signal?: AbortSignal) {
  return apiGetCsv(statisticsUrl + 'export/' + toQueryString({ from, to }), signal)
}
