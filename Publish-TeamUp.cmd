@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\wrangler\bin\wrangler.js (
  call npm.cmd ci --no-fund --no-audit
  if errorlevel 1 goto done
)
if not exist .dev.vars (
  echo Set up the Telegram bot first with npm run setup.
  goto done
)
call npm.cmd run deploy
:done
pause
