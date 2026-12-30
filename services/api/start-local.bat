@echo off
title pmfetoai FastAPI Backend (Local)
cd /d "%~dp0"
if not exist ".env" (
  copy /Y ".env.example" ".env" >nul
  echo Created .env from .env.example — fill in SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_JWT_SECRET, CONNECTOR_ENCRYPTION_KEY.
)
python -m pip install -q -r requirements.txt
echo Starting pmfetoai FastAPI backend on http://localhost:8000 ...
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
pause
