@echo off
title Photocopy 115 - Print Agent
cd /d "%~dp0"

:loop
node agent.mjs
set EXIT_CODE=%ERRORLEVEL%

if "%EXIT_CODE%"=="0" goto end
if "%EXIT_CODE%"=="2" (
  echo.
  echo [LOI CAU HINH/XAC THUC] Hay kiem tra lai file .env hoac khoa ket noi tren web.
  pause
  goto end
)

echo.
echo [CANH BAO] Print Agent vua dung dot ngot (ma loi %EXIT_CODE%). Tu khoi dong lai sau 5 giay...
timeout /t 5 /nobreak >nul
goto loop

:end
