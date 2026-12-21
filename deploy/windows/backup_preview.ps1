# Stop writes only for the snapshot. Never remove an existing backup or volume.
[CmdletBinding()]
param([string]$Destination = (Join-Path $env:LOCALAPPDATA 'FieldHubERP-Preview\Backups'))
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:DOCKER_CONTEXT -or $env:DOCKER_HOST) { throw 'Select the local Desktop Linux engine first.' }
function Invoke-PreviewDocker {
    & docker.exe --host npipe:////./pipe/dockerDesktopLinuxEngine @args
    if ($LASTEXITCODE -ne 0) { throw "Docker failed during $($args[0]). Inspect the incomplete snapshot." }
}
$db='fieldhub2preview-database-1'
$app='fieldhub2preview-engine-1'
foreach ($name in @($db,$app)) {
    $labels = Invoke-PreviewDocker inspect --format '{{json .Config.Labels}}' $name | ConvertFrom-Json
    if ($labels.'com.docker.compose.project' -ne 'fieldhub2preview') {throw 'Unexpected project.'}
}
$image=Invoke-PreviewDocker inspect --format '{{.Image}}' $app
$mounts=Invoke-PreviewDocker inspect --format '{{json .Mounts}}' $app | ConvertFrom-Json
if (!($mounts | Where-Object { $_.Destination -eq '/data' -and $_.Name -eq 'fieldhub2preview_files' })) {
    throw 'Preview filestore volume missing.'
}
if ((Invoke-PreviewDocker inspect --format '{{.State.Running}}' $db) -ne 'true') {throw 'Start the database first.'}
if (!(Test-Path -LiteralPath $Destination)) {New-Item -ItemType Directory -Path $Destination | Out-Null}
$path = (New-Item -ItemType Directory -Path (Join-Path $Destination ('FieldHub-backup-'+(Get-Date -Format yyyyMMdd-HHmmss)))).FullName
$restart = (Invoke-PreviewDocker inspect --format '{{.State.Running}}' $app) -eq 'true'
$dump = '/tmp/fh-'+[guid]::NewGuid().ToString('N')+'.dump'
try {
    if ($restart) { Invoke-PreviewDocker stop --timeout 120 $app | Out-Null }
    Invoke-PreviewDocker exec $db pg_dump -U postgres -Fc -f $dump fieldhub_preview
    Invoke-PreviewDocker exec $db pg_restore -l $dump | Out-Null
    Invoke-PreviewDocker cp "$db`:$dump" "$path\database.dump"
    Invoke-PreviewDocker exec $db unlink $dump
    Invoke-PreviewDocker run --rm --network none -v fieldhub2preview_files:/data:ro -v "$path`:/backup" --entrypoint tar $image czf /backup/files.tgz -C /data/filestore fieldhub_preview
    tar.exe -tf "$path\files.tgz" | Out-Null
    if ($LASTEXITCODE -ne 0) {throw 'Invalid filestore archive.'}
    Get-FileHash "$path\database.dump","$path\files.tgz" | Export-Csv "$path\checksums.csv"
    Set-Content -Path "$path\image.txt" -Value $image
    Write-Output $path
} finally {
    if ($restart) { Invoke-PreviewDocker start $app | Out-Null }
}
