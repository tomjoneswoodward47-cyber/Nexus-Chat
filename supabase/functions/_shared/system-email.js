import { resolveResendFrom } from './otp-email.js'
import { emailLayout, escapeHtml } from './email-layout.js'

export function identityReviewEmail({ status, reviewerNote }) {
  if (!['approved', 'rejected'].includes(status)) throw new Error('Invalid identity review status.')
  const label = status === 'approved' ? 'approved' : 'not approved'
  const note = status === 'rejected' && reviewerNote ? String(reviewerNote).slice(0, 500) : ''
  const text = `Your Nexus Chat identity verification was ${label}.${note ? ` Reviewer note: ${note}` : ''}`
  const html = emailLayout({
    preheader: `Your Nexus Chat identity verification was ${label}.`,
    title: 'Your Nexus Chat identity review status',
    heading: status === 'approved' ? 'Identity verified' : 'Identity review update',
    content: `<p style="margin:0 0 12px">Your identity verification was <strong>${escapeHtml(label)}</strong>.</p>${note ? `<p style="margin:0">Reviewer note: ${escapeHtml(note)}</p>` : ''}`,
    footer: 'You are receiving this because you submitted identity verification to Nexus Chat.',
  })
  return { subject: 'Your Nexus Chat identity review status', text, html }
}

export function securityAlertEmail() {
  const text = 'A sign-in to your Nexus Chat account was completed. If this was not you, change your password and contact support.'
  const html = emailLayout({
    preheader: 'A new sign-in to your Nexus Chat account was completed.',
    title: 'New sign-in to your Nexus Chat account',
    heading: 'New sign-in',
    content: '<p style="margin:0">A sign-in to your account was completed. If this was not you, change your password and contact support.</p>',
    footer: 'You are receiving this because a sign-in happened on your Nexus Chat account.',
  })
  return { subject: 'New sign-in to your Nexus Chat account', text, html }
}

export { resolveResendFrom }
