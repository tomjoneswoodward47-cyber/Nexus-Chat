// Client-readable marker that records "this browser tab is in the dedicated
// admin workspace". The signed HttpOnly cookie (server/adminSession.js) proves
// the admin session to the server, but it is deliberately unreadable from
// JavaScript. This marker lets the in-app guards keep the two workspaces
// mutually exclusive in the browser as well: while it is set, every /app
// session route is blocked, so an administrator signed in through
// /admin/login can never leak into the regular member application.
//
// It is only ever written after an admin has proven the role and AAL2, and is
// cleared by clearAdminSession() on sign-out, so it can never outlive the
// session it describes.

export const ADMIN_MODE_KEY = 'nexus_admin_mode'

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function markAdminMode() {
  const store = storage()
  if (store) store.setItem(ADMIN_MODE_KEY, '1')
}

export function clearAdminMode() {
  const store = storage()
  if (store) store.removeItem(ADMIN_MODE_KEY)
}

export function isAdminMode() {
  const store = storage()
  return Boolean(store && store.getItem(ADMIN_MODE_KEY) === '1')
}
