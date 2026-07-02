#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:18792}"
PLIST="/Users/qin/Library/LaunchAgents/com.qin.gcloud-openai-proxy.plist"

echo "== LaunchAgent =="
launchctl list | grep com.qin.gcloud-openai-proxy || true
test -f "$PLIST" && plutil -lint "$PLIST"

echo "== Port =="
lsof -nP -iTCP:18792 -sTCP:LISTEN || true

echo "== Health =="
curl -fsS "$BASE_URL/healthz" >/dev/null
echo "healthz ok"

echo "== Models =="
curl -fsS "$BASE_URL/v1/models" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{const j=JSON.parse(s); console.log(j.data.map(m=>`${m.id}:${m.metadata?.type}`).join("\n"));})'
