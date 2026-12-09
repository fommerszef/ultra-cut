@echo off
setlocal EnableExtensions EnableDelayedExpansion

rem UltraCut — one-shot setup for Windows (you + friends with the repo).
rem Checks Node, installs deps, enables CEP PlayerDebugMode, builds + symlinks.

cd /d "%~dp0"
title UltraCut setup

echo.
echo ========================================
echo   UltraCut setup
echo ========================================
echo.

rem ---- Node.js -------------------------------------------------------------
where node >nul 2>&1
if errorlevel 1 (
  echo [X] Node.js not found.
  echo     Install LTS from https://nodejs.org/ then run this script again.
  echo.
  pause
  exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
for /f "tokens=*" %%v in ('npm -v') do set NPM_VER=%%v
echo [OK] Node %NODE_VER%  /  npm %NPM_VER%

rem ---- PlayerDebugMode (unsigned CEP panels) -------------------------------
echo.
echo [*] Enabling Adobe CEP PlayerDebugMode ^(CSXS 9-11^)...
reg add "HKCU\Software\Adobe\CSXS.9"  /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.10" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
reg add "HKCU\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
echo [OK] PlayerDebugMode set ^(restart Premiere if it was open^)

rem ---- Dependencies --------------------------------------------------------
echo.
if not exist "node_modules\" (
  echo [*] npm install ^(first run — may take a minute^)...
  call npm install
  if errorlevel 1 (
    echo [X] npm install failed.
    pause
    exit /b 1
  )
) else (
  echo [OK] node_modules already present
  echo [*] npm install ^(refresh^)...
  call npm install
  if errorlevel 1 (
    echo [X] npm install failed.
    pause
    exit /b 1
  )
)

rem ---- ffmpeg sidecar ^(optional but needed for video sources^) ------------
echo.
if exist "src\ffmpeg\win\ffmpeg.exe" (
  echo [OK] ffmpeg found: src\ffmpeg\win\ffmpeg.exe
) else (
  echo [!] ffmpeg NOT found at src\ffmpeg\win\ffmpeg.exe
  echo     Video clips will be skipped until you drop a Windows ffmpeg.exe there.
  echo     Get one from https://www.gyan.dev/ffmpeg/builds/ ^(essentials OK^).
  echo     Audio-only sources ^(WAV/MP3/...^) still work without it.
)

rem ---- Build + CEP symlink -------------------------------------------------
echo.
echo [*] Building UltraCut and linking into CEP extensions...
call npm run build
if errorlevel 1 (
  echo [X] Build failed — see errors above.
  pause
  exit /b 1
)

set "EXT_DIR=%APPDATA%\Adobe\CEP\extensions\com.ultracut.panel"
echo.
if exist "%EXT_DIR%" (
  echo [OK] Extension linked at:
  echo     %EXT_DIR%
) else (
  echo [!] Symlink not found at expected path:
  echo     %EXT_DIR%
  echo     Try: npm run symlink
)

echo.
echo ========================================
echo   Done
echo ========================================
echo.
echo Next:
echo   1. Fully quit Premiere Pro ^(if open^) and reopen it
echo   2. Window -^> Extensions -^> UltraCut
echo.
echo Later code changes: run setup.bat again, or just: npm run build
echo Dev hot-reload: npm run dev
echo.
pause
endlocal
