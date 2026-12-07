// Shared branded shell for every transactional email the app sends through
// Resend. There is deliberately one design only — a light, chat-inspired look
// with no dark-mode switch — so the message renders identically in every client
// and OS appearance.
//
// Everything is table-based with inline styles and no external assets, so it
// renders in Outlook, Gmail and Apple Mail alike. The OTP template that uses
// this shell must stay free of URLs and links (an anti-phishing rule enforced by
// tests), so all of the branding here is drawn purely with colour and type — an
// app-icon badge, the wordmark and a neon divider — rather than a hosted image.
// Kept dependency-free so both the Vercel functions and the Supabase Edge
// Functions can import it.

export const EMAIL_PALETTE = {
  background: '#eef3fb',
  surface: '#ffffff',
  ink: '#111b2e',
  muted: '#5b6b82',
  blue: '#0084ff',
  blueText: '#ffffff',
  line: '#e4eaf3',
  brandDeep: '#0d1526',
  brandSoft: '#182238',
  brandCyan: '#22d3ee',
  brandViolet: '#a855f7',
  brandPink: '#ec4899',
  tint: '#eef4ff',
}

export const EMAIL_FONT_STACK = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
export const EMAIL_MONO_STACK = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Courier New',monospace"

export function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

// The app-icon badge: a rounded, neon-ringed square carrying the "N" monogram.
// It echoes the official mark without shipping an image, which an email cannot
// reference without an external, trackable URL.
function brandBadge(palette) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate">
<tr>
<td width="46" height="46" align="center" valign="middle" bgcolor="${palette.brandSoft}" style="width:46px;height:46px;background-color:${palette.brandSoft};border:1px solid ${palette.brandCyan};border-radius:14px;font-family:${EMAIL_FONT_STACK};font-size:22px;font-weight:800;line-height:44px;color:${palette.brandCyan};text-align:center">N</td>
</tr>
</table>`
}

// Three brand-coloured "typing" dots — a subtle chat motif used as a divider.
function brandDots(palette) {
  const dot = (color) => `<td width="8" height="8" bgcolor="${color}" style="width:8px;height:8px;background-color:${color};border-radius:8px;font-size:0;line-height:0">&nbsp;</td>`
  const gap = '<td width="7" style="width:7px;font-size:0;line-height:0">&nbsp;</td>'
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="border-collapse:separate"><tr>${dot(palette.brandCyan)}${gap}${dot(palette.brandViolet)}${gap}${dot(palette.brandPink)}</tr></table>`
}

// A tri-colour neon rule that ties the dark header to the body. The three
// segments live in a nested table inside a single cell so the card keeps a
// one-column grid — otherwise this row's three <td>s would force a three-column
// layout and squeeze the header, content and footer into the first column.
function brandStrip(palette) {
  return `<tr>
<td style="padding:0;line-height:0;font-size:0">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse">
<tr>
<td width="34%" bgcolor="${palette.brandCyan}" style="height:5px;line-height:5px;font-size:0">&nbsp;</td>
<td width="33%" bgcolor="${palette.brandViolet}" style="height:5px;line-height:5px;font-size:0">&nbsp;</td>
<td width="33%" bgcolor="${palette.brandPink}" style="height:5px;line-height:5px;font-size:0">&nbsp;</td>
</tr>
</table>
</td>
</tr>`
}

function brandHeader(palette) {
  return `<tr>
<td bgcolor="${palette.brandDeep}" style="background-color:${palette.brandDeep};padding:24px 28px;border-radius:20px 20px 0 0">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
<td width="46" valign="middle" style="width:46px">${brandBadge(palette)}</td>
<td valign="middle" style="padding-left:14px">
<div style="font-family:${EMAIL_FONT_STACK};font-size:20px;font-weight:800;letter-spacing:0.4px;color:#ffffff;line-height:1.2">Nexus<span style="color:${palette.brandCyan}">.</span></div>
<div style="font-family:${EMAIL_FONT_STACK};font-size:11px;font-weight:600;letter-spacing:2.4px;text-transform:uppercase;color:#8aa0bd;margin-top:3px">Chat World</div>
</td>
</tr></table>
</td>
</tr>`
}

// `title`, `heading` and `preheader` are plain text and are escaped for you.
// `content` and `footer` are trusted HTML fragments built by the caller (the
// caller escapes any user-provided text they interpolate).
export function emailLayout({ preheader = '', title = 'Nexus Chat', heading = '', content = '', footer = '' }) {
  const p = EMAIL_PALETTE
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; padding: 0; }
  @media (max-width:480px) {
    .nx-h1 { font-size: 20px !important; }
    .nx-code { font-size: 30px !important; letter-spacing: 9px !important; }
    .nx-pad { padding-left: 18px !important; padding-right: 18px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:${p.background};font-family:${EMAIL_FONT_STACK};color:${p.ink};-webkit-font-smoothing:antialiased">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:${p.background}">
<tr>
<td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;background-color:${p.surface};border:1px solid ${p.line};border-radius:20px;border-collapse:separate">
${brandHeader(p)}
${brandStrip(p)}
<tr>
<td class="nx-pad" style="padding:28px 30px;background-color:${p.surface}">
${heading ? `<h1 class="nx-h1" style="margin:0 0 14px;font-family:${EMAIL_FONT_STACK};font-size:23px;line-height:1.3;font-weight:700;color:${p.ink}">${escapeHtml(heading)}</h1>` : ''}
<div style="font-family:${EMAIL_FONT_STACK};font-size:16px;line-height:1.65;color:${p.ink}">${content}</div>
</td>
</tr>
${footer ? `<tr>
<td class="nx-pad" style="padding:20px 30px 24px;border-top:1px solid ${p.line};background-color:${p.surface};border-radius:0 0 20px 20px">
<div style="text-align:center;margin-bottom:12px">${brandDots(p)}</div>
<div style="font-family:${EMAIL_FONT_STACK};font-size:12px;line-height:1.7;color:${p.muted};text-align:center">${footer}</div>
<div style="font-family:${EMAIL_FONT_STACK};font-size:11px;line-height:1.6;color:#9fb0c3;text-align:center;margin-top:12px">Nexus Chat World &middot; Connected messaging</div>
</td>
</tr>` : ''}
</table>
</td>
</tr>
</table>
</body>
</html>`
}
