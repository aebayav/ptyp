@echo off
title PTYP AI Konsolu - SSH Tuneli
echo ============================================
echo  PTYP AI Test Konsolu
echo  Tarayicida ac:  http://localhost:8787/chat
echo  (Bu pencereyi kapatirsan baglanti kopar)
echo ============================================
if "%PTYP_SSH_TARGET%"=="" (
  echo PTYP_SSH_TARGET ortam degiskenini ayarlayin, orn: set PTYP_SSH_TARGET=user@host
  pause
  exit /b 1
)
if "%PTYP_SSH_PORT%"=="" set PTYP_SSH_PORT=22
ssh -p %PTYP_SSH_PORT% -o ServerAliveInterval=30 -N -L 8787:127.0.0.1:8787 %PTYP_SSH_TARGET%
pause
