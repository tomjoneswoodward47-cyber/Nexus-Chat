// Process entrypoint. Boots the signalling server bound to the configured HTTP
// port (WebSocket upgrades share that listener) and shuts down cleanly on the
// signals a container runtime sends.

import { config } from './config.js'
import { createSignalingServer } from './server.js'
import { logger } from './logger.js'

async function main(): Promise<void> {
  const server = createSignalingServer(config)
  const port = await server.listen()
  const base = `http://${config.host}:${port}`
  logger.info('nexus-call-signaling ready', {
    websocket: `ws://${config.host}:${port}`,
    health: `${base}/health`,
    store: config.redisUrl ? 'redis' : 'in-process',
  })

  let shuttingDown = false
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return
    shuttingDown = true
    logger.info('shutting down', { signal })
    await server.close()
    process.exit(0)
  }

  process.on('SIGINT', () => {
    void shutdown('SIGINT')
  })
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM')
  })
}

main().catch((error: unknown) => {
  logger.error('failed to start signalling server', { error: (error as Error).message })
  process.exit(1)
})
