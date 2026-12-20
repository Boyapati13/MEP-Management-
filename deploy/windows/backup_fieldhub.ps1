#Requires -RunAsAdministrator
. "$PSScriptRoot\common.ps1"
Add-Type -AssemblyName System.IO.Compression.FileSystem
Set-DatabaseEnvironment
$dest=Join-Path $State 'backups'
if (!(Test-Path $dest)) { New-Item $dest -ItemType Directory | Out-Null }
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$stage=Join-Path $dest ("pending-"+$stamp)
New-Item $stage -ItemType Directory | Out-Null
if ((Get-Service FieldHubERP).Status -ne 'Running') { throw 'Service not running. Inspect before backup.' }
Stop-Service FieldHubERP
try {
    Invoke-Checked "$Pg\pg_dump.exe" @('-w','-Fc','-f',"$stage\database.dump",'fieldhub')
    Invoke-Checked "$Pg\pg_restore.exe" @('-l',"$stage\database.dump") | Out-Null
    [IO.Compression.ZipFile]::CreateFromDirectory("$Data\filestore\fieldhub","$stage\filestore.zip")
    $hashes=foreach ($name in @('database.dump','filestore.zip')) {
        (Get-FileHash "$stage\$name" -Algorithm SHA256).Hash + '  ' + $name
    }
    $hashes | Set-Content "$stage\SHA256SUMS" -Encoding ASCII
    Move-Item -LiteralPath $stage -Destination "$dest\$stamp"
} finally {
    Remove-Item Env:PGPASSWORD
    Start-Service FieldHubERP
    Assert-FieldHub
}
Get-ChildItem -LiteralPath $dest -Directory | Where-Object {
    $_.Name -match '^\d{8}-\d{6}$' -and $_.LastWriteTimeUtc -lt [DateTime]::UtcNow.AddDays(-30) -and
    !($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Test-Path "$($_.FullName)\SHA256SUMS")
} | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
