#!/usr/bin/env bash
# ToyCashRegister — Raspberry Pi 自動起動の解除
set -euo pipefail

UNIT_NAME="tcr-local-proxy.service"
DESKTOP_NAME="tcr-kiosk.desktop"
USER_SYSTEMD_DIR="${HOME}/.config/systemd/user"
AUTOSTART_DIR="${HOME}/.config/autostart"
CONFIG_DIR="${HOME}/.config/toy-cash-register"
ENV_FILE="${CONFIG_DIR}/kiosk.env"

echo "== ToyCashRegister Pi autostart uninstall =="

if systemctl --user list-unit-files "${UNIT_NAME}" >/dev/null 2>&1; then
  systemctl --user disable --now "${UNIT_NAME}" 2>/dev/null || true
fi
rm -f "${USER_SYSTEMD_DIR}/${UNIT_NAME}"
rm -f "${AUTOSTART_DIR}/${DESKTOP_NAME}"
rm -f "${ENV_FILE}"
systemctl --user daemon-reload 2>/dev/null || true

echo "removed ${UNIT_NAME} / ${DESKTOP_NAME} / kiosk.env"
echo "proxy の venv（.venv-proxy）や config.local.json、chromium-kiosk プロファイルは残しています。"
