// Structured, line-delimited JSON logging. Field values are summarised by the
// call sites (identifiers only, never message bodies) so the signalling logs
// carry no user content, matching the privacy posture of the rest of the stack.

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent'

const ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
}

let threshold: LogLevel = 'info'

export function configureLogger(level: LogLevel): void {
  threshold = level
}

export type LogMeta = Record<string, unknown>

function emit(level: Exclude<LogLevel, 'silent'>, message: string, meta?: LogMeta): void {
  if (ORDER[level] < ORDER[threshold]) return
  const entry = {
    time: new Date().toISOString(),
    level,
    service: 'nexus-call-signaling',
    message,
    ...(meta ?? {}),
  }
  const line = JSON.stringify(entry)
  if (level === 'error' || level === 'warn') {
    process.stderr.write(`${line}\n`)
  } else {
    process.stdout.write(`${line}\n`)
  }
}

export const logger = {
  debug: (message: string, meta?: LogMeta): void => emit('debug', message, meta),
  info: (message: string, meta?: LogMeta): void => emit('info', message, meta),
  warn: (message: string, meta?: LogMeta): void => emit('warn', message, meta),
  error: (message: string, meta?: LogMeta): void => emit('error', message, meta),
}
