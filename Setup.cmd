@echo off
rem Double-click me first: checks what is needed, makes the shortcut, starts the dashboard.
setlocal DisableDelayedExpansion
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%~dp0scripts\setup.ps1" goto unpack
if not exist "%~dp0scripts\common.ps1" goto unpack
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1" %*
exit /b %errorlevel%

:unpack
rem Opened inside the ZIP: Windows unpacks only this one file. The text is "unpack" from scripts\setup-texts.json.
"%PS%" -NoProfile -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding=[Text.Encoding]::UTF8; foreach($s in 'Unpack the ZIP first: right-click it, choose Extract All, then open Setup.cmd in the new folder.','\u0421\u043f\u043e\u0447\u0430\u0442\u043a\u0443 \u0440\u043e\u0437\u043f\u0430\u043a\u0443\u0439 ZIP: \u043a\u043b\u0430\u0446\u043d\u0438 \u043d\u0430 \u043d\u044c\u043e\u043c\u0443 \u043f\u0440\u0430\u0432\u043e\u044e \u043a\u043d\u043e\u043f\u043a\u043e\u044e, \u0432\u0438\u0431\u0435\u0440\u0438 \u00ab\u0412\u0438\u0434\u043e\u0431\u0443\u0442\u0438 \u0432\u0441\u0435\u00bb, \u043f\u043e\u0442\u0456\u043c \u0432\u0456\u0434\u043a\u0440\u0438\u0439 Setup.cmd \u0443 \u043d\u043e\u0432\u0456\u0439 \u0442\u0435\u0446\u0456.'){''; [regex]::Unescape($s)}"
pause
exit /b 1
