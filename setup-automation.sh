#!/bin/bash
# setup-automation.sh — Install the Hireloom autonomous radar on macOS (launchd).
#
# Creates two LaunchAgents in ~/Library/LaunchAgents:
#   • com.hireloom.autocycle  — daily 08:00: scan → Gemini eval → Telegram digest
#   • com.hireloom.listener   — always-on : processes your ✅/❌ taps
#
# Usage:
#   bash setup-automation.sh install     # write + load both agents
#   bash setup-automation.sh uninstall   # unload + remove both agents
#   bash setup-automation.sh status      # show whether they're loaded
#
# Re-run `install` any time to update the plists (e.g. after moving the repo).

set -euo pipefail

REPO="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node || echo /opt/homebrew/bin/node)"
LA="$HOME/Library/LaunchAgents"
HOUR=8        # daily run hour (24h, local time)
MIN=0

AUTOCYCLE="com.hireloom.autocycle"
LISTENER="com.hireloom.listener"

write_plists () {
  mkdir -p "$LA" "$REPO/data"

  cat > "$LA/$AUTOCYCLE.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$AUTOCYCLE</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$REPO/auto-cycle.mjs</string>
  </array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/opt/homebrew/opt/node@22/bin:/usr/bin:/bin</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>$HOUR</integer><key>Minute</key><integer>$MIN</integer></dict>
  <key>StandardOutPath</key><string>$REPO/data/launchd-autocycle.log</string>
  <key>StandardErrorPath</key><string>$REPO/data/launchd-autocycle.log</string>
</dict>
</plist>
PLIST

  cat > "$LA/$LISTENER.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LISTENER</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$REPO/telegram-listener.mjs</string>
  </array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/opt/homebrew/opt/node@22/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$REPO/data/launchd-listener.log</string>
  <key>StandardErrorPath</key><string>$REPO/data/launchd-listener.log</string>
</dict>
</plist>
PLIST
}

# Modern launchctl (bootstrap/bootout) — required on macOS 13+ / Darwin 25+,
# where the legacy `launchctl load/unload` no longer reliably starts KeepAlive agents.
GUI="gui/$(id -u)"
load_agents ()   { launchctl bootout "$GUI/$AUTOCYCLE" 2>/dev/null || true
                   launchctl bootout "$GUI/$LISTENER" 2>/dev/null || true
                   launchctl bootstrap "$GUI" "$LA/$AUTOCYCLE.plist"
                   launchctl bootstrap "$GUI" "$LA/$LISTENER.plist"
                   launchctl kickstart "$GUI/$LISTENER" 2>/dev/null || true; }

unload_agents () { launchctl bootout "$GUI/$AUTOCYCLE" 2>/dev/null || true
                   launchctl bootout "$GUI/$LISTENER" 2>/dev/null || true; }

case "${1:-install}" in
  install)
    echo "📦 Repo:  $REPO"
    echo "📦 Node:  $NODE"
    write_plists
    load_agents
    echo "✅ Installé + chargé :"
    echo "   • $AUTOCYCLE  → tous les jours à ${HOUR}h0${MIN}"
    echo "   • $LISTENER   → toujours actif (écoute Telegram)"
    echo "ℹ️  Logs : data/launchd-autocycle.log · data/launchd-listener.log"
    ;;
  uninstall)
    unload_agents
    rm -f "$LA/$AUTOCYCLE.plist" "$LA/$LISTENER.plist"
    echo "🗑️  Agents déchargés + supprimés."
    ;;
  status)
    echo "— launchctl list —"
    launchctl list | grep -E "hireloom" || echo "(aucun agent Hireloom chargé)"
    ;;
  *)
    echo "Usage: bash setup-automation.sh [install|uninstall|status]"; exit 1;;
esac
