@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo ============================================================
echo   PRECIOUS.EO1 Evidence Validation Test Runner
echo ============================================================
echo.

REM Check if evidence file exists
set "EVIDENCE_FILE=Datasets\PRECIOUS.EO1"
if not exist "%EVIDENCE_FILE%" (
    echo [ERROR] Evidence file not found: %EVIDENCE_FILE%
    echo.
    echo Please place PRECIOUS.EO1 file in the Datasets folder:
    echo   %~dp0Datasets\PRECIOUS.EO1
    echo.
    pause
    exit /b 1
)

echo [INFO] Evidence file found: %EVIDENCE_FILE%
for %%F in ("%EVIDENCE_FILE%") do (
    echo [INFO] File size: %%~zF bytes
    echo [INFO] Modified: %%~tF
)
echo.

REM Check if FTK Triage server is running
echo [INFO] Checking if FTK Triage server is running...
powershell -Command "try { $response = Invoke-WebRequest -Uri 'http://127.0.0.1:8000' -TimeoutSec 5 -UseBasicParsing; Write-Host '[INFO] Server is running' } catch { Write-Host '[WARN] Server not responding - please start FTK Triage first'; exit 1 }" 2>nul
if errorlevel 1 (
    echo.
    echo [ERROR] FTK Triage server is not running!
    echo.
    echo Please start the FTK Triage application first:
    echo   1. Open command prompt in: %~dp0..\forensic_triage
    echo   2. Run: setup.bat  (if not done already)
    echo   3. Run: run.bat
    echo   4. Wait for server to start on http://127.0.0.1:8000
    echo   5. Then run this test again
    echo.
    pause
    exit /b 1
)

echo.
echo [INFO] Starting PRECIOUS.EO1 validation test...
echo [INFO] This test will:
echo   - Load the evidence file through the web interface
echo   - Click the Triage button
echo   - Monitor triage progress
echo   - Validate results and generate report
echo.

REM Install dependencies if needed
if not exist "node_modules\@playwright\test" (
    echo [1/3] Installing npm dependencies...
    call npm install --include=dev
    if errorlevel 1 (
        echo [ERROR] npm install failed
        pause
        exit /b 1
    )
)

REM Install Playwright browsers if needed
if not exist "%LOCALAPPDATA%\ms-playwright\chromium-*" (
    echo [2/3] Installing Playwright browsers...
    call npx playwright install chromium
    if errorlevel 1 (
        echo [WARN] Browser install may have failed, continuing...
    )
)

REM Run the specific test
echo [3/3] Running PRECIOUS.EO1 validation test...
echo.
call npx playwright test "tests/e2e/PRECIOUS.EO1 Validation/precious-eo1-web-validation.spec.ts" --headed --reporter=line

set TEST_EXIT=%errorlevel%

echo.
echo ============================================================
if %TEST_EXIT%==0 (
    echo   TEST COMPLETED SUCCESSFULLY
    echo   ✅ PRECIOUS.EO1 validation passed
) else (
    echo   TEST FAILED
    echo   ❌ PRECIOUS.EO1 validation failed
)
echo ============================================================
echo.

REM Show test results location
if exist "test-results" (
    echo Screenshots and reports saved in: test-results\
    echo.
)

if exist "playwright-report" (
    echo HTML report available at: playwright-report\index.html
    echo Opening report...
    start "" "playwright-report\index.html"
)

echo.
pause
exit /b %TEST_EXIT%