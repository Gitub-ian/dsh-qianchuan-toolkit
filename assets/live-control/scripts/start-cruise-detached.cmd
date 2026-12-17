@echo off
chcp 65001 >nul
rem Start daily-supervisor detached from the calling shell (keeps running after the window closes).
rem QC_HOME defaults to <workspace>\qc-live\prod; override by setting QC_HOME before calling.
setlocal
set "HERE=%~dp0"
if not defined QC_HOME set "QC_HOME=%HERE%..\..\..\..\..\qc-live\prod"
if not exist "%QC_HOME%" mkdir "%QC_HOME%" >nul 2>nul
start "" /b node "%HERE%daily-supervisor.mjs" >> "%QC_HOME%\supervisor.out.log" 2>&1
exit /b 0
