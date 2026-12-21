import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  getLoadingExitDelay,
  LOADING_EXIT_MS,
  MIN_LOADING_PRESENTATION_MS,
} from '../src/hooks/useLoadingPresentation.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('loading presentation clamps its exit delay against the configured minimum', () => {
  // The minimum hold was removed, so only the exit fade delay ever applies.
  assert.equal(MIN_LOADING_PRESENTATION_MS, 0)
  assert.equal(LOADING_EXIT_MS, 180)
  assert.equal(getLoadingExitDelay(1000, 1500), 0)
  assert.equal(getLoadingExitDelay(1000, 1900), 0)
})

test('auth, app and admin loading use the shared splash and skeleton experiences', () => {
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
  const guards = [
    'src/components/AuthGuard.jsx',
    'src/components/ProtectedRoute.jsx',
    'src/components/AdminGuard.jsx',
  ]
  for (const file of guards) {
    assert.match(read(file), /useLoadingPresentation/)
    assert.match(read(file), /LoadingSplash/)
  }

  assert.match(read('src/App.jsx'), /LoadingSplash label="Loading your page"/)
  assert.match(read('src/layouts/AdminLayout.jsx'), /fallback={<AdminPageSkeleton \/>}/)
  assert.match(read('src/pages/AdminDashboard.jsx'), /AdminPageSkeleton/)
  assert.match(read('src/pages/AdminUserConversations.jsx'), /AdminPageSkeleton/)
  assert.match(read('src/components/AdminMemberManager.jsx'), /aria-label="Loading members"/)
})
