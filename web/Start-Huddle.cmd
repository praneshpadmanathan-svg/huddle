@echo off
chcp 65001 >nul
title Huddle
set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles%\Git\cmd;%LocalAppData%\Programs\Git\cmd"
set "APP=%USERPROFILE%\.huddle\app\node_modules\huddle-ai\bin\huddle.js"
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
if exist "%APP%" (
  node "%APP%" --folder "%USERPROFILE%\Huddle"
) else (
  echo   Getting Huddle. The first time takes a minute...
  call npx --yes github:praneshpadmanathan-svg/huddle --folder "%USERPROFILE%\Huddle"
)
if errorlevel 1 pause
exit
