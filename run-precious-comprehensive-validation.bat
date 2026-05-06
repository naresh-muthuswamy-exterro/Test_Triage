@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo ============================================================
echo   PRECIOUS Evidence Comprehensive Validation Suite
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
echo [INFO] Starting PRECIOUS comprehensive validation suite...
echo [INFO] This comprehensive test will validate:
echo   ✓ Evidence file verification and system readiness
echo   ✓ Triage status and results accessibility  
echo   ✓ Folder structure and navigation
echo   ✓ Category filtering and search functionality
echo   ✓ Export and reporting features
echo   ✓ Performance and data integrity
echo   ✓ Comprehensive validation report generation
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

REM Run the comprehensive validation suite
echo [INFO] Running PRECIOUS comprehensive validation suite...
echo.
call npx playwright test "tests/e2e/PRECIOUS.EO1 Validation/precious-comprehensive-validation.spec.ts" --headed --reporter=line

set TEST_EXIT=%errorlevel%

echo.
echo ============================================================
if %TEST_EXIT%==0 (
    echo   COMPREHENSIVE VALIDATION COMPLETED SUCCESSFULLY
    echo   🏆 PRECIOUS evidence validation suite PASSED
    echo   ✅ All critical functionality validated
    echo   ✅ Evidence processing workflow confirmed
    echo   ✅ Data integrity and performance verified
) else (
    echo   COMPREHENSIVE VALIDATION COMPLETED WITH ISSUES
    echo   ⚠️ Some validation tests failed
    echo   ⚠️ Check the detailed report above
    echo   ⚠️ Review screenshots for visual confirmation
)
echo ============================================================
echo.

REM Show test results location
if exist "test-results" (
    echo 📊 Validation Results:
    echo   - precious-comprehensive-validation.png
    echo   - precious-validation-final-report.png
    echo   - Detailed screenshots and traces available
    echo.
)

if exist "playwright-report" (
    echo 📋 HTML Report: playwright-report\index.html
    echo Opening comprehensive validation report...
    start "" "playwright-report\index.html"
)

echo.
echo 🎯 Comprehensive validation completed.
echo 📊 Check the validation score and detailed results above.
echo 📸 Screenshots saved for visual verification.
echo.
echo Press any key to exit...
pause >nul
exit /b %TEST_EXIT%