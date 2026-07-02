#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="/Users/qin/Documents/GoogleCloudAPI"
PLIST="/Users/qin/Library/LaunchAgents/com.qin.gcloud-openai-proxy.plist"
LOG_DIR="/Users/qin/.openclaw/logs"
NODE_BIN="/opt/homebrew/bin/node"

mkdir -p "$LOG_DIR"

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.qin.gcloud-openai-proxy</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$PROJECT_DIR/proxy.mjs</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$PROJECT_DIR</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/gcloud-openai-proxy.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/gcloud-openai-proxy.err.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/com.qin.gcloud-openai-proxy"
echo "Installed and started com.qin.gcloud-openai-proxy"
