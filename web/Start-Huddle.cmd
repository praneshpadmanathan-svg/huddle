@echo off
chcp 65001 >nul
title Huddle
set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles%\Git\cmd;%LocalAppData%\Programs\Git\cmd"
set "APP=%USERPROFILE%\.huddle\app"
set "PKG=%APP%\node_modules\huddle-ai"
if not defined HUDDLE_SOURCE set "HUDDLE_SOURCE=github:praneshpadmanathan-svg/huddle"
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
where node >nul 2>nul || (
  echo.
  echo   Node.js isn't ready. Get it from https://nodejs.org then open this file again.
  pause
  exit /b 1
)
where git >nul 2>nul || (
  echo.
  echo   Git isn't ready. Get it from https://git-scm.com then open this file again.
  pause
  exit /b 1
)
rem The icon file came with the version that updates itself, so older copies are replaced once.
if not exist "%PKG%\public\huddle.ico" (
  echo   Getting Huddle. This happens once and takes about a minute...
  if not exist "%APP%" mkdir "%APP%"
  call npm install --prefix "%APP%" --no-audit --no-fund --loglevel=error "%HUDDLE_SOURCE%"
)
if not exist "%PKG%\bin\huddle.js" (
  echo.
  echo   Huddle couldn't be downloaded. Check your internet, then open this file again.
  pause
  exit /b 1
)
rem One line on purpose: this file may be replaced by a newer one while Huddle runs.
(node "%PKG%\bin\huddle.js" --folder "%USERPROFILE%\Huddle" || pause) & exit
