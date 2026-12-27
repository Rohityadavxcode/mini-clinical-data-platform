#!/usr/bin/env bash
set -euo pipefail

API="http://127.0.0.1:8000"
FE="http://127.0.0.1:5173"

echo "Checking FastAPI health..."
curl -sf "$API/api/health" && echo ""

echo "Checking Docs RAG status..."
curl -sf "$API/api/assistant/status" && echo ""

echo "Checking primary cohort query..."
curl -sf "$API/api/research/metformin-hba1c" | python3 -c "import sys,json; d=json.load(sys.stdin); print('metformin-hba1c:', d['display_count'], '| suppressed:', d['suppressed'])"

echo "Checking Vite frontend..."
curl -sf -o /dev/null -w "Frontend HTTP=%{http_code}\n" "$FE/"

echo "All checks passed."
