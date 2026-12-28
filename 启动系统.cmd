@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0"
if errorlevel 1 goto folder_error
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_COMPILE_CACHE="
set "NODE_EXTRA_CA_CERTS="
set "NODE_USE_ENV_PROXY="
set "PYTHONHOME="
set "PYTHONPATH="
set "PATH=%CD%\env\py;%CD%\env;%SystemRoot%\System32;%SystemRoot%"
if not exist "env\node.exe" goto file_error
if not exist "env\launcher.cjs" goto file_error
set "ACTION="
if /i "%~1"=="--check" set "ACTION=--check"
"env\node.exe" "env\launcher.cjs" %ACTION%
set "DMS_RESULT=%ERRORLEVEL%"
if not "%DMS_RESULT%"=="0" echo 请查看上方提示和使用说明，保留完整目录后再试。
popd
if "%DMS_NONINTERACTIVE%"=="1" exit /b %DMS_RESULT%
if not "%DMS_RESULT%"=="0" pause
if "%DMS_RESULT%"=="0" if defined ACTION pause
exit /b %DMS_RESULT%

:file_error
echo 找不到启动文件，请将ZIP完整解压到本机可写入的目录。
popd
if not "%DMS_NONINTERACTIVE%"=="1" pause
exit /b 1

:folder_error
echo 无法进入程序目录，请在本机完整解压后再启动。
if not "%DMS_NONINTERACTIVE%"=="1" pause
exit /b 1
