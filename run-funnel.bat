@echo off
setlocal EnableExtensions
rem Double-click this file to build the Funnel Tracking page. No editor needed.
rem Put the HubSpot exports in the "input" folder; the finished pages are written to the "output" folder.
cd /d "%~dp0"

rem 1) Which script? main.py if it is here, otherwise lcs-graph.py.
set "SCRIPT="
if exist "main.py" set "SCRIPT=main.py"
if not defined SCRIPT if exist "lcs-graph.py" set "SCRIPT=lcs-graph.py"
if not defined SCRIPT goto noscript

rem 2) Which Python? Each candidate is really run (python --version) before it is used.
set "PYEXE="
set "PYARG="
for /d %%D in ("%LocalAppData%\Python\pythoncore-*") do call :try "%%D\python.exe" ""
for /d %%D in ("%LocalAppData%\Programs\Python\Python3*") do call :try "%%D\python.exe" ""
call :try "py" "-3"
call :try "python" ""
call :try "python3" ""
if not defined PYEXE goto nopython

echo Running %SCRIPT% with "%PYEXE%" %PYARG%
"%PYEXE%" %PYARG% "%SCRIPT%" %*
if errorlevel 1 goto failed
exit /b 0

:try
rem %1 = program, %2 = argument. Keeps the first one that runs.
if defined PYEXE goto :eof
"%~1" %~2 --version >nul 2>nul
if errorlevel 1 goto :eof
set "PYEXE=%~1"
set "PYARG=%~2"
goto :eof

:noscript
echo Could not find main.py or lcs-graph.py in %CD%
goto failed
:nopython
echo Could not find a working Python. Install it from python.org, then run this file again.
:failed
echo.
echo The run stopped with an error. Read the messages above.
pause
exit /b 1
