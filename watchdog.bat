@echo off
rem Watchdog: если сервер не слушает порт 8787 — запускает его.
rem Ставится в планщик задач (см. install-autostart.bat), чтобы программа
rem работала постоянно и не пропускала линии игровых дней.
setlocal
cd /d "%~dp0"
set "PORT=8787"

rem Порт уже занят — сервер запущен, делать ничего не нужно.
netstat -ano | findstr /c:":%PORT% " | findstr /c:"LISTENING" >nul
if not errorlevel 1 exit /b 0

where node >nul 2>nul
if errorlevel 1 (
  echo [Error] Node.js not found. Install it from https://nodejs.org/
  exit /b 1
)

start "Total day server" /min cmd /c "node server.mjs"
exit /b 0
