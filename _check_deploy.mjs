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
if (!token || !projectId) {
  console.error('missing VERCEL_TOKEN or VERCEL_PROJECT_ID')
  process.exit(2)
}

const qs = new URLSearchParams({ projectId, limit: 12 })
if (teamId) qs.set('teamId', teamId)
const url = `https://api.vercel.com/v6/deployments?${qs}`

const res = await fetch(url, {
  headers: { Authorization: `Bearer ${token}` },
})
const data = await res.json()
if (!res.ok) {
  console.error('API error', res.status, JSON.stringify(data).slice(0, 300))
  process.exit(1)
}

const targetSha = process.argv[2] || ''
console.log('--- recent deployments ---')
for (const d of data.deployments || []) {
  const sha = (d.meta && d.meta.githubCommitSha) || d.meta?.githubCommitRef || d.meta?.buildsha || ''
  const hook = d.meta?.deployHook || d.meta?.hookId || ''
  const fromHook = !!hook
  console.log(
    [
      d.uid?.slice(0, 8),
      d.state?.padEnd(10),
      (sha || d.meta?.githubCommitSha || '').toString().slice(0, 12).padEnd(12),
      fromHook ? 'hook' : 'git',
      new Date(d.createdAt || 0).toISOString().replace('T', ' ').slice(0, 19),
    ].join('  '),
  )
}

if (targetSha) {
  const hit = (data.deployments || []).find((d) => {
    const sha = (d.meta && d.meta.githubCommitSha) || ''
    return sha.startsWith(targetSha)
  })
  console.log(`\n--- gate check for ${targetSha} ---`)
  if (!hit) {
    console.log(`NO deployment found for ${targetSha} -> Vercel Git auto-deploy did NOT fire (gate held).`)
  } else {
    const hook = hit.meta?.deployHook || hit.meta?.hookId || ''
    console.log(
      `deployment for ${targetSha} FOUND via ${hook ? 'deploy-hook' : 'GIT auto-deploy'} state=${hit.state}`,
    )
  }
}
