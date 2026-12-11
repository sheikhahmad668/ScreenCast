@echo off
title Stop ScreenCast
rem Stops a ScreenCast server that runs in the background (started by "Start ScreenCast (background).bat").
powershell -NoProfile -Command "$p = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*tools\launcher\start.mjs*' }; if (-not $p) { 'ScreenCast is not running.' } else { $p | ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }; 'ScreenCast stopped.' }"
pause
