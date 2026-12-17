import test from 'node:test'
import assert from 'node:assert/strict'
import { formatPresenceStatus, startPresenceSync } from '../src/lib/presenceStatus.js'

test('formats online and recently active recipients', () => {
  const now = new Date('2026-12-17T17:35:00')
  assert.equal(formatPresenceStatus({ online: true, lastSeen: '2026-12-17T17:34:30' }, now).label, 'Online')
  assert.equal(formatPresenceStatus({ online: false, lastSeen: '2026-12-17T17:25:00' }, now).label, 'last seen recently')
})

test('formats today, yesterday, and older last-seen timestamps', () => {
  const now = new Date('2026-12-17T17:35:00')
  assert.equal(formatPresenceStatus({ lastSeen: '2026-12-17T17:35:00' }, now).label, 'last seen recently')
  assert.match(formatPresenceStatus({ lastSeen: '2026-12-17T12:00:00' }, now).label, /^last seen today/)
  assert.match(formatPresenceStatus({ lastSeen: '2026-12-16T11:15:00' }, now).label, /^last seen yesterday/)
  assert.match(formatPresenceStatus({ lastSeen: '2026-11-22T22:00:00' }, now).label, /^last seen Nov/)
})

test('presence sync sends an initial heartbeat and shares one lifecycle', () => {
  let calls = 0
  const client = {
    rpc: async () => { calls += 1 },
  }
  startPresenceSync(client)
  startPresenceSync(client)
  assert.equal(calls, 1)
})
