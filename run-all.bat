@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo ============================================================
echo   Forensic Triage - Playwright E2E (Auto Setup + Run All)
echo ============================================================
echo.

REM ── Check Node.js ─────────────────────────────────────────────
where node >nul 2>&1
if errorlevel 1 (
    echo [FAIL] Node.js not found. Install from https://nodejs.org
    pause
    exit /b 1
)
for /f "tokens=1" %%v in ('node --version 2^>^&1') do echo [OK] Node.js %%v

REM ── Install dependencies (skip if already done) ───────────────
if not exist "node_modules\@playwright\test" (
    echo [..] Installing npm dependencies...
    call npm install --include=dev
    if errorlevel 1 ( echo [FAIL] npm install failed. & pause & exit /b 1 )
)

REM ── Install Playwright browsers (skip if already done) ────────
set "PW_BROWSERS=%LOCALAPPDATA%\ms-playwright"
if not exist "%PW_BROWSERS%\chromium-*" (
    echo [..] Installing Playwright browsers...
    call npx playwright install
)

REM ── Run all tests ─────────────────────────────────────────────
echo.
echo ============================================================
echo   Running all e2e tests...
echo ============================================================
echo.
call npx playwright test

echo.
echo ============================================================
echo   Done! HTML report: %cd%\playwright-report\index.html
echo ============================================================
echo.

REM ── Open report automatically ─────────────────────────────────
if exist "playwright-report\index.html" (
    start "" "playwright-report\index.html"
)

pause
endlocal
