@echo off
setlocal
cd /d "%~dp0"
if defined DOCKER_HOST goto refused
if defined DOCKER_CONTEXT goto refused
if defined MEP_DB_PATH goto refused
if exist "%LOCALAPPDATA%\MEP-FieldHub\mep_pm.db" goto refused
if not exist "%LOCALAPPDATA%\FieldHubERP-Preview\credentials.xml" goto provision
set "DOCKER_HOST=npipe:////./pipe/dockerDesktopLinuxEngine"
docker info --format "{{.OSType}}" 2>nul | findstr /b /l linux >nul
if errorlevel 1 start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
set /a tries=0
:wait
docker info --format "{{.OSType}}" 2>nul | findstr /b /l linux >nul
if not errorlevel 1 goto ready
set /a tries+=1
if %tries% GEQ 120 goto failed
powershell.exe -NoProfile -Command "Start-Sleep -Seconds 4"
goto wait
:ready
docker volume inspect fieldhub2preview_pgdata fieldhub2preview_files >nul 2>nul
if errorlevel 1 goto refused
docker ps -a --filter label=com.docker.compose.project=fieldhub2preview --format "{{.Names}}" | findstr /b /l fieldhub2preview-engine-1 >nul
if errorlevel 1 goto provision
docker start fieldhub2preview-database-1 >nul
if errorlevel 1 goto failed
docker start fieldhub2preview-engine-1 >nul
if errorlevel 1 goto failed
docker port fieldhub2preview-engine-1 8069/tcp | findstr /b /l "127.0.0.1:8069" >nul
if errorlevel 1 goto refused
powershell.exe -NoProfile -Command "$until=(Get-Date).AddMinutes(8); do {try {$r=Invoke-RestMethod 'http://127.0.0.1:8069/web/health?db_server_status=1' -MaximumRedirection 0 -TimeoutSec 5 -ErrorAction Stop; if($r.status -eq 'pass' -and $r.db_server_status){exit 0}} catch {} Start-Sleep -Seconds 3} while ((Get-Date) -lt $until); exit 1"
if errorlevel 1 goto failed
start "" "http://127.0.0.1:8069/fieldhub"
exit /b 0
:provision
set "DOCKER_HOST="
where pwsh.exe >nul 2>nul
if errorlevel 1 goto legacy
pwsh.exe -NoProfile -File "%~dp0deploy\windows\start_local.ps1"
if errorlevel 1 goto failed
exit /b 0
:legacy
powershell.exe -NoProfile -File "%~dp0deploy\windows\start_local.ps1"
if errorlevel 1 goto failed
exit /b 0
:refused
echo Check legacy data, Docker settings and the original local volumes before starting.
exit /b 1
:failed
echo FieldHub failed to start. Check Docker Desktop and the container logs.
exit /b 1
