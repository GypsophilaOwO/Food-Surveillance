@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0deploy\CheckOffline.ps1" %*
set "rc=%errorlevel%"
if not defined FS_NO_PAUSE pause
exit /b %rc%
