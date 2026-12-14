import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, CircleDashed, ExternalLink, LoaderCircle, RefreshCw, Rocket, XCircle } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { isAppwriteAuthEnabled } from '../lib/appwrite'

const POLL_INTERVAL_MS = 5000
// How many consecutive network failures to tolerate before surfacing an error.
// A short-lived drop (a sleeping laptop, a flaky connection) self-heals; a
// sustained outage tells the operator to check GitHub Actions instead.
const MAX_POLL_FAILURES = 4

async function adminAuthHeader() {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
}

function isFinished(run) {
  return Boolean(run) && (run.status === 'completed' || ['success', 'failure', 'cancelled', 'timed_out', 'action_required', 'skipped'].includes(run.conclusion))
}

function runLabel(run) {
  if (!run) return 'Waiting for the workflow to start…'
  if (run.conclusion) {
    if (run.conclusion === 'success') return 'Deployment succeeded'
    if (run.conclusion === 'cancelled') return 'Deployment cancelled'
    return `Deployment ${run.conclusion.replace(/_/g, ' ')}`
  }
  if (run.progress?.current) return run.progress.current
  if (run.status === 'in_progress') return 'Deployment in progress…'
  if (run.status === 'queued' || run.status === 'requested' || run.status === 'waiting' || run.status === 'pending') return 'Deployment queued…'
  return 'Deployment running…'
}

function StepList({ run }) {
  if (!run?.steps?.length) return null
  const currentIndex = run.steps.findIndex((step) => step.status === 'in_progress')
  return (
    <ul className="mt-3 space-y-1.5 text-sm" aria-label="Deployment steps">
      {run.steps.map((step, index) => {
        const done = step.status === 'completed'
        const failed = done && step.conclusion && !['success', 'skipped'].includes(step.conclusion)
        const active = index === currentIndex
        return (
          <li key={`${step.name}-${index}`} className="flex items-center gap-2">
            {failed ? <XCircle className="h-4 w-4 shrink-0 text-destructive" />
              : done ? <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                : active ? <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-primary" />
                  : <CircleDashed className="h-4 w-4 shrink-0 text-slate-400" />}
            <span className={done ? 'text-slate-500 dark:text-slate-400' : 'text-slate-700 dark:text-slate-200'}>{step.name}</span>
          </li>
        )
      })}
    </ul>
  )
}

export default function AdminDeployPanel() {
  const [status, setStatus] = useState('idle') // 'idle' | 'running' | 'error' | 'success'
  const [message, setMessage] = useState('')
  const [run, setRun] = useState(null)
  const appwrite = isAppwriteAuthEnabled()
  const busy = status === 'running'

  const timerRef = useRef(null)
  const mountedRef = useRef(true)

  useEffect(() => () => {
    mountedRef.current = false
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
  }

  const callEndpoint = useCallback(async (action, runId) => {
    const response = await fetch('/api/admin/deploy', {
      method: 'POST',
      headers: { ...(await adminAuthHeader()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, runId }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok || !body?.ok) {
      const error = new Error(body?.error || `The deployment request failed (HTTP ${response.status}).`)
      error.status = response.status
      throw error
    }
    return body
  }, [])

  const poll = useCallback(async (runId, failures = 0) => {
    try {
      const body = await callEndpoint('status', runId)
      if (!mountedRef.current) return
      const next = body?.run || null
      setRun(next)
      if (isFinished(next)) {
        clearTimer()
        if (next.conclusion === 'success') {
          setMessage('The production deployment completed successfully.')
          setStatus('success')
        } else {
          setMessage(`The deployment did not succeed (${next.conclusion || 'no conclusion reported'}). Review the run on GitHub.`)
          setStatus('error')
        }
        return
      }
      setMessage(runLabel(next))
      timerRef.current = setTimeout(() => poll(next?.id || runId, 0), POLL_INTERVAL_MS)
    } catch (error) {
      if (!mountedRef.current) return
      if (failures + 1 < MAX_POLL_FAILURES) {
        setMessage('Connection interrupted. Reconnecting to the deployment status…')
        timerRef.current = setTimeout(() => poll(runId, failures + 1), POLL_INTERVAL_MS)
        return
      }
      clearTimer()
      setMessage(`${error.message} The deployment may still be running — open GitHub Actions to confirm.`)
      setStatus('error')
    }
  }, [callEndpoint])

  const startDeploy = useCallback(async () => {
    clearTimer()
    setStatus('running')
    setMessage('Dispatching the production deployment workflow…')
    setRun(null)
    try {
      const body = await callEndpoint('trigger')
      if (!mountedRef.current) return
      setRun(body?.run || null)
      setMessage(runLabel(body?.run))
      // Poll until the run reaches a terminal state. Poll immediately: the run
      // is usually queued by the time the dispatch call returns.
      timerRef.current = setTimeout(() => poll(body?.run?.id), 1000)
    } catch (error) {
      if (!mountedRef.current) return
      setStatus('error')
      setMessage(error.message)
    }
  }, [callEndpoint, poll])

  const progress = run?.progress?.total ? Math.round((run.progress.completed / run.progress.total) * 100) : 0

  return (
    <section className="mt-8 rounded-[24px] border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900" aria-labelledby="admin-deploy-heading">
      <h2 id="admin-deploy-heading" className="text-xl font-semibold">Production deployment</h2>
      <p className="mt-2 max-w-2xl text-sm text-slate-500 dark:text-slate-400">
        Runs the production deployment workflow: lint and the AGENTS.md project rules, the full test suite, environment
        validation and a production build, then a self-verifying Vercel deploy that rolls production back if the new
        deployment fails. Progress is reported here as each step completes.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={startDeploy}
          disabled={busy || appwrite}
          aria-busy={busy}
          className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium text-primary hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
          {busy ? 'Deploying…' : 'Deploy to production'}
        </button>
        {run?.url && (
          <a
            href={run.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            {run.runNumber ? `Run #${run.runNumber}` : 'Open run'} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      {appwrite && (
        <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
          Automatic deployment is unavailable while the Appwrite identity provider is enabled.
        </p>
      )}

      {message && (
        <p
          role="status"
          aria-live="polite"
          className={`mt-4 flex items-start gap-2 text-sm ${status === 'success' ? 'text-primary' : status === 'error' ? 'text-destructive' : 'text-slate-600 dark:text-slate-300'}`}
        >
          {status === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : status === 'error' ? <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <LoaderCircle className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />}
          {message}
        </p>
      )}

      {busy && run?.progress?.total > 0 && (
        <div className="mt-4" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label="Deployment progress">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {run.progress.completed} of {run.progress.total} steps complete
          </p>
        </div>
      )}

      {(busy || run) && <StepList run={run} />}

      {status === 'error' && (
        <button
          type="button"
          onClick={startDeploy}
          disabled={busy || appwrite}
          className="mt-3 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" /> Try again
        </button>
      )}
    </section>
  )
}
