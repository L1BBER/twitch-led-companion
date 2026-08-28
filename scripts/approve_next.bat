@echo off
curl -s -X POST http://127.0.0.1:3199/api/approveNextPending ^
  -H "Content-Type: application/json" ^
  -d "{\"actor\":\"deck\"}" >nul 2>&1
