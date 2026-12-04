#!/usr/bin/env bash
# ToyCashRegister — Raspberry Pi 自動起動（proxy + Chromium キオスク）
#
# 使い方（リポジトリルート、またはこのスクリプトを直接）:
#   bash scripts/pi-autostart/install.sh
#
# 前提:
#   - リポジトリを取得済み
#   - 任意: local_proxy/config.local.json に Yahoo Client ID
#   - デスクトップ自動ログイン推奨（キオスクはログイン後に起動）
#   - 画面の縦回転は OS のディスプレイ設定で行う（本スクリプトでは触らない）
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
APP_URL="${TCR_APP_URL:-https://kawagury.github.io/toy-cash-register/}"
UNIT_NAME="tcr-local-proxy.service"
DESKTOP_NAME="tcr-kiosk.desktop"
USER_SYSTEMD_DIR="${HOME}/.config/systemd/user"
AUTOSTART_DIR="${HOME}/.config/autostart"
VENV_DIR="${REPO_ROOT}/.venv-proxy"
VENV_PYTHON="${VENV_DIR}/bin/python"

echo "== ToyCashRegister Pi autostart =="
echo "repo: ${REPO_ROOT}"
echo "app:  ${APP_URL}"
echo

if [[ ! -f "${REPO_ROOT}/local_proxy/__main__.py" ]]; then
  echo "error: local_proxy が見つかりません。リポジトリを clone / ZIP 展開してから実行してください。" >&2
  exit 1
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "error: python3 がありません。sudo apt install -y python3 python3-venv python3-pip" >&2
  exit 1
fi

if [[ ! -x "${VENV_PYTHON}" ]]; then
  echo "venv を作成します: ${VENV_DIR}"
  python3 -m venv "${VENV_DIR}"
  "${VENV_DIR}/bin/pip" install -U pip
  "${VENV_DIR}/bin/pip" install -r "${REPO_ROOT}/local_proxy/requirements.txt"
else
  echo "venv 既存: ${VENV_DIR}"
fi

CONFIG_EXAMPLE="${REPO_ROOT}/local_proxy/config.local.example.json"
CONFIG_LOCAL="${REPO_ROOT}/local_proxy/config.local.json"
if [[ ! -f "${CONFIG_LOCAL}" ]]; then
  echo "ヒント: ${CONFIG_LOCAL} がありません。"
  echo "  Yahoo を使う場合は example をコピーして Client ID を入れてください:"
  echo "  cp ${CONFIG_EXAMPLE} ${CONFIG_LOCAL}"
  echo
fi

CHROMIUM=""
for c in chromium chromium-browser; do
  if command -v "${c}" >/dev/null 2>&1; then
    CHROMIUM="$(command -v "${c}")"
    break
  fi
done
if [[ -z "${CHROMIUM}" ]]; then
  echo "warning: chromium が見つかりません。後でインストールしてください:"
  echo "  sudo apt install -y chromium"
  CHROMIUM="chromium"
fi

mkdir -p "${USER_SYSTEMD_DIR}" "${AUTOSTART_DIR}"

UNIT_OUT="${USER_SYSTEMD_DIR}/${UNIT_NAME}"
sed \
  -e "s|__REPO_ROOT__|${REPO_ROOT}|g" \
  -e "s|__VENV_PYTHON__|${VENV_PYTHON}|g" \
  "${SCRIPT_DIR}/tcr-local-proxy.service.in" >"${UNIT_OUT}"
echo "wrote ${UNIT_OUT}"

DESKTOP_OUT="${AUTOSTART_DIR}/${DESKTOP_NAME}"
sed \
  -e "s|__CHROMIUM__|${CHROMIUM}|g" \
  -e "s|__APP_URL__|${APP_URL}|g" \
  "${SCRIPT_DIR}/tcr-kiosk.desktop.in" >"${DESKTOP_OUT}"
chmod +x "${DESKTOP_OUT}"
echo "wrote ${DESKTOP_OUT}"

systemctl --user daemon-reload
systemctl --user enable --now "${UNIT_NAME}"
echo "enabled user service: ${UNIT_NAME}"

if command -v loginctl >/dev/null 2>&1; then
  if loginctl enable-linger "$(id -un)" 2>/dev/null; then
    echo "linger enabled（GUI 未ログインでも proxy を起動しやすくします）"
  else
    echo "ヒント: GUI 無しでも proxy を常駐させるには次を実行:"
    echo "  sudo loginctl enable-linger $(id -un)"
  fi
fi

echo
echo "完了。再起動すると:"
echo "  - local_proxy（systemd --user）"
echo "  - Chromium キオスク（デスクトップログイン後の autostart）"
echo "が立ち上がります。"
echo
echo "確認: 管理メニューの起動確認、または"
echo "  curl -s http://127.0.0.1:8787/health"
echo
echo "解除: bash scripts/pi-autostart/uninstall.sh"
