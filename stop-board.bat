@echo off
setlocal
set "PORT=7432"
set "FOUND="

for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
  set "FOUND=1"
  echo Stopped PID %%a
)

if not defined FOUND echo No service is listening on port %PORT%.
echo.
pause
