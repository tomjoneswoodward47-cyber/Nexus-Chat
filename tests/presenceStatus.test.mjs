import test from 'node:test'
import assert from 'node:assert/strict'
import { formatPresenceStatus, startPresenceSync } from '../src/lib/presenceStatus.js'

test('formats online and recently active recipients', () => {
  const now = new Date('2026-12-17T17:35:00')
  assert.equal(formatPresenceStatus({ online: true, lastSeen: '2026-12-17T17:34:30' }, now).label, 'Online')
  assert.equal(formatPresenceStatus({ online: false, lastSeen: '2026-12-17T17:34:30' }, now).label, 'Last seen just now')
  assert.equal(formatPresenceStatus({ online: false, lastSeen: '2026-12-17T17:34:00' }, now).label, '1min ago')
  assert.equal(formatPresenceStatus({ online: false, lastSeen: '2026-12-17T17:33:00' }, now).label, '2mins ago')
  assert.equal(formatPresenceStatus({ lastSeen: '2026-12-16T17:35:00' }, now).label, '24hrs ago')
})

test('formats hours, yesterday, weekday, and older dates', () => {
  const now = new Date('2026-12-17T17:35:00')
  assert.equal(formatPresenceStatus({ lastSeen: '2026-12-17T16:35:00' }, now).label, '1hr ago')
  assert.equal(formatPresenceStatus({ lastSeen: '2026-12-17T15:35:00' }, now).label, '2hrs ago')
  assert.match(formatPresenceStatus({ lastSeen: '2026-12-16T15:35:00' }, now).label, /^Last seen Yesterday at/)
  assert.match(formatPresenceStatus({ lastSeen: '2026-12-16T11:15:00' }, now).label, /^Last seen Yesterday at/)
  assert.match(formatPresenceStatus({ lastSeen: '2026-12-15T11:15:00' }, now).label, /^Last seen Tuesday at/)
  // The month/day order follows the ambient locale (en-US "Nov 22" vs
  // en-GB/en-NG "22 Nov"), so accept either arrangement.
  assert.match(formatPresenceStatus({ lastSeen: '2026-11-22T22:00:00' }, now).label, /^Last seen (Nov 22|22 Nov) at/)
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
