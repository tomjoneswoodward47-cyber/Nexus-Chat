import { EMAIL_PALETTE, emailLayout, escapeHtml } from './email-layout.js'

export function welcomeTemplate({ name, appUrl }) {
  const url = new URL(appUrl)
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') throw new Error('A secure app URL is required.')
  const greeting = name ? `Welcome, ${name}.` : 'Welcome to Nexus'
  const app = escapeHtml(new URL('/app', url).href)
  const image = escapeHtml(new URL('/email/nexus-welcome.gif', url).href)
  const content = `<img src="${image}" width="160" height="120" alt="Nexus — connected" style="display:block;border:0;width:160px;height:120px">
<p style="margin:20px 0 24px;font-size:17px;line-height:1.7">Your email is verified and your account is ready. It’s good to have you here.</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td style="border-radius:10px;background-color:${EMAIL_PALETTE.blue}"><a href="${app}" style="display:inline-block;padding:14px 26px;font-size:16px;font-weight:700;text-decoration:none;color:${EMAIL_PALETTE.blueText}">Open Nexus &rarr;</a></td></tr></table>
<p style="margin:24px 0 0;font-size:15px;line-height:1.8">Make it yours: add a name and photo to your profile, then start a conversation.</p>`
  return {
    subject: 'Welcome to Nexus — your account is ready',
    text: `Welcome${name ? `, ${name}` : ' to Nexus'}. Your email is verified and your account is ready. Open Nexus: ${new URL('/app', url).href}. You can update your name and photo in your profile. If you did not create this account, reset your password from the sign-in page.`,
    html: emailLayout({
      preheader: 'Your email is verified. Welcome to your Nexus account.',
      title: 'Welcome to Nexus',
      heading: greeting,
      content,
      footer: 'This account email follows your registration with Nexus. If you didn’t create this account, reset your password from the sign-in page.',
    }),
  }
}
