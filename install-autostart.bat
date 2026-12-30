@echo off
rem Ставит автозапуск и автовосстановление сервера «Тотал игрового дня».
rem Нужно, чтобы программа работала постоянно: линия игрового дня живёт
rem только до старта первого матча, и пропущенный день уже не восстановить.
rem Запуск от имени администратора.
setlocal
cd /d "%~dp0"
set "TASK=TotalDayItogo"

echo Installing scheduled task "%TASK%" (every 5 minutes + at logon)...

schtasks /Create /TN "%TASK%" /TR "\"%~dp0watchdog.bat\"" /SC MINUTE /MO 5 /F >nul
if errorlevel 1 (
  echo [ERROR] Failed to create the task. Run this file as administrator.
  pause
  exit /b 1
)

echo [OK] Task created. The server will be started automatically and restarted if it stops.
echo.
echo To remove it: schtasks /Delete /TN "%TASK%" /F
pause
endlocal
