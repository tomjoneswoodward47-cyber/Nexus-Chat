#!/usr/bin/env node
/**
 * Local preview + validation for the transactional email templates.
 *
 * Renders the real `otpEmail()` / `welcomeTemplate()` output — byte-for-byte the
 * HTML Resend sends — with representative sample data, and serves it in an
 * interactive gallery so every template can be inspected at real email-client
 * widths before it ships.
 *
 * Two modes:
 *   • live      `node scripts/email-preview.mjs`          serve the gallery at :4179
 *   • verify    `node scripts/email-preview.mjs --verify`  render headlessly,
 *               assert the layout / branding / anti-phishing invariants across
 *               client widths, and write `email-preview-report/` (report.json,
 *               report.md and screenshots). Exits non-zero on any failure, so it
 *               can gate a release.
 *
 * The gallery lays each template into an <iframe> at a fixed pixel width, so the
 * email's own `@media (max-width:480px)` rules fire exactly as they do inside a
 * narrow mail client. The verify run loads each template as a top-level document
 * at those same widths, which is what a client does.
 *
 * Usage:
 *   node scripts/email-preview.mjs
 *   node scripts/email-preview.mjs --port 4200
 *   node scripts/email-preview.mjs --verify
 *
 * Env:
 *   EMAIL_PREVIEW_APP_URL   app URL for the welcome template
 *                           (default https://www.nexus-chat-world.com)
 *   EMAIL_PREVIEW_PORT      default port for the live server (default 4179)
 */

import { createServer } from 'node:http'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { otpEmail, DEFAULT_RESEND_FROM } from '../supabase/functions/_shared/otp-email.js'
import { welcomeTemplate } from '../supabase/functions/_shared/welcome-template.js'
import { EMAIL_PALETTE, escapeHtml } from '../supabase/functions/_shared/email-layout.js'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const REPORT_DIR = join(ROOT, 'email-preview-report')
const SHOTS_DIR = join(REPORT_DIR, 'shots')

const APP_URL = String(process.env.EMAIL_PREVIEW_APP_URL || 'https://www.nexus-chat-world.com').trim()
const P = EMAIL_PALETTE

// Representative sample data. Fixed so a run is reproducible: the same code
// renders the same pixels, and two screenshots are directly comparable.
const SAMPLES = [
  { key: 'signup', purpose: 'signup', code: '4821', label: 'Verify email' },
  { key: 'recovery', purpose: 'recovery', code: '9307', label: 'Reset password' },
  { key: 'signin', purpose: 'email', code: '1592', label: 'Sign in' },
  { key: 'welcome', name: 'Ada Lovelace', label: 'Welcome' },
]
const ORDER = SAMPLES.map((s) => s.key)

// A branded stand-in for the welcome mail's hero image. In production the image
// is served from the public domain; a dev machine may not be able to reach it,
// so the preview points the <img> at this locally served SVG instead. It is the
// only difference between the preview and production output.
const HERO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120" role="img" aria-label="Nexus">
<defs><linearGradient id="nx" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#22d3ee"/><stop offset="0.5" stop-color="#a855f7"/><stop offset="1" stop-color="#ec4899"/>
</linearGradient></defs>
<rect width="160" height="120" rx="18" fill="#0d1526"/>
<circle cx="80" cy="46" r="22" fill="none" stroke="url(#nx)" stroke-width="3"/>
<text x="80" y="54" font-family="Helvetica,Arial,sans-serif" font-size="22" font-weight="800" fill="#22d3ee" text-anchor="middle">N</text>
<text x="80" y="92" font-family="Helvetica,Arial,sans-serif" font-size="11" letter-spacing="1.5" fill="#8aa0bd" text-anchor="middle">CONNECTED</text>
</svg>`

// Client widths to preview/verify. `scheme` drives the color-scheme emulation:
// the template ships one design only, so a dark client must render identically.
const VIEWPORTS = [
  { name: 'outlook-1280', width: 1280, height: 900, scheme: 'light' },
  { name: 'gmail-1280-dark', width: 1280, height: 900, scheme: 'dark' },
  { name: 'client-600', width: 600, height: 800, scheme: 'light' },
  { name: 'tablet-768', width: 768, height: 1024, scheme: 'light' },
  { name: 'phone-390', width: 390, height: 844, scheme: 'light' },
  { name: 'phone-390-dark', width: 390, height: 844, scheme: 'dark' },
  { name: 'small-320', width: 320, height: 568, scheme: 'light' },
]

// ---- Rendering ------------------------------------------------------------

function previewWelcomeHtml(html) {
  return html.replace(
    /src="https?:\/\/[^"]+\/email\/nexus-welcome\.gif"/,
    'src="/email-preview/hero.svg"',
  )
}

function extractPreheader(html) {
  return (html.match(/color:transparent">([^<]*)<\/div>/) || [])[1] || ''
}

// Builds every template from its live module. The result is the exact content
// Resend would deliver, plus the metadata the gallery and report display.
function buildEmails() {
  const emails = {}
  for (const sample of SAMPLES) {
    const mail = sample.key === 'welcome'
      ? welcomeTemplate({ name: sample.name, appUrl: APP_URL })
      : otpEmail({ code: sample.code, purpose: sample.purpose })

    const html = sample.key === 'welcome' ? previewWelcomeHtml(mail.html) : mail.html
    emails[sample.key] = {
      key: sample.key,
      label: sample.label,
      kind: sample.key === 'welcome' ? 'welcome' : 'otp',
      code: sample.code || null,
      from: DEFAULT_RESEND_FROM,
      subject: mail.subject,
      text: mail.text,
      preheader: extractPreheader(html),
      html,
      checks: collectChecks(sample.key, { html, text: mail.text, subject: mail.subject, code: sample.code }),
    }
  }
  return emails
}

// String-level checks shared by the gallery panel and the report. These assert
// the invariants that a DOM probe cannot see (exact text, absence of URLs).
function collectChecks(key, { html, text, subject, code }) {
  const checks = []
  const add = (label, ok) => checks.push({ label, ok: Boolean(ok) })
  add('Subject line is set', subject && subject.trim())
  add('Plain-text alternative is present', text && text.trim())
  add('Preheader is set', extractPreheader(html).trim().length > 0)
  add('Brand palette applied (cyan, violet, pink)', [P.brandCyan, P.brandViolet, P.brandPink].every((c) => html.includes(c)))
  add('Dark brand header + rounded card', html.includes(P.brandDeep) && html.includes('border-radius:20px'))
  add('Responsive rule present (@media max-width:480px)', /@media \(max-width:480px\)/.test(html))
  add('Single design, no dark-mode switch', !/prefers-color-scheme/.test(html))
  if (key === 'welcome') {
    add('Hero image is referenced', /<img /i.test(html))
    add('Call-to-action link is present', /<a href=/.test(html))
  } else {
    add(`OTP code "${code}" rendered as text`, new RegExp(`>${code}<`).test(html))
    add('Anti-phishing: no links', !/href=/i.test(html))
    add('Anti-phishing: no external URLs', !/https?:\/\//i.test(html))
    add('Anti-phishing: no images', !/<img/i.test(html))
  }
  return checks
}

// ---- Gallery ---------------------------------------------------------------

function galleryHtml(emails) {
  const payload = JSON.stringify(ORDER.map((key) => {
    const e = emails[key]
    return {
      key: e.key, label: e.label, kind: e.kind, code: e.code, from: e.from,
      subject: e.subject, preheader: e.preheader, text: e.text, checks: e.checks,
    }
  })).replace(/</g, '\\u003c')

  const tabs = ORDER
    .map((key, i) => `<button type="button" class="nx-tab${i === 0 ? ' is-active' : ''}" data-key="${key}">${escapeHtml(emails[key].label)}</button>`)
    .join('\n')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nexus Chat — email preview</title>
<style>
  :root {
    --bg: #0b1220; --panel: #121b2e; --panel-2: #0f1728; --line: #24324d;
    --ink: #e8eefc; --muted: #8aa0bd; --cyan: #22d3ee; --violet: #a855f7; --pink: #ec4899;
    --ok: #34d399; --bad: #f87171;
    color-scheme: dark;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
  header.bar { display: flex; align-items: center; justify-content: space-between;
    padding: 14px 20px; border-bottom: 1px solid var(--line); background: var(--panel-2); }
  .brand { font-size: 15px; font-weight: 800; letter-spacing: .3px; display: flex; align-items: center; gap: 10px; }
  .brand em { font-style: normal; font-weight: 500; color: var(--muted); }
  .brand .dot { width: 26px; height: 26px; border-radius: 9px; background: var(--panel);
    border: 1px solid var(--cyan); color: var(--cyan); display: grid; place-items: center; font-size: 14px; }
  .meta { font-size: 12px; color: var(--muted); }
  main { display: grid; grid-template-columns: 248px minmax(0, 1fr) 320px; gap: 0; height: calc(100vh - 55px); }
  .rail, .panel { padding: 18px; overflow-y: auto; background: var(--panel-2); }
  .rail { border-right: 1px solid var(--line); }
  .panel { border-left: 1px solid var(--line); }
  h2 { font-size: 11px; text-transform: uppercase; letter-spacing: 1.4px; color: var(--muted);
    margin: 0 0 10px; font-weight: 700; }
  section + section { margin-top: 22px; }
  .tabs { display: flex; flex-direction: column; gap: 6px; }
  .nx-tab { text-align: left; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--line);
    background: var(--panel); color: var(--ink); font-size: 13px; font-weight: 600; cursor: pointer; }
  .nx-tab:hover { border-color: #3a4d72; }
  .nx-tab.is-active { border-color: var(--cyan); box-shadow: inset 0 0 0 1px var(--cyan); color: #fff;
    background: linear-gradient(90deg, rgba(34,211,238,.14), rgba(168,85,247,.14)); }
  .sizes { display: flex; flex-wrap: wrap; gap: 6px; }
  .sz { padding: 7px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--panel);
    color: var(--muted); font-size: 12px; cursor: pointer; }
  .sz.is-active { color: #fff; border-color: var(--violet); box-shadow: inset 0 0 0 1px var(--violet); }
  dl.facts { margin: 0; display: grid; grid-template-columns: auto; gap: 3px 0; }
  dl.facts dt { font-size: 10px; text-transform: uppercase; letter-spacing: 1px; color: var(--muted); margin-top: 10px; }
  dl.facts dd { margin: 0; font-size: 12.5px; word-break: break-word; }
  .stage { padding: 26px; overflow: auto; display: flex; justify-content: center;
    background-image: radial-gradient(circle at 1px 1px, rgba(255,255,255,.05) 1px, transparent 0);
    background-size: 22px 22px; }
  .frame-wrap { align-self: flex-start; width: 600px; max-width: 100%; }
  .frame-label { font-size: 11px; color: var(--muted); margin-bottom: 8px; letter-spacing: .6px; }
  iframe { width: 100%; height: 720px; border: 1px solid var(--line); border-radius: 12px;
    background: #ffffff; box-shadow: 0 18px 50px rgba(0,0,0,.45); }
  ul.checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 7px; }
  ul.checks li { font-size: 12.5px; display: flex; gap: 8px; align-items: flex-start; }
  ul.checks .mark { flex: none; width: 16px; text-align: center; font-weight: 800; }
  ul.checks .ok .mark { color: var(--ok); }
  ul.checks .bad { color: #ffd7d7; }
  ul.checks .bad .mark { color: var(--bad); }
  pre#plain { white-space: pre-wrap; word-break: break-word; font-size: 12px; line-height: 1.6;
    color: #cddaf0; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 12px; margin: 0; }
  .note { font-size: 11.5px; color: var(--muted); margin-top: 12px; line-height: 1.6; }
</style>
</head>
<body>
<header class="bar">
  <div class="brand"><span class="dot">N</span>Nexus Chat <em>email preview</em></div>
  <div class="meta">Rendered from the live template modules &middot; one design, no dark-mode switch</div>
</header>
<main>
  <aside class="rail">
    <section>
      <h2>Templates</h2>
      <div class="tabs" id="tabs">${tabs}</div>
    </section>
    <section>
      <h2>Client width</h2>
      <div class="sizes" id="sizes"></div>
    </section>
    <section>
      <h2>Message</h2>
      <dl class="facts" id="facts"></dl>
    </section>
  </aside>
  <section class="stage">
    <div class="frame-wrap" id="frameWrap">
      <div class="frame-label" id="frameLabel"></div>
      <iframe id="frame" title="Email preview" src="/email/signup"></iframe>
    </div>
  </section>
  <aside class="panel">
    <section>
      <h2>Validation</h2>
      <ul class="checks" id="checks"></ul>
      <div class="note" id="note"></div>
    </section>
    <section>
      <h2>Plain-text fallback</h2>
      <pre id="plain"></pre>
    </section>
  </aside>
</main>
<script>
  var EMAILS = ${payload};
  var SIZES = [
    { label: 'Desktop 1280', w: 1280 }, { label: 'Laptop 1024', w: 1024 },
    { label: 'Tablet 768', w: 768 }, { label: 'Client 600', w: 600 },
    { label: 'Phone 390', w: 390 }, { label: 'Small 320', w: 320 }
  ];
  var byKey = {};
  EMAILS.forEach(function (e) { byKey[e.key] = e; });
  var state = { key: EMAILS[0].key, w: 600 };

  var frame = document.getElementById('frame');
  var wrap = document.getElementById('frameWrap');
  var label = document.getElementById('frameLabel');
  var facts = document.getElementById('facts');
  var checks = document.getElementById('checks');
  var note = document.getElementById('note');
  var plain = document.getElementById('plain');
  var tabsEl = document.getElementById('tabs');
  var sizesEl = document.getElementById('sizes');

  function row(dt, dd) {
    var d = document.createElement('dt'); d.textContent = dt;
    var v = document.createElement('dd'); v.textContent = dd;
    facts.appendChild(d); facts.appendChild(v);
  }
  function li(ok, text) {
    var li = document.createElement('li'); li.className = ok ? 'ok' : 'bad';
    var m = document.createElement('span'); m.className = 'mark'; m.textContent = ok ? '\\u2713' : '\\u2717';
    var s = document.createElement('span'); s.textContent = text;
    li.appendChild(m); li.appendChild(s); checks.appendChild(li);
  }

  function select(key) {
    state.key = key;
    Array.prototype.forEach.call(tabsEl.children, function (b) {
      b.classList.toggle('is-active', b.dataset.key === key);
    });
    var e = byKey[key];
    frame.src = '/email/' + key;
    facts.innerHTML = '';
    row('Template', e.label);
    row('Subject', e.subject);
    row('From', e.from);
    row('Preheader', e.preheader);
    if (e.code) row('Sample code', e.code);
    checks.innerHTML = '';
    e.checks.forEach(function (c) { li(c.ok, c.label); });
    note.textContent = e.kind === 'welcome'
      ? 'Preview only: the hero image is proxied locally. Production references the hosted asset on the app domain.'
      : 'The verification mail carries no links, images or external URLs by design (anti-phishing).';
    plain.textContent = e.text;
  }

  function setWidth(w) {
    state.w = w;
    wrap.style.width = w + 'px';
    label.textContent = 'Client width \\u00b7 ' + w + 'px' + (w <= 480 ? '  (mobile rules active)' : '');
    Array.prototype.forEach.call(sizesEl.children, function (b) {
      b.classList.toggle('is-active', Number(b.dataset.w) === w);
    });
  }

  SIZES.forEach(function (s) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'sz'; b.dataset.w = s.w; b.textContent = s.label;
    b.onclick = function () { setWidth(s.w); };
    sizesEl.appendChild(b);
  });
  Array.prototype.forEach.call(tabsEl.children, function (b) {
    b.onclick = function () { select(b.dataset.key); };
  });

  select(state.key);
  setWidth(state.w);
</script>
</body>
</html>`
}

// ---- HTTP ------------------------------------------------------------------

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(body)
}

function handler(emails) {
  return (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/' || path === '/index.html') return send(res, 200, 'text/html; charset=utf-8', galleryHtml(emails))
    if (path === '/email-preview/hero.svg') return send(res, 200, 'image/svg+xml; charset=utf-8', HERO_SVG)
    const mail = path.match(/^\/email\/([a-z]+)$/)
    if (mail && emails[mail[1]]) return send(res, 200, 'text/html; charset=utf-8', emails[mail[1]].html)
    return send(res, 404, 'text/plain; charset=utf-8', 'Not found')
  }
}

// Binds the first free port at or above `start`, so a stale preview server on
// the default port is not a hard failure.
async function listen(server, start) {
  for (let port = start; port < start + 25; port += 1) {
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => reject(error)
        const onListening = () => { server.off('error', onError); resolve() }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(port)
      })
      return port
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error
    }
  }
  throw new Error(`no free port in ${start}..${start + 24}`)
}

// ---- Verify ----------------------------------------------------------------

// Runs in the page (serialised by evaluate), so it is fully self-contained.
function probe(cfg) {
  const q = (selector) => document.querySelector(selector)
  const rect = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), cx: Math.round(r.x + r.width / 2) }
  }
  const card = q('table[style*="max-width:560px"]')
  const cardRect = card ? card.getBoundingClientRect() : null
  const rows = card ? Array.from(card.querySelectorAll(':scope > tbody > tr, :scope > tr')) : []
  const code = q('.nx-code')
  const heading = q('.nx-h1')
  const padTd = q('td.nx-pad')
  const bubble = q('td[bgcolor="' + cfg.tint + '"]')
  const bubbleTable = bubble ? bubble.closest('table') : null
  const dots = q('td[width="8"][height="8"]')
  const dotsTable = dots ? dots.closest('table') : null
  const img = q('img')
  const link = q('a')
  const centeredInCard = (el) => (el && cardRect)
    ? Math.abs((el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2) - (cardRect.left + cardRect.width / 2)) <= 2
    : null
  return {
    title: document.title,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    card: rect(card),
    cardCentered: cardRect ? Math.abs((cardRect.left + cardRect.width / 2) - window.innerWidth / 2) <= 2 : null,
    columnCount: Math.max(0, ...rows.map((r) => r.children.length)),
    contentWidth: padTd ? Math.round(padTd.getBoundingClientRect().width) : null,
    code: code ? { text: code.textContent.trim(), fontSize: getComputedStyle(code).fontSize, clipped: code.scrollWidth > code.clientWidth + 1 } : null,
    bubbleCentered: centeredInCard(bubbleTable),
    dotsCentered: centeredInCard(dotsTable),
    heading: heading ? { text: heading.textContent.trim(), fontSize: getComputedStyle(heading).fontSize } : null,
    img: { count: document.querySelectorAll('img').length, src: img ? img.getAttribute('src') : null, loaded: img ? (img.complete && img.naturalWidth > 0) : null },
    link: { count: document.querySelectorAll('a').length, href: link ? link.getAttribute('href') : null },
    stripColors: Array.from(document.querySelectorAll('td[width="34%"],td[width="33%"]')).map((td) => getComputedStyle(td).backgroundColor),
    dotColors: Array.from(document.querySelectorAll('td[width="8"][height="8"]')).map((td) => getComputedStyle(td).backgroundColor),
    badgePresent: Boolean(q('td[bgcolor="' + cfg.soft + '"]')),
  }
}

function hexToRgb(hex) {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const n = parseInt(full, 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}

function assertEmail(email, vp, data) {
  const fails = []
  // Both templates set a meaningful document <title>: the OTP title IS the
  // subject line, while the welcome title is a short brand label drawn from the
  // start of the subject ("Welcome to Nexus" vs "Welcome to Nexus — your
  // account is ready"). Either way the title must be a non-empty prefix of the
  // subject — which also catches the shell's default "Nexus Chat" placeholder.
  if (!data.title || !email.subject.startsWith(data.title)) {
    fails.push(`title is ${JSON.stringify(data.title)}, expected the subject line or a prefix of it`)
  }
  if (data.overflow) fails.push('horizontal overflow — the email is wider than the client')
  if (data.cardCentered !== true) fails.push('card is not centred in the client width')
  if (data.columnCount !== 1) fails.push(`card grid has ${data.columnCount} columns (expected 1, full-width content)`)
  if (!data.badgePresent) fails.push('brand app-icon badge is missing')
  if (data.card && data.contentWidth && data.contentWidth < data.card.w * 0.8) {
    fails.push(`content column is ${data.contentWidth}px, narrower than 80% of the ${data.card.w}px card`)
  }
  if (data.bodyBg !== hexToRgb(P.background)) fails.push(`page background is ${data.bodyBg}, expected ${hexToRgb(P.background)}`)
  const expectColors = [hexToRgb(P.brandCyan), hexToRgb(P.brandViolet), hexToRgb(P.brandPink)].join('|')
  if (data.stripColors.join('|') !== expectColors) fails.push(`brand strip colours are ${data.stripColors.join(', ')}`)
  if (data.dotColors.join('|') !== expectColors) fails.push(`footer dot colours are ${data.dotColors.join(', ')}`)
  if (data.dotsCentered !== true) fails.push('the footer brand dots are off-centre in the card')

  if (email.kind === 'otp') {
    if (!data.code || data.code.text !== email.code) fails.push(`code reads ${JSON.stringify(data.code && data.code.text)}, expected ${email.code}`)
    if (data.code && data.code.clipped) fails.push('the code is clipped')
    if (data.bubbleCentered !== true) fails.push('the code bubble is off-centre in the card')
    if (data.img.count !== 0) fails.push('the verification mail contains an image')
    if (data.link.count !== 0) fails.push('the verification mail contains a link')
  } else {
    if (data.img.count !== 1) fails.push(`welcome mail has ${data.img.count} images (expected 1)`)
    if (data.img.count === 1 && data.img.loaded !== true) fails.push('the welcome hero image did not load')
    if (data.link.count !== 1) fails.push(`welcome mail has ${data.link.count} links (expected 1)`)
    if (!String(data.link.href || '').includes('/app')) fails.push(`welcome CTA points at ${data.link.href}, expected the /app URL`)
  }

  // Responsive typography: the mobile media query must fire at <=480px and the
  // desktop sizes must hold above it.
  if (vp.width <= 480) {
    if (email.kind === 'otp' && data.code && data.code.fontSize !== '30px') fails.push(`code size is ${data.code.fontSize} at ${vp.width}px (expected 30px)`)
    if (data.heading && data.heading.fontSize !== '20px') fails.push(`heading size is ${data.heading.fontSize} at ${vp.width}px (expected 20px)`)
  } else {
    if (email.kind === 'otp' && data.code && data.code.fontSize !== '36px') fails.push(`code size is ${data.code.fontSize} above 480px (expected 36px)`)
    if (data.heading && data.heading.fontSize !== '23px') fails.push(`heading size is ${data.heading.fontSize} above 480px (expected 23px)`)
  }
  return fails
}

function reportMarkdown(report) {
  const lines = []
  lines.push('# Email preview validation')
  lines.push('')
  lines.push(`Generated: ${report.generatedAt}`)
  lines.push(`App URL: ${report.appUrl}`)
  lines.push(`From: ${report.from}`)
  lines.push('')
  lines.push(`**Result: ${report.summary.failed === 0 ? 'PASS' : 'FAIL'}** — ${report.summary.passed}/${report.summary.total} checks passed.`)
  lines.push('')
  lines.push('## Templates')
  lines.push('')
  lines.push('| Template | Subject | Sample |')
  lines.push('| --- | --- | --- |')
  for (const email of report.emails) lines.push(`| ${email.label} | ${email.subject} | ${email.code || '—'} |`)
  lines.push('')
  lines.push('## Per-viewport results')
  lines.push('')
  lines.push(`| Email \\ viewport | ${report.viewports.map((v) => v.name).join(' | ')} |`)
  lines.push(`| --- |${report.viewports.map(() => ' --- |').join('')}`)
  for (const email of report.emails) {
    const cells = report.viewports.map((vp) => {
      const r = report.results.find((x) => x.email === email.key && x.viewport === vp.name)
      return r && r.ok ? 'pass' : 'FAIL'
    })
    lines.push(`| ${email.label} | ${cells.join(' | ')} |`)
  }
  lines.push('')
  const failures = report.results.filter((r) => !r.ok)
  lines.push('## Failures')
  lines.push('')
  if (!failures.length) {
    lines.push('None — every template renders without defects across all client widths.')
  } else {
    for (const f of failures) {
      lines.push(`- ${f.email} @ ${f.viewport}: ${f.failures.join('; ')}`)
    }
  }
  lines.push('')
  lines.push('## Template checks')
  lines.push('')
  for (const email of report.emails) {
    lines.push(`### ${email.label}`)
    lines.push('')
    for (const c of email.checks) lines.push(`- [${c.ok ? 'x' : ' '}] ${c.label}`)
    lines.push('')
  }
  lines.push('## Screenshots')
  lines.push('')
  lines.push(`Saved under \`${'email-preview-report/shots'}\`.`)
  lines.push('')
  return lines.join('\n')
}

async function verify() {
  const emails = buildEmails()
  const server = createServer(handler(emails))
  const port = await listen(server, Number(process.env.EMAIL_PREVIEW_PORT || 4179))
  const base = `http://localhost:${port}`
  await rm(REPORT_DIR, { recursive: true, force: true })
  await mkdir(SHOTS_DIR, { recursive: true })

  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  const cfg = { tint: P.tint, soft: P.brandSoft }
  const results = []

  for (const email of ORDER.map((k) => emails[k])) {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: 1,
        colorScheme: vp.scheme,
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.goto(`${base}/email/${email.key}`, { waitUntil: 'load' })
      await page.waitForTimeout(150)
      const data = await page.evaluate(probe, cfg)
      const shot = `${email.key}-${vp.name}.png`
      await page.screenshot({ path: join(SHOTS_DIR, shot), fullPage: true })
      const failures = assertEmail(email, vp, data)
      if (errors.length) failures.push(`page error: ${errors[0]}`)
      results.push({ email: email.key, kind: email.kind, viewport: vp.name, width: vp.width, scheme: vp.scheme, ok: failures.length === 0, failures, probe: data, screenshot: `shots/${shot}` })
      const tag = failures.length === 0 ? 'pass' : 'FAIL'
      console.log(`  ${tag}  ${email.key.padEnd(9)} @ ${vp.name}${failures.length ? '  -> ' + failures.join('; ') : ''}`)
      await context.close()
    }
  }

  await browser.close()
  server.closeAllConnections?.()
  await new Promise((res) => server.close(res))

  const passed = results.filter((r) => r.ok).length
  const report = {
    generatedAt: new Date().toISOString(),
    appUrl: APP_URL,
    from: DEFAULT_RESEND_FROM,
    viewports: VIEWPORTS,
    emails: ORDER.map((k) => {
      const e = emails[k]
      return { key: e.key, label: e.label, kind: e.kind, code: e.code, subject: e.subject, text: e.text, preheader: e.preheader, checks: e.checks }
    }),
    results,
    summary: { total: results.length, passed, failed: results.length - passed },
  }

  await writeFile(join(REPORT_DIR, 'report.json'), JSON.stringify(report, null, 2))
  await writeFile(join(REPORT_DIR, 'report.md'), reportMarkdown(report))

  console.log(`\n${report.summary.failed === 0 ? 'PASS' : 'FAIL'} — ${passed}/${results.length} template × viewport checks passed`)
  console.log(`Report: ${join(REPORT_DIR, 'report.md')}`)
  console.log(`Screenshots: ${SHOTS_DIR}`)
  return report.summary.failed
}

// ---- Entry -----------------------------------------------------------------

const args = process.argv.slice(2)

if (args.includes('--verify')) {
  const failed = await verify()
  process.exit(failed === 0 ? 0 : 1)
} else {
  const portArg = args.indexOf('--port')
  const startPort = portArg >= 0 ? Number(args[portArg + 1]) : Number(process.env.EMAIL_PREVIEW_PORT || 4179)
  const server = createServer(handler(buildEmails()))
  const port = await listen(server, startPort)
  console.log(`Nexus Chat email preview running at http://localhost:${port}/`)
  console.log('Templates: verification, password reset, sign-in and welcome. Press Ctrl+C to stop.')
}
