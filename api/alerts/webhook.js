// Vercel serverless entry for the operator alert webhook.
//   POST /api/alerts/webhook?token=<ALERT_WEBHOOK_SECRET>
// Turns the vendor-neutral JSON posted by scripts/backup-staleness.mjs and
// scripts/call-delivery-alert.mjs into an operator email.
import alertWebhookHandler from '../../server/alerts/alertWebhookHandler.js'

export default async function handler(req, res) {
  return alertWebhookHandler(req, res)
}
