function resolveApiRoot() {
  if (import.meta.env.VITE_API_ROOT && import.meta.env.VITE_API_ROOT !== '../api') {
    return import.meta.env.VITE_API_ROOT.replace(/\/$/, '')
  }
  if (import.meta.env.DEV) return '/api'
  if (typeof window !== 'undefined') {
    const path = window.location.pathname
    if (path.startsWith('/global_mAudit')) return '/global_mAudit/api'
    if (path.includes('/dist/')) return '../api'
  }
  return '/api'
}

export const API_ROOT = resolveApiRoot()
export function evidenceUrl(id) { return `${API_ROOT}/evidence/${id}` }
let csrfToken = null

async function request(path, options = {}, retriedCsrf = false) {
  const headers = { Accept: 'application/json', ...(options.headers || {}) }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (options.mutate && csrfToken) headers['X-CSRF-Token'] = csrfToken
  const response = await fetch(`${API_ROOT}/${path.replace(/^\//, '')}`, {
    method: options.method || 'GET',
    credentials: 'include',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const data = await response.json().catch(() => null)
  if (response.status === 419 && options.mutate && !retriedCsrf) {
    const fresh = await request('auth/csrf')
    csrfToken = fresh?.csrf_token || null
    if (csrfToken) return request(path, options, true)
  }
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status}).`)
  return data
}

export async function getSession() {
  const data = await request('auth/me')
  csrfToken = data.csrf_token || null
  return data.user
}

export async function signIn(email, password) {
  const csrf = await request('auth/csrf')
  csrfToken = csrf.csrf_token
  const data = await request('auth/login', { method: 'POST', mutate: true, body: { email, password } })
  csrfToken = data.csrf_token || csrfToken
  return data.user
}

export async function signOut() {
  await request('auth/logout', { method: 'POST', mutate: true, body: {} })
  csrfToken = null
}

export async function apiGet(path) { return request(path) }
export async function apiPost(path, body) { return request(path, { method: 'POST', mutate: true, body }) }
export async function apiPatch(path, body) { return request(path, { method: 'PATCH', mutate: true, body }) }
