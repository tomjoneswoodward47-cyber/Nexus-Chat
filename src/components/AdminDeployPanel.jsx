import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, ExternalLink, LoaderCircle, RefreshCw, Rocket, XCircle } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { isAppwriteAuthEnabled } from '../lib/appwrite'

const POLL_INTERVAL_MS = 5000
// How many consecutive network failures to tolerate before surfacing an error.
// A short-lived drop (a sleeping laptop, a flaky connection) self-heals; a
// sustained outage tells the operator to check the deployment on Vercel instead.
const MAX_POLL_FAILURES = 4
const TERMINAL_STATES = new Set(['READY', 'ERROR', 'CANCELED'])
// Coarse progress for the build phases Vercel reports.
const STATE_PROGRESS = { QUEUED: 15, INITIALIZING: 35, BUILDING: 65, READY: 100 }

async function adminAuthHeader() {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
}

function stateOf(deployment) {
  return String(deployment?.state || '').toUpperCase()
}

function isFinished(deployment) {
  return Boolean(deployment) && TERMINAL_STATES.has(stateOf(deployment))
}

function deployLabel(deployment) {
  if (!deployment) return 'Waiting for the deployment to start…'
  switch (stateOf(deployment)) {
    case 'READY': return 'Deployment succeeded'
    case 'ERROR': return 'The production build failed'
    case 'CANCELED': return 'Deployment cancelled'
    case 'QUEUED':
    case 'INITIALIZING': return 'Deployment queued…'
    case 'BUILDING': return 'Building the production deployment…'
    default: return 'Deployment in progress…'
  }
}

export default function AdminDeployPanel() {
  const [status, setStatus] = useState('idle') // 'idle' | 'running' | 'error' | 'success'
  const [message, setMessage] = useState('')
  const [deployment, setDeployment] = useState(null)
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

  const callEndpoint = useCallback(async (action, deploymentId) => {
    const response = await fetch('/api/admin/deploy', {
      method: 'POST',
      headers: { ...(await adminAuthHeader()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, deploymentId }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok || !body?.ok) {
      const error = new Error(body?.error || `The deployment request failed (HTTP ${response.status}).`)
      error.status = response.status
      throw error
    }
    return body
  }, [])

  const poll = useCallback(async (deploymentId, failures = 0) => {
    try {
      const body = await callEndpoint('status', deploymentId)
      if (!mountedRef.current) return
      const next = body?.deployment || null
      setDeployment(next)
      if (isFinished(next)) {
        clearTimer()
        if (stateOf(next) === 'READY') {
          setMessage('The production deployment completed successfully.')
          setStatus('success')
        } else {
          setMessage(`The deployment did not succeed (${stateOf(next).toLowerCase()}). Open it on Vercel for the build log.`)
          setStatus('error')
        }
        return
      }
      setMessage(deployLabel(next))
      timerRef.current = setTimeout(() => poll(next?.id || deploymentId, 0), POLL_INTERVAL_MS)
    } catch (error) {
      if (!mountedRef.current) return
      if (failures + 1 < MAX_POLL_FAILURES) {
        setMessage('Connection interrupted. Reconnecting to the deployment status…')
        timerRef.current = setTimeout(() => poll(deploymentId, failures + 1), POLL_INTERVAL_MS)
        return
      }
      clearTimer()
      setMessage(`${error.message} The deployment may still be running — open it on Vercel to confirm.`)
      setStatus('error')
    }
  }, [callEndpoint])

  const startDeploy = useCallback(async () => {
    clearTimer()
    setStatus('running')
    setMessage('Starting a production deployment…')
    setDeployment(null)
    try {
      const body = await callEndpoint('trigger')
      if (!mountedRef.current) return
      setDeployment(body?.deployment || null)
      setMessage(deployLabel(body?.deployment))
      // Poll until the deployment reaches a terminal state. Poll immediately:
      // the build is usually queued by the time the trigger call returns.
      timerRef.current = setTimeout(() => poll(body?.deployment?.id), 1000)
    } catch (error) {
      if (!mountedRef.current) return
      setStatus('error')
      setMessage(error.message)
    }
  }, [callEndpoint, poll])

  const progress = STATE_PROGRESS[stateOf(deployment)] || 0

  return (
    <section className="mt-8 rounded-[24px] border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900" aria-labelledby="admin-deploy-heading">
      <h2 id="admin-deploy-heading" className="text-xl font-semibold">Production deployment</h2>
      <p className="mt-2 max-w-2xl text-sm text-slate-500 dark:text-slate-400">
        Starts a production deployment of the main branch through the Vercel API — the same path a push to main takes —
        and reports the build as it progresses from queued to READY. The live URL appears here once the build succeeds.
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
        {deployment?.url && (
          <a
            href={deployment.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            Open deployment <ExternalLink className="h-3.5 w-3.5" />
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

      {busy && progress > 0 && (
        <div className="mt-4" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label="Deployment progress">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{deployLabel(deployment)}</p>
        </div>
      )}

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
