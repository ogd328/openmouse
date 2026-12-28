@echo off
rem Starts the local OpenMouse build and opens it in Chrome. Close the minimized window to stop it.
cd /d "%~dp0"
start "OpenMouse server" /min node node_modules\vite\bin\vite.js preview --port 5178 --strictPort
timeout /t 2 /nobreak >nul
start "" chrome --app=http://localhost:5178/
