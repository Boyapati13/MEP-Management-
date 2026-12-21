# Stage a versioned offline wheelhouse on a Windows build machine.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\..\deploy\windows\common.ps1"
$revision = (Get-Content "$Root\erp\ODOO_REVISION").Trim()
if ($revision -notmatch '^[a-f0-9]{40}$') { throw 'Invalid Odoo revision' }
$path="$Root\runtime\odoo"
if (!(Test-Path $path)) {
    Invoke-Checked git @('init',$path)
    Invoke-Checked git @('-C',$path,'fetch','--depth','1','https://github.com/odoo/odoo.git',$revision)
    Invoke-Checked git @('-C',$path,'checkout','--detach','FETCH_HEAD')
}
if ((& git -C $path rev-parse HEAD) -ne $revision -or (& git -C $path status --porcelain)) { throw 'Odoo checkout mismatch' }
$base="$Root\runtime\python\python.exe"
Invoke-Checked $base @('-m','pip','wheel','-w',"$Root\runtime\wheels",'-r',"$path\requirements.txt",'google-genai','openpyxl','pypdf','python-docx')
Invoke-Checked $base @('-m','pip','download','--no-deps','-d',"$Root\runtime\wheels",'-r',"$Root\erp\oca-requirements.txt")
