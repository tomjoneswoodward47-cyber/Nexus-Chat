// Bounded waits for auth / session bootstrapping.
//
// On a real device a stalled network call, a WebView suspended in the
// background, or an RPC that never settles would otherwise leave the app on a
// spinner forever. Every bootstrap await is raced against one of these explicit
// deadlines so the guards can always fall through to a structured error state
// with a Retry / Sign out escape hatch instead of hanging.
export const AUTH_BOOTSTRAP_TIMEOUT_MS = 12_000
export const WORKSPACE_VERIFY_TIMEOUT_MS = 15_000

export function withTimeout(promise, ms, message = 'The request timed out.') {
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(message)
      error.code = 'timeout'
      reject(error)
    }, ms)
  })
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer))
}

export function isTimeoutError(error) {
  return error?.code === 'timeout'
}

// Normalises any thrown value into the `{ code, message }` shape the guards
// render. A timeout always reads as a retryable connection problem rather than
// exposing the raw fetch/WebView error to the member.
export function toRetryableError(error, timeoutMessage = 'This is taking longer than expected. Check your connection and try again.') {
  if (isTimeoutError(error)) return { code: 'timeout', message: timeoutMessage }
  if (error?.code === 'auth_error') return error
  return { code: error?.code || 'auth_error', message: error?.message || 'Something went wrong.' }
}
