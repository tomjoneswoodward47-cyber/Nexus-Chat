const runId = process.argv[2] || '49458445192'
const res = await fetch(
  `https://api.github.com/repos/tomjoneswoodward47-cyber/Nexus-Chat/actions/runs/${runId}/jobs?per_page=30`,
  { headers: { 'User-Agent': 'verify-script', Accept: 'application/vnd.github+json' } },
)
const data = await res.json()
console.log(`--- jobs for run ${runId} ---`)
for (const j of data.jobs || []) {
  console.log(`JOB: ${j.name}  status=${j.status}  conclusion=${j.conclusion}  started=${j.started_at}`)
  for (const s of j.steps || []) {
    console.log(`   step: ${s.name}  conclusion=${s.conclusion}  number=${s.number}`)
  }
}
