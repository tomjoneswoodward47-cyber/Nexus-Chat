// In-process presence + call store. Used for a single signalling node and for
// tests (no external dependency). Online state is reference-counted by
// connection so a user with several open tabs stays online until the last one
// disconnects.

import type { CallAnsweredBy, CallRecord, CallState, PresenceStore } from '../types.js'

function statusFor(state: CallState): CallRecord['status'] {
  if (state === 'ringing') return 'RINGING'
  if (state === 'accepted') return 'ACCEPTED'
  if (state === 'declined' || state === 'busy') return 'DECLINED'
  if (state === 'canceled') return 'CANCELED'
  if (state === 'missed') return 'MISSED'
  return 'ENDED'
}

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

  async updateCallState(
    callId: string,
    state: CallState,
    answeredBy: CallAnsweredBy | null = null,
  ): Promise<CallRecord | null> {
    const call = this.calls.get(callId)
    if (!call) return null
    if (call.state !== 'ringing' && (state === 'accepted' || state === 'declined')) {
      return call
    }
    if (call.state === 'ringing' && state !== 'ringing') {
      // Every state leaving RINGING increments seq exactly once.
      const updated: CallRecord = {
        ...call,
        state,
        status: statusFor(state),
        seq: call.seq + 1,
        answeredBy: state === 'accepted' ? answeredBy : null,
        updatedAt: new Date().toISOString(),
      }
      this.calls.set(callId, updated)
      return updated
    }
    if (call.state === state) return call
    const updated: CallRecord = {
      ...call,
      state,
      status: statusFor(state),
      seq: call.seq + 1,
      answeredBy: state === 'accepted' ? answeredBy : call.answeredBy,
      updatedAt: new Date().toISOString(),
    }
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
