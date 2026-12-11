// Redis-backed presence + call store, so the signalling tier can scale
// horizontally: any node can see who is online and resolve an active call. Calls
// carry a TTL so a crashed process cannot leave a call pinned forever.

import { Redis } from 'ioredis'
import type { CallRecord, CallState, PresenceStore } from '../types.js'

const PRESENCE_KEY = 'nexus:presence'
const CONNECTION_KEY_PREFIX = 'nexus:presence:conns:'
const CALL_KEY_PREFIX = 'nexus:call:'
const CALL_TTL_SECONDS = 3600

export class RedisStore implements PresenceStore {
  private readonly redis: Redis

  constructor(url: string) {
    this.redis = new Redis(url, {
      lazyConnect: false,
      maxRetriesPerRequest: 3,
      enableOfflineQueue: true,
    })
  }

  async setOnline(userId: string, connectionId: string): Promise<void> {
    await this.redis.sadd(CONNECTION_KEY_PREFIX + userId, connectionId)
    const count = await this.redis.scard(CONNECTION_KEY_PREFIX + userId)
    await this.redis.hset(PRESENCE_KEY, userId, String(count))
  }

  async setOffline(userId: string, connectionId: string): Promise<void> {
    await this.redis.srem(CONNECTION_KEY_PREFIX + userId, connectionId)
    const count = await this.redis.scard(CONNECTION_KEY_PREFIX + userId)
    if (count <= 0) {
      await this.redis.del(CONNECTION_KEY_PREFIX + userId)
      await this.redis.hdel(PRESENCE_KEY, userId)
    } else {
      await this.redis.hset(PRESENCE_KEY, userId, String(count))
    }
  }

  async onlineUserIds(): Promise<string[]> {
    const ids = await this.redis.hkeys(PRESENCE_KEY)
    return ids.sort()
  }

  async isOnline(userId: string): Promise<boolean> {
    const exists = await this.redis.hexists(PRESENCE_KEY, userId)
    return exists === 1
  }

  async saveCall(call: CallRecord): Promise<void> {
    await this.redis.set(CALL_KEY_PREFIX + call.id, JSON.stringify(call), 'EX', CALL_TTL_SECONDS)
  }

  async getCall(callId: string): Promise<CallRecord | null> {
    const raw = await this.redis.get(CALL_KEY_PREFIX + callId)
    return raw ? (JSON.parse(raw) as CallRecord) : null
  }

  async updateCallState(callId: string, state: CallState): Promise<CallRecord | null> {
    const existing = await this.getCall(callId)
    if (!existing) return null
    const updated: CallRecord = { ...existing, state, updatedAt: new Date().toISOString() }
    await this.saveCall(updated)
    return updated
  }

  async deleteCall(callId: string): Promise<void> {
    await this.redis.del(CALL_KEY_PREFIX + callId)
  }

  async close(): Promise<void> {
    await this.redis.quit()
  }
}
