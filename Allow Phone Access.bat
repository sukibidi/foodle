@echo off
rem Opens one firewall rule so a phone on the same Wi-Fi can reach Foodle.
rem Windows will ask for permission. Click Yes.
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b 0
)
netsh advfirewall firewall delete rule name="Foodle demo 4182" >nul 2>&1
netsh advfirewall firewall add rule name="Foodle demo 4182" dir=in action=allow protocol=TCP localport=4182 profile=any
echo.
echo Rule added. Test from the phone now.
pause
