@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\wrangler\bin\wrangler.js (
  call npm.cmd ci --no-fund --no-audit
  if errorlevel 1 goto done
)
echo Cloudflare sign-in only. This does not deploy TeamUp.
call node node_modules\wrangler\bin\wrangler.js login --use-keyring
if errorlevel 1 goto done
call node node_modules\wrangler\bin\wrangler.js whoami
:done
pause
