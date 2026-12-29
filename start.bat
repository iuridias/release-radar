@echo off
setlocal
cd /d "%~dp0"
title Release Radar

if not exist ".venv\Scripts\python.exe" (
    echo [Release Radar] Creating the Python virtual environment...
    py -3 -m venv .venv 2>nul || python -m venv .venv
    if errorlevel 1 (
        echo Could not create the virtual environment. Check that Python 3.11+ is installed.
        pause
        exit /b 1
    )
)

echo [Release Radar] Checking dependencies...
".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt
if errorlevel 1 (
    echo Could not install the dependencies.
    pause
    exit /b 1
)

if not exist ".env" copy ".env.example" ".env" >nul

if "%PORT%"=="" set PORT=8000
echo [Release Radar] Running at http://127.0.0.1:%PORT%  (close this window to stop)
".venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port %PORT%
pause
