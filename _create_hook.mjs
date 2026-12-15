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
// try without teamId first

const res = await fetch(`https://api.vercel.com/v1/projects/${projectId}/deploy-hooks?${qs}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'Production (GitHub Actions gate)', ref: 'main' }),
})
const data = await res.json()
console.log('status:', res.status)
console.log('link:', JSON.stringify(data.link))
console.log('gitProviderOptions:', JSON.stringify(data.gitProviderOptions))
console.log('targets keys:', Object.keys(data.targets || {}))
const prod = data.targets?.production
console.log('production target:', prod ? JSON.stringify({ url: prod.url, alias: prod.alias, meta: prod.meta }).slice(0, 500) : 'none')
