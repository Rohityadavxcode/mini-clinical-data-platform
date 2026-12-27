#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "=== CLINIQ DATA One-Command Launcher ==="

# 1. Ensure .env exists with a strong random secret (never hardcoded).
if [ ! -f .env ]; then
  echo "[1/4] Creating .env with fresh PSEUDONYM_HMAC_SECRET..."
  cp .env.example .env
  SECRET="$("$ROOT/.venv/bin/python" -c 'import secrets; print(secrets.token_hex(32))')"
  sed -i "s|replace-with-a-random-64-char-hex-secret|$SECRET|" .env
  chmod 600 .env
fi

# 2. Auto-run pipeline once if Gold DuckDB is missing and default dataset exists.
DEFAULT_DATA="$ROOT/data/coherent-clinical-data-csv"
if [ ! -f "$ROOT/artifacts/clinical_platform.duckdb" ] && [ -d "$DEFAULT_DATA" ]; then
  echo "[2/4] Gold database not found — running ETL pipeline automatically..."
  .venv/bin/clinical-pipeline --input-dir "$DEFAULT_DATA"
else
  echo "[2/4] Gold database ready (skipping auto-ETL)."
fi

# 3. Start FastAPI backend.
echo "[3/4] Starting FastAPI backend on http://127.0.0.1:8000 ..."
.venv/bin/uvicorn clinical_platform.api.app:app --host 127.0.0.1 --port 8000 &
API_PID=$!

# 4. Start CLINIQ DATA Vite frontend.
echo "[4/4] Starting CLINIQ DATA frontend on http://127.0.0.1:5173 ..."
(cd "$ROOT/frontend" && npm run dev -- --host 127.0.0.1 --port 5173 --strictPort) &
FE_PID=$!

cleanup() {
  echo ""
  echo "Shutting down CLINIQ DATA..."
  kill "$API_PID" "$FE_PID" 2>/dev/null || true
  wait "$API_PID" "$FE_PID" 2>/dev/null || true
}
trap cleanup INT TERM

echo ""
echo "Ready!"
echo "  Frontend : http://127.0.0.1:5173/"
echo "  API Docs : http://127.0.0.1:8000/docs"
echo "Press Ctrl+C to stop both services."
wait
