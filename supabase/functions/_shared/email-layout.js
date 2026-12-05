// Shared, theme-aware HTML shell for every transactional email the app sends
// through Resend. Inline styles carry the light theme, which every client
// renders; a `prefers-color-scheme` block upgrades supporting clients (Apple
// Mail, iOS Mail, newer Gmail) to the dark theme so the message matches the
// app's official palette in either OS appearance. Kept dependency-free so both
// the Vercel functions and the Supabase Edge Functions can import it.

export const EMAIL_PALETTE = {
  background: '#f4f6f9',
  surface: '#ffffff',
  ink: '#172033',
  muted: '#526176',
  blue: '#0084ff',
  blueText: '#ffffff',
  line: '#e5eaf0',
}

export const EMAIL_DARK_PALETTE = {
  background: '#0e1621',
  surface: '#182533',
  ink: '#e6edf3',
  muted: '#9fb0c3',
  blue: '#2b5278',
  blueText: '#f1f5f9',
  line: '#243447',
}

export function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

// `title`, `heading` and `preheader` are plain text and are escaped for you.
// `content` and `footer` are trusted HTML fragments built by the caller (the
// caller escapes any user-provided text they interpolate).
export function emailLayout({ preheader = '', title = 'Nexus Chat', heading = '', content = '', footer = '' }) {
  const light = EMAIL_PALETTE
  const dark = EMAIL_DARK_PALETTE
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin: 0; padding: 0; }
  .nx-bg { background-color: ${light.background} !important; }
  .nx-card { background-color: ${light.surface} !important; }
  .nx-ink { color: ${light.ink} !important; }
  .nx-muted { color: ${light.muted} !important; }
  .nx-brand-dot { color: ${light.blue} !important; }
  .nx-line { border-color: ${light.line} !important; }
  @media (prefers-color-scheme: dark) {
    .nx-bg { background-color: ${dark.background} !important; }
    .nx-card { background-color: ${dark.surface} !important; }
    .nx-ink { color: ${dark.ink} !important; }
    .nx-muted { color: ${dark.muted} !important; }
    .nx-brand-dot { color: ${dark.blue} !important; }
    .nx-line { border-color: ${dark.line} !important; }
  }
</style>
</head>
<body class="nx-bg" style="margin:0;padding:0;background-color:${light.background};font-family:${font};color:${light.ink};-webkit-font-smoothing:antialiased">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="nx-bg" style="width:100%;background-color:${light.background}">
<tr>
<td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="nx-card" style="width:100%;max-width:540px;background-color:${light.surface};border:1px solid ${light.line};border-radius:16px;overflow:hidden">
<tr><td style="padding:28px 28px 0"><span class="nx-ink" style="font-size:20px;font-weight:700;letter-spacing:0.5px;color:${light.ink}">NEXUS<span class="nx-brand-dot" style="color:${light.blue}">.</span></span></td></tr>
${heading ? `<tr><td style="padding:20px 28px 0"><h1 class="nx-ink" style="margin:0;font-size:24px;line-height:1.3;font-weight:700;color:${light.ink}">${escapeHtml(heading)}</h1></td></tr>` : ''}
<tr><td class="nx-ink" style="padding:16px 28px 28px;font-size:16px;line-height:1.6;color:${light.ink}">${content}</td></tr>
${footer ? `<tr><td class="nx-muted nx-line" style="padding:20px 28px;border-top:1px solid ${light.line};font-size:12px;line-height:1.7;color:${light.muted}">${footer}</td></tr>` : ''}
</table>
</td>
</tr>
</table>
</body>
</html>`
}
