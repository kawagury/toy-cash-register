#!/usr/bin/env bash
# ToyCashRegister — Raspberry Pi 自動起動（proxy + Chromium キオスク）
#
# 使い方（リポジトリルート、またはこのスクリプトを直接）:
#   bash scripts/pi-autostart/install.sh
#
# 任意の環境変数:
#   TCR_APP_URL           キオスクで開く URL
#   TCR_KIOSK_OUTPUT      本体モニタ名（例: HDMI-A-1）。2画面時に推奨
#   TCR_KIOSK_POSITION    本体座標 "X,Y"（OUTPUT より優先）
#   TCR_KIOSK_SIZE        本体サイズ "WxH"
#   TCR_KIOSK_PAD         1|0|auto（既定 0＝本体のみ。パッド同時起動は TCR_KIOSK_PAD=1）
#   TCR_PAD_OUTPUT        パッドモニタ名（未指定なら本体以外）
#   TCR_PAD_POSITION      パッド座標 "X,Y"
#   TCR_PAD_DELAY_SEC     本体マップ待ち秒（既定 10）
#   TCR_KIOSK_OZONE       auto|x11|wayland（既定 auto。真っ白なら auto のまま再 install）
#   TCR_KIOSK_WAIT_SEC    起動前待機秒（既定 5）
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
CONFIG_DIR="${HOME}/.config/toy-cash-register"
ENV_FILE="${CONFIG_DIR}/kiosk.env"
KIOSK_SCRIPT="${SCRIPT_DIR}/tcr-kiosk.sh"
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

if [[ ! -f "${KIOSK_SCRIPT}" ]]; then
  echo "error: ${KIOSK_SCRIPT} が見つかりません。" >&2
  exit 1
fi
chmod +x "${KIOSK_SCRIPT}"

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

mkdir -p "${USER_SYSTEMD_DIR}" "${AUTOSTART_DIR}" "${CONFIG_DIR}"

UNIT_OUT="${USER_SYSTEMD_DIR}/${UNIT_NAME}"
sed \
  -e "s|__REPO_ROOT__|${REPO_ROOT}|g" \
  -e "s|__VENV_PYTHON__|${VENV_PYTHON}|g" \
  "${SCRIPT_DIR}/tcr-local-proxy.service.in" >"${UNIT_OUT}"
echo "wrote ${UNIT_OUT}"

# キオスク表示先設定（再 install で上書き）
{
  echo "# ToyCashRegister kiosk — install.sh が生成。手編集可。"
  echo "TCR_APP_URL=${APP_URL}"
  echo "TCR_CHROMIUM=${CHROMIUM}"
  echo "TCR_KIOSK_OZONE=${TCR_KIOSK_OZONE:-auto}"
  echo "TCR_KIOSK_WAIT_SEC=${TCR_KIOSK_WAIT_SEC:-5}"
  echo "TCR_KIOSK_PAD=${TCR_KIOSK_PAD:-0}"
  echo "TCR_PAD_DELAY_SEC=${TCR_PAD_DELAY_SEC:-10}"
  if [[ -n "${TCR_KIOSK_OUTPUT:-}" ]]; then
    echo "TCR_KIOSK_OUTPUT=${TCR_KIOSK_OUTPUT}"
  else
    echo "# TCR_KIOSK_OUTPUT=HDMI-A-1"
  fi
  if [[ -n "${TCR_KIOSK_POSITION:-}" ]]; then
    echo "TCR_KIOSK_POSITION=${TCR_KIOSK_POSITION}"
  else
    echo "# TCR_KIOSK_POSITION=0,0"
  fi
  if [[ -n "${TCR_KIOSK_SIZE:-}" ]]; then
    echo "TCR_KIOSK_SIZE=${TCR_KIOSK_SIZE}"
  else
    echo "# TCR_KIOSK_SIZE=1080x1920"
  fi
  if [[ -n "${TCR_PAD_OUTPUT:-}" ]]; then
    echo "TCR_PAD_OUTPUT=${TCR_PAD_OUTPUT}"
  else
    echo "# TCR_PAD_OUTPUT=HDMI-A-2"
  fi
  if [[ -n "${TCR_PAD_POSITION:-}" ]]; then
    echo "TCR_PAD_POSITION=${TCR_PAD_POSITION}"
  else
    echo "# TCR_PAD_POSITION=1080,0"
  fi
  if [[ -n "${TCR_PAD_SIZE:-}" ]]; then
    echo "TCR_PAD_SIZE=${TCR_PAD_SIZE}"
  else
    echo "# TCR_PAD_SIZE=800x480"
  fi
} >"${ENV_FILE}"
echo "wrote ${ENV_FILE}"

DESKTOP_OUT="${AUTOSTART_DIR}/${DESKTOP_NAME}"
sed \
  -e "s|__KIOSK_SCRIPT__|${KIOSK_SCRIPT}|g" \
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
echo "  - 操作パッド同時キオスクは既定オフ（必要なら TCR_KIOSK_PAD=1）"
echo "が立ち上がります。"
echo
echo "確認: 管理メニューの起動確認、または"
echo "  curl -s http://127.0.0.1:8787/health"
echo

# 接続モニタの案内（2画面対策）
export DISPLAY="${DISPLAY:-:0}"
if command -v xrandr >/dev/null 2>&1; then
  echo "接続中の画面（xrandr）:"
  if xrandr --query 2>/dev/null | awk '
    $2 == "connected" {
      primary = (/ primary /) ? " [primary]" : ""
      geom = ""
      for (i = 3; i <= NF; i++) {
        if ($i ~ /^[0-9]+x[0-9]+\+[0-9]+\+[0-9]+/) { geom = $i; break }
      }
      printf "  %s%s %s\n", $1, primary, geom
      n++
    }
    END { if (!n) print "  （取得できませんでした。デスクトップログイン後に再実行）" }
  '; then
    :
  fi
else
  echo "ヒント: xrandr が無い／Wayland のみの場合は、OS の画面設定で"
  echo "  レジ用モニタを「プライマリ」にしてください。未指定時は primary を使います。"
fi

echo
echo "本体のみ（推奨・既定）:"
echo "  bash scripts/pi-autostart/install.sh"
echo "2画面でパッドもキオスクする例:"
echo "  TCR_KIOSK_PAD=1 TCR_KIOSK_OUTPUT=HDMI-A-1 TCR_PAD_OUTPUT=HDMI-A-2 \\"
echo "    bash scripts/pi-autostart/install.sh"
echo "設定は ${ENV_FILE} に保存されます。"
echo
echo "サブ画面だけ白／本体が出ない／Unlock keyring のとき:"
echo "  pkill -f chromium || true"
echo "  rm -rf ${CONFIG_DIR}/chromium-kiosk ${CONFIG_DIR}/chromium-pad"
echo "  TCR_KIOSK_OZONE=auto TCR_KIOSK_PAD=0 bash scripts/pi-autostart/install.sh"
echo "  （スクリプトは --password-store=basic --use-mock-keyring 付き）"
echo "  ログ: ${CONFIG_DIR}/kiosk.log"

echo
echo "解除: bash scripts/pi-autostart/uninstall.sh"
