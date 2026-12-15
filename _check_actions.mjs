const res = await fetch(
  'https://api.github.com/repos/tomjoneswoodward47-cyber/Nexus-Chat/actions/runs?branch=main&per_page=6',
  { headers: { 'User-Agent': 'verify-script', Accept: 'application/vnd.github+json' } },
)
const data = await res.json()
console.log('--- recent workflow runs on main ---')
for (const r of data.workflow_runs || []) {
  const sha = r.head_sha.slice(0, 7)
  console.log(
    [
      String(r.id).padEnd(13),
      sha,
      r.event.padEnd(8),
      r.status.padEnd(12),
      String(r.conclusion).padEnd(10),
      r.name.slice(0, 30),
    ].join('  '),
  )
}
