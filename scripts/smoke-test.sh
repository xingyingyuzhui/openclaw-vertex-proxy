#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:18792}"

curl -fsS "$BASE_URL/healthz" >/dev/null
curl -fsS "$BASE_URL/v1/models" >/dev/null

curl -fsS -X POST "$BASE_URL/v1/chat/completions" \
  -H "Content-Type: application/json" \
  --data '{"model":"gemini-3.1-flash-lite-preview","messages":[{"role":"user","content":"Reply with only OK."}],"max_tokens":16}' >/dev/null

echo "smoke test ok"
