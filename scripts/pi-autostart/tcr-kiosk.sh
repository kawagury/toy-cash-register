#!/usr/bin/env bash
# ToyCashRegister — Chromium キオスク起動（表示モニタ固定・任意でパッド2画面目）
#
# 環境変数（~/.config/toy-cash-register/kiosk.env からも読める）:
#   TCR_APP_URL           本体 URL（未設定時は Pages 既定）
#   TCR_PAD_URL           パッド URL（未設定時は APP_URL + pad.html）
#   TCR_CHROMIUM          chromium 実行ファイル
#   TCR_KIOSK_OUTPUT      本体の出力名（例: HDMI-A-1）
#   TCR_KIOSK_POSITION    本体座標 "X,Y"（OUTPUT より優先）
#   TCR_KIOSK_SIZE        本体サイズ "WxH"
#   TCR_KIOSK_PAD         auto|1|0（既定 auto=接続2枚以上ならパッドも起動）
#   TCR_PAD_OUTPUT        パッドの出力名（未設定時は本体以外の先頭）
#   TCR_PAD_POSITION      パッド座標 "X,Y"
#   TCR_PAD_SIZE          パッドサイズ "WxH"
#   TCR_KIOSK_OZONE       既定 x11（Wayland でも位置指定を効かせる）
#   TCR_KIOSK_WAIT_SEC    起動前待機秒（既定 3）
set -euo pipefail

CONFIG_DIR="${HOME}/.config/toy-cash-register"
ENV_FILE="${CONFIG_DIR}/kiosk.env"
if [[ -f "${ENV_FILE}" ]]; then
  # shellcheck disable=SC1090
  set -a
  # shellcheck disable=SC1091
  source "${ENV_FILE}"
  set +a
fi

APP_URL="${TCR_APP_URL:-https://kawagury.github.io/toy-cash-register/}"
CHROMIUM="${TCR_CHROMIUM:-}"
WAIT_SEC="${TCR_KIOSK_WAIT_SEC:-3}"
OZONE="${TCR_KIOSK_OZONE:-x11}"
POSITION="${TCR_KIOSK_POSITION:-}"
SIZE="${TCR_KIOSK_SIZE:-}"
OUTPUT="${TCR_KIOSK_OUTPUT:-}"
PAD_MODE="${TCR_KIOSK_PAD:-auto}"
PAD_OUTPUT="${TCR_PAD_OUTPUT:-}"
PAD_POSITION="${TCR_PAD_POSITION:-}"
PAD_SIZE="${TCR_PAD_SIZE:-}"
PAD_URL="${TCR_PAD_URL:-}"

if [[ -z "${CHROMIUM}" ]]; then
  for c in chromium chromium-browser; do
    if command -v "${c}" >/dev/null 2>&1; then
      CHROMIUM="$(command -v "${c}")"
      break
    fi
  done
fi
if [[ -z "${CHROMIUM}" ]]; then
  echo "error: chromium が見つかりません" >&2
  exit 1
fi

if [[ -z "${PAD_URL}" ]]; then
  if [[ "${APP_URL}" == */ ]]; then
    PAD_URL="${APP_URL}pad.html"
  else
    PAD_URL="${APP_URL%/}/pad.html"
  fi
fi

export DISPLAY="${DISPLAY:-:0}"

# ログイン直後は出力が揃う前に起動することがある
if [[ "${WAIT_SEC}" =~ ^[0-9]+$ ]] && (( WAIT_SEC > 0 )); then
  sleep "${WAIT_SEC}"
fi

xrandr_query() {
  if command -v xrandr >/dev/null 2>&1; then
    xrandr --query 2>/dev/null || true
  fi
}

# 戻り: NAME（空もあり）
resolve_output_name() {
  local want="$1"
  local lines pick
  lines="$(xrandr_query)"
  [[ -z "${lines}" ]] && return 0
  if [[ -n "${want}" ]]; then
    pick="$(printf '%s\n' "${lines}" | awk -v o="${want}" '
      $1 == o && $2 == "connected" { print $1; exit }
    ')"
    if [[ -n "${pick}" ]]; then
      printf '%s\n' "${pick}"
      return 0
    fi
  fi
  pick="$(printf '%s\n' "${lines}" | awk '
    $2 == "connected" && / primary / { print $1; exit }
  ')"
  if [[ -n "${pick}" ]]; then
    printf '%s\n' "${pick}"
    return 0
  fi
  printf '%s\n' "${lines}" | awk '
    $2 == "connected" { print $1; exit }
  '
}

# 戻り: W H X Y
resolve_geom_for_output() {
  local want="$1"
  local lines pick
  lines="$(xrandr_query)"
  [[ -z "${lines}" ]] && return 0
  if [[ -n "${want}" ]]; then
    pick="$(printf '%s\n' "${lines}" | awk -v o="${want}" '
      $1 == o && $2 == "connected" { print; exit }
    ')"
  else
    pick="$(printf '%s\n' "${lines}" | awk '
      $2 == "connected" && / primary / { print; exit }
    ')"
    if [[ -z "${pick}" ]]; then
      pick="$(printf '%s\n' "${lines}" | awk '
        $2 == "connected" { print; exit }
      ')"
    fi
  fi
  [[ -z "${pick}" ]] && return 0
  printf '%s\n' "${pick}" | awk '{
    for (i = 3; i <= NF; i++) {
      if ($i ~ /^[0-9]+x[0-9]+\+[0-9]+\+[0-9]+/) {
        split($i, a, /[x+]/)
        printf "%s %s %s %s\n", a[1], a[2], a[3], a[4]
        exit
      }
    }
  }'
}

count_connected() {
  local lines
  lines="$(xrandr_query)"
  [[ -z "${lines}" ]] && { echo 0; return; }
  printf '%s\n' "${lines}" | awk 'BEGIN{n=0} $2=="connected"{n++} END{print n+0}'
}

# 本体以外の最初の connected 出力名
resolve_other_output() {
  local main_name="$1"
  local lines
  lines="$(xrandr_query)"
  [[ -z "${lines}" ]] && return 0
  printf '%s\n' "${lines}" | awk -v main="${main_name}" '
    $2 == "connected" && $1 != main { print $1; exit }
  '
}

apply_geom_to_vars() {
  # $1=geom "W H X Y" → 名前付き変数へ（呼び出し側で eval しないよう注意）
  local geom="$1"
  local prefix="$2" # main | pad
  [[ -z "${geom}" ]] && return 0
  # shellcheck disable=SC2086
  set -- ${geom}
  local w="${1:-}" h="${2:-}" x="${3:-}" y="${4:-}"
  if [[ "${prefix}" == "main" ]]; then
    if [[ -z "${POSITION}" && -n "${x}" && -n "${y}" ]]; then
      POSITION="${x},${y}"
    fi
    if [[ -z "${SIZE}" && -n "${w}" && -n "${h}" ]]; then
      SIZE="${w}x${h}"
    fi
  else
    if [[ -z "${PAD_POSITION}" && -n "${x}" && -n "${y}" ]]; then
      PAD_POSITION="${x},${y}"
    fi
    if [[ -z "${PAD_SIZE}" && -n "${w}" && -n "${h}" ]]; then
      PAD_SIZE="${w}x${h}"
    fi
  fi
}

MAIN_OUTPUT_NAME="$(resolve_output_name "${OUTPUT}")"
MAIN_GEOM="$(resolve_geom_for_output "${MAIN_OUTPUT_NAME}")"
apply_geom_to_vars "${MAIN_GEOM}" main

CONNECTED_N="$(count_connected)"
LAUNCH_PAD=0
case "${PAD_MODE}" in
  1|yes|true|on) LAUNCH_PAD=1 ;;
  0|no|false|off) LAUNCH_PAD=0 ;;
  *)
    # auto
    if [[ "${CONNECTED_N}" =~ ^[0-9]+$ ]] && (( CONNECTED_N >= 2 )); then
      LAUNCH_PAD=1
    fi
    ;;
esac

if (( LAUNCH_PAD == 1 )); then
  if [[ -z "${PAD_OUTPUT}" ]]; then
    PAD_OUTPUT="$(resolve_other_output "${MAIN_OUTPUT_NAME}")"
  fi
  PAD_GEOM="$(resolve_geom_for_output "${PAD_OUTPUT}")"
  apply_geom_to_vars "${PAD_GEOM}" pad
  # 2枚目の幾何が取れない／本体と同じ座標なら誤爆回避でパッド起動をやめる
  if [[ -z "${PAD_POSITION}" ]]; then
    echo "warn: パッド用モニタの座標が取れません。TCR_PAD_OUTPUT / TCR_PAD_POSITION を指定してください。" >&2
    LAUNCH_PAD=0
  elif [[ -n "${POSITION}" && "${PAD_POSITION}" == "${POSITION}" ]]; then
    echo "warn: パッド座標が本体と同じです。TCR_PAD_OUTPUT を確認してください。" >&2
    LAUNCH_PAD=0
  fi
fi

build_args() {
  # 使い方: build_args POSITION SIZE USER_DATA_DIR → CHROME_ARGS 配列へ
  local pos="$1"
  local size="$2"
  local profile="$3"
  CHROME_ARGS=(
    --kiosk
    --noerrdialogs
    --disable-infobars
    --disable-session-crashed-bubble
    --check-for-update-interval=31536000
    --no-first-run
    --user-data-dir="${profile}"
  )
  if [[ -n "${OZONE}" && "${OZONE}" != "auto" ]]; then
    CHROME_ARGS+=(--ozone-platform="${OZONE}")
  fi
  if [[ -n "${pos}" ]]; then
    CHROME_ARGS+=(--window-position="${pos}")
  fi
  if [[ -n "${size}" ]]; then
    CHROME_ARGS+=(--window-size="${size//x/,}")
  fi
}

MAIN_PROFILE="${CONFIG_DIR}/chromium-kiosk"
PAD_PROFILE="${CONFIG_DIR}/chromium-pad"
mkdir -p "${MAIN_PROFILE}" "${PAD_PROFILE}"

build_args "${POSITION}" "${SIZE}" "${MAIN_PROFILE}"
MAIN_ARGS=("${CHROME_ARGS[@]}")

echo "[tcr-kiosk] main: ${APP_URL} pos=${POSITION:-?} size=${SIZE:-?} output=${MAIN_OUTPUT_NAME:-?}"
"${CHROMIUM}" "${MAIN_ARGS[@]}" --app="${APP_URL}" &
MAIN_PID=$!

if (( LAUNCH_PAD == 1 )); then
  # 本体ウィンドウが先に出るよう少し待つ
  sleep 2
  build_args "${PAD_POSITION}" "${PAD_SIZE}" "${PAD_PROFILE}"
  PAD_ARGS=("${CHROME_ARGS[@]}")
  echo "[tcr-kiosk] pad:  ${PAD_URL} pos=${PAD_POSITION:-?} size=${PAD_SIZE:-?} output=${PAD_OUTPUT:-?}"
  "${CHROMIUM}" "${PAD_ARGS[@]}" --app="${PAD_URL}" &
  PAD_PID=$!
  # どちらかが落ちたら終了扱い（autostart の寿命）
  wait -n "${MAIN_PID}" "${PAD_PID}" || true
  kill "${MAIN_PID}" "${PAD_PID}" 2>/dev/null || true
  wait || true
else
  wait "${MAIN_PID}"
fi
