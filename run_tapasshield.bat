@echo off
title TapasShield prototype (NSA 6.0)
echo ======================================================================
echo   TapasShield (NSA 6.0) - Boiler monitoring prototype
echo   Signed boiler records to support inspection
echo ======================================================================
echo.
echo [1/2] Launching TapasShield Backend & Static Web Cockpit on port 8000...
start "" http://localhost:8000
echo [2/2] Starting Uvicorn Server with boiler simulator...
echo Server running at: http://localhost:8000
echo Press Ctrl+C in this window to stop the server.
echo.
conda run -n tapasshield-nsa6 uvicorn backend.main:app --host 0.0.0.0 --port 8000
pause

