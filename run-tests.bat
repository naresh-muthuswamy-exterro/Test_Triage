@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo ============================================================
echo   Forensic Triage - Playwright E2E Test Runner
echo ============================================================
echo.

REM ── 1. Check Node.js ──────────────────────────────────────────
where node >nul 2>&1
if errorlevel 1 (
    echo [FAIL] Node.js not found on PATH.
    echo        Install Node.js 18+ from https://nodejs.org
    echo        Make sure "Add to PATH" is checked during install.
    pause
    exit /b 1
)
for /f "tokens=1" %%v in ('node --version 2^>^&1') do set NODEVER=%%v
echo [1/5] Node.js %NODEVER% detected.

REM ── 2. Install npm dependencies ───────────────────────────────
if exist "node_modules\@playwright\test" (
    echo [2/5] npm dependencies already installed, skipping.
) else (
    echo [2/5] Installing npm dependencies...
    call npm install --include=dev
    if errorlevel 1 (
        echo    [FAIL] npm install failed.
        pause
        exit /b 1
    )
)

REM ── 3. Install Playwright browsers ────────────────────────────
REM    Check if Chromium is already downloaded (ms-playwright folder)
set "PW_BROWSERS=%LOCALAPPDATA%\ms-playwright"
if exist "%PW_BROWSERS%\chromium-*" (
    echo [3/5] Playwright browsers already installed, skipping.
) else (
    echo [3/5] Installing Playwright browsers (Chromium, Firefox, WebKit)...
    call npx playwright install
    if errorlevel 1 (
        echo    [WARN] Some browsers may have failed to download.
        echo    Chromium is required. Retrying Chromium only...
        call npx playwright install chromium
    )
)

echo [4/5] Setup complete.
echo.

REM ── 4. Show menu ──────────────────────────────────────────────
:menu
echo ============================================================
echo   Select test mode:
echo ============================================================
echo.
echo   1  Run ALL tests (headless)
echo   2  Run ALL tests (headed - browser visible)
echo   3  Run a specific test file (headed)
echo   4  Open Playwright UI mode (interactive)
echo   5  Open last HTML report
echo   6  Exit
echo.
set /p CHOICE="  Enter choice (1-6): "

if "%CHOICE%"=="1" goto run_all_headless
if "%CHOICE%"=="2" goto run_all_headed
if "%CHOICE%"=="3" goto run_specific
if "%CHOICE%"=="4" goto run_ui
if "%CHOICE%"=="5" goto open_report
if "%CHOICE%"=="6" goto done
echo   Invalid choice. Try again.
echo.
goto menu

REM ── Run all tests (headless) ──────────────────────────────────
:run_all_headless
echo.
echo [5/5] Running ALL e2e tests (headless)...
echo ============================================================
call npx playwright test
echo.
echo ============================================================
echo   Tests complete. HTML report: playwright-report\index.html
echo ============================================================
echo.
goto menu

REM ── Run all tests (headed) ────────────────────────────────────
:run_all_headed
echo.
echo [5/5] Running ALL e2e tests (headed - browser visible)...
echo ============================================================
call npx playwright test --headed
echo.
echo ============================================================
echo   Tests complete. HTML report: playwright-report\index.html
echo ============================================================
echo.
goto menu

REM ── Run specific test file ────────────────────────────────────
:run_specific
echo.
echo   Available test files:
echo   ─────────────────────────────────────────────────────────
echo    1  home-page.spec.ts           (Home Page validation)
echo    2  triage-page.spec.ts         (Triage Page UI validation)
echo    3  category-validation.spec.ts (D:\ Category validation)
echo    4  folder-validation.spec.ts   (Folder sidebar validation)
echo    5  preview-validation.spec.ts  (File preview validation)
echo    6  bookmark-validation.spec.ts (Bookmark CRUD validation)
echo    7  analyze-batch-validation.spec.ts (Analyze + Batch)
echo    8  export-validation.spec.ts   (Export button validation)
echo    9  drive-triage.spec.ts        (C: + D: drive triage)
echo    0  Back to menu
echo.
set /p TESTCHOICE="  Enter choice (0-9): "

if "%TESTCHOICE%"=="1" set "TESTFILE=home-page.spec.ts"
if "%TESTCHOICE%"=="2" set "TESTFILE=triage-page.spec.ts"
if "%TESTCHOICE%"=="3" set "TESTFILE=category-validation.spec.ts"
if "%TESTCHOICE%"=="4" set "TESTFILE=folder-validation.spec.ts"
if "%TESTCHOICE%"=="5" set "TESTFILE=preview-validation.spec.ts"
if "%TESTCHOICE%"=="6" set "TESTFILE=bookmark-validation.spec.ts"
if "%TESTCHOICE%"=="7" set "TESTFILE=analyze-batch-validation.spec.ts"
if "%TESTCHOICE%"=="8" set "TESTFILE=export-validation.spec.ts"
if "%TESTCHOICE%"=="9" set "TESTFILE=drive-triage.spec.ts"
if "%TESTCHOICE%"=="0" goto menu

if not defined TESTFILE (
    echo   Invalid choice.
    goto run_specific
)

echo.
echo   Running: %TESTFILE% (headed)
echo ============================================================
call npx playwright test tests/e2e/%TESTFILE% --headed
echo.
echo ============================================================
echo   Test complete. HTML report: playwright-report\index.html
echo ============================================================
set "TESTFILE="
echo.
goto menu

REM ── Playwright UI mode ────────────────────────────────────────
:run_ui
echo.
echo   Opening Playwright UI mode...
call npx playwright test --ui
goto menu

REM ── Open HTML report ──────────────────────────────────────────
:open_report
if exist "playwright-report\index.html" (
    echo   Opening HTML report...
    start "" "playwright-report\index.html"
) else (
    echo   No report found. Run tests first.
)
echo.
goto menu

:done
echo.
echo   Goodbye!
endlocal
exit /b 0
