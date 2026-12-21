import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  adminSessionClearedCookie,
  adminSessionSetCookie,
  createAdminSessionToken,
  readAdminSessionCookie,
  verifyAdminSessionToken,
} from '../server/adminSession.js'

const { default: middleware, config } = await import('../middleware.js')

const SECRET = 'test-admin-session-secret'
const USER_ID = '3f1a0c62-2b1e-4a8f-9d1c-5e7b0a4c8d21'
const ORIGIN = 'https://www.nexus-chat-world.com'

function request(pathname, cookie) {
  return new Request(`${ORIGIN}${pathname}`, cookie ? { headers: { cookie } } : undefined)
}

function cookieHeader(token) {
  return `${ADMIN_SESSION_COOKIE}=${token}`
}

test('admin session tokens round-trip and carry the admin user id', async () => {
  const token = await createAdminSessionToken(USER_ID, SECRET)
  const session = await verifyAdminSessionToken(token, SECRET)
  assert.equal(session?.userId, USER_ID)
  assert.equal(token.split('.')[1], 'aal2')
})

test('a tampered or foreign-signed token is rejected', async () => {
  const token = await createAdminSessionToken(USER_ID, SECRET)
  assert.equal(await verifyAdminSessionToken(`${token}x`, SECRET), null)
  assert.equal(await verifyAdminSessionToken(await createAdminSessionToken(USER_ID, 'other-secret'), SECRET), null)
  assert.equal(await verifyAdminSessionToken(`${USER_ID}.${Date.now() + 1000}.deadbeef`, SECRET), null)
  assert.equal(await verifyAdminSessionToken('', SECRET), null)
  assert.equal(await verifyAdminSessionToken(token, ''), null)
  const [tokenUserId, assuranceLevel, tokenExpiry, tokenSignature] = token.split('.')
  assert.equal(await verifyAdminSessionToken(`${tokenUserId}1.${assuranceLevel}.${tokenExpiry}.${tokenSignature}`, SECRET), null)
  assert.equal(await verifyAdminSessionToken(`${tokenUserId}.aal1.${tokenExpiry}.${tokenSignature}`, SECRET), null)
  assert.equal(await verifyAdminSessionToken(`${tokenUserId}.${tokenExpiry}.${tokenSignature}`, SECRET), null)
})

test('an expired token is rejected', async () => {
  const expired = await createAdminSessionToken(USER_ID, SECRET, -1)
  assert.equal(await verifyAdminSessionToken(expired, SECRET), null)
})

test('the session cookie is HttpOnly, path-scoped and parseable', async () => {
  const token = await createAdminSessionToken(USER_ID, SECRET)
  const header = adminSessionSetCookie(token)
  assert.match(header, /HttpOnly/)
  assert.match(header, /Path=\//)
  assert.match(header, /SameSite=Lax/)
  assert.match(header, new RegExp(`Max-Age=${ADMIN_SESSION_TTL_SECONDS}`))
  assert.equal(readAdminSessionCookie(`other=1; ${cookieHeader(token)}; more=2`), token)

  const cleared = adminSessionClearedCookie()
  assert.match(cleared, /Max-Age=0/)
  assert.equal(readAdminSessionCookie(''), null)
})

test('middleware guards the admin routes and the member application', () => {
  assert.deepEqual(config.matcher, ['/admin', '/admin/:path*', '/app', '/app/:path*'])
})

test('unauthenticated admin requests are redirected to the admin sign-in page', async () => {
  process.env.ADMIN_SESSION_SECRET = SECRET
  const response = await middleware(request('/admin/dashboard'))
  assert.equal(response.status, 307)
  assert.equal(response.headers.get('location'), `${ORIGIN}/admin/login?next=%2Fadmin%2Fdashboard`)
})

test('every gated admin path redirects when the cookie is missing or invalid', async () => {
  process.env.ADMIN_SESSION_SECRET = SECRET
  for (const pathname of ['/admin', '/admin/', '/admin/users', '/admin/diagnostics']) {
    const response = await middleware(request(pathname))
    assert.equal(response.status, 307, `${pathname} should be gated`)
    assert.ok(response.headers.get('location').startsWith(`${ORIGIN}/admin/login?next=`))
  }

  const forged = await middleware(request('/admin/users', cookieHeader('forged.value.signature')))
  assert.equal(forged.status, 307)

  const foreign = await createAdminSessionToken(USER_ID, 'a-different-secret')
  const foreignResponse = await middleware(request('/admin/users', cookieHeader(foreign)))
  assert.equal(foreignResponse.status, 307)
})

test('a valid admin session is allowed through', async () => {
  process.env.ADMIN_SESSION_SECRET = SECRET
  const token = await createAdminSessionToken(USER_ID, SECRET)
  for (const pathname of ['/admin', '/admin/dashboard', '/admin/users', '/admin/diagnostics']) {
    assert.equal(await middleware(request(pathname, cookieHeader(token))), undefined, `${pathname} should be allowed`)
  }
})

test('the member application is closed to an admin session but open otherwise', async () => {
  process.env.ADMIN_SESSION_SECRET = SECRET

  // Without the admin cookie the member application is reachable.
  for (const pathname of ['/app', '/app/', '/app/feeds', '/app/settings/profile']) {
    assert.equal(await middleware(request(pathname)), undefined, `${pathname} should be open without a session`)
  }

  // With a valid admin session every /app route is permanently redirected to the
  // admin workspace, so an authenticated admin can never cross into the app.
  const token = await createAdminSessionToken(USER_ID, SECRET)
  for (const pathname of ['/app', '/app/feeds', '/app/settings/profile', '/app/chat/abc']) {
    const response = await middleware(request(pathname, cookieHeader(token)))
    assert.equal(response.status, 307, `${pathname} must be closed to an admin session`)
    assert.equal(response.headers.get('location'), `${ORIGIN}/admin/dashboard`)
  }
})

test('the admin sign-in page stays reachable without a session', async () => {
  process.env.ADMIN_SESSION_SECRET = SECRET
  assert.equal(await middleware(request('/admin/login')), undefined)
  assert.equal(await middleware(request('/admin/login/')), undefined)
})

test('the gate fails closed when the signing secret is not configured', async () => {
  delete process.env.ADMIN_SESSION_SECRET
  const token = await createAdminSessionToken(USER_ID, SECRET)
  const response = await middleware(request('/admin/dashboard', cookieHeader(token)))
  assert.equal(response.status, 307)
  process.env.ADMIN_SESSION_SECRET = SECRET
})

test('the admin session endpoint and route guards exist in the app', () => {
  const endpoint = fs.readFileSync(new URL('../server/admin/session.js', import.meta.url), 'utf8')
  assert.match(endpoint, /admin\.auth\.getUser\(token\)/)
  assert.match(endpoint, /admin\.auth\.getClaims\(token\)/)
  assert.match(endpoint, /claims\.aal !== 'aal2'/)
  assert.match(endpoint, /has_role/)
  assert.match(endpoint, /adminSessionSetCookie/)
  assert.match(endpoint, /ADMIN_SESSION_SECRET/)

  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  assert.match(app, /path="\/admin\/login"/)
  // Every admin page lives inside one nested subtree guarded once by AdminGuard
  // and rendered by the dedicated AdminLayout.
  const adminStart = app.indexOf('path="/admin"')
  const adminBlock = app.slice(adminStart, app.indexOf('</Route>', app.indexOf('<Route index', adminStart)))
  assert.ok(adminStart >= 0 && adminBlock.length > 0, 'the admin subtree is missing')
  assert.match(adminBlock, /<AdminGuard>/)
  assert.match(adminBlock, /AdminLayout/)
  for (const child of ['dashboard', 'schemas', 'deployment', 'maintenance', 'users', 'members', 'feed', 'verification', 'diagnostics']) {
    assert.ok(adminBlock.includes(`path="${child}"`), `admin child route ${child} is missing`)
  }

  // The member shell never advertises an admin route.
  const memberStart = app.indexOf('path="/app"')
  const memberBlock = app.slice(memberStart, app.indexOf('</Route>', app.indexOf('path="feeds"', memberStart)))
  assert.doesNotMatch(memberBlock, /\/admin/)
  assert.match(memberBlock, /ChatLayout/)

  const guard = fs.readFileSync(new URL('../src/components/AdminGuard.jsx', import.meta.url), 'utf8')
  assert.match(guard, /Navigate to="\/admin\/login"/)
  assert.match(guard, /getAuthenticatorAssuranceLevel/)
  assert.match(guard, /isAppwriteAuthEnabled\(\)[\s\S]*Promise\.resolve\(false\)/)

  const login = fs.readFileSync(new URL('../src/pages/AdminLogin.jsx', import.meta.url), 'utf8')
  assert.match(login, /prepareAdminMfa/)
  assert.match(login, /verifyAdminMfaCode/)
  assert.match(login, /Privileged workspace sign-in is unavailable until its verification workflow is configured/)
})
