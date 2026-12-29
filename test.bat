@echo off
setlocal
cd /d "%~dp0"

rem Run the test suite (node:test, without network and without touching real data).

where node >nul 2>nul
if errorlevel 1 (
  echo [Error] Node.js not found. Install it from https://nodejs.org/
  pause
  exit /b 1
)

echo Running tests: node --test tests/
echo.
node --test tests/
if errorlevel 1 (
  echo.
  echo [FAIL] Tests failed.
  pause
  exit /b 1
)

echo.
echo [OK] All tests passed.
endlocal
