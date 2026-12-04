@echo off
setlocal
cd /d "%~dp0"
title Foodle - Redesigned Prototype
set "PORT=4182"
set "FOODLE_DATA=%CD%\data-guided"
set "FOODLE_GUIDED=1"
set "DATABASE_URL="
set "SUPABASE_URL="
set "SUPABASE_PUBLISHABLE_KEY="
set "DEBUG_SQL="
set "FOODLE_ORIGIN=http://127.0.0.1:4182"
if defined FOODLE_PRESENTATION_HOST set "FOODLE_ORIGIN=http://%FOODLE_PRESENTATION_HOST%:4182"
where node >nul 2>&1 || goto fail
powershell.exe -NoProfile -Command "try{$h=Invoke-RestMethod ($env:FOODLE_ORIGIN+'/health') -TimeoutSec 2;if($h.edition -eq 'foodle-redesign'){exit 0};exit 2}catch{exit 1}"
if errorlevel 2 goto fail
if not errorlevel 1 (
  start "" "%FOODLE_ORIGIN%/"
  exit /b 0
)
if not exist node_modules\express\package.json (
  call npm ci --no-audit --no-fund || goto fail
)
rem Build the React bundle once, or whenever src is newer than the last build.
if not exist public\app.js (
  echo Building the React bundle...
  call npm run build || goto fail
)
rem The PDF import needs its reader copied out of node_modules once.
if not exist public\ocr\vendor\eng.traineddata.gz (
  echo Preparing the PDF import files, one time only...
  node db\setup-ocr.mjs || echo PDF import will still read text PDFs but not scans.
)
if not exist "%FOODLE_DATA%\PG_VERSION" (
  node db\seed.mjs || goto fail
)
start "" powershell.exe -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 60;$i++){try{if((Invoke-RestMethod ($env:FOODLE_ORIGIN+'/health') -TimeoutSec 1).edition -eq 'foodle-redesign'){Start-Process ($env:FOODLE_ORIGIN+'/');break}}catch{};Start-Sleep -Milliseconds 400}"
echo Customer: %FOODLE_ORIGIN%/order
echo Staff:    %FOODLE_ORIGIN%/staff
echo Admin:    %FOODLE_ORIGIN%/admin
echo Keep this window open while using Foodle.
node server.js
if not errorlevel 1 exit /b 0
:fail
echo Foodle could not start. Check that Node.js is installed and port 4182 is available.
pause
exit /b 1
