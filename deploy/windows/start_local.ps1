# Local evaluation only. Never change a legacy database or connect to a remote Docker engine.
[CmdletBinding()]
param([switch]$CheckOnly, [switch]$VerifyLogin)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$state = Join-Path $env:LOCALAPPDATA 'FieldHubERP-Preview'
$settings = Join-Path $state 'credentials.xml'
$project = 'fieldhub2preview'
$legacy = Join-Path $env:LOCALAPPDATA 'MEP-FieldHub\mep_pm.db'
if ((Test-Path -LiteralPath $legacy) -or $env:MEP_DB_PATH) {
    throw 'Existing FieldHub data detected. Stop here for a verified migration. No database was changed.'
}
if ($env:DOCKER_HOST -or $env:DOCKER_CONTEXT) { throw 'Clear Docker host overrides and select the local Docker Desktop Linux engine.' }
if (!(Get-Command docker.exe -ErrorAction SilentlyContinue)) { throw 'Start Docker Desktop with Linux containers and Compose v2 first.' }
function Invoke-Docker {
    & docker.exe @args
    if ($LASTEXITCODE -ne 0) { throw 'Docker command failed. Check Docker Desktop and available disk space.' }
}
$endpoint = Invoke-Docker context inspect --format '{{.Endpoints.docker.Host}}'
if ($endpoint -notin @('npipe:////./pipe/dockerDesktopLinuxEngine','npipe:////./pipe/docker_engine')) { throw 'Only the local Docker Desktop engine is allowed.' }
if (!$CheckOnly) {
    $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (!(Get-Process 'Docker Desktop' -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $desktop)) {
        Start-Process -FilePath $desktop -WindowStyle Hidden
    }
    $until = (Get-Date).AddMinutes(8)
    while (!(Test-Path -LiteralPath ('\\.\pipe\' + ($endpoint -split '/')[-1]))) {
        if ((Get-Date) -ge $until) { throw 'Docker Desktop did not start. Check WSL 2 readiness.' }
        Start-Sleep -Seconds 3
    }
}
if ((Invoke-Docker info --format '{{.OSType}}') -ne 'linux') { throw 'Switch Docker Desktop to Linux containers.' }
$version = Invoke-Docker compose version --short
if ($version -notmatch '^v?(\d+)\.(\d+)' -or [version]"$($Matches[1]).$($Matches[2])" -lt [version]'2.20') { throw 'Docker Compose 2.20 or newer required.' }
$volumes = @(Invoke-Docker volume ls --format '{{.Name}}' | Where-Object { $_ -in @("${project}_pgdata","${project}_files") })
$known = Test-Path -LiteralPath $settings
if (($volumes.Count -gt 0 -and !$known) -or ($volumes.Count -eq 1)) { throw 'Existing or incomplete installation. Preserve both volumes and recover the original settings.' }
if ($known -and !$volumes.Count) { throw 'Expected existing data volumes are missing. Check Docker Desktop before recovery.' }
$running = @(Invoke-Docker ps --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=engine" --format '{{.ID}}')
if (!$running.Count -and (Get-NetTCPConnection -LocalPort 8069 -State Listen -ErrorAction SilentlyContinue)) { throw 'Port 8069 is occupied by a different service.' }
Write-Host "Local Docker preflight passed. Compose $version."
if ($CheckOnly) { return }
function New-LocalSecret {
    $b = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($b); return (ConvertTo-SecureString ([BitConverter]::ToString($b).Replace('-','')) -AsPlainText -Force) }
    finally { $rng.Dispose() }
}
if (!$known) {
    Write-Host 'FieldHub ERP 2.0.0 local preview. New empty company, Malta and EUR. Keep real records outside this preview.'
    $company = (Read-Host 'Company name').Trim()
    $login = (Read-Host 'Administrator email or login').Trim()
    $pass = Read-Host 'Create an administrator password of 16 or more characters' -AsSecureString
    if (!$company -or !$login -or $pass.Length -lt 16) { throw 'A company, login and long password are required.' }
    $cfg = [pscustomobject]@{Company=$company; Login=$login; Password=$pass; Database=(New-LocalSecret); Server=(New-LocalSecret)}
    New-Item -ItemType Directory -Force -Path $state | Out-Null
} else { $cfg = Import-Clixml -LiteralPath $settings }
$compose = @('compose','--project-name',$project,'--env-file',"$root\erp\.env.example",'-f',"$root\erp\compose.yaml")
try {
    $env:ORBIT_DATABASE='fieldhub_preview'
    $env:ORBIT_COMPANY=$cfg.Company
    $env:ORBIT_ADMIN_LOGIN=$cfg.Login
    $env:POSTGRES_PASSWORD=[Net.NetworkCredential]::new('', $cfg.Server).Password
    $env:ORBIT_DB_PASSWORD=[Net.NetworkCredential]::new('', $cfg.Database).Password
    $env:ORBIT_ADMIN_PASSWORD=[Net.NetworkCredential]::new('', $cfg.Password).Password
    if (!$known) {
        Invoke-Docker @compose build engine
        Invoke-Docker @compose pull database
        $cfg | Export-Clixml -LiteralPath $settings -NoClobber
    }
    Invoke-Docker @compose up -d --no-build --wait --wait-timeout 2400
    $base = 'http://127.0.0.1:8069'
    $health = Invoke-RestMethod "$base/web/health?db_server_status=1" -TimeoutSec 10
    if ($health.status -ne 'pass' -or !$health.db_server_status) { throw 'Database readiness failed.' }
    # Avoid retrying old credentials after a user changes their password.
    if (!$known -or $VerifyLogin) {
        Get-Content -Raw -LiteralPath "$root\tests\laptop_login.py" | docker.exe @compose exec -T engine python -
        if ($LASTEXITCODE -ne 0) { throw 'Workspace login failed. Preserve the installation and inspect the engine logs.' }
    }

} finally {
    Remove-Item Env:POSTGRES_PASSWORD,Env:ORBIT_DB_PASSWORD,Env:ORBIT_ADMIN_PASSWORD,Env:ORBIT_ADMIN_LOGIN,Env:ORBIT_COMPANY,Env:ORBIT_DATABASE -ErrorAction SilentlyContinue
}
Start-Process "$base/fieldhub"
