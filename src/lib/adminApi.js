import { supabase } from './supabase'

// One place that builds the privileged admin request. Every /api/admin/* call
// presents the Supabase access token as a Bearer credential; the server then
// re-verifies the role and AAL2 (see server/admin/*). Centralising it keeps the
// admin pages free of duplicated auth plumbing.
export async function adminAuthHeader() {
  if (!supabase) return {}
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export class AdminApiError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'AdminApiError'
    this.status = status
  }
}

// POSTs an action to an admin endpoint and returns the parsed body. A non-2xx
// response, or a body carrying `ok: false`, raises so callers can render one
// consistent error path.
export async function callAdminApi(path, body) {
  let response
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { ...(await adminAuthHeader()), 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    })
  } catch {
    throw new AdminApiError('The admin server could not be reached. This is expected in a local preview.', 0)
  }
  const payload = await response.json().catch(() => null)
  if (!response.ok || (payload && payload.ok === false)) {
    throw new AdminApiError(payload?.error || `The request failed (HTTP ${response.status}).`, response.status)
  }
  return payload
}
