#Requires -RunAsAdministrator
param([Parameter(Mandatory)][ValidatePattern('^\d{8}-\d{6}$')][string]$Backup)
. "$PSScriptRoot\common.ps1"
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (!$env:PGPASSWORD) { throw 'PostgreSQL provisioning credentials required for staged restore' }
$dir="$State\backups\$Backup"
$manifest=Get-Content "$dir\SHA256SUMS"
if ($manifest.Count -ne 2) { throw 'Invalid checksum manifest' }
foreach ($name in @('database.dump','filestore.zip')) {
    $expected=(Get-FileHash "$dir\$name" -Algorithm SHA256).Hash + '  ' + $name
    if ($manifest -notcontains $expected) { throw "Checksum mismatch for $name" }
}
$env:PGHOST='127.0.0.1';$env:PGPORT='5432';$env:PGUSER='postgres';$env:PGDATABASE='postgres'
$stamp=Get-Date -Format 'yyyyMMddHHmmss'
$new="stage_$stamp"; $old="previous_$stamp"
$fs="$Data\filestore"
[IO.Compression.ZipFile]::ExtractToDirectory("$dir\filestore.zip","$fs\$new")
Invoke-Checked "$Pg\createdb.exe" @('-w','-O','fieldhub_app',$new)
Invoke-Checked "$Pg\pg_restore.exe" @('-w','--single-transaction','--no-owner','--role=fieldhub_app','-d',$new,"$dir\database.dump")
Invoke-Checked "$Pg\psql.exe" @('-Xw','-v','ON_ERROR_STOP=1','-d',$new,'-c',"UPDATE ir_config_parameter SET value='http://127.0.0.1:8069' WHERE key IN ('web.base.url','report.url'); REVOKE ALL ON DATABASE $new FROM PUBLIC;")
if ((& "$Pg\psql.exe" -XAtw -d $new -c "SELECT count(*) FROM ir_module_module WHERE name IN ('fieldhub_operations','mep_suite') AND state='installed'") -ne '2') { throw 'Incomplete ERP backup' }
function Rename-Database([string]$From,[string]$To) {
    Invoke-Checked "$Pg\psql.exe" @('-Xw','-v','ON_ERROR_STOP=1','-c',"ALTER DATABASE $From RENAME TO $To")
}
Stop-Service FieldHubERP
$moved=$false; $switched=$false; $saved=$false; $activated=$false
try {
    Rename-Database fieldhub $old
    $moved=$true
    Rename-Database $new fieldhub
    $switched=$true
    Rename-Item "$fs\fieldhub" $old
    $saved=$true
    Rename-Item "$fs\$new" fieldhub
    $activated=$true
    Start-Service FieldHubERP
    Assert-FieldHub
} catch {
    Stop-Service FieldHubERP
    if ($activated) { Rename-Item "$fs\fieldhub" $new }
    if ($saved) { Rename-Item "$fs\$old" fieldhub }
    if ($switched) { Rename-Database fieldhub $new }
    if ($moved) { Rename-Database $old fieldhub }
    Start-Service FieldHubERP
    throw
} finally { Remove-Item Env:PGPASSWORD }
