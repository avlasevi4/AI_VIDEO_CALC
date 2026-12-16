@echo off
"%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" "%~dp0scripts\dreamina-update.mjs"
if errorlevel 1 pause
