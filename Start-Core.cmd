@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0deploy\Manage.ps1" -Action Start -Core %*
if errorlevel 1 (
  if not defined FS_NO_PAUSE pause
  exit /b 1
)
exit /b 0
