@echo off
setlocal
rem ============================================================
rem recruiting-v090 board launcher (port 7432, parallel to 7431)
rem v0.9.0 parallel instance: data is an independent copy.
rem Keep this file ASCII-only and CRLF: cmd.exe uses the OEM
rem codepage, non-ASCII comments break line parsing.
rem ============================================================
set "PORT=7432"
set "TASK=RecruitingBoardV090"
set "WS=%~dp0"
if "%WS:~-1%"=="\" set "WS=%WS:~0,-1%"
set "SRV=%WS%\skills\recruit-board\scripts\server.mjs"

rem Resolve node: PATH first, then WorkBuddy bundled runtime.
set "NODE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"
if not defined NODE if exist "%USERPROFILE%\.workbuddy\binaries\node\versions" (
  for /d %%d in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%d\node.exe" set "NODE=%%d\node.exe"
)
if not defined NODE (
  echo Node.js not found.
  pause
  exit /b 1
)

netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul
if not errorlevel 1 goto open

schtasks /Run /TN "%TASK%" >nul 2>&1

netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul
if errorlevel 1 (
  if exist "%SRV%" (
    start "RecruitingBoardV090" /min "%NODE%" "%SRV%" --workspace "%WS%" --port %PORT%
  )
)

for /l %%i in (1,1,12) do (
  ping -n 2 127.0.0.1 >nul
  netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul
  if not errorlevel 1 goto open
)

echo Service did not start. Run stop-board.bat, then retry.
pause
exit /b 1

:open
set "URL=http://127.0.0.1:%PORT%/"
for /f "delims=" %%u in ('"%NODE%" "%WS%\tools\board-url.mjs" --port %PORT% 2^>nul') do set "URL=%%u"
start "" "%URL%"
exit /b
