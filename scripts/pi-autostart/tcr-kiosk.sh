#!/usr/bin/env bash
# ToyCashRegister — Chromium キオスク起動（表示モニタ固定・任意でパッド2画面目）
#
# 環境変数（~/.config/toy-cash-register/kiosk.env からも読める）:
#   TCR_APP_URL           本体 URL（未設定時は Pages 既定）
#   TCR_PAD_URL           パッド URL（未設定時は APP_URL + pad.html）
#   TCR_CHROMIUM          chromium 実行ファイル
#   TCR_KIOSK_OUTPUT      本体（メイン／客面）の出力名（例: HDMI-A-2）
#   TCR_KIOSK_POSITION    本体座標 "X,Y"（OUTPUT より優先）
#   TCR_KIOSK_SIZE        本体サイズ "WxH"（未指定なら付けない＝真っ白回避）
#   TCR_KIOSK_PAD         1|0|auto（既定 auto＝2枚ならパッドも起動）
#   TCR_PAD_OUTPUT        パッド（サブ）の出力名
#   TCR_PAD_POSITION      パッド座標 "X,Y"
#   TCR_PAD_SIZE          パッドサイズ "WxH"（未指定なら付けない）
#   TCR_PAD_DELAY_SEC     本体マップ待ち秒（既定 15。短いと本体も DSI に付く）
#   TCR_KIOSK_SWAP        1 なら本体／パッドの自動割当を入れ替え
#   TCR_KIOSK_OZONE       auto|x11|wayland（既定 auto。白画面時は auto）
#   TCR_KIOSK_FORCE_X11   1 のときだけデュアルで ozone=x11 強制
#   TCR_KIOSK_WAIT_SEC    起動前待機秒（既定 5）
#   TCR_KIOSK_SET_PRIMARY 1=本体出力を xrandr --primary する（既定 1）
#   TCR_KIOSK_BLANK_PAD   1=本体起動中だけパッド出力を OFF（既定 1。両方サブの本命対策）
set -uo pipefail

CONFIG_DIR="${HOME}/.config/toy-cash-register"
ENV_FILE="${CONFIG_DIR}/kiosk.env"
LOG_FILE="${CONFIG_DIR}/kiosk.log"
mkdir -p "${CONFIG_DIR}"

# 以降のログをファイルへ（autostart でも原因を追える）
exec >>"${LOG_FILE}" 2>&1
echo "===== $(date -Iseconds 2>/dev/null || date) tcr-kiosk start ====="

if [[ -f "${ENV_FILE}" ]]; then
  # shellcheck disable=SC1090
  set -a
  # shellcheck disable=SC1091
  source "${ENV_FILE}"
  set +a
fi

APP_URL="${TCR_APP_URL:-https://kawagury.github.io/toy-cash-register/}"
CHROMIUM="${TCR_CHROMIUM:-}"
WAIT_SEC="${TCR_KIOSK_WAIT_SEC:-5}"
OZONE="${TCR_KIOSK_OZONE:-auto}"
POSITION="${TCR_KIOSK_POSITION:-}"
# サイズは明示指定時のみ（自動フル解像度指定が真っ白の原因になりやすい）
SIZE="${TCR_KIOSK_SIZE:-}"
OUTPUT="${TCR_KIOSK_OUTPUT:-}"
PAD_MODE="${TCR_KIOSK_PAD:-auto}"
PAD_OUTPUT="${TCR_PAD_OUTPUT:-}"
PAD_POSITION="${TCR_PAD_POSITION:-}"
PAD_SIZE="${TCR_PAD_SIZE:-}"
PAD_URL="${TCR_PAD_URL:-}"
PAD_DELAY_SEC="${TCR_PAD_DELAY_SEC:-15}"
SWAP_OUTPUTS="${TCR_KIOSK_SWAP:-0}"
FORCE_X11="${TCR_KIOSK_FORCE_X11:-0}"
SET_PRIMARY="${TCR_KIOSK_SET_PRIMARY:-1}"
BLANK_PAD="${TCR_KIOSK_BLANK_PAD:-1}"
# 幾何からサイズを自動で埋めるか（既定 0＝しない）
AUTO_SIZE="${TCR_KIOSK_AUTO_SIZE:-0}"
PAD_WAS_OFF=0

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

# Wayland セッションでは無理に DISPLAY を上書きしない（X11 のときだけ補完）
if [[ -z "${DISPLAY:-}" && -z "${WAYLAND_DISPLAY:-}" ]]; then
  export DISPLAY=":0"
fi

# ログイン直後は出力が揃う前に起動することがある
if [[ "${WAIT_SEC}" =~ ^[0-9]+$ ]] && (( WAIT_SEC > 0 )); then
  sleep "${WAIT_SEC}"
fi

xrandr_query() {
  if command -v xrandr >/dev/null 2>&1; then
    DISPLAY="${DISPLAY:-:0}" xrandr --query 2>/dev/null || true
  fi
}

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

resolve_other_output() {
  local main_name="$1"
  local lines
  lines="$(xrandr_query)"
  [[ -z "${lines}" ]] && return 0
  printf '%s\n' "${lines}" | awk -v main="${main_name}" '
    $2 == "connected" && $1 != main { print $1; exit }
  '
}

# 接続出力を面積つきで列挙: NAME AREA W H X Y（面積降順）
list_outputs_by_area() {
  local lines
  lines="$(xrandr_query)"
  [[ -z "${lines}" ]] && return 0
  printf '%s\n' "${lines}" | awk '
    $2 == "connected" {
      for (i = 3; i <= NF; i++) {
        if ($i ~ /^[0-9]+x[0-9]+\+[0-9]+\+[0-9]+/) {
          split($i, a, /[x+]/)
          area = a[1] * a[2]
          printf "%s %d %s %s %s %s\n", $1, area, a[1], a[2], a[3], a[4]
          break
        }
      }
    }
  ' | sort -k2,2nr
}

# 未指定時の割当:
#  1) Pi 典型: HDMI-*＝本体、DSI-*＝パッド（タッチサブ）
#  2) それ以外: 面積が大きい方＝本体、小さい方＝パッド
# TCR_KIOSK_SWAP=1 で入れ替え。
auto_assign_outputs() {
  local rows largest smallest hdmi dsi
  rows="$(list_outputs_by_area)"
  [[ -z "${rows}" ]] && return 0
  largest="$(printf '%s\n' "${rows}" | awk 'NR==1{print $1; exit}')"
  smallest="$(printf '%s\n' "${rows}" | awk 'END{print $1}')"
  hdmi="$(printf '%s\n' "${rows}" | awk '$1 ~ /^HDMI/ { print $1; exit }')"
  dsi="$(printf '%s\n' "${rows}" | awk '$1 ~ /^DSI/ { print $1; exit }')"
  if [[ -z "${largest}" ]]; then
    return 0
  fi
  # 1枚だけなら本体のみ
  if [[ "${largest}" == "${smallest}" || -z "${smallest}" ]]; then
    if [[ -z "${OUTPUT}" ]]; then
      OUTPUT="${largest}"
    fi
    return 0
  fi

  local main_cand pad_cand reason
  if [[ -n "${hdmi}" && -n "${dsi}" ]]; then
    main_cand="${hdmi}"
    pad_cand="${dsi}"
    reason="HDMI=main DSI=pad"
  else
    main_cand="${largest}"
    pad_cand="${smallest}"
    reason="larger=main"
  fi

  case "${SWAP_OUTPUTS}" in
    1|yes|true|on)
      if [[ -z "${OUTPUT}" ]]; then OUTPUT="${pad_cand}"; fi
      if [[ -z "${PAD_OUTPUT}" ]]; then PAD_OUTPUT="${main_cand}"; fi
      ;;
    *)
      if [[ -z "${OUTPUT}" ]]; then OUTPUT="${main_cand}"; fi
      if [[ -z "${PAD_OUTPUT}" ]]; then PAD_OUTPUT="${pad_cand}"; fi
      ;;
  esac
  echo "auto-assign: main=${OUTPUT} pad=${PAD_OUTPUT} swap=${SWAP_OUTPUTS} (${reason})"
}

apply_geom_to_vars() {
  local geom="$1"
  local prefix="$2"
  [[ -z "${geom}" ]] && return 0
  # shellcheck disable=SC2086
  set -- ${geom}
  local w="${1:-}" h="${2:-}" x="${3:-}" y="${4:-}"
  if [[ "${prefix}" == "main" ]]; then
    if [[ -z "${POSITION}" && -n "${x}" && -n "${y}" ]]; then
      POSITION="${x},${y}"
    fi
    if [[ "${AUTO_SIZE}" == "1" && -z "${SIZE}" && -n "${w}" && -n "${h}" ]]; then
      SIZE="${w}x${h}"
    fi
  else
    if [[ -z "${PAD_POSITION}" && -n "${x}" && -n "${y}" ]]; then
      PAD_POSITION="${x},${y}"
    fi
    if [[ "${AUTO_SIZE}" == "1" && -z "${PAD_SIZE}" && -n "${w}" && -n "${h}" ]]; then
      PAD_SIZE="${w}x${h}"
    fi
  fi
}

# 前回異常終了の「復元しますか」で真っ白／詰まりになるのを防ぐ
sanitize_chromium_profile() {
  local profile="$1"
  mkdir -p "${profile}/Default"
  local prefs="${profile}/Default/Preferences"
  local state="${profile}/Local State"
  if [[ -f "${prefs}" ]]; then
    sed -i \
      -e 's/"exited_cleanly":\s*false/"exited_cleanly":true/g' \
      -e 's/"exit_type":\s*"[^"]*"/"exit_type":"Normal"/g' \
      "${prefs}" 2>/dev/null || true
  fi
  if [[ -f "${state}" ]]; then
    sed -i 's/"exited_cleanly":\s*false/"exited_cleanly":true/g' "${state}" 2>/dev/null || true
  fi
}

# 本体出力を primary にする（DSI が primary だと両方サブに付きやすい）
set_output_primary() {
  local out="$1"
  [[ -z "${out}" ]] && return 0
  case "${SET_PRIMARY}" in
    0|no|false|off) return 0 ;;
  esac
  export DISPLAY="${DISPLAY:-:0}"
  if command -v xrandr >/dev/null 2>&1; then
    if DISPLAY="${DISPLAY}" xrandr --output "${out}" --primary 2>/dev/null; then
      echo "xrandr primary -> ${out}"
    else
      echo "warn: xrandr --primary ${out} に失敗（続行）"
    fi
  fi
}

# パッド出力を一時 OFF（本体起動中は HDMI のみにしてマップ先を強制）
output_off() {
  local out="$1"
  [[ -z "${out}" ]] && return 1
  if command -v wlr-randr >/dev/null 2>&1; then
    if wlr-randr --output "${out}" --off 2>/dev/null; then
      echo "wlr-randr off ${out}"
      return 0
    fi
  fi
  export DISPLAY="${DISPLAY:-:0}"
  if command -v xrandr >/dev/null 2>&1; then
    if DISPLAY="${DISPLAY}" xrandr --output "${out}" --off 2>/dev/null; then
      echo "xrandr off ${out}"
      return 0
    fi
  fi
  echo "warn: ${out} を OFF にできない（wlr-randr / xrandr を確認）"
  return 1
}

# パッド出力を ON に戻す（座標は "X,Y"、サイズは "WxH"）
output_on_at() {
  local out="$1"
  local pos="${2:-}"
  local size="${3:-}"
  [[ -z "${out}" ]] && return 1
  local x y
  x="${pos%,*}"
  y="${pos#*,}"
  if command -v wlr-randr >/dev/null 2>&1; then
    if [[ -n "${pos}" && "${x}" =~ ^[0-9]+$ && "${y}" =~ ^[0-9]+$ ]]; then
      if wlr-randr --output "${out}" --on --pos "${x},${y}" 2>/dev/null; then
        echo "wlr-randr on ${out} @ ${x},${y}"
        return 0
      fi
    fi
    if wlr-randr --output "${out}" --on 2>/dev/null; then
      echo "wlr-randr on ${out}"
      return 0
    fi
  fi
  export DISPLAY="${DISPLAY:-:0}"
  if command -v xrandr >/dev/null 2>&1; then
    if [[ -n "${pos}" && "${x}" =~ ^[0-9]+$ && "${y}" =~ ^[0-9]+$ ]]; then
      if [[ -n "${size}" && "${size}" == *x* ]]; then
        if DISPLAY="${DISPLAY}" xrandr --output "${out}" --mode "${size}" --pos "${x}x${y}" 2>/dev/null; then
          echo "xrandr on ${out} mode=${size} @ ${x}x${y}"
          return 0
        fi
      fi
      if DISPLAY="${DISPLAY}" xrandr --output "${out}" --auto --pos "${x}x${y}" 2>/dev/null; then
        echo "xrandr on ${out} auto @ ${x}x${y}"
        return 0
      fi
    fi
    if DISPLAY="${DISPLAY}" xrandr --output "${out}" --auto 2>/dev/null; then
      echo "xrandr on ${out} auto"
      return 0
    fi
  fi
  echo "warn: ${out} を ON に戻せない"
  return 1
}

restore_pad_output_if_needed() {
  if (( PAD_WAS_OFF == 1 )) && [[ -n "${PAD_OUTPUT:-}" ]]; then
    echo "cleanup: restore pad output ${PAD_OUTPUT}"
    output_on_at "${PAD_OUTPUT}" "${PAD_POSITION:-}" "${PAD_PIN_SIZE:-${PAD_SIZE:-}}" || true
    PAD_WAS_OFF=0
  fi
}
trap restore_pad_output_if_needed EXIT

# labwc 等ではフルスクリーンが「ポインタのある出力」に付きやすい
# size があればその出力の中央へ（"WxH"）
warp_pointer_to_pos() {
  local pos="$1"
  local size="${2:-}"
  [[ -z "${pos}" ]] && return 0
  local x y w h
  x="${pos%,*}"
  y="${pos#*,}"
  [[ -z "${x}" || -z "${y}" ]] && return 0
  if [[ -n "${size}" && "${size}" == *x* ]]; then
    w="${size%x*}"
    h="${size#*x}"
    if [[ "${x}" =~ ^[0-9]+$ && "${y}" =~ ^[0-9]+$ && "${w}" =~ ^[0-9]+$ && "${h}" =~ ^[0-9]+$ ]]; then
      x=$((x + w / 2))
      y=$((y + h / 2))
    fi
  elif [[ "${x}" =~ ^[0-9]+$ && "${y}" =~ ^[0-9]+$ ]]; then
    x=$((x + 120))
    y=$((y + 120))
  fi
  if command -v xdotool >/dev/null 2>&1; then
    DISPLAY="${DISPLAY:-:0}" xdotool mousemove --sync "${x}" "${y}" 2>/dev/null || \
      DISPLAY="${DISPLAY:-:0}" xdotool mousemove "${x}" "${y}" 2>/dev/null || true
  elif command -v wlrctl >/dev/null 2>&1; then
    wlrctl pointer move "${x}" "${y}" 2>/dev/null || true
  fi
}

# Chromium ウィンドウが少なくとも1つ見えるまで待つ
wait_for_pid_window() {
  local pid="$1"
  local timeout_sec="${2:-20}"
  local i=0
  if ! command -v xdotool >/dev/null 2>&1; then
    sleep "${timeout_sec}"
    return 0
  fi
  export DISPLAY="${DISPLAY:-:0}"
  while (( i < timeout_sec )); do
    if xdotool search --pid "${pid}" 2>/dev/null | grep -q .; then
      echo "window ready for pid=${pid} (${i}s)"
      return 0
    fi
    sleep 1
    i=$((i + 1))
  done
  echo "warn: pid=${pid} のウィンドウ待ちがタイムアウト（${timeout_sec}s）"
  return 1
}

# Chromium ウィンドウを指定座標へ押し戻す（サブに吸われた本体の救済）
pin_pid_to_pos() {
  local pid="$1"
  local pos="$2"
  local size="$3"
  [[ -z "${pid}" || -z "${pos}" ]] && return 0
  if ! command -v xdotool >/dev/null 2>&1; then
    return 0
  fi
  local x y w h
  x="${pos%,*}"
  y="${pos#*,}"
  [[ "${x}" =~ ^[0-9]+$ && "${y}" =~ ^[0-9]+$ ]] || return 0
  export DISPLAY="${DISPLAY:-:0}"
  local wid
  for wid in $(xdotool search --pid "${pid}" 2>/dev/null); do
    # いったんフルスクリーン解除→移動→再フルスクリーン（labwc/Xwayland 向け）
    wmctrl -i -r "${wid}" -b remove,fullscreen 2>/dev/null || true
    xdotool windowmove "${wid}" "${x}" "${y}" 2>/dev/null || true
    if [[ -n "${size}" && "${size}" == *x* ]]; then
      w="${size%x*}"
      h="${size#*x}"
      if [[ "${w}" =~ ^[0-9]+$ && "${h}" =~ ^[0-9]+$ ]]; then
        xdotool windowsize "${wid}" "${w}" "${h}" 2>/dev/null || true
      fi
    fi
    wmctrl -i -r "${wid}" -b add,fullscreen 2>/dev/null || true
  done
}

CONNECTED_N="$(count_connected)"
USER_MAIN_OUTPUT="${TCR_KIOSK_OUTPUT:-}"
USER_PAD_OUTPUT="${TCR_PAD_OUTPUT:-}"

# 出力名が未指定なら面積で割当（primary 依存をやめる＝サブが primary でも客面を本体に）
if [[ -z "${OUTPUT}" || -z "${PAD_OUTPUT}" ]]; then
  auto_assign_outputs
fi
# 両方とも明示指定＋SWAP → 名前を入れ替え（自動割当側は auto_assign 内で処理済み）
case "${SWAP_OUTPUTS}" in
  1|yes|true|on)
    if [[ -n "${USER_MAIN_OUTPUT}" && -n "${USER_PAD_OUTPUT}" ]]; then
      OUTPUT="${USER_PAD_OUTPUT}"
      PAD_OUTPUT="${USER_MAIN_OUTPUT}"
      echo "swap explicit outputs: main=${OUTPUT} pad=${PAD_OUTPUT}"
    fi
    ;;
esac

MAIN_OUTPUT_NAME="$(resolve_output_name "${OUTPUT}")"
# 手指定の POSITION が残っていると古い座標のままになるので、未指定時は出力から再計算
if [[ -z "${TCR_KIOSK_POSITION:-}" ]]; then
  POSITION=""
fi
if [[ -z "${TCR_PAD_POSITION:-}" ]]; then
  PAD_POSITION=""
fi
MAIN_GEOM="$(resolve_geom_for_output "${MAIN_OUTPUT_NAME}")"
apply_geom_to_vars "${MAIN_GEOM}" main

LAUNCH_PAD=0
case "${PAD_MODE}" in
  1|yes|true|on) LAUNCH_PAD=1 ;;
  0|no|false|off) LAUNCH_PAD=0 ;;
  *)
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
  if [[ -z "${PAD_POSITION}" ]]; then
    echo "warn: パッド用モニタの座標が取れません。TCR_PAD_OUTPUT / TCR_PAD_POSITION を指定してください。"
    LAUNCH_PAD=0
  elif [[ -n "${POSITION}" && "${PAD_POSITION}" == "${POSITION}" ]]; then
    echo "warn: パッド座標が本体と同じです。TCR_PAD_OUTPUT を確認してください。"
    LAUNCH_PAD=0
  fi
fi

build_args() {
  local pos="$1"
  local size="$2"
  local profile="$3"
  local wm_class="${4:-}"
  CHROME_ARGS=(
    --kiosk
    --noerrdialogs
    --disable-infobars
    --disable-session-crashed-bubble
    --disable-restore-session-state
    --check-for-update-interval=31536000
    --no-first-run
    # 自動ログイン＋キオスクで「Unlock keyring」待ちになり白画面／固まりになるのを防ぐ
    --password-store=basic
    --use-mock-keyring
    --user-data-dir="${profile}"
  )
  if [[ -n "${wm_class}" ]]; then
    CHROME_ARGS+=(--class="${wm_class}")
  fi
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

# 以前はデュアル時に ozone=x11 を自動強制していたが、環境によっては白画面になる。
# 配置は window-position / ポインタ / xdotool に任せ、x11 強制は明示時のみ。
case "${FORCE_X11}" in
  1|yes|true|on)
    if (( LAUNCH_PAD == 1 )) && [[ "${OZONE}" == "auto" ]]; then
      OZONE="x11"
      echo "dual display: ozone forced to x11 (TCR_KIOSK_FORCE_X11=1)"
    fi
    ;;
esac

# ピン留め用に幾何からサイズを控える（--window-size は付けないが移動後に使う）
MAIN_PIN_SIZE="${SIZE}"
PAD_PIN_SIZE="${PAD_SIZE}"
if [[ -z "${MAIN_PIN_SIZE}" && -n "${MAIN_GEOM}" ]]; then
  # shellcheck disable=SC2086
  set -- ${MAIN_GEOM}
  MAIN_PIN_SIZE="${1}x${2}"
fi
if [[ -z "${PAD_PIN_SIZE}" && -n "${PAD_GEOM:-}" ]]; then
  # shellcheck disable=SC2086
  set -- ${PAD_GEOM}
  PAD_PIN_SIZE="${1}x${2}"
fi

# blank 前後で座標が空にならないよう、消す前の値を保持する
SAVED_MAIN_POSITION="${POSITION}"
SAVED_MAIN_PIN_SIZE="${MAIN_PIN_SIZE}"
SAVED_PAD_POSITION="${PAD_POSITION}"
SAVED_PAD_PIN_SIZE="${PAD_PIN_SIZE}"

MAIN_PROFILE="${CONFIG_DIR}/chromium-kiosk"
PAD_PROFILE="${CONFIG_DIR}/chromium-pad"
sanitize_chromium_profile "${MAIN_PROFILE}"
sanitize_chromium_profile "${PAD_PROFILE}"

build_args "${POSITION}" "${SIZE}" "${MAIN_PROFILE}" "tcr-kiosk-main"
MAIN_ARGS=("${CHROME_ARGS[@]}")

echo "session DISPLAY=${DISPLAY:-} WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-} ozone=${OZONE}"
echo "main: ${APP_URL} pos=${POSITION:--} size=${SIZE:--} output=${MAIN_OUTPUT_NAME:--} connected=${CONNECTED_N} pad_mode=${PAD_MODE}"
echo "pin: main_size=${MAIN_PIN_SIZE:--} pad_output=${PAD_OUTPUT:--} pad_pos=${PAD_POSITION:--} blank_pad=${BLANK_PAD}"

# 本体起動中はパッド出力を消す → 唯一の画面＝HDMI にフルスクリーンが付く
BLANK_PAD_ENABLED=0
case "${BLANK_PAD}" in
  1|yes|true|on) BLANK_PAD_ENABLED=1 ;;
esac
if (( LAUNCH_PAD == 1 && BLANK_PAD_ENABLED == 1 )) && [[ -n "${PAD_OUTPUT}" ]]; then
  if output_off "${PAD_OUTPUT}"; then
    PAD_WAS_OFF=1
    sleep 1
    # 出力構成が変わったので本体座標を取り直す（取れなければ blank 前の座標を使う）
    if [[ -z "${TCR_KIOSK_POSITION:-}" ]]; then
      POSITION=""
      MAIN_GEOM="$(resolve_geom_for_output "${MAIN_OUTPUT_NAME}")"
      apply_geom_to_vars "${MAIN_GEOM}" main
      if [[ -z "${POSITION}" && -n "${SAVED_MAIN_POSITION}" ]]; then
        POSITION="${SAVED_MAIN_POSITION}"
      fi
      if [[ -n "${MAIN_GEOM}" ]]; then
        # shellcheck disable=SC2086
        set -- ${MAIN_GEOM}
        MAIN_PIN_SIZE="${1}x${2}"
      elif [[ -z "${MAIN_PIN_SIZE}" && -n "${SAVED_MAIN_PIN_SIZE}" ]]; then
        MAIN_PIN_SIZE="${SAVED_MAIN_PIN_SIZE}"
      fi
    fi
    echo "after pad-off: main pos=${POSITION:--} size=${MAIN_PIN_SIZE:--}"
    # build_args を座標更新後にもう一度
    build_args "${POSITION}" "${SIZE}" "${MAIN_PROFILE}" "tcr-kiosk-main"
    MAIN_ARGS=("${CHROME_ARGS[@]}")
  fi
fi

set_output_primary "${MAIN_OUTPUT_NAME}"
warp_pointer_to_pos "${POSITION:-0,0}" "${MAIN_PIN_SIZE}"
sleep 1
"${CHROMIUM}" "${MAIN_ARGS[@]}" --app="${APP_URL}" &
MAIN_PID=$!

sleep 2
if ! kill -0 "${MAIN_PID}" 2>/dev/null; then
  echo "error: 本体 Chromium が起動直後に終了しました。kiosk.log / プロファイルを確認してください。"
  echo "===== $(date -Iseconds 2>/dev/null || date) tcr-kiosk end (main failed) ====="
  exit 1
fi
wait_for_pid_window "${MAIN_PID}" 25 || true
pin_pid_to_pos "${MAIN_PID}" "${POSITION}" "${MAIN_PIN_SIZE}"
set_output_primary "${MAIN_OUTPUT_NAME}"

PAD_PID=""
if (( LAUNCH_PAD == 1 )); then
  if [[ "${PAD_DELAY_SEC}" =~ ^[0-9]+$ ]] && (( PAD_DELAY_SEC > 0 )); then
    echo "wait ${PAD_DELAY_SEC}s for main to settle on ${MAIN_OUTPUT_NAME:-main} before pad..."
    end=$((SECONDS + PAD_DELAY_SEC))
    while (( SECONDS < end )); do
      if ! kill -0 "${MAIN_PID}" 2>/dev/null; then
        echo "error: 本体 Chromium がパッド起動前に終了しました。"
        echo "===== $(date -Iseconds 2>/dev/null || date) tcr-kiosk end (main died) ====="
        exit 1
      fi
      set_output_primary "${MAIN_OUTPUT_NAME}"
      warp_pointer_to_pos "${POSITION:-0,0}" "${MAIN_PIN_SIZE}"
      pin_pid_to_pos "${MAIN_PID}" "${POSITION}" "${MAIN_PIN_SIZE}"
      sleep 1
    done
  fi

  # パッド出力を復帰してからパッドを起動
  if (( PAD_WAS_OFF == 1 )); then
    # blank 前の座標を優先（復帰直後は xrandr が空を返すことがある）
    if [[ -z "${PAD_POSITION}" && -n "${SAVED_PAD_POSITION}" ]]; then
      PAD_POSITION="${SAVED_PAD_POSITION}"
    fi
    if [[ -z "${PAD_PIN_SIZE}" && -n "${SAVED_PAD_PIN_SIZE}" ]]; then
      PAD_PIN_SIZE="${SAVED_PAD_PIN_SIZE}"
    fi
    output_on_at "${PAD_OUTPUT}" "${PAD_POSITION}" "${PAD_PIN_SIZE:-${PAD_SIZE:-}}" || true
    PAD_WAS_OFF=0
    sleep 2
    # 復帰後に取れれば座標を更新。空なら saved を維持（消さない）
    if [[ -z "${TCR_PAD_POSITION:-}" ]]; then
      NEW_PAD_GEOM="$(resolve_geom_for_output "${PAD_OUTPUT}")"
      if [[ -n "${NEW_PAD_GEOM}" ]]; then
        PAD_POSITION=""
        apply_geom_to_vars "${NEW_PAD_GEOM}" pad
        PAD_GEOM="${NEW_PAD_GEOM}"
        # shellcheck disable=SC2086
        set -- ${NEW_PAD_GEOM}
        PAD_PIN_SIZE="${1}x${2}"
      elif [[ -z "${PAD_POSITION}" && -n "${SAVED_PAD_POSITION}" ]]; then
        PAD_POSITION="${SAVED_PAD_POSITION}"
        PAD_PIN_SIZE="${SAVED_PAD_PIN_SIZE:-${PAD_PIN_SIZE}}"
      fi
    fi
    echo "after pad-on: pad pos=${PAD_POSITION:--} size=${PAD_PIN_SIZE:--}"
  fi

  if [[ -z "${PAD_POSITION}" ]]; then
    echo "warn: パッド座標が空のため起動を中止（本体のみ継続）。TCR_PAD_OUTPUT / TCR_PAD_POSITION を確認。"
  else
    build_args "${PAD_POSITION}" "${PAD_SIZE}" "${PAD_PROFILE}" "tcr-kiosk-pad"
    PAD_ARGS=("${CHROME_ARGS[@]}")
    echo "pad:  ${PAD_URL} pos=${PAD_POSITION:--} size=${PAD_SIZE:--} output=${PAD_OUTPUT:-}"
    # 本体はポインタを動かさず座標だけ押し戻し（ポインタを本体へ戻すとパッドがHDMIへ吸われる）
    pin_pid_to_pos "${MAIN_PID}" "${POSITION}" "${MAIN_PIN_SIZE}"
    warp_pointer_to_pos "${PAD_POSITION}" "${PAD_PIN_SIZE}"
    sleep 0.5
    "${CHROMIUM}" "${PAD_ARGS[@]}" --app="${PAD_URL}" &
    PAD_PID=$!
    sleep 2
    if ! kill -0 "${PAD_PID}" 2>/dev/null; then
      echo "warn: パッド Chromium が起動に失敗。本体のみ継続します。"
      PAD_PID=""
    else
      wait_for_pid_window "${PAD_PID}" 15 || true
      # パッド定着中はポインタを DSI に置き続け、本体へワープしない
      for _ in 1 2 3 4 5 6 7 8; do
        warp_pointer_to_pos "${PAD_POSITION}" "${PAD_PIN_SIZE}"
        pin_pid_to_pos "${PAD_PID}" "${PAD_POSITION}" "${PAD_PIN_SIZE}"
        pin_pid_to_pos "${MAIN_PID}" "${POSITION}" "${MAIN_PIN_SIZE}"
        sleep 1
      done
      set_output_primary "${MAIN_OUTPUT_NAME}"
      # 最終ピンのみ（ポインタは動かさない＝パッドを HDMI に引き戻さない）
      pin_pid_to_pos "${MAIN_PID}" "${POSITION}" "${MAIN_PIN_SIZE}"
      pin_pid_to_pos "${PAD_PID}" "${PAD_POSITION}" "${PAD_PIN_SIZE}"
    fi
  fi
fi

# 本体を主寿命にする。パッドだけ落ちても本体は残す。
wait "${MAIN_PID}" 2>/dev/null || true
if [[ -n "${PAD_PID}" ]]; then
  kill "${PAD_PID}" 2>/dev/null || true
  wait "${PAD_PID}" 2>/dev/null || true
fi

echo "===== $(date -Iseconds 2>/dev/null || date) tcr-kiosk end ====="
