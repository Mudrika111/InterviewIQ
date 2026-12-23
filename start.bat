@echo off
REM One-click start for InterviewIQ on Windows.
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
    echo Setting up for the first time...
    python -m venv .venv || goto :error
    .venv\Scripts\python -m pip install -r requirements.txt || goto :error
)
if not exist .env copy .env.example .env >nul
echo.
echo InterviewIQ is running at http://localhost:8000
echo Press Ctrl+C in this window to stop it.
start "" http://localhost:8000
.venv\Scripts\python -m uvicorn backend.main:app --port 8000
goto :eof

:error
echo.
echo Setup failed. See the Troubleshooting section in README.md.
pause
