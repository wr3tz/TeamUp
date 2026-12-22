@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\wrangler\bin\wrangler.js (
  call npm.cmd ci --no-fund --no-audit
  if errorlevel 1 goto done
)
if not exist .dev.vars (
  call npm.cmd run setup
  if errorlevel 1 goto done
)
if exist .dev.vars call npm.cmd run bot
:done
pause
