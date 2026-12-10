#!/bin/bash
# setup-automation-linux.sh — Install the Hireloom radar on a Linux VPS (Vultr).
# Linux equivalent of setup-automation.sh (which is macOS/launchd only).
#
# Runs ON the server, from the repo directory. Sets up:
#   • cron job        — daily 08:00: node auto-cycle.mjs (scan → Gemini → Telegram)
#   • systemd service — always-on telegram-listener (auto-restart)
#
# Prereqs on the VPS: Node 20+ and a populated .env (GEMINI_API_KEY,
# TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID) + your PII files (cv.md, config/, modes/,
# portals.yml). See DEPLOY-VULTR notes at the bottom.
#
# Usage (on the server):
#   bash setup-automation-linux.sh install
#   bash setup-automation-linux.sh uninstall
#   bash setup-automation-linux.sh status

set -euo pipefail
REPO="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node || echo /usr/bin/node)"
HOUR=8
SERVICE="hireloom-listener"
USER_NAME="$(whoami)"

install_cron () {
  # daily auto-cycle at HOUR:00, logging to data/cron-autocycle.log
  local line="0 $HOUR * * * cd $REPO && $NODE auto-cycle.mjs >> $REPO/data/cron-autocycle.log 2>&1"
  ( crontab -l 2>/dev/null | grep -v "auto-cycle.mjs" ; echo "$line" ) | crontab -
  echo "✅ cron installé : auto-cycle tous les jours à ${HOUR}h00"
}

install_service () {
  if ! command -v systemctl >/dev/null 2>&1; then
    echo "⚠️ systemd absent — démarre le listener à la main : nohup $NODE telegram-listener.mjs &"
    return
  fi
  local unit="/etc/systemd/system/${SERVICE}.service"
  sudo tee "$unit" >/dev/null <<UNIT
[Unit]
Description=Hireloom Telegram listener (approval bot)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER_NAME
WorkingDirectory=$REPO
ExecStart=$NODE $REPO/telegram-listener.mjs
Restart=always
RestartSec=10
StandardOutput=append:$REPO/data/listener.log
StandardError=append:$REPO/data/listener.log

[Install]
WantedBy=multi-user.target
UNIT
  sudo systemctl daemon-reload
  sudo systemctl enable --now "$SERVICE"
  echo "✅ systemd : $SERVICE actif (auto-restart)"
}

case "${1:-install}" in
  install)
    mkdir -p "$REPO/data"
    echo "📦 Repo: $REPO · Node: $NODE"
    install_cron
    install_service
    echo "ℹ️ Logs : data/cron-autocycle.log · data/listener.log"
    ;;
  uninstall)
    ( crontab -l 2>/dev/null | grep -v "auto-cycle.mjs" ) | crontab - || true
    if command -v systemctl >/dev/null 2>&1; then
      sudo systemctl disable --now "$SERVICE" 2>/dev/null || true
      sudo rm -f "/etc/systemd/system/${SERVICE}.service"; sudo systemctl daemon-reload
    fi
    echo "🗑️ Désinstallé."
    ;;
  status)
    echo "— cron —"; crontab -l 2>/dev/null | grep auto-cycle || echo "(aucun)"
    echo "— service —"; systemctl is-active "$SERVICE" 2>/dev/null || echo "(inactif/systemd absent)"
    ;;
  *) echo "Usage: bash setup-automation-linux.sh [install|uninstall|status]"; exit 1;;
esac

# ── DEPLOY-VULTR — 4 étapes (depuis ton Mac) ────────────────────────────────
#  1. Copier le repo + données sur le serveur (PII chiffré en transit via SSH) :
#       rsync -avz --exclude node_modules --exclude .git --exclude backups \
#         ./ user@TON_IP_VULTR:~/Hireloom/
#  2. Sur le serveur : installer Node 22 (ex. via nvm) puis `npm i` si besoin
#     (le pipeline est zéro-dépendance, mais Playwright n'est PAS requis sur Vultr
#      car le tailoring CV + autopilot restent sur le Mac).
#  3. Vérifier que .env est bien présent (clés Gemini + Telegram).
#  4. bash setup-automation-linux.sh install
#  → Le radar (scan+éval+Telegram) tourne 24/7 sur Vultr. Sur Mac tu gardes :
#     relecture premium claude -p, génération PDF, et l'autopilot du dashboard.
#  Pont Mac↔Vultr : récupère les offres validées avec
#       rsync -avz user@TON_IP_VULTR:~/Hireloom/data/ ./data/
