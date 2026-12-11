// Store selection: Redis when a URL is configured, otherwise an in-process map.

import type { AppConfig } from '../config.js'
import type { PresenceStore } from '../types.js'
import { logger } from '../logger.js'
import { InMemoryStore } from './memory.js'
import { RedisStore } from './redis.js'

function redactUrl(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.password) parsed.password = '***'
    return parsed.toString()
  } catch {
    return '(unparseable)'
  }
}

export function createStore(config: AppConfig): PresenceStore {
  if (config.redisUrl) {
    logger.info('presence store: redis', { url: redactUrl(config.redisUrl) })
    return new RedisStore(config.redisUrl)
  }
  logger.info('presence store: in-process (single node)')
  return new InMemoryStore()
}
