@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo ============================================================
echo   PRECIOUS Evidence Data-Driven Validation
echo ============================================================
echo.

REM Check if test data file exists
set "TEST_DATA_FILE=Test Data\preciousdata.json"
if not exist "%TEST_DATA_FILE%" (
    echo [ERROR] Test data file not found: %TEST_DATA_FILE%
    echo.
    echo The test data file should contain expected counts and validation criteria.
    echo Please ensure the file exists before running this test.
    echo.
    pause
    exit /b 1
)

echo [INFO] Test data file found: %TEST_DATA_FILE%
for %%F in ("%TEST_DATA_FILE%") do (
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
    echo   2. Run: run.bat
    echo   3. Wait for server to start on http://127.0.0.1:8000
    echo   4. Then run this test again
    echo.
    pause
    exit /b 1
)

echo.
echo [INFO] Starting PRECIOUS data-driven validation...
echo [INFO] This test will:
echo   ✓ Load test data from preciousdata.json
echo   ✓ Validate file counts against expected values
echo   ✓ Test file type previews (images, PDFs, videos, archives)
echo   ✓ Verify metadata extraction
echo   ✓ Validate folder structure
echo   ✓ Performance testing against baselines
echo   ✓ Execute predefined test scenarios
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

REM Run the data-driven validation test
echo [INFO] Running PRECIOUS data-driven validation test...
echo.
call npx playwright test "tests/e2e/PRECIOUS.EO1 Validation/precious-data-driven-validation.spec.ts" --headed --reporter=line

set TEST_EXIT=%errorlevel%

echo.
echo ============================================================
if %TEST_EXIT%==0 (
    echo   DATA-DRIVEN VALIDATION COMPLETED SUCCESSFULLY
    echo   🏆 PRECIOUS evidence validation PASSED
    echo   ✅ File counts validated against test data
    echo   ✅ Preview functionality confirmed
    echo   ✅ Performance thresholds met
    echo   ✅ Test scenarios executed successfully
) else (
    echo   DATA-DRIVEN VALIDATION COMPLETED WITH ISSUES
    echo   ⚠️ Some validation tests failed
    echo   ⚠️ Check the detailed results above
    echo   ⚠️ Review test data file for expected values
)
echo ============================================================
echo.

REM Show test results location
if exist "test-results" (
    echo 📊 Test Results:
    echo   - precious-data-driven-preview-test.png
    echo   - precious-data-driven-final-report.png
    echo   - Detailed validation screenshots
    echo.
)

if exist "playwright-report" (
    echo 📋 HTML Report: playwright-report\index.html
    echo Opening data-driven validation report...
    start "" "playwright-report\index.html"
)

echo 📄 Test Data File: %TEST_DATA_FILE%
echo 🎯 Data-driven validation uses JSON file for expected values
echo 📊 Modify the JSON file to update test expectations
echo.
echo Press any key to exit...
pause >nul
exit /b %TEST_EXIT%