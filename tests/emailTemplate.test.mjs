import test from 'node:test'
import assert from 'node:assert/strict'
import { EMAIL_PALETTE, emailLayout } from '../supabase/functions/_shared/email-layout.js'
import { otpEmail } from '../supabase/functions/_shared/otp-email.js'
import { welcomeTemplate } from '../supabase/functions/_shared/welcome-template.js'

test('OTP email carries the Nexus branding around a prominent code', () => {
  const { html, text, subject } = otpEmail({ code: '4821', purpose: 'signup' })

  // Branding: wordmark, app-icon badge and the neon palette are all present.
  assert.match(html, /Nexus/)
  assert.match(html, /Chat World/)
  assert.ok(html.includes(EMAIL_PALETTE.brandCyan), 'neon cyan accent')
  assert.ok(html.includes(EMAIL_PALETTE.brandDeep), 'dark brand band')
  assert.match(html, /border-radius:14px/) // rounded app-icon badge

  // The code is rendered as text inside its own labelled block.
  assert.match(html, />4821</)
  assert.match(html, /Your code/)
  assert.match(text, /code is 4821\b/)
  assert.match(subject, /verification code/)

  // Anti-phishing invariant: no links, no external resources, no images.
  assert.equal(/href=/i.test(html), false)
  assert.equal(/https?:\/\//i.test(html), false)
  assert.equal(/<img/i.test(html), false)
})

test('layout is responsive and ships a single design with no dark-mode switch', () => {
  const html = emailLayout({ title: 'T', heading: 'H', content: '<p>x</p>', footer: 'f' })
  assert.match(html, /<meta name="viewport" content="width=device-width,initial-scale=1">/)
  assert.match(html, /name="color-scheme" content="light only"/)
  assert.match(html, /@media \(max-width:480px\)/)
  assert.match(html, /border-radius:20px/)
  assert.equal(/prefers-color-scheme/.test(html), false)
})

test('welcome email renders through the same branded shell', () => {
  const { html } = welcomeTemplate({ name: 'Ada', appUrl: 'https://example.com' })
  assert.match(html, /Chat World/)
  assert.match(html, /border-radius:20px/)
  // The welcome mail keeps its own call to action and hero image.
  assert.match(html, /https:\/\/example.com\/app/)
  assert.match(html, /nexus-welcome\.gif/)
})
