@echo off
cd /d "%~dp0\.."
where pythonw >nul 2>&1
if %errorlevel%==0 (
  start "" pythonw "%~dp0laf_floating_copilot.py"
) else (
  python "%~dp0laf_floating_copilot.py"
)
