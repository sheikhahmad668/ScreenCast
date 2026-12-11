@echo off
title Start ScreenCast in the background
cd /d "%~dp0"
rem Runs the server with no console window, so it cannot be closed by accident.
rem Output goes to .screencast-local\logs\launcher.log. Stop it with "Stop ScreenCast.bat".
if not exist ".screencast-local\logs" mkdir ".screencast-local\logs"
powershell -NoProfile -Command "Start-Process node -ArgumentList 'tools\launcher\start.mjs' -WorkingDirectory '%~dp0.' -WindowStyle Hidden -RedirectStandardOutput '.screencast-local\logs\launcher.log' -RedirectStandardError '.screencast-local\logs\launcher.err.log'"
echo Starting ScreenCast in the background. The website opens at http://localhost:8080 in about a minute.
echo To stop it, double-click "Stop ScreenCast.bat".
timeout /t 8 >nul
