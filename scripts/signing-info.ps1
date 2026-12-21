<#
.SYNOPSIS
  Nexus Chat — Android release keystore helper (generate + print SHA-256).

.DESCRIPTION
  Creates the release keystore with keytool (or reuses an existing one) and
  prints the SHA-256 certificate fingerprint in the colon-separated form the
  Android Developer Console "Packages" registration flow accepts.

  Passwords are never passed on the command line — keytool prompts for them —
  so they do not land in shell history or the process list. The keystore and
  android/key.properties are gitignored; back both up offline before the first
  release (see SECURITY_SIGNING.md).

.PARAMETER KeystorePath
  Keystore location, relative to the repository root.

.PARAMETER Alias
  Key alias inside the keystore.

.PARAMETER Generate
  Create the keystore when it does not already exist.

.PARAMETER Force
  Overwrite an existing keystore. Refused without this switch.

.EXAMPLE
  powershell -File scripts/signing-info.ps1
  Prints the SHA-256 fingerprint for an existing keystore.

.EXAMPLE
  powershell -File scripts/signing-info.ps1 -Generate
  Creates the keystore, then prints the fingerprint.
#>
[CmdletBinding()]
param(
  [string]$KeystorePath = 'android/app/nexus-release.keystore',
  [string]$Alias = 'nexus-upload',
  [string]$DName = 'CN=Nexus Chat, OU=Mobile, O=Nexus Chat, L=London, ST=England, C=GB',
  [int]$ValidityDays = 10000,
  [switch]$Generate,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$keystoreFull = Join-Path $repoRoot $KeystorePath

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Note([string]$Text) { Write-Host "    $Text" -ForegroundColor DarkGray }

# keytool ships with any JDK. Prefer JAVA_HOME so the script uses the same JDK
# as the Gradle build, then fall back to whatever is on PATH.
function Resolve-Keytool {
  $candidates = @()
  if ($env:JAVA_HOME) { $candidates += (Join-Path $env:JAVA_HOME 'bin/keytool.exe') }
  $onPath = Get-Command keytool -ErrorAction SilentlyContinue
  if ($onPath) { $candidates += $onPath.Source }
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path $candidate)) { return $candidate }
  }
  return $null
}

$keytool = Resolve-Keytool
if (-not $keytool) {
  Write-Host 'keytool was not found on PATH or under JAVA_HOME.' -ForegroundColor Yellow
  Write-Host ''
  Write-Host 'Install a JDK (Temurin 21 is what CI uses) and set JAVA_HOME, or generate the'
  Write-Host 'keystore from the Android Studio UI instead:'
  Write-Host '  Build > Generate Signed Bundle / APK... > Android App Bundle > Create new...'
  Write-Host '  Keystore path : android/app/nexus-release.keystore'
  Write-Host '  Key alias     : nexus-upload'
  Write-Host '  Validity      : 10000 days'
  Write-Host ''
  Write-Host 'Then re-run this script to print the SHA-256 fingerprint.'
  exit 1
}
Write-Note "keytool: $keytool"

$keystoreExists = Test-Path $keystoreFull

if ($Generate) {
  if ($keystoreExists -and -not $Force) {
    Write-Host "A keystore already exists at $KeystorePath." -ForegroundColor Yellow
    Write-Host 'Refusing to overwrite it — every future release must reuse the same key.'
    Write-Host 'Re-run with -Force only if you are certain, then update android/key.properties.'
    exit 1
  }
  $parent = Split-Path -Parent $keystoreFull
  if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }

  Write-Step "Generating keystore at $KeystorePath (keytool will prompt for passwords)"
  Write-Note 'Use two long random secrets (48-char hex is what the project uses).'
  & $keytool -genkeypair -v `
    -keystore $keystoreFull `
    -storetype PKCS12 `
    -alias $Alias `
    -keyalg RSA -keysize 2048 -sigalg SHA384withRSA `
    -validity $ValidityDays `
    -dname $DName
  if ($LASTEXITCODE -ne 0) { Write-Host 'keytool failed to create the keystore.' -ForegroundColor Red; exit $LASTEXITCODE }
  $keystoreExists = $true
}

if (-not $keystoreExists) {
  Write-Host "No keystore found at $KeystorePath." -ForegroundColor Yellow
  Write-Host 'Create one with:  powershell -File scripts/signing-info.ps1 -Generate'
  exit 1
}

Write-Step 'Reading the signing certificate (keytool will prompt for the store password)'
$listing = & $keytool -list -v -keystore $keystoreFull -alias $Alias 2>&1 | Out-String
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Could not read the keystore. Check the password and alias.' -ForegroundColor Red
  Write-Host $listing
  exit $LASTEXITCODE
}

$match = [regex]::Match($listing, 'SHA256:\s*([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){31})')
if (-not $match.Success) {
  Write-Host 'The SHA-256 fingerprint was not found in keytool output.' -ForegroundColor Red
  Write-Host $listing
  exit 1
}
$sha256 = $match.Groups[1].Value.ToUpperInvariant()

Write-Host ''
Write-Host 'SHA-256 certificate fingerprint' -ForegroundColor Green
Write-Host "  $sha256" -ForegroundColor White
Write-Host ''
Write-Host 'Paste this into the Android console where a package is registered:' -ForegroundColor Cyan
Write-Host '  Packages > Register a package > add the fingerprint for your package name'
Write-Host '  (com.nexus.chat.app). Full walkthrough: SECURITY_SIGNING.md'
Write-Host ''
Write-Host 'Back up offline before your first release: the .keystore file, the alias,' -ForegroundColor Yellow
Write-Host 'the store password and the key password. A lost key cannot sign an update.'
