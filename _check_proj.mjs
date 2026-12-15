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

const projRes = await fetch(`https://api.vercel.com/v9/projects/${projectId}?${qs}`, {
  headers: { Authorization: `Bearer ${token}` },
})
const proj = await projRes.json()
console.log('project status:', projRes.status)
console.log('project name:', proj.name, 'id:', proj.id)

const hookRes = await fetch(`https://api.vercel.com/v1/projects/${projectId}/deploy-hooks?${qs}`, {
  headers: { Authorization: `Bearer ${token}` },
})
const hookData = await hookRes.json()
console.log('hooks status:', hookRes.status, 'body:', JSON.stringify(hookData).slice(0, 300))
