import { useCallback, useState } from 'react'
import { CheckCircle2, Database, History, LoaderCircle, Play, ShieldAlert, Terminal, XCircle } from 'lucide-react'
import { callAdminApi } from '../lib/adminApi'
import {
  AdminActionButton,
  AdminCard,
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminPill,
  formatDateTime,
} from '../components/admin/AdminUI'

const CONFIRM_PHRASE = 'RUN'

const SAMPLE = `-- Example: add an index (idempotent)
create index if not exists messages_chat_created_idx
  on public.messages (chat_id, created_at desc);

-- Example: inspect a table
select count(*) as members from public.members;
`

// DB Schemas page: author a database run script, then execute it against the
// configured production database through the privileged /api/admin/schema
// endpoint. Execution is gated by a deliberate confirmation step and every run
// is reported and logged.
export default function AdminSchemas() {
  const [script, setScript] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [status, setStatus] = useState('idle') // idle | running | success | error
  const [message, setMessage] = useState('')
  const [report, setReport] = useState(null)
  const [history, setHistory] = useState([])

  // "Ensure schema" flow: applies the canonical idempotent schema, re-verifies
  // the required objects and provisions object storage, keeping its own
  // confirmation arm so it never shares state with the hand-authored run.
  const [ensureConfirmation, setEnsureConfirmation] = useState('')
  const [ensureAcknowledged, setEnsureAcknowledged] = useState(false)
  const [ensureStatus, setEnsureStatus] = useState('idle') // idle | running | success | error
  const [ensureMessage, setEnsureMessage] = useState('')
  const [ensureReport, setEnsureReport] = useState(null)

  const busy = status === 'running'
  const armed = acknowledged && confirmation.trim().toUpperCase() === CONFIRM_PHRASE && script.trim().length > 0
  const ensuring = ensureStatus === 'running'
  const ensureArmed = ensureAcknowledged && ensureConfirmation.trim().toUpperCase() === CONFIRM_PHRASE

  const execute = useCallback(async () => {
    if (!armed || busy) return
    setStatus('running')
    setMessage('Executing the script inside a single transaction…')
    setReport(null)
    const startedAt = new Date().toISOString()
    try {
      const body = await callAdminApi('/api/admin/schema', { script, confirm: true })
      const nextReport = body?.report || null
      setReport(nextReport)
      setStatus('success')
      setMessage('The script executed and committed successfully.')
      setHistory((prev) => [{ id: `${startedAt}-${prev.length}`, at: startedAt, ok: true, summary: summarize(nextReport) }, ...prev].slice(0, 20))
      setConfirmation('')
      setAcknowledged(false)
    } catch (error) {
      setStatus('error')
      setMessage(error?.message || 'The script could not be executed.')
      setHistory((prev) => [{ id: `${startedAt}-${prev.length}`, at: startedAt, ok: false, summary: error?.message || 'Failed' }, ...prev].slice(0, 20))
    }
  }, [armed, busy, script])

  const ensure = useCallback(async () => {
    if (!ensureArmed || ensuring) return
    setEnsureStatus('running')
    setEnsureMessage('Applying the canonical schema and verifying every provider…')
    setEnsureReport(null)
    const startedAt = new Date().toISOString()
    try {
      const body = await callAdminApi('/api/admin/schema', { action: 'ensure', confirm: true })
      const providers = body?.providers || null
      const ok = body?.ensured === true
      setEnsureReport(providers)
      setEnsureStatus(ok ? 'success' : 'error')
      setEnsureMessage(ok
        ? 'Every provider is provisioned and verified.'
        : 'The action completed, but one or more providers need attention — review the report below.')
      setHistory((prev) => [{ id: `${startedAt}-${prev.length}`, at: startedAt, ok, summary: ok ? 'Ensured database schema' : 'Ensure completed with warnings' }, ...prev].slice(0, 20))
      setEnsureConfirmation('')
      setEnsureAcknowledged(false)
    } catch (error) {
      setEnsureStatus('error')
      setEnsureMessage(error?.message || 'The ensure action could not be completed.')
      setHistory((prev) => [{ id: `${startedAt}-${prev.length}`, at: startedAt, ok: false, summary: error?.message || 'Ensure failed' }, ...prev].slice(0, 20))
    }
  }, [ensureArmed, ensuring])

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Database schemas"
        description="Author a SQL run script and execute it directly against the production database. The whole script runs inside one transaction: it either commits completely or rolls back, so a mistake never leaves the schema half-applied."
      />

      <AdminCard
        title="Ensure schema"
        description="Apply the canonical, idempotent schema (docs/supabase-schema.sql) to create anything missing, re-verify the required objects, and provision object storage. Safe to run at any time."
        actions={<AdminPill tone="warning"><ShieldAlert className="mr-1 h-3.5 w-3.5" /> Production providers</AdminPill>}
      >
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <ShieldAlert className="h-4 w-4" /> Confirm before running
          </p>
          <label className="mt-3 flex items-start gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={ensureAcknowledged}
              onChange={(event) => setEnsureAcknowledged(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-input"
            />
            I understand this provisions the live production database and object storage.
          </label>
          <label htmlFor="admin-schema-ensure-confirm" className="mt-3 block text-sm text-foreground">
            Type <span className="font-mono font-semibold text-amber-900">{CONFIRM_PHRASE}</span> to arm the button.
          </label>
          <input
            id="admin-schema-ensure-confirm"
            value={ensureConfirmation}
            onChange={(event) => setEnsureConfirmation(event.target.value)}
            autoComplete="off"
            placeholder={CONFIRM_PHRASE}
            className="mt-2 w-40 rounded-lg border border-input bg-background px-3 py-2 font-mono text-sm text-foreground outline-none focus:border-primary"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <AdminActionButton onClick={ensure} busy={ensuring} disabled={!ensureArmed} icon={ensuring ? LoaderCircle : Database}>
            {ensuring ? 'Ensuring…' : 'Ensure database schema'}
          </AdminActionButton>
        </div>

        {ensureMessage && (
          <div className="mt-4">
            <AdminNotice tone={ensureStatus === 'success' ? 'success' : ensureStatus === 'error' ? 'danger' : 'info'}>
              <span className="flex items-center gap-2">
                {ensureStatus === 'success' ? <CheckCircle2 className="h-4 w-4" /> : ensureStatus === 'error' ? <XCircle className="h-4 w-4" /> : <LoaderCircle className="h-4 w-4 animate-spin" />}
                {ensureMessage}
              </span>
            </AdminNotice>
          </div>
        )}

        {ensureReport && (
          <div className="mt-4 space-y-3">
            <ProviderRow
              name="Supabase"
              status={ensureReport.supabase?.verification?.ok ? 'verified' : 'attention'}
              tone={ensureReport.supabase?.verification?.ok ? 'success' : 'danger'}
              detail={ensureReport.supabase
                ? `${ensureReport.supabase.source} · ${ensureReport.supabase.statements ?? 0} statement(s) · ${ensureReport.supabase.durationMs ?? 0} ms`
                : undefined}
            >
              <CheckList checks={ensureReport.supabase?.verification?.checks || []} />
            </ProviderRow>
            <ProviderRow
              name="Object storage"
              status={ensureReport.storage?.status || 'unknown'}
              tone={ensureReport.storage?.status === 'error' ? 'danger' : ensureReport.storage?.status === 'skipped' ? 'warning' : 'success'}
              detail={ensureReport.storage?.bucket ? `Bucket: ${ensureReport.storage.bucket}` : ensureReport.storage?.detail}
            />
            <ProviderRow name="Appwrite" status="n/a" tone="neutral" detail={ensureReport.appwrite?.detail} />
          </div>
        )}
      </AdminCard>

      <AdminCard
        title="Run script"
        description="Statements execute in order. Keep scripts idempotent where possible (CREATE ... IF NOT EXISTS, ADD COLUMN IF NOT EXISTS)."
        actions={<AdminPill tone="warning"><ShieldAlert className="mr-1 h-3.5 w-3.5" /> Production database</AdminPill>}
      >
        <label htmlFor="admin-schema-script" className="mb-2 block text-sm font-medium text-foreground">SQL script</label>
        <textarea
          id="admin-schema-script"
          value={script}
          onChange={(event) => setScript(event.target.value)}
          rows={12}
          spellCheck={false}
          placeholder={SAMPLE}
          className="w-full resize-y rounded-xl border border-input bg-background px-4 py-3 font-mono text-sm leading-6 text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{script.trim() ? `${script.trim().split('\n').length} line(s)` : 'The canonical schema is docs/supabase-schema.sql.'}</span>
          <button type="button" onClick={() => setScript(SAMPLE)} className="text-primary hover:underline">Insert example</button>
        </div>

        <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <ShieldAlert className="h-4 w-4" /> Confirm before running
          </p>
          <label className="mt-3 flex items-start gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-input"
            />
            I understand this executes against the live production database.
          </label>
          <label htmlFor="admin-schema-confirm" className="mt-3 block text-sm text-foreground">
            Type <span className="font-mono font-semibold text-amber-900">{CONFIRM_PHRASE}</span> to arm the run button.
          </label>
          <input
            id="admin-schema-confirm"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="off"
            placeholder={CONFIRM_PHRASE}
            className="mt-2 w-40 rounded-lg border border-input bg-background px-3 py-2 font-mono text-sm text-foreground outline-none focus:border-primary"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <AdminActionButton onClick={execute} busy={busy} disabled={!armed} icon={busy ? LoaderCircle : Play}>
            {busy ? 'Running…' : 'Execute script'}
          </AdminActionButton>
          <AdminActionButton tone="outline" onClick={() => { setScript(''); setConfirmation(''); setAcknowledged(false); setReport(null); setStatus('idle'); setMessage('') }}>
            Clear
          </AdminActionButton>
        </div>

        {message && (
          <div className="mt-4">
            <AdminNotice tone={status === 'success' ? 'success' : status === 'error' ? 'danger' : 'info'}>
              <span className="flex items-center gap-2">
                {status === 'success' ? <CheckCircle2 className="h-4 w-4" /> : status === 'error' ? <XCircle className="h-4 w-4" /> : <LoaderCircle className="h-4 w-4 animate-spin" />}
                {message}
              </span>
            </AdminNotice>
          </div>
        )}
      </AdminCard>

      <AdminCard
        title="Execution result"
        description="Statement-by-statement output from the most recent run."
        actions={report?.durationMs != null ? <AdminPill tone="info">{report.durationMs} ms</AdminPill> : null}
      >
        {!report ? (
          <AdminEmptyState>No script has run yet in this session.</AdminEmptyState>
        ) : (
          <div className="space-y-3">
            <ul className="divide-y divide-border rounded-xl border border-border">
              {(report.results || []).map((result, index) => (
                <li key={index} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
                    <Terminal className="h-3.5 w-3.5" /> {result.command || 'statement'}
                  </span>
                  <span className="text-foreground">{result.rowCount != null ? `${result.rowCount} row(s)` : result.note || 'OK'}</span>
                </li>
              ))}
            </ul>
            {(report.rows || []).length > 0 && (
              <pre className="max-h-64 overflow-auto rounded-xl border border-border bg-muted/40 p-3 text-xs text-foreground">
                {JSON.stringify(report.rows, null, 2)}
              </pre>
            )}
            <p className="text-xs text-muted-foreground">
              {report.statementCount ?? report.results?.length ?? 0} statement(s) · audit log {report.auditLogged ? 'recorded' : 'not recorded'}
            </p>
          </div>
        )}
      </AdminCard>

      <AdminCard title="Run history" description="Scripts executed in this session.">
        {history.length === 0 ? (
          <AdminEmptyState>No runs yet.</AdminEmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {history.map((entry) => (
              <li key={entry.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <History className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 truncate text-foreground">{entry.summary}</span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(entry.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </AdminCard>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Database className="h-3.5 w-3.5" /> Runs use the server&apos;s SUPABASE_DB_URL connection with a statement timeout; the browser never sees database credentials.
      </p>
    </div>
  )
}

function summarize(report) {
  if (!report) return 'Executed'
  const count = report.statementCount ?? report.results?.length ?? 0
  return `Committed ${count} statement(s)`
}

// One provider's outcome in the ensure report: a name, a status pill and an
// optional detail line, with room for nested verification checks.
function ProviderRow({ name, status, tone, detail, children }) {
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">{name}</span>
        <AdminPill tone={tone}>{status}</AdminPill>
      </div>
      {detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}
      {children}
    </div>
  )
}

function CheckList({ checks }) {
  if (!checks.length) return null
  return (
    <ul className="mt-2 grid gap-1 sm:grid-cols-2">
      {checks.map((check) => (
        <li key={check.name} className="flex items-center gap-2 text-xs">
          {check.pass ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-800" /> : <XCircle className="h-3.5 w-3.5 text-destructive" />}
          <span className={check.pass ? 'text-muted-foreground' : 'font-medium text-destructive'}>{check.name}</span>
        </li>
      ))}
    </ul>
  )
}
