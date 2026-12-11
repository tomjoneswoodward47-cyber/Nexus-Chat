// Vercel serverless entry for the signalling token endpoint.
//   POST /api/signaling/token -> mint a signalling JWT for the signed-in user
// The backend (backend/) verifies this token on register when ALLOW_ANONYMOUS
// is false.
import signalingTokenHandler from '../../server/signaling/tokenHandler.js'

export default async function handler(req, res) {
  return signalingTokenHandler(req, res)
}
