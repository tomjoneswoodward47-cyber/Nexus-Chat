<#
.SYNOPSIS
  Nexus Chat — local signed release build with a SHA-256 checksum.

.DESCRIPTION
  Builds the signed `gms` release APK with Gradle and writes a
  sha256sum-compatible "<name>.sha256" beside a copy of it, mirroring exactly
  what the tag-triggered release workflow publishes (see
  .github/workflows/release-apk.yml).

  Signing material comes from android/key.properties (or the ANDROID_KEYSTORE_*
  environment variables). If neither is present the build still succeeds but is
  left unsigned, with a warning — generate a keystore first with
  scripts/signing-info.ps1 -Generate.

.PARAMETER VersionCode
  Integer versionCode to stamp (overrides the checked-in default).

.PARAMETER VersionName
  versionName to stamp and to use in the artifact name.

.PARAMETER OutputDir
  Directory for the copied APK and its checksum (default: dist).

.EXAMPLE
  powershell -File scripts/release-apk.ps1 -VersionName 1.2.0 -VersionCode 12
#>
[CmdletBinding()]
param(
  [string]$VersionCode,
  [string]$VersionName = '1.0',
  [string]$OutputDir = 'dist'
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$androidDir = Join-Path $repoRoot 'android'

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }

if (-not (Test-Path $androidDir)) { Write-Host "No android/ directory at $androidDir" -ForegroundColor Red; exit 1 }

$gradlew = Join-Path $androidDir 'gradlew.bat'
if (-not (Test-Path $gradlew)) { $gradlew = Join-Path $androidDir 'gradlew' }
if (-not (Test-Path $gradlew)) { Write-Host 'Gradle wrapper not found in android/.' -ForegroundColor Red; exit 1 }

$keyProperties = Join-Path $androidDir 'key.properties'
$hasEnvSigning = $env:ANDROID_KEYSTORE_FILE -and $env:ANDROID_KEYSTORE_PASSWORD -and $env:ANDROID_KEY_ALIAS -and $env:ANDROID_KEY_PASSWORD
if (-not (Test-Path $keyProperties) -and -not $hasEnvSigning) {
  Write-Host 'No signing material found (android/key.properties or ANDROID_KEYSTORE_* env vars).' -ForegroundColor Yellow
  Write-Host 'The build will run but the APK will be UNSIGNED and cannot be installed as an update.'
  Write-Host 'Create a keystore with:  powershell -File scripts/signing-info.ps1 -Generate'
}

if ($VersionCode) { $env:ANDROID_VERSION_CODE = $VersionCode }
if ($VersionName) { $env:ANDROID_VERSION_NAME = $VersionName }

Write-Step "Building the signed gms release APK (versionName=$VersionName)"
Push-Location $androidDir
try {
  & $gradlew --no-daemon assembleGmsRelease
  if ($LASTEXITCODE -ne 0) { Write-Host 'Gradle failed.' -ForegroundColor Red; exit $LASTEXITCODE }
} finally {
  Pop-Location
}

$builtApk = Join-Path $androidDir 'app/build/outputs/apk/gms/release/app-gms-release.apk'
if (-not (Test-Path $builtApk)) { Write-Host "Expected APK not found at $builtApk" -ForegroundColor Red; exit 1 }

$outDir = Join-Path $repoRoot $OutputDir
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }

$apkName = "nexus-chat-v$VersionName.apk"
$apkOut = Join-Path $outDir $apkName
Copy-Item $builtApk $apkOut -Force

$hash = (Get-FileHash -Algorithm SHA256 -Path $apkOut).Hash.ToLowerInvariant()
$checksumPath = "$apkOut.sha256"
# sha256sum format: "<hash>  <name>" (two spaces), so `sha256sum -c` verifies it.
Set-Content -Path $checksumPath -Value "$hash  $apkName" -NoNewline -Encoding ascii

Write-Step 'Release artifact ready'
Write-Host "  APK      : $apkOut"
Write-Host "  SHA-256  : $hash"
Write-Host "  Checksum : $checksumPath"
Write-Host ''
Write-Host 'Verify on any machine with:  sha256sum -c ' -NoNewline
Write-Host $apkName'.sha256'
