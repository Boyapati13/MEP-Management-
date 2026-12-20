$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

function Invoke-Git {
    param([Parameter(Mandatory = $true)][string[]]$Arguments)
    & git @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "git failed: $Arguments"
    }
}

function Update-Checkout {
    param(
        [Parameter(Mandatory = $true)][string]$Url,
        [Parameter(Mandatory = $true)][string]$Destination
    )
    if ((Test-Path $Destination) -and -not (Test-Path (Join-Path $Destination ".git"))) {
        throw "Refusing to overwrite non-Git path: $Destination"
    }
    if (-not (Test-Path (Join-Path $Destination ".git"))) {
        Invoke-Git @("clone", "--branch", "18.0", "--depth", "1", $Url, $Destination)
        return
    }

    $origin = (& git -C $Destination remote get-url origin).Trim()
    if ($LASTEXITCODE -ne 0) { throw "Unable to read origin for $Destination" }
    $branch = (& git -C $Destination branch --show-current).Trim()
    if ($LASTEXITCODE -ne 0) { throw "Unable to read branch for $Destination" }
    if ($origin -ne $Url -or $branch -ne "18.0") {
        throw "Expected $Url on branch 18.0 at $Destination; found $origin on $branch"
    }
    & git -C $Destination diff --quiet
    if ($LASTEXITCODE -ne 0) { throw "Refusing to update modified checkout: $Destination" }
    & git -C $Destination diff --cached --quiet
    if ($LASTEXITCODE -ne 0) { throw "Refusing to update staged checkout: $Destination" }
    $untracked = & git -C $Destination ls-files --others --exclude-standard
    if ($LASTEXITCODE -ne 0) { throw "Unable to inspect $Destination" }
    if ($untracked) { throw "Refusing to update checkout with untracked files: $Destination" }
    Invoke-Git @("-C", $Destination, "fetch", "--depth", "1", "origin", "18.0")
    Invoke-Git @("-C", $Destination, "merge", "--ff-only", "FETCH_HEAD")
}

Update-Checkout "https://github.com/odoo/odoo.git" "runtime/odoo"
Update-Checkout "https://github.com/OCA/sign.git" "oca_addons/sign"
Update-Checkout "https://github.com/OCA/account-financial-reporting.git" "oca_addons/account-financial-reporting"
Update-Checkout "https://github.com/OCA/reporting-engine.git" "oca_addons/reporting-engine"
Update-Checkout "https://github.com/OCA/server-ux.git" "oca_addons/server-ux"
Update-Checkout "https://github.com/OCA/helpdesk.git" "oca_addons/helpdesk"
Update-Checkout "https://github.com/OCA/knowledge.git" "oca_addons/knowledge"
Update-Checkout "https://github.com/OCA/server-tools.git" "oca_addons/server-tools"

$pythonCommand = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonCommand) {
    throw "Python 3 is required on PATH."
}
& python -m venv runtime/venv
if ($LASTEXITCODE -ne 0) { throw "Unable to create runtime/venv" }
$python = Join-Path $root "runtime/venv/Scripts/python.exe"
& $python -m pip install --upgrade pip
if ($LASTEXITCODE -ne 0) { throw "Unable to upgrade pip" }

$requirementFiles = @(
    "runtime/odoo/requirements.txt",
    "oca_addons/sign/requirements.txt",
    "oca_addons/account-financial-reporting/requirements.txt",
    "oca_addons/reporting-engine/requirements.txt",
    "oca_addons/server-ux/requirements.txt",
    "oca_addons/helpdesk/requirements.txt",
    "oca_addons/knowledge/requirements.txt",
    "oca_addons/server-tools/requirements.txt"
)
foreach ($file in $requirementFiles) {
    if (Test-Path $file) {
        & $python -m pip install -r $file
        if ($LASTEXITCODE -ne 0) { throw "Unable to install requirements from $file" }
    }
}
& $python -m pip install google-genai openpyxl pypdf python-docx
if ($LASTEXITCODE -ne 0) { throw "Unable to install FieldHub Python requirements" }
Write-Host "Odoo and OCA 18.0 stack is ready. Python: $python"
