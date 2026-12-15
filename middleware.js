import { readAdminSessionCookie, verifyAdminSessionToken } from './server/adminSession.js'

// Server-side gate for the two mutually exclusive workspaces.
//
// supabase-js stores the browser session in localStorage, which middleware
// cannot read, so the admin sign-in flow mirrors that session into a signed
// HttpOnly cookie issued by /api/admin/session. This middleware then enforces,
// on the server and independently of the browser:
//
//   * every /admin route (except the sign-in page) requires that cookie;
//   * every /app route is closed to a browser presenting that cookie, so an
//     authenticated admin can never reach the member application.
//
// The admin cookie is scoped to Path=/ so it is presented to /app as well,
// which is what makes the second rule enforceable here rather than only in the
// browser guards.
export const config = { matcher: ['/admin', '/admin/:path*', '/app', '/app/:path*'] }

const ADMIN_LOGIN_PATH = '/admin/login'

function normalizePathname(pathname) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
}

export default async function middleware(request) {
  const url = new URL(request.url)
  const pathname = normalizePathname(url.pathname)

  const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/')
  const isAppPath = pathname === '/app' || pathname.startsWith('/app/')

  // Admin sign-in is the one admin route reachable without a session.
  if (isAdminPath && pathname === ADMIN_LOGIN_PATH) return undefined

  const secret = String(process.env.ADMIN_SESSION_SECRET || '').trim()
  const session = await verifyAdminSessionToken(readAdminSessionCookie(request.headers.get('cookie')), secret)

  if (isAppPath) {
    // An admin session must never cross into the member application.
    if (session) {
      return Response.redirect(new URL('/admin/dashboard', url.origin).toString(), 307)
    }
    return undefined
  }

  if (isAdminPath) {
    if (session) return undefined
    const loginUrl = new URL(ADMIN_LOGIN_PATH, url.origin)
    loginUrl.searchParams.set('next', `${url.pathname}${url.search}`)
    return Response.redirect(loginUrl.toString(), 307)
  }

  return undefined
}
