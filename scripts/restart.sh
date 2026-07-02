#!/usr/bin/env bash
set -euo pipefail

PLIST="/Users/qin/Library/LaunchAgents/com.qin.gcloud-openai-proxy.plist"
launchctl kickstart -k "gui/$(id -u)/com.qin.gcloud-openai-proxy" 2>/dev/null || {
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  launchctl kickstart -k "gui/$(id -u)/com.qin.gcloud-openai-proxy"
}
echo "Restarted com.qin.gcloud-openai-proxy"
