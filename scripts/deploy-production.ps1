[CmdletBinding()]
param(
  [string]$SupabaseProjectRef,
  [switch]$ApplyMigrations,
  [switch]$Plan
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

if ($ApplyMigrations) {
  if (-not $SupabaseProjectRef -or $SupabaseProjectRef -notmatch '^[a-z0-9-]{10,64}$') {
    throw 'Pass the existing Supabase project ref with -SupabaseProjectRef.'
  }
} elseif ($SupabaseProjectRef) {
  throw 'Use -SupabaseProjectRef together with -ApplyMigrations, or omit both to leave Supabase unchanged.'
}

if ($Plan) {
  Write-Host 'Production runner plan (no commands executed):'
  Write-Host '  1. Run lint and the test suite.'
  Write-Host '  2. Confirm the linked Vercel project and its existing Production environment variables.'
  if ($ApplyMigrations) {
    Write-Host "  3. Review pending migrations with Supabase CLI for project ref '$SupabaseProjectRef'."
    Write-Host '  4. Require a backup and explicit migration approval, then apply only pending versioned migrations.'
    Write-Host '  5. Deploy the app and /api functions to Vercel Production.'
  } else {
    Write-Host '  3. Leave the Supabase database unchanged.'
    Write-Host '  4. Deploy the app and /api functions to Vercel Production.'
  }
  return
}

function Invoke-CheckedCommand {
  param(
    [Parameter(Mandatory = $true)][string]$CommandName,
    [Parameter(Mandatory = $true)][string[]]$CommandArgs
  )

  Write-Host "`n> $CommandName $($CommandArgs -join ' ')"
  & $CommandName @CommandArgs
  if ($LASTEXITCODE -ne 0) {
    throw "$CommandName failed with exit code $LASTEXITCODE."
  }
}

function Require-Command {
  param([Parameter(Mandatory = $true)][string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command '$Name' was not found. Install it and authenticate before running this script."
  }
}

Push-Location $repoRoot
try {
  Require-Command 'git'
  Require-Command 'npm'
  Require-Command 'node'
  Require-Command 'vercel'
  if ($ApplyMigrations) { Require-Command 'supabase' }

  $worktree = & git status --porcelain --untracked-files=normal
  if ($LASTEXITCODE -ne 0) { throw 'Could not verify the Git worktree.' }
  if ($worktree) { throw 'Commit or stash worktree changes before a Production deploy.' }

  if (-not (Test-Path -LiteralPath '.vercel/project.json')) {
    throw "This repository is not linked to a Vercel project. Run 'vercel link' first."
  }
  if (-not (Test-Path -LiteralPath '.vercelignore')) {
    throw 'Missing .vercelignore; refusing to upload the project directory.'
  }
  $vercelIgnore = Get-Content -LiteralPath '.vercelignore' -Raw
  if ($vercelIgnore -notmatch '(?m)^\s*\.env\s*$' -or $vercelIgnore -notmatch '(?m)^\s*\.env\.\*\s*$') {
    throw '.vercelignore must exclude .env and .env.* before deploying.'
  }

  Invoke-CheckedCommand -CommandName 'vercel' -CommandArgs @('whoami')
  Invoke-CheckedCommand -CommandName 'npm' -CommandArgs @('run', 'lint')

  $testFiles = @(
    Get-ChildItem -LiteralPath (Join-Path $repoRoot 'tests') -Filter '*.test.mjs' -File |
      Sort-Object Name |
      ForEach-Object { $_.FullName }
  )
  if ($testFiles.Count -eq 0) { throw 'No tests/*.test.mjs files were found.' }
  Invoke-CheckedCommand -CommandName 'node' -CommandArgs (@('--test') + $testFiles)

  $environmentApproval = Read-Host 'Confirm the Vercel Production environment variables are already configured by typing VERCEL ENV READY'
  if ($environmentApproval -cne 'VERCEL ENV READY') {
    throw 'Deployment cancelled; no migrations or Vercel deployment were started.'
  }

  $migrationArgs = @()
  if ($ApplyMigrations) {
    $migrationArgs = @('db', 'push', "--remote=$SupabaseProjectRef", '--skip-vault')
    Invoke-CheckedCommand -CommandName 'supabase' -CommandArgs ($migrationArgs + @('--dry-run'))

    $backupApproval = Read-Host 'Confirm a current recoverable Supabase backup exists by typing BACKUP READY'
    if ($backupApproval -cne 'BACKUP READY') {
      throw 'Migration cancelled; no migrations or Vercel deployment were started.'
    }

    $migrationApproval = Read-Host "Review the dry-run above. Type APPLY MIGRATIONS TO $SupabaseProjectRef to continue"
    if ($migrationApproval -cne "APPLY MIGRATIONS TO $SupabaseProjectRef") {
      throw 'Migration cancelled; no migrations or Vercel deployment were started.'
    }
  }

  $deploymentApproval = Read-Host 'Type DEPLOY PRODUCTION to deploy this clean worktree to Vercel'
  if ($deploymentApproval -cne 'DEPLOY PRODUCTION') {
    throw 'Deployment cancelled; no migrations or Vercel deployment were started.'
  }

  if ($ApplyMigrations) {
    Invoke-CheckedCommand -CommandName 'supabase' -CommandArgs ($migrationArgs + @('--yes'))
    Invoke-CheckedCommand -CommandName 'supabase' -CommandArgs ($migrationArgs + @('--dry-run'))
  }

  Invoke-CheckedCommand -CommandName 'vercel' -CommandArgs @('deploy', '--prod')
  Write-Host "`nProduction deployment completed."
} finally {
  Pop-Location
}
