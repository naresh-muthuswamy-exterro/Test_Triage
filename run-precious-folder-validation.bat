@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo ============================================================
echo   PRECIOUS Evidence Folder Filter Validation
echo ============================================================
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
    echo   2. Run: run.bat
    echo   3. Wait for server to start on http://127.0.0.1:8000
    echo   4. Then run this test again
    echo.
    pause
    exit /b 1
)

echo.
echo [INFO] Starting PRECIOUS folder filter validation...
echo [INFO] This test will:
echo   - Navigate to PRECIOUS evidence results
echo   - Test folder category filters (All, Images, Videos, Documents, Archives)
echo   - Validate file counts for each category
echo   - Test folder sorting and navigation
echo   - Generate comprehensive folder analysis report
echo.

REM Install dependencies if needed
if not exist "node_modules\@playwright\test" (
    echo [1/2] Installing npm dependencies...
    call npm install --include=dev
    if errorlevel 1 (
        echo [ERROR] npm install failed
        pause
        exit /b 1
    )
)

REM Install Playwright browsers if needed
if not exist "%LOCALAPPDATA%\ms-playwright\chromium-*" (
    echo [2/2] Installing Playwright browsers...
    call npx playwright install chromium
    if errorlevel 1 (
        echo [WARN] Browser install may have failed, continuing...
    )
)

REM Run the folder filter validation test
echo [INFO] Running PRECIOUS folder filter validation test...
echo.
call npx playwright test "tests/e2e/PRECIOUS.EO1 Validation/precious-folder-filter-validation.spec.ts" --headed --reporter=line

set TEST_EXIT=%errorlevel%

echo.
echo ============================================================
if %TEST_EXIT%==0 (
    echo   FOLDER FILTER VALIDATION COMPLETED SUCCESSFULLY
    echo   ✅ PRECIOUS evidence folder filters validated
    echo   ✅ File counts and categories verified
    echo   ✅ Folder navigation functionality confirmed
) else (
    echo   FOLDER FILTER VALIDATION FAILED
    echo   ❌ Some folder filter tests failed
    echo   ❌ Check the output above for details
)
echo ============================================================
echo.

REM Show test results location
if exist "test-results" (
    echo Screenshots and reports saved in: test-results\
    echo   - precious-evidence-results.png
    echo   - precious-folder-analysis-final.png
    echo.
)

if exist "playwright-report" (
    echo HTML report available at: playwright-report\index.html
    echo Opening report...
    start "" "playwright-report\index.html"
)

echo.
echo Test completed. Press any key to exit...
pause >nul
exit /b %TEST_EXIT%