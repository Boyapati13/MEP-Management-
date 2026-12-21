#Requires -RunAsAdministrator
param([Parameter(Mandatory)][string]$Company,[Parameter(Mandatory)][string]$AdminLogin)
. "$PSScriptRoot\common.ps1"
if (!$Root.StartsWith($env:ProgramFiles + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Install under an administrator-protected Program Files directory.'
}
if ((Test-Path $State) -or (Get-Service FieldHubERP -ErrorAction SilentlyContinue)) {
    throw 'Existing state detected. Use the upgrade or restore procedure.'
}
if (!$env:ORBIT_ADMIN_PASSWORD -or $env:ORBIT_ADMIN_PASSWORD.Length -lt 16 -or !$env:PGPASSWORD) {
    throw 'Provide ORBIT_ADMIN_PASSWORD and the PostgreSQL provisioning PGPASSWORD through the deployment environment.'
}
foreach ($file in @($Nssm,$Odoo,"$Pg\psql.exe","$Root\runtime\wkhtmltopdf\bin\wkhtmltopdf.exe","$Root\runtime\python\python.exe","$Root\dist\MEP-FieldHub-Windows.exe")) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing runtime file $file" }
}
if ((& "$Root\runtime\wkhtmltopdf\bin\wkhtmltopdf.exe" --version) -notmatch 'with patched qt') { throw 'Patched Qt is required' }
if ((& git -C "$Root\runtime\odoo" rev-parse HEAD) -ne (Get-Content "$Root\erp\ODOO_REVISION")) { throw 'Unexpected Odoo revision' }
Start-Service postgresql-x64-16
$env:PGHOST='127.0.0.1'; $env:PGPORT='5432'; $env:PGUSER='postgres'; $env:PGDATABASE='postgres'
if ((& "$Pg\psql.exe" -XAtw -c 'SHOW server_version_num') -notmatch '^16\d{4}$') { throw 'PostgreSQL 16 is required' }
$provisioningPassword=$env:PGPASSWORD
Remove-Item Env:PGPASSWORD
$adminPassword=$env:ORBIT_ADMIN_PASSWORD
Remove-Item Env:ORBIT_ADMIN_PASSWORD
$basePython="$Root\runtime\python\python.exe"
Invoke-Checked $basePython @('-c','import sys; assert sys.version_info >= (3,11)')
Invoke-Checked $basePython @('-m','venv',"$Root\runtime\venv")
Invoke-Checked $Python @('-m','pip','install','--no-index',"--find-links=$Root\runtime\wheels",'-r',"$Root\runtime\odoo\requirements.txt",'google-genai','openpyxl','pypdf','python-docx')
Invoke-Checked $Python @('-m','pip','install','--no-index',"--find-links=$Root\runtime\wheels",'--no-deps',"--target=$Root\oca_addons",'-r',"$Root\erp\oca-requirements.txt")
New-Item $State -ItemType Directory | Out-Null
Invoke-Checked icacls.exe @($State,'/inheritance:r','/grant:r','*S-1-5-18:(OI)(CI)F','*S-1-5-32-544:(OI)(CI)F','*S-1-5-19:(OI)(CI)RX')
New-Item $Data -ItemType Directory | Out-Null
Invoke-Checked icacls.exe @($Data,'/grant','*S-1-5-19:(OI)(CI)M')
function New-Secret {
    $bytes=New-Object byte[] 32
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes); return [BitConverter]::ToString($bytes).Replace('-','') } finally { $rng.Dispose() }
}
$password=New-Secret
$template=Get-Content "$PSScriptRoot\odoo.conf" -Raw
[IO.File]::WriteAllText($Conf,$template.Replace('@PASSWORD@',$password).Replace('@MASTER@',(New-Secret)).Replace('@DATA@',$Data).Replace('@ROOT@',$Root))
$env:PGPASSWORD=$provisioningPassword
try {
    "CREATE ROLE fieldhub_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '$password'; CREATE DATABASE fieldhub OWNER fieldhub_app; REVOKE ALL ON DATABASE fieldhub FROM PUBLIC;" | & "$Pg\psql.exe" -Xw -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { throw 'Database provisioning failed' }
} finally { Remove-Item Env:PGPASSWORD,Env:PGUSER,Env:PGDATABASE }
Invoke-Checked $Python @($Odoo,'-c',$Conf,'-i','mep_suite,fieldhub_operations','--without-demo=all','--no-http','--stop-after-init')
$env:ORBIT_ADMIN_LOGIN=$AdminLogin
$env:ORBIT_COMPANY=$Company
$env:ORBIT_ADMIN_PASSWORD=$adminPassword
try { Invoke-FieldHubShell (Get-Content "$Root\erp\scripts\bootstrap.py" -Raw) } finally { Remove-Item Env:ORBIT_ADMIN_PASSWORD }
Invoke-Checked $Nssm @('install','FieldHubERP',$Python)
Invoke-Checked $Nssm @('set','FieldHubERP','AppDirectory',$Root)
Invoke-Checked $Nssm @('set','FieldHubERP','AppParameters',('"{0}" -c "{1}"' -f $Odoo,$Conf))
Invoke-Checked $Nssm @('set','FieldHubERP','AppEnvironmentExtra',"PATH=$env:PATH")
Invoke-Checked $Nssm @('set','FieldHubERP','ObjectName','NT AUTHORITY\LocalService')
Invoke-Checked $Nssm @('set','FieldHubERP','DependOnService','postgresql-x64-16')
Invoke-Checked $Nssm @('set','FieldHubERP','Start','SERVICE_AUTO_START')
Start-Service FieldHubERP
Assert-FieldHub
Invoke-FieldHubShell (Get-Content "$PSScriptRoot\check_pdf.py" -Raw)
$action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -NonInteractive -File "{0}\backup_fieldhub.ps1"' -f $PSScriptRoot)
Register-ScheduledTask -TaskName 'FieldHub ERP nightly backup' -Action $action -Trigger (New-ScheduledTaskTrigger -Daily -At 2am) -User SYSTEM -RunLevel Highest
Copy-Item "$Root\dist\MEP-FieldHub-Windows.exe" "$Root\FieldHub.exe"
