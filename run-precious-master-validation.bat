@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo ============================================================
echo   PRECIOUS Evidence Master Validation Suite
echo ============================================================
echo.

REM Check if evidence file exists
set "EVIDENCE_FILE=Datasets\PRECIOUS.EO1"
if not exist "%EVIDENCE_FILE%" (
    echo [WARNING] Evidence file not found: %EVIDENCE_FILE%
    echo.
    echo The placeholder file will be used for testing the workflow.
    echo For actual forensic analysis, place a real PRECIOUS.EO1 file in:
    echo   %~dp0Datasets\PRECIOUS.EO1
    echo.
)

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
echo Available PRECIOUS Evidence Validation Tests:
echo ============================================================
echo.
echo   1  🎯 Comprehensive Validation Suite (Recommended)
echo      - Complete end-to-end validation
echo      - All functionality testing
echo      - Performance and integrity checks
echo      - Detailed scoring report
echo.
echo   2  🌐 Web UI Validation
echo      - Evidence file loading through web interface
echo      - Triage button functionality
echo      - Results display validation
echo.
echo   3  📁 Folder Filter Validation  
echo      - Folder structure analysis
echo      - Category filtering tests
echo      - File count verification
echo.
echo   4  🔄 Run All Individual Tests
echo      - Web UI + Folder Filter validations
echo      - Sequential execution
echo.
echo   5  📊 View Previous Test Results
echo      - Open HTML reports
echo      - View screenshots
echo.
echo   6  🧹 Clean Test Results
echo      - Clear previous test data
echo      - Reset for fresh testing
echo.
echo   0  ❌ Exit
echo.
set /p CHOICE="Enter your choice (0-6): "

if "%CHOICE%"=="1" goto comprehensive
if "%CHOICE%"=="2" goto webui
if "%CHOICE%"=="3" goto folder
if "%CHOICE%"=="4" goto runall
if "%CHOICE%"=="5" goto viewresults
if "%CHOICE%"=="6" goto clean
if "%CHOICE%"=="0" goto exit
echo Invalid choice. Please try again.
goto menu

:comprehensive
echo.
echo ============================================================
echo   Running Comprehensive Validation Suite
echo ============================================================
echo.
call run-precious-comprehensive-validation.bat
goto end

:webui
echo.
echo ============================================================
echo   Running Web UI Validation
echo ============================================================
echo.
call npx playwright test "tests/e2e/PRECIOUS.EO1 Validation/precious-eo1-web-validation.spec.ts" --headed --reporter=line
goto end

:folder
echo.
echo ============================================================
echo   Running Folder Filter Validation
echo ============================================================
echo.
call npx playwright test "tests/e2e/PRECIOUS.EO1 Validation/precious-folder-filter-validation.spec.ts" --headed --reporter=line
goto end

:runall
echo.
echo ============================================================
echo   Running All Individual Validation Tests
echo ============================================================
echo.
echo [1/2] Running Web UI Validation...
call npx playwright test "tests/e2e/PRECIOUS.EO1 Validation/precious-eo1-web-validation.spec.ts" --headed --reporter=line
echo.
echo [2/2] Running Folder Filter Validation...
call npx playwright test "tests/e2e/PRECIOUS.EO1 Validation/precious-folder-filter-validation.spec.ts" --headed --reporter=line
goto end

:viewresults
echo.
echo ============================================================
echo   Opening Previous Test Results
echo ============================================================
echo.
if exist "playwright-report\index.html" (
    echo Opening HTML report...
    start "" "playwright-report\index.html"
) else (
    echo No HTML report found. Run tests first.
)

if exist "test-results" (
    echo Opening test results folder...
    start "" "test-results"
) else (
    echo No test results folder found. Run tests first.
)
goto menu

:clean
echo.
echo ============================================================
echo   Cleaning Test Results
echo ============================================================
echo.
if exist "test-results" (
    echo Removing test-results folder...
    rmdir /s /q "test-results"
    echo ✓ Test results cleaned
)
if exist "playwright-report" (
    echo Removing playwright-report folder...
    rmdir /s /q "playwright-report"
    echo ✓ HTML reports cleaned
)
echo.
echo Test environment cleaned. Ready for fresh testing.
echo.
goto menu

:end
set TEST_EXIT=%errorlevel%
echo.
echo ============================================================
if %TEST_EXIT%==0 (
    echo   VALIDATION COMPLETED SUCCESSFULLY
    echo   ✅ PRECIOUS evidence validation passed
) else (
    echo   VALIDATION COMPLETED WITH ISSUES  
    echo   ⚠️ Some tests failed - check results above
)
echo ============================================================
echo.

REM Show available results
if exist "test-results" (
    echo 📊 Test Results Available:
    dir /b "test-results\*.png" 2>nul | findstr /r ".*" >nul && (
        echo   - Screenshots saved in test-results\
    )
)

if exist "playwright-report\index.html" (
    echo 📋 HTML Report: playwright-report\index.html
    set /p OPEN_REPORT="Open HTML report? (y/n): "
    if /i "!OPEN_REPORT!"=="y" start "" "playwright-report\index.html"
)

echo.
echo Press any key to return to menu...
pause >nul
goto menu

:exit
echo.
echo Goodbye!
exit /b 0

:menu
echo.
goto comprehensive