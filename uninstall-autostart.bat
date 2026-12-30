@echo off
rem Убирает автозапуск сервера «Тотал игрового дня».
rem Запуск от имени администратора.
setlocal
schtasks /Delete /TN "TotalDayItogo" /F
if errorlevel 1 (
  echo [OK] Task not found (nothing to remove).
) else (
  echo [OK] Task removed.
)
pause
endlocal
