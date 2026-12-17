// Shared domain types for the signalling layer and the persistence stores.

export const CALL_STATES = ['ringing', 'accepted', 'declined', 'busy', 'canceled', 'missed', 'ended'] as const
export type CallState = (typeof CALL_STATES)[number]
export type CallStatus = 'RINGING' | 'ACCEPTED' | 'DECLINED' | 'CANCELED' | 'MISSED' | 'ENDED'
export interface CallAnsweredBy {
  deviceId: string
  surface: 'web' | 'mobile_app' | 'phone_native'
}

export interface CallRecord {
  readonly id: string
  readonly room: string
  readonly from: string
  readonly to: string
  readonly video: boolean
  readonly topic: string | null
  readonly state: CallState
  readonly status: CallStatus
  readonly seq: number
  readonly expiresAt: string
  readonly answeredBy: CallAnsweredBy | null
  readonly createdAt: string
  readonly updatedAt: string
}

export interface SdpPayload {
  type: 'offer' | 'answer' | 'pranswer' | 'rollback'
  sdp: string
}

// A call starts as voice or video and can be upgraded mid-call, so every
// handshake frame carries the sender's current kind.
export type CallKind = 'voice' | 'video'

export interface IcePayload {
  candidate: string
  sdpMid?: string | null
  sdpMLineIndex?: number | null
  usernameFragment?: string | null
}

// Presence and call state are the only server-side data. The interface is
// implemented twice: an in-process map (single node / tests) and Redis (shared
// across nodes).
export interface PresenceStore {
  setOnline(userId: string, connectionId: string): Promise<void>
  setOffline(userId: string, connectionId: string): Promise<void>
  onlineUserIds(): Promise<string[]>
  isOnline(userId: string): Promise<boolean>
  saveCall(call: CallRecord): Promise<void>
  getCall(callId: string): Promise<CallRecord | null>
  updateCallState(
    callId: string,
    state: CallState,
    answeredBy?: CallAnsweredBy | null,
  ): Promise<CallRecord | null>
  deleteCall(callId: string): Promise<void>
  close(): Promise<void>
}

export type ServerMessage =
  | { type: 'welcome'; payload: { connectionId: string } }
  | { type: 'token'; payload: { token: string; userId: string; expiresIn: number } }
  | { type: 'registered'; payload: { userId: string; displayName: string | null; onlineUsers: string[] } }
  | { type: 'presence'; payload: { onlineUsers: string[] } }
  | { type: 'call:incoming'; payload: { call: CallRecord } }
  | { type: 'call:state'; payload: { call: CallRecord } }
  | { type: 'sdp'; payload: { callId: string; from: string; sdp: SdpPayload; kind?: CallKind } }
  | { type: 'ice'; payload: { callId: string; from: string; candidate: IcePayload } }
  // Mute / camera state, relayed so a media toggle is not a renegotiation.
  | { type: 'media'; payload: { callId: string; from: string; kind?: CallKind; muted?: boolean; video?: boolean } }
  | { type: 'room:token'; payload: { room: string; token: string; url: string } }
  // Short-lived TURN relay credentials (coturn `use-auth-secret` scheme).
  | { type: 'turn:credentials'; payload: { urls: string[]; username: string; credential: string; ttl: number } }
  | { type: 'error'; payload: { code: string; message: string; callId?: string; status?: CallStatus; seq?: number; answeredBy?: CallAnsweredBy | null; expiresAt?: string } }
  | { type: 'pong'; payload: { timestamp: string } }
