@echo off
REM ScreenCast Global Pro - double-click to start the whole website on this computer.
REM Needs Node.js 22 or newer (https://nodejs.org). First run needs internet and takes a few minutes.
title ScreenCast Global Pro
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed. ScreenCast needs Node.js 22 or newer.
  echo.
  where winget >nul 2>nul
  if not errorlevel 1 (
    choice /M " Install Node.js LTS now with winget"
    if not errorlevel 2 (
      winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
      echo.
      echo  Node.js installed. Close this window and double-click "Start ScreenCast" again.
      pause
      exit /b 0
    )
  )
  echo  Download the LTS installer from https://nodejs.org , install it, then double-click this file again.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)

node "tools\launcher\start.mjs" %*
echo.
pause
