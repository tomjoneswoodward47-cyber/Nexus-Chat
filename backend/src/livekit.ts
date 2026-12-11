// LiveKit access-token minting. The signalling server is the only holder of the
// LiveKit API secret, so it issues short-lived, room-scoped JWTs that the client
// hands to `livekit_client` when it joins the media room.

import { AccessToken } from 'livekit-server-sdk'
import type { AppConfig } from './config.js'

export interface RoomTokenParams {
  identity: string
  room: string
  displayName?: string | null
  canPublish?: boolean
}

export async function createRoomToken(config: AppConfig, params: RoomTokenParams): Promise<string> {
  const token = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
    identity: params.identity,
    ...(params.displayName ? { name: params.displayName } : {}),
    ttl: config.jwtTtlSeconds,
  })
  token.addGrant({
    room: params.room,
    roomJoin: true,
    canPublish: params.canPublish ?? true,
    canSubscribe: true,
  })
  return await token.toJwt()
}
