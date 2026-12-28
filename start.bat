@echo off
setlocal
cd /d "%~dp0"

rem Start the «Total day» server (node server.mjs) on port 8787.
rem Stop it with stop.bat.
set "PORT=8787"

where node >nul 2>nul
if errorlevel 1 (
  echo [Error] Node.js not found. Install it from https://nodejs.org/
  pause
  exit /b 1
)

echo Starting «Total day» on http://localhost:%PORT%/ ...
start "Total day server" cmd /c "node server.mjs"

timeout /t 3 /nobreak >nul
start "" "http://localhost:%PORT%/"

echo.
echo Server is running in the window "Total day server".
echo To stop: stop.bat
endlocal
