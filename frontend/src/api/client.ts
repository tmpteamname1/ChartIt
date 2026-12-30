// Relative URLs: the Vite proxy (dev) and Django (production) serve /api on the same origin.

// Error body of every API endpoint (docs chapter 4.9). A domain error may add extra fields,
// each tied to one code (e.g. new_total with price_changed).
interface ApiErrorBody {
  detail: string
  code: string
  errors: Record<string, string[]> | null
  [extra: string]: unknown
}

export class ApiError extends Error {
  readonly status: number
  // Stable machine code from the error body, 'error' when the response had none (e.g. a plain 500).
  readonly code: string
  // Per-field messages, only for validation errors.
  readonly errors: Record<string, string[]> | null
  // Extra fields of a domain error, e.g. { new_total: '1340.00' } for price_changed.
  readonly data: Record<string, unknown>

  constructor(
    status: number,
    message: string,
    code = 'error',
    errors: Record<string, string[]> | null = null,
    data: Record<string, unknown> = {},
  ) {
    super(message)
    this.status = status
    this.code = code
    this.errors = errors
    this.data = data
  }
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await request('GET', path, { signal, headers: { Accept: 'application/json' } })
  return response.json() as Promise<T>
}

export async function apiGetCsv(path: string, signal?: AbortSignal): Promise<Blob> {
  const response = await request('GET', path, { signal, headers: { Accept: 'text/csv' } })
  const blob = await response.blob()
  if (blob.type.split(';')[0].trim() !== 'text/csv' || !blob.size) {
    throw new ApiError(response.status, 'Neispravan CSV odgovor.')
  }
  return blob
}

// Write helpers return undefined for an empty response (204 No Content).
export function apiPost<T>(path: string, data?: unknown): Promise<T> {
  return sendJson<T>('POST', path, data)
}

export function apiPatch<T>(path: string, data: unknown): Promise<T> {
  return sendJson<T>('PATCH', path, data)
}

export function apiPut<T>(path: string, data: unknown): Promise<T> {
  return sendJson<T>('PUT', path, data)
}

export async function apiDelete(path: string): Promise<void> {
  await request('DELETE', path, { headers: writeHeaders() })
}

// Sends multipart/form-data, e.g. a file. Content-Type is left out on purpose:
// the browser sets it together with the multipart boundary.
export async function apiUpload<T>(path: string, data: FormData): Promise<T> {
  const response = await request('POST', path, { headers: writeHeaders(), body: data })
  return readBody<T>(response)
}

async function sendJson<T>(method: string, path: string, data: unknown): Promise<T> {
  const response = await request(method, path, {
    headers: { ...writeHeaders(), 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  return readBody<T>(response)
}

function writeHeaders(): Record<string, string> {
  return {
    Accept: 'application/json',
    // Django rejects changes from a logged-in session without the token (docs 4.9).
    'X-CSRFToken': readCookie('csrftoken') ?? '',
  }
}

function readBody<T>(response: Response): Promise<T> {
  return (response.status === 204 ? Promise.resolve(undefined) : response.json()) as Promise<T>
}

// Called on every 401: the session has ended (logout in another tab, expired session).
// AuthProvider registers it to reset the login state; kept here so this module has no React.
let onUnauthorized: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler
}

let sessionContext: string | null = null
let onSessionChanged: (() => void) | null = null

export function setSessionContext(context: string | null, onChange: (() => void) | null) {
  sessionContext = context
  onSessionChanged = onChange
}

async function request(method: string, path: string, init: RequestInit): Promise<Response> {
  // Same origin (ADR-01), so the session and CSRF cookies are sent without extra options.
  // Compare the identity displayed in this tab with the session handling this very request.
  if (sessionContext && !path.startsWith('/api/auth/')) {
    init.headers = { ...init.headers, 'X-ChartIt-Context': sessionContext }
  }
  const response = await fetch(path, { ...init, method })
  if (response.status === 401) onUnauthorized?.()
  if (!response.ok) {
    const body: Partial<ApiErrorBody> = (await readErrorBody(response)) ?? {}
    const { detail, code, errors, ...data } = body
    if (code === 'session_changed') onSessionChanged?.()
    throw new ApiError(
      response.status,
      detail ?? `${method} ${path} failed with ${response.status}`,
      code,
      errors ?? null,
      data,
    )
  }
  return response
}

// The token changes on login, so it is read for every request.
export function readCookie(name: string): string | null {
  const prefix = `${name}=`
  const cookie = document.cookie.split('; ').find((part) => part.startsWith(prefix))
  return cookie ? decodeURIComponent(cookie.slice(prefix.length)) : null
}

async function readErrorBody(response: Response): Promise<ApiErrorBody | null> {
  try {
    const body: unknown = await response.json()
    if (body && typeof body === 'object' && 'code' in body && 'detail' in body) {
      return body as ApiErrorBody
    }
  } catch {
    // Not JSON, e.g. an HTML error page from a proxy.
  }
  return null
}

// Builds "?a=1&b=2" from an object, leaving out undefined, null and empty values.
export function toQueryString(params: object): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.append(key, String(value))
    }
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}
