const runId = process.argv[2] || '49458445192'
const res = await fetch(
  `https://api.github.com/repos/tomjoneswoodward47-cyber/Nexus-Chat/actions/runs/${runId}/jobs?per_page=30`,
  { headers: { 'User-Agent': 'verify-script', Accept: 'application/vnd.github+json' } },
)
const data = await res.json()
const deployJob = (data.jobs || []).find((j) => j.name === 'deploy')
console.log('deploy job id:', deployJob.id)

const logRes = await fetch(
  `https://api.github.com/repos/tomjoneswoodward47-cyber/Nexus-Chat/actions/jobs/${deployJob.id}/logs`,
  { headers: { 'User-Agent': 'verify-script', Accept: 'application/vnd.github+json' } },
)
console.log('log status:', logRes.status, logRes.statusText)
const text = await logRes.text()
console.log('log length:', text.length)
console.log('--- first 1500 chars ---')
console.log(text.slice(0, 1500))
