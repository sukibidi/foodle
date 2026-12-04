@echo off
setlocal
cd /d "%~dp0"
title Foodle - Private Network Presentation
 echo Use a trusted private Wi-Fi network or your own hotspot. Demo data only.
 echo Close any running Foodle window first.
powershell.exe -NoProfile -Command "$local=@(Get-NetIPAddress -AddressFamily IPv4 | Where-Object {$_.AddressState -eq 'Preferred' -and $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)'}); if(!$local.Count){Write-Host 'No private IPv4 address found. Connect to Wi-Fi first.';exit 1}; $local | Format-Table InterfaceAlias,IPAddress; $selected=Read-Host 'Enter the IPv4 address for the network shared by all devices'; if($selected -notin $local.IPAddress){Write-Host 'Choose an address from the list.';exit 1}; $env:FOODLE_PRESENTATION_HOST=$selected; & '.\Start Foodle.bat'; exit $LASTEXITCODE"
if errorlevel 1 pause
