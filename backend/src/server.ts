// WebSocket signalling server. A single HTTP listener serves both the /health
// probe and the WebSocket upgrade; every inbound frame is schema-validated
// before it reaches the room/call logic. Call state lives in a PresenceStore
// (in-process map or Redis) and media access is handed out as short-lived
// LiveKit JWTs, so this process never touches media or the LiveKit secret beyond
// minting a token.

import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { WebSocketServer, WebSocket, type RawData } from 'ws'
import type { AppConfig } from './config.js'
import type { CallRecord, CallState, PresenceStore, ServerMessage } from './types.js'
import { clientMessageSchema, type ClientMessage } from './signaling/protocol.js'
import { issueSignalingToken, verifySignalingToken } from './auth/tokens.js'
import { createRoomToken } from './livekit.js'
import { createTurnCredentials } from './turn.js'
import { createStore } from './store/index.js'
import { handleHealth } from './health.js'
import { configureLogger, logger } from './logger.js'

const HEARTBEAT_INTERVAL_MS = 30_000
const WEB_SOCKET_OPEN = WebSocket.OPEN

// Legal call-state transitions. A ringing call may be answered, declined,
// marked busy or ended; an accepted call may only end; the terminal states
// (declined/busy/ended) are final. Anything else is rejected so a late or
// out-of-order frame can never resurrect a finished call.
const LEGAL_TRANSITIONS: Record<CallState, readonly CallState[]> = {
  ringing: ['accepted', 'declined', 'busy', 'canceled', 'missed', 'ended'],
  accepted: ['ended'],
  declined: [],
  busy: [],
  canceled: [],
  missed: [],
  ended: [],
}

function isTerminal(state: CallState): boolean {
  return state === 'declined' || state === 'busy' || state === 'canceled' || state === 'missed' || state === 'ended'
}

type MessageOf<T extends ClientMessage['type']> = Extract<ClientMessage, { type: T }>

interface ClientConnection {
  readonly id: string
  readonly socket: WebSocket
  userId: string | null
  displayName: string | null
  isAlive: boolean
}

export class SignalingServer {
  private readonly connections = new Map<string, ClientConnection>()
  private readonly userConnections = new Map<string, Set<string>>()
  // One pending ring timeout per call, so an unanswered call resolves itself.
  private readonly ringTimers = new Map<string, NodeJS.Timeout>()
  private readonly httpServer: HttpServer
  private readonly wss: WebSocketServer
  private heartbeat: NodeJS.Timeout | null = null

  constructor(
    private readonly config: AppConfig,
    private readonly store: PresenceStore,
  ) {
    this.httpServer = createServer((request, response) => this.handleHttp(request, response))
    this.wss = new WebSocketServer({ noServer: true })
    this.httpServer.on('upgrade', (request, socket, head) => {
      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.wss.emit('connection', ws, request)
      })
    })
    this.wss.on('connection', (socket) => this.onConnection(socket))
  }

  async listen(): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => reject(error)
      this.httpServer.once('error', onError)
      this.httpServer.listen(this.config.port, this.config.host, () => {
        this.httpServer.off('error', onError)
        resolve()
      })
    })
    const address = this.httpServer.address()
    const port = typeof address === 'object' && address ? address.port : this.config.port
    this.startHeartbeat()
    logger.info('signaling server listening', { host: this.config.host, port })
    return port
  }

  async close(): Promise<void> {
    if (this.heartbeat) {
      clearInterval(this.heartbeat)
      this.heartbeat = null
    }
    for (const timer of this.ringTimers.values()) clearTimeout(timer)
    this.ringTimers.clear()
    for (const connection of this.connections.values()) {
      connection.socket.terminate()
    }
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve())
    })
    await new Promise<void>((resolve) => {
      this.httpServer.close(() => resolve())
    })
    this.connections.clear()
    this.userConnections.clear()
    await this.store.close()
  }

  // ---- HTTP ----

  private handleHttp(request: IncomingMessage, response: ServerResponse): void {
    const pathname = (request.url ?? '/').split('?')[0]
    if (pathname === '/health' || pathname === '/healthz') {
      handleHealth(request, response)
      return
    }
    response.writeHead(404, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    response.end(JSON.stringify({ error: 'not_found' }))
  }

  // ---- Connection lifecycle ----

  private onConnection(socket: WebSocket): void {
    const connection: ClientConnection = {
      id: randomUUID(),
      socket,
      userId: null,
      displayName: null,
      isAlive: true,
    }
    this.connections.set(connection.id, connection)
    logger.debug('connection opened', { connectionId: connection.id })
    this.send(connection, { type: 'welcome', payload: { connectionId: connection.id } })
    socket.on('message', (data) => {
      void this.onMessage(connection, data)
    })
    socket.on('pong', () => {
      connection.isAlive = true
    })
    socket.on('error', (error: Error) => {
      logger.warn('socket error', { connectionId: connection.id, error: error.message })
    })
    socket.on('close', () => {
      void this.onClose(connection)
    })
  }

  private async onClose(connection: ClientConnection): Promise<void> {
    this.connections.delete(connection.id)
    await this.detach(connection)
    logger.debug('connection closed', { connectionId: connection.id })
  }

  private startHeartbeat(): void {
    this.heartbeat = setInterval(() => {
      for (const connection of this.connections.values()) {
        if (!connection.isAlive) {
          connection.socket.terminate()
          continue
        }
        connection.isAlive = false
        connection.socket.ping()
      }
    }, HEARTBEAT_INTERVAL_MS)
    this.heartbeat.unref()
  }

  // ---- Messaging ----

  private async onMessage(connection: ClientConnection, raw: RawData): Promise<void> {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString())
    } catch {
      this.sendError(connection, 'invalid_json', 'Frame must be valid JSON')
      return
    }
    const result = clientMessageSchema.safeParse(parsed)
    if (!result.success) {
      this.sendError(connection, 'invalid_message', 'Unsupported or malformed message')
      return
    }
    try {
      await this.dispatch(connection, result.data)
    } catch (error) {
      logger.error('message handling failed', {
        connectionId: connection.id,
        type: result.data.type,
        error: (error as Error).message,
      })
      this.sendError(connection, 'internal_error', 'Failed to process message')
    }
  }

  private async dispatch(connection: ClientConnection, message: ClientMessage): Promise<void> {
    switch (message.type) {
      case 'register':
        await this.handleRegister(connection, message)
        return
      case 'presence:list':
        await this.handlePresenceList(connection)
        return
      case 'call:invite':
        await this.handleInvite(connection, message)
        return
      case 'call:accept':
        await this.transitionCall(
          connection,
          message.payload.callId,
          'accepted',
          'callee',
          message.payload.deviceId,
          message.payload.surface,
        )
        return
      case 'call:decline':
        await this.transitionCall(connection, message.payload.callId, 'declined', 'callee')
        return
      case 'call:busy':
        await this.transitionCall(connection, message.payload.callId, 'busy', 'callee')
        return
      case 'call:end':
        await this.transitionCall(connection, message.payload.callId, 'ended', 'either')
        return
      case 'call:cancel':
        await this.transitionCall(connection, message.payload.callId, 'canceled', 'caller')
        return
      case 'sdp':
        if (!('sdp' in message.payload)) return
        await this.relaySignal(
          connection,
          message.payload.callId,
          (call, userId) => ({
            type: 'sdp',
            payload: {
              callId: call.id,
              from: userId,
              sdp: message.payload.sdp,
              ...(message.payload.kind ? { kind: message.payload.kind } : {}),
            },
          }),
          'sdp',
        )
        return
      case 'ice':
        await this.relaySignal(connection, message.payload.callId, (call, userId) => ({
          type: 'ice',
          payload: { callId: call.id, from: userId, candidate: message.payload.candidate },
        }), 'ice')
        return
      case 'media':
        await this.relaySignal(
          connection,
          message.payload.callId,
          (call, userId) => ({
            type: 'media',
            payload: {
              callId: call.id,
              from: userId,
              ...(message.payload.kind ? { kind: message.payload.kind } : {}),
              ...(message.payload.muted !== undefined ? { muted: message.payload.muted } : {}),
              ...(message.payload.video !== undefined ? { video: message.payload.video } : {}),
            },
          }),
          'media',
        )
        return
      case 'room:token':
        await this.handleRoomToken(connection, message)
        return
      case 'turn:credentials':
        this.handleTurnCredentials(connection)
        return
      case 'ping':
        this.send(connection, { type: 'pong', payload: { timestamp: new Date().toISOString() } })
        return
    }
  }

  // ---- Handlers ----

  private async handleRegister(connection: ClientConnection, message: MessageOf<'register'>): Promise<void> {
    const { userId, displayName, token } = message.payload
    if (token) {
      try {
        const claims = verifySignalingToken(this.config, token)
        if (claims.sub !== userId) {
          this.sendError(connection, 'unauthorized', 'Token identity does not match the requested user')
          return
        }
      } catch {
        this.sendError(connection, 'unauthorized', 'Invalid or expired signalling token')
        return
      }
    } else if (!this.config.allowAnonymous) {
      this.sendError(connection, 'unauthorized', 'A signalling token is required to register')
      return
    }

    if (connection.userId && connection.userId !== userId) {
      await this.detach(connection)
    }

    connection.userId = userId
    connection.displayName = displayName ?? null
    const set = this.userConnections.get(userId) ?? new Set<string>()
    set.add(connection.id)
    this.userConnections.set(userId, set)
    await this.store.setOnline(userId, connection.id)

    const issued = issueSignalingToken(this.config, { userId, displayName: displayName ?? null })
    this.send(connection, {
      type: 'token',
      payload: { token: issued, userId, expiresIn: this.config.jwtTtlSeconds },
    })
    const onlineUsers = await this.store.onlineUserIds()
    this.send(connection, {
      type: 'registered',
      payload: { userId, displayName: displayName ?? null, onlineUsers },
    })
    logger.info('user registered', { userId, connectionId: connection.id })
    await this.broadcastPresence()
  }

  private async handlePresenceList(connection: ClientConnection): Promise<void> {
    const onlineUsers = await this.store.onlineUserIds()
    this.send(connection, { type: 'presence', payload: { onlineUsers } })
  }

  private async handleInvite(connection: ClientConnection, message: MessageOf<'call:invite'>): Promise<void> {
    if (!this.requireRegistered(connection)) return
    const from = connection.userId as string
    const { to, video, topic, callId } = message.payload
    if (to === from) {
      this.sendError(connection, 'invalid_target', 'A user cannot call themselves')
      return
    }
    const id = callId ?? randomUUID()
    if (callId && (await this.store.getCall(id))) {
      this.sendError(connection, 'call_exists', 'A call with that id already exists')
      return
    }
    const now = new Date().toISOString()
    const room = topic && topic.length > 0 ? topic : `call:${id}`
    const call: CallRecord = {
      id,
      room,
      from,
      to,
      video: video ?? false,
      topic: topic ?? null,
      state: 'ringing',
      status: 'RINGING',
      seq: 1,
      expiresAt: new Date(Date.now() + this.config.ringTimeoutSeconds * 1000).toISOString(),
      answeredBy: null,
      createdAt: now,
      updatedAt: now,
    }
    await this.store.saveCall(call)
    // Presence is not an alert suppression signal. Fan out RINGING to every
    // active socket for the callee; phone/native push fan-out remains independent.
    this.sendToUser(to, { type: 'call:incoming', payload: { call } })
    this.send(connection, { type: 'call:state', payload: { call } })
    this.armRingTimeout(id)
    logger.info('call invited', { callId: id, from, to, video: call.video })
  }

  private async transitionCall(
    connection: ClientConnection,
    callId: string,
    nextState: CallState,
    actor: 'callee' | 'caller' | 'either',
    deviceId?: string,
    surface?: 'web' | 'mobile_app' | 'phone_native',
  ): Promise<void> {
    if (!this.requireRegistered(connection)) return
    const userId = connection.userId as string
    const call = await this.store.getCall(callId)
    if (!call) {
      this.sendError(connection, 'call_not_found', 'No such call')
      return
    }
    const isCaller = call.from === userId
    const isCallee = call.to === userId
    if (!isCaller && !isCallee) {
      this.sendError(connection, 'forbidden', 'Only a participant may change this call')
      return
    }
    if (actor === 'callee' && !isCallee) {
      this.sendError(connection, 'forbidden', 'Only the callee may perform this action')
      return
    }
    if (actor === 'caller' && !isCaller) {
      this.sendError(connection, 'forbidden', 'Only the caller may perform this action')
      return
    }
    // Idempotent: a repeat of the current state is acknowledged, not rebroadcast
    // (e.g. both ends ending the call at the same moment).
    if (nextState === call.state) return
    if (!LEGAL_TRANSITIONS[call.state].includes(nextState)) {
      if (call.state !== 'ringing') {
        this.sendError(connection, 'ALREADY_TERMINATED', 'This call has already terminated', call)
        return
      }
      this.sendError(connection, 'invalid_state', `A ${call.state} call cannot become ${nextState}`)
      return
    }
    const answeredBy = nextState === 'accepted'
      ? { deviceId: deviceId || connection.id, surface: surface || 'web' }
      : null
    const updated = await this.store.updateCallState(callId, nextState, answeredBy)
    if (!updated) {
      this.sendError(connection, 'call_not_found', 'No such call')
      return
    }
    if (updated.state !== nextState) {
      this.sendError(connection, 'ALREADY_TERMINATED', 'This call has already terminated', updated)
      return
    }
    // The call has left `ringing`, so its timeout no longer applies.
    this.clearRingTimeout(callId)
    const message: ServerMessage = { type: 'call:state', payload: { call: updated } }
    this.sendToUser(call.from, message)
    this.sendToUser(call.to, message)
    logger.info('call state changed', { callId, state: nextState, by: userId })
    // A finished call is dropped so the store cannot grow without bound.
    if (isTerminal(nextState)) await this.store.deleteCall(callId)
  }

  private async relaySignal(
    connection: ClientConnection,
    callId: string,
    build: (call: CallRecord, userId: string) => ServerMessage,
    kind: 'sdp' | 'ice' | 'media',
  ): Promise<void> {
    if (!this.requireRegistered(connection)) return
    const userId = connection.userId as string
    const call = await this.store.getCall(callId)
    if (!call) {
      this.sendError(connection, 'call_not_found', 'No such call')
      return
    }
    if (call.from !== userId && call.to !== userId) {
      this.sendError(connection, 'forbidden', 'Only a participant may signal this call')
      return
    }
    const peer = call.from === userId ? call.to : call.from
    this.sendToUser(peer, build(call, userId))
    logger.debug('signal relayed', { kind, callId, from: userId, to: peer })
  }

  private async handleRoomToken(connection: ClientConnection, message: MessageOf<'room:token'>): Promise<void> {
    if (!this.requireRegistered(connection)) return
    const userId = connection.userId as string
    const { room } = message.payload
    const token = await createRoomToken(this.config, {
      identity: userId,
      room,
      displayName: connection.displayName,
      canPublish: true,
    })
    this.send(connection, { type: 'room:token', payload: { room, token, url: this.config.livekit.url } })
    logger.info('room token issued', { userId, room })
  }

  private handleTurnCredentials(connection: ClientConnection): void {
    if (!this.requireRegistered(connection)) return
    const userId = connection.userId as string
    const credentials = createTurnCredentials(this.config, userId)
    if (!credentials) {
      this.sendError(connection, 'turn_unavailable', 'No TURN relay is configured')
      return
    }
    this.send(connection, { type: 'turn:credentials', payload: credentials })
    logger.debug('turn credentials issued', { userId, ttl: credentials.ttl })
  }

  // ---- Ring timeout ----

  private armRingTimeout(callId: string): void {
    if (this.ringTimers.has(callId)) return
    const timer = setTimeout(() => {
      this.ringTimers.delete(callId)
      void this.expireRing(callId)
    }, this.config.ringTimeoutSeconds * 1000)
    // Never let a pending ring keep the process alive.
    timer.unref()
    this.ringTimers.set(callId, timer)
  }

  private clearRingTimeout(callId: string): void {
    const timer = this.ringTimers.get(callId)
    if (!timer) return
    clearTimeout(timer)
    this.ringTimers.delete(callId)
  }

  // Backstop for an unanswered call: if the caller disappears (or its own timer
  // never fires) resolve the ring, so the callee stops being rung and the call
  // cannot linger in `ringing` forever.
  private async expireRing(callId: string): Promise<void> {
    const call = await this.store.getCall(callId)
    if (!call || call.state !== 'ringing') return
    const ended = await this.store.updateCallState(callId, 'missed')
    if (!ended) return
    const message: ServerMessage = { type: 'call:state', payload: { call: ended } }
    this.sendToUser(call.from, message)
    this.sendToUser(call.to, message)
    await this.store.deleteCall(callId)
    logger.info('call ring timed out', { callId })
  }

  // ---- Helpers ----

  private async detach(connection: ClientConnection): Promise<void> {
    const userId = connection.userId
    connection.userId = null
    if (!userId) return
    const set = this.userConnections.get(userId)
    if (set) {
      set.delete(connection.id)
      if (set.size === 0) this.userConnections.delete(userId)
    }
    await this.store.setOffline(userId, connection.id)
    await this.broadcastPresence()
  }

  private async broadcastPresence(): Promise<void> {
    const onlineUsers = await this.store.onlineUserIds()
    const message: ServerMessage = { type: 'presence', payload: { onlineUsers } }
    for (const connection of this.connections.values()) {
      if (connection.userId) this.send(connection, message)
    }
  }

  private requireRegistered(connection: ClientConnection): boolean {
    if (!connection.userId) {
      this.sendError(connection, 'not_registered', 'Register before performing this action')
      return false
    }
    return true
  }

  private send(connection: ClientConnection, message: ServerMessage): void {
    if (connection.socket.readyState !== WEB_SOCKET_OPEN) return
    connection.socket.send(JSON.stringify(message))
  }

  private sendToUser(userId: string, message: ServerMessage): void {
    const ids = this.userConnections.get(userId)
    if (!ids) return
    for (const id of ids) {
      const connection = this.connections.get(id)
      if (connection) this.send(connection, message)
    }
  }

  private sendError(connection: ClientConnection, code: string, message: string, call?: CallRecord): void {
    this.send(connection, {
      type: 'error',
      payload: call
        ? { code, message, callId: call.id, status: call.status, seq: call.seq, answeredBy: call.answeredBy, expiresAt: call.expiresAt }
        : { code, message },
    })
  }
}

export function createSignalingServer(config: AppConfig): SignalingServer {
  configureLogger(config.logLevel)
  const store = createStore(config)
  return new SignalingServer(config, store)
}
