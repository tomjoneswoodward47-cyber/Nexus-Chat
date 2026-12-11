// In-process presence + call store. Used for a single signalling node and for
// tests (no external dependency). Online state is reference-counted by
// connection so a user with several open tabs stays online until the last one
// disconnects.

import type { CallRecord, CallState, PresenceStore } from '../types.js'

export class InMemoryStore implements PresenceStore {
  private readonly presence = new Map<string, Set<string>>()
  private readonly calls = new Map<string, CallRecord>()

  async setOnline(userId: string, connectionId: string): Promise<void> {
    const set = this.presence.get(userId) ?? new Set<string>()
    set.add(connectionId)
    this.presence.set(userId, set)
  }

  async setOffline(userId: string, connectionId: string): Promise<void> {
    const set = this.presence.get(userId)
    if (!set) return
    set.delete(connectionId)
    if (set.size === 0) this.presence.delete(userId)
  }

  async onlineUserIds(): Promise<string[]> {
    return [...this.presence.keys()].sort()
  }

  async isOnline(userId: string): Promise<boolean> {
    return this.presence.has(userId)
  }

  async saveCall(call: CallRecord): Promise<void> {
    this.calls.set(call.id, call)
  }

  async getCall(callId: string): Promise<CallRecord | null> {
    return this.calls.get(callId) ?? null
  }

  async updateCallState(callId: string, state: CallState): Promise<CallRecord | null> {
    const call = this.calls.get(callId)
    if (!call) return null
    const updated: CallRecord = { ...call, state, updatedAt: new Date().toISOString() }
    this.calls.set(callId, updated)
    return updated
  }

  async deleteCall(callId: string): Promise<void> {
    this.calls.delete(callId)
  }

  async close(): Promise<void> {
    this.presence.clear()
    this.calls.clear()
  }
}
