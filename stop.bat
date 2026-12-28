@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

rem Stop the «Total day» server (the process listening on port 8787).
rem Matches start.bat.
set "PORT=8787"

echo Stopping «Total day» server (port %PORT%)...
set "KILLED="
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /c:":%PORT% " ^| findstr /c:"LISTENING"') do (
  echo   killing PID %%p
  taskkill /pid %%p /t /f >nul 2>nul
  set "KILLED=1"
)

if defined KILLED (
  echo Done: server stopped.
) else (
  echo No server found on port %PORT% - nothing to stop.
)

endlocal
pause
