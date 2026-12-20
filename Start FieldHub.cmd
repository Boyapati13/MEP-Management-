@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -File "%~dp0deploy\windows\start_local.ps1"
if errorlevel 1 pause
