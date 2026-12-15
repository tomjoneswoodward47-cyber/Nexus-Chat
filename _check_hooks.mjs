import fs from 'node:fs'
function loadEnv() {
  const raw = fs.readFileSync('.env.local', 'utf8')
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
    if (!m) continue
    let val = m[2]
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1)
    if (process.env[m[1]] === undefined) process.env[m[1]] = val
  }
}
loadEnv()
const token = process.env.VERCEL_TOKEN
const projectId = process.env.VERCEL_PROJECT_ID
const teamId = process.env.VERCEL_ORG_ID || process.env.VERCEL_TEAM_ID || ''
const qs = new URLSearchParams()
if (teamId) qs.set('teamId', teamId)

const res = await fetch(`https://api.vercel.com/v1/projects/nexus_last/deploy-hooks?${qs}`, {
  headers: { Authorization: `Bearer ${token}` },
})
const data = await res.json()
console.log('status:', res.status)
console.log('body:', JSON.stringify(data).slice(0, 400))
const hooks = data.deployHooks || data || []
if (Array.isArray(hooks) && hooks.length === 0) {
  console.log('NO deploy hooks configured for this project.')
} else {
  for (const h of hooks) {
    console.log('hook:', { id: h.id?.slice(0, 10), name: h.name, branch: h.branch, createdAt: h.createdAt })
  }
}
