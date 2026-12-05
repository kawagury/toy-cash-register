#!/usr/bin/env bash
# ToyCashRegister — Raspberry Pi 自動起動（proxy + Chromium キオスク）
#
# 使い方（リポジトリルート、またはこのスクリプトを直接）:
#   bash scripts/pi-autostart/install.sh
#
# 任意の環境変数:
#   TCR_APP_URL           キオスクで開く URL
#   TCR_KIOSK_OUTPUT      本体（メイン／客面）モニタ名
#   TCR_PAD_OUTPUT        パッド（サブ）モニタ名
#   TCR_KIOSK_SWAP        1＝本体とパッドの自動／明示割当を入れ替え
#   TCR_KIOSK_PAD         1|0|auto（既定 auto＝2枚ならパッドも起動）
#   TCR_PAD_DELAY_SEC     本体マップ待ち秒（既定 15）
#   TCR_KIOSK_SET_PRIMARY 1＝起動時に本体出力を primary 化（既定 1）
#   TCR_KIOSK_BLANK_PAD   1＝本体起動中だけ DSI 等パッド出力を OFF（既定 1）
#   TCR_KIOSK_OZONE       auto|x11|wayland（既定 auto）
#   TCR_KIOSK_FORCE_X11   1＝デュアル時だけ ozone=x11 強制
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
  echo "TCR_KIOSK_FORCE_X11=${TCR_KIOSK_FORCE_X11:-0}"
  echo "TCR_KIOSK_WAIT_SEC=${TCR_KIOSK_WAIT_SEC:-5}"
  echo "TCR_KIOSK_PAD=${TCR_KIOSK_PAD:-auto}"
  echo "TCR_PAD_DELAY_SEC=${TCR_PAD_DELAY_SEC:-15}"
  echo "TCR_KIOSK_SET_PRIMARY=${TCR_KIOSK_SET_PRIMARY:-1}"
  echo "TCR_KIOSK_BLANK_PAD=${TCR_KIOSK_BLANK_PAD:-1}"
  echo "TCR_KIOSK_SWAP=${TCR_KIOSK_SWAP:-0}"
  # Pi の DSI+HDMI を検出したら、未指定でも HDMI=本体 / DSI=パッドを書き込む
  _detect_hdmi=""
  _detect_dsi=""
  if command -v xrandr >/dev/null 2>&1; then
    export DISPLAY="${DISPLAY:-:0}"
    _detect_hdmi="$(xrandr --query 2>/dev/null | awk '$2=="connected" && $1 ~ /^HDMI/ { print $1; exit }' || true)"
    _detect_dsi="$(xrandr --query 2>/dev/null | awk '$2=="connected" && $1 ~ /^DSI/ { print $1; exit }' || true)"
  fi
  if [[ -n "${TCR_KIOSK_OUTPUT:-}" ]]; then
    echo "TCR_KIOSK_OUTPUT=${TCR_KIOSK_OUTPUT}"
  elif [[ -n "${_detect_hdmi}" && -n "${_detect_dsi}" ]]; then
    echo "TCR_KIOSK_OUTPUT=${_detect_hdmi}"
  else
    echo "# TCR_KIOSK_OUTPUT=HDMI-A-2   # 客面（Pi は HDMI=本体 / DSI=パッドを自動）"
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
  elif [[ -n "${_detect_hdmi}" && -n "${_detect_dsi}" ]]; then
    echo "TCR_PAD_OUTPUT=${_detect_dsi}"
  else
    echo "# TCR_PAD_OUTPUT=DSI-1   # タッチサブ"
  fi
  if [[ -n "${_detect_hdmi}" && -n "${_detect_dsi}" && -z "${TCR_KIOSK_OUTPUT:-}" && -z "${TCR_PAD_OUTPUT:-}" ]]; then
    echo "# detected Pi layout: main=${_detect_hdmi} pad=${_detect_dsi}" >&2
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
systemctl --user enable "${UNIT_NAME}"
# 再 install 時も確実に新コードで立ち上がるよう restart
if ! systemctl --user restart "${UNIT_NAME}"; then
  echo "warn: ${UNIT_NAME} の restart に失敗。手動: systemctl --user restart ${UNIT_NAME}" >&2
else
  echo "restarted user service: ${UNIT_NAME}"
fi
# 起動確認（最大約5秒）
_proxy_ok=0
for _ in 1 2 3 4 5; do
  if curl -sf --max-time 1 "http://127.0.0.1:8787/health" >/dev/null 2>&1; then
    _proxy_ok=1
    break
  fi
  sleep 1
done
if (( _proxy_ok == 1 )); then
  echo "proxy health: OK (http://127.0.0.1:8787/health)"
else
  echo "warn: proxy の /health に届きません。次を確認:"
  echo "  systemctl --user status ${UNIT_NAME} --no-pager"
  echo "  journalctl --user -u ${UNIT_NAME} -n 30 --no-pager"
fi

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
echo "  - 2画面時は大きい方＝本体・小さい方＝パッド（TCR_KIOSK_PAD=auto）"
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
  echo "ヒント: xrandr が無い場合は OS の画面設定で出力名を確認してください。"
fi

echo
echo "2画面（Pi: HDMI＝本体 / DSI＝パッド が典型）:"
echo "  bash scripts/pi-autostart/install.sh"
echo "明示例（Pi: HDMI＝客面 / DSI＝タッチサブ）:"
echo "  TCR_KIOSK_OUTPUT=HDMI-A-2 TCR_PAD_OUTPUT=DSI-1 \\"
echo "    bash scripts/pi-autostart/install.sh"
echo "デュアル配置ツール（推奨）:"
echo "  sudo apt install -y xdotool wmctrl wlr-randr"
echo "設定は ${ENV_FILE} に保存されます。"
echo
echo "白画面のとき（プロファイル初期化・ozone=auto）:"
echo "  pkill -f chromium || true"
echo "  rm -rf ${CONFIG_DIR}/chromium-kiosk ${CONFIG_DIR}/chromium-pad"
echo "  TCR_KIOSK_OZONE=auto TCR_KIOSK_FORCE_X11=0 \\"
echo "    TCR_KIOSK_OUTPUT=HDMI-A-2 TCR_PAD_OUTPUT=DSI-1 \\"
echo "    bash scripts/pi-autostart/install.sh"
echo "  ログ: ${CONFIG_DIR}/kiosk.log"

echo
echo "解除: bash scripts/pi-autostart/uninstall.sh"
