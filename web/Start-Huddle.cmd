@echo off
chcp 65001 >nul
title Huddle
set "HUD=%USERPROFILE%\.huddle"
if defined HUDDLE_PROBLEM goto problem
set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles%\Git\cmd;%LocalAppData%\Programs\Git\cmd"
set "APP=%HUD%\app"
set "NEW=%HUD%\new"
set "PKG=%APP%\node_modules\huddle-ai"
set "HUDDLE_WHY="
if not defined HUDDLE_SOURCE set "HUDDLE_SOURCE=github:praneshpadmanathan-svg/huddle"
if not exist "%HUD%" mkdir "%HUD%"
del /q "%HUD%\problem.txt" "%HUD%\download.txt" 2>nul
echo.
echo   Starting Huddle. It opens in your browser.
echo   Keep this window open while you use it. You can minimize it.
echo.
where node >nul 2>nul || (
  echo   Huddle needs Node.js. Installing it now...
  winget install --id OpenJS.NodeJS.LTS -e --source winget
)
where git >nul 2>nul || (
  echo   Huddle needs Git. Installing it now...
  winget install --id Git.Git -e --source winget
)
set "HUDDLE_WHY=Node.js isn't ready. Get it from https://nodejs.org then open Huddle again."
where node >nul 2>nul || goto tell
set "HUDDLE_WHY=Your Node.js is too old. Get the newest one from https://nodejs.org then open Huddle again."
node -e "process.exit(parseInt(process.versions.node) >= 20 ? 0 : 1)" || goto tell
set "HUDDLE_WHY=Git isn't ready. Get it from https://git-scm.com then open Huddle again."
where git >nul 2>nul || goto tell
rem Only a whole copy of Huddle has the ok file. It downloads to a folder of its own first, so a download that stops halfway breaks nothing.
if exist "%APP%\ok" if exist "%PKG%\bin\huddle.js" goto run
echo   Getting Huddle. This happens once and takes about a minute...
if exist "%NEW%" rmdir /s /q "%NEW%"
mkdir "%NEW%"
set "HUDDLE_WHY=Huddle couldn't be downloaded. Check your internet, then open Huddle again."
call npm install --prefix "%NEW%" --no-audit --no-fund --loglevel=error "%HUDDLE_SOURCE%" 2>"%HUD%\download.txt" || goto tell
if not exist "%NEW%\node_modules\huddle-ai\bin\huddle.js" goto tell
set "HUDDLE_WHY=Huddle was downloaded but couldn't be put in place."
node "%NEW%\node_modules\huddle-ai\bin\huddle.js" settle || goto tell
del /q "%HUD%\download.txt" 2>nul
:run
set "HUDDLE_WHY=Huddle stopped because of a problem. Open it again."
rem One line on purpose: this file may be replaced by a newer one while Huddle runs.
(node "%PKG%\bin\huddle.js" --folder "%USERPROFILE%\Huddle" || (set "HUDDLE_PROBLEM=1" & start "Huddle needs you" cmd.exe /d /s /c ^""%~f0"^")) & exit

rem A window started from the icon is minimized, so a problem gets a window of its own that stays open.
:tell
set "HUDDLE_PROBLEM=1"
start "Huddle needs you" cmd.exe /d /s /c ^""%~f0"^"
exit

:problem
title Huddle needs you
echo.
echo   %HUDDLE_WHY%
echo.
if exist "%HUD%\problem.txt" type "%HUD%\problem.txt"
if exist "%HUD%\download.txt" type "%HUD%\download.txt"
echo.
echo   More details are in %HUD%\huddle.log
echo.
pause
exit
