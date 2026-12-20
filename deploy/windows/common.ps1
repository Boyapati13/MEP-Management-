Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path "$PSScriptRoot\..\..").Path
$State = Join-Path $env:ProgramData 'FieldHubERP'
$Conf = Join-Path $State 'odoo.conf'
$Data = Join-Path $State 'data'
$Pg = Join-Path $env:ProgramFiles 'PostgreSQL\16\bin'
$Python = Join-Path $Root 'runtime\venv\Scripts\python.exe'
$Odoo = Join-Path $Root 'runtime\odoo\odoo-bin'
$Nssm = Join-Path $Root 'runtime\nssm.exe'
$env:PATH = "$Root\runtime\wkhtmltopdf\bin;$Pg;$env:PATH"
function Invoke-Checked([string]$File, [string[]]$Arguments) {
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$File failed ($LASTEXITCODE)" }
}
function Assert-FieldHub {
    for ($i=0; $i -lt 90; $i++) {
        try {
            $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8069/web/health' -TimeoutSec 3 -MaximumRedirection 0
            if ($r.StatusCode -eq 200 -and ($r.Content | ConvertFrom-Json).status -eq 'pass') { return }
        } catch { Start-Sleep 2 }
    }
    throw 'FieldHub did not pass its health check'
}
function Set-DatabaseEnvironment {
    $env:PGHOST='127.0.0.1'
    $env:PGPORT='5432'
    $env:PGUSER='fieldhub_app'
    $env:PGDATABASE='fieldhub'
    $env:PGPASSWORD=((Select-String -Path $Conf -Pattern '^db_password = ').Line -replace '^db_password = ','')
    if (!$env:PGPASSWORD) { throw 'Missing database credentials' }
}
function Invoke-FieldHubShell([string]$Source) {
    $Source | & $Python $Odoo shell -c $Conf --no-http
    if ($LASTEXITCODE -ne 0) { throw 'FieldHub setup/verification failed' }
}
