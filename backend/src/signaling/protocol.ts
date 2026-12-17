// Wire protocol for the signalling WebSocket. Every inbound frame is validated
// here before it reaches the handler, so a malformed or hostile client can never
// drive the room/call logic.

import { z } from 'zod'

const sdpSchema = z.object({
  type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
  sdp: z.string().min(1),
})

const iceSchema = z.object({
  candidate: z.string().min(1),
  sdpMid: z.string().nullable().optional(),
  sdpMLineIndex: z.number().int().nullable().optional(),
  usernameFragment: z.string().nullable().optional(),
})

// A call starts as voice or video and may be upgraded mid-call, so the kind
// rides along with each SDP frame (and is optional for older clients).
const callKindSchema = z.enum(['voice', 'video']).optional()

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('register'),
    payload: z.object({
      userId: z.string().min(1).max(128),
      displayName: z.string().min(1).max(80).optional(),
      token: z.string().min(1).optional(),
    }),
  }),
  z.object({
    type: z.literal('presence:list'),
    payload: z.object({}).optional().default({}),
  }),
  z.object({
    type: z.literal('call:invite'),
    payload: z.object({
      to: z.string().min(1).max(128),
      video: z.boolean().optional().default(false),
      topic: z.string().min(1).max(120).optional(),
      // An optional client-generated id lets the caller own the call id, so
      // both ends agree on it without a second round trip. Omitted clients get
      // a server-generated id as before.
      callId: z.string().min(1).max(128).optional(),
    }),
  }),
  z.object({
    type: z.literal('call:accept'),
    payload: z.object({
      callId: z.string().min(1),
      deviceId: z.string().min(1).max(128).optional(),
      surface: z.enum(['web', 'mobile_app', 'phone_native']).optional(),
    }),
  }),
  z.object({ type: z.literal('call:decline'), payload: z.object({ callId: z.string().min(1), deviceId: z.string().min(1).max(128).optional(), surface: z.enum(['web', 'mobile_app', 'phone_native']).optional() }) }),
  z.object({ type: z.literal('call:busy'), payload: z.object({ callId: z.string().min(1) }) }),
  z.object({ type: z.literal('call:end'), payload: z.object({ callId: z.string().min(1) }) }),
  z.object({ type: z.literal('call:cancel'), payload: z.object({ callId: z.string().min(1) }) }),
  z.object({
    type: z.literal('sdp'),
    payload: z.object({ callId: z.string().min(1), sdp: sdpSchema, kind: callKindSchema }),
  }),
  z.object({
    type: z.literal('ice'),
    payload: z.object({ callId: z.string().min(1), candidate: iceSchema }),
  }),
  z.object({
    type: z.literal('media'),
    payload: z.object({
      callId: z.string().min(1),
      kind: callKindSchema,
      muted: z.boolean().optional(),
      video: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('room:token'),
    payload: z.object({
      room: z.string().min(1).max(128),
      group: z.boolean().optional().default(false),
    }),
  }),
  z.object({
    type: z.literal('turn:credentials'),
    payload: z.object({}).optional().default({}),
  }),
  z.object({
    type: z.literal('ping'),
    payload: z.object({}).optional().default({}),
  }),
])

export type ClientMessage = z.infer<typeof clientMessageSchema>
export type ClientMessageType = ClientMessage['type']
