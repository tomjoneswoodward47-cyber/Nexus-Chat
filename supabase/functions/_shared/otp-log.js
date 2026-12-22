// Structured, secret-free logging for the email-code (OTP) endpoints. Both the
// Vercel function (server/auth/emailCode.js) and the Supabase Edge Function
// (supabase/functions/email-code) import this, so a failed sign-up or resend is
// diagnosable from the server logs alone. It deliberately never records the
// code, the code hash, or a full email address — only a masked form.
//
// Kept dependency-free so both runtimes can import it.

// `a***@nexus-chat-world.com` — enough to trace one address across log lines
// without storing the full mailbox in a log sink.
export function maskEmail(value) {
  const email = String(value || '').trim().toLowerCase()
  const at = email.indexOf('@')
  if (at <= 0) return email ? '***' : ''
  return `${email.slice(0, 1)}***${email.slice(at)}`
}

// One line of JSON keeps every entry greppable in both Vercel's and Supabase's
// log viewers, and `level` maps onto console.info/warn/error so severity
// survives. Callers pass plain scalars only (never a user-provided object) so a
// crafted value cannot inject fields into the entry.
export function logOtpEvent(event = {}) {
  const { level = 'info', ...fields } = event
  const entry = JSON.stringify({ scope: 'email-code', ...fields })
  if (level === 'error') console.error(entry)
  else if (level === 'warn') console.warn(entry)
  else console.info(entry)
}
