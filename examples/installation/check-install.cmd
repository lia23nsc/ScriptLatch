@echo off
setlocal DisableDelayedExpansion
set "result=%~dp0ScriptLatch-test-result.txt"
if defined SCRIPTLATCH_ROOT set "result=%SCRIPTLATCH_ROOT%\ScriptLatch-test-result.txt"
>>"%result%" echo ScriptLatch OK - %DATE% %TIME% || exit /b 1
echo ScriptLatch test completed.
exit /b 0
