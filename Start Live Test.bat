@echo off
title ScreenCast live test
cd /d "%~dp0"
echo.
echo  ScreenCast live test
echo  --------------------
echo  Type a video link and a number of screens (1 to 4). The screens open on this
echo  computer, play the video once, and close by themselves when it ends. It runs once.
echo  For large numbers of screens use the simulated load test (no video):
echo  tests\load\device-simulator.mjs
echo  (The ScreenCast server must be running: "Start ScreenCast.bat".)
echo.
node tools\live-test\live-test.mjs %*
echo.
pause
