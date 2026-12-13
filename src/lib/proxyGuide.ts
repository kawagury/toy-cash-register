/** ローカルプロキシ案内・起動確認用の定数とヘルパ */

export const DEFAULT_LOCAL_PROXY_URL = "http://127.0.0.1:8787/";

export const REPO_ZIP_URL =
  "https://github.com/kawagury/toy-cash-register/archive/refs/heads/main.zip";

export const REPO_CLONE_CMD =
  "git clone https://github.com/kawagury/toy-cash-register.git";

export const REPO_PAGE_URL = "https://github.com/kawagury/toy-cash-register";

/** 手順コピー用の短縮テキスト（Mac / Win / Pi 共通） */
export const PROXY_SETUP_SNIPPET = `# ToyCashRegister ローカルプロキシ（短縮）
# 1) 取得: ZIP 展開 or git clone
#    ${REPO_ZIP_URL}
#    ${REPO_CLONE_CMD}
# 2) Client ID（YJDN）を渡す — リポジトリに書かない
#    Mac/Linux/Raspberry Pi OS:
export YAHOO_CLIENT_ID=あなたのClientID
#    Windows (PowerShell):
$env:YAHOO_CLIENT_ID='あなたのClientID'
#    Windows (cmd): set YAHOO_CLIENT_ID=あなたのClientID
#    または: local_proxy/config.local.example.json をコピーして編集
# 3) リポジトリルートで起動（certifi は Yahoo HTTPS の保険）
cd toy-cash-register   # 展開先に合わせて変更
#    Raspberry Pi OS / Debian系 Linux（PEP 668: システムの pip 禁止 → venv）:
#    初回のみ: sudo apt install -y python3-venv python3-pip
python3 -m venv .venv-proxy
.venv-proxy/bin/pip install -r local_proxy/requirements.txt
.venv-proxy/bin/python -m local_proxy
#    Mac:
python3 -m pip install -r local_proxy/requirements.txt
python3 -m local_proxy
#    Windows (PowerShell):
python -m pip install -r local_proxy/requirements.txt
python -m local_proxy
# 4) ブラウザの管理メニューで「起動確認」→ 成功なら URL 保存＆外部DB補助 ON
#    /health の certifi:true なら CA 束は準備済み
# 既定: ${DEFAULT_LOCAL_PROXY_URL}
`;

/** 起動コマンドに埋め込むときのプレースホルダ（未入力時） */
export const YAHOO_CLIENT_ID_PLACEHOLDER = "あなたのClientID";

/** 起動コマンドの対象 OS（画面で切り替え） */
export type ProxyTargetOs = "windows" | "mac" | "linux" | "raspios";

export const PROXY_TARGET_OS_OPTIONS: ReadonlyArray<{
  id: ProxyTargetOs;
  label: string;
}> = [
  { id: "windows", label: "Windows（PowerShell）" },
  { id: "mac", label: "Mac" },
  { id: "linux", label: "Linux" },
  { id: "raspios", label: "Raspberry Pi OS" },
];

export function isProxyTargetOs(value: unknown): value is ProxyTargetOs {
  return (
    value === "windows" ||
    value === "mac" ||
    value === "linux" ||
    value === "raspios"
  );
}

/** ブラウザの OS から既定の対象を推定（Pi は Linux と区別しにくいので linux） */
export function detectProxyTargetOs(): ProxyTargetOs {
  const platform = navigator.platform || "";
  const ua = navigator.userAgent || "";
  if (/Win/i.test(platform) || /Windows/i.test(ua)) return "windows";
  if (/Mac/i.test(platform) || /Mac OS/i.test(ua)) return "mac";
  if (/Linux/i.test(platform) || /Linux/i.test(ua)) return "linux";
  return "mac";
}

export function proxyTargetOsLabel(os: ProxyTargetOs): string {
  return PROXY_TARGET_OS_OPTIONS.find((o) => o.id === os)?.label ?? os;
}

function escapePowerShellSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}

/** ターミナルへ貼る起動コマンド（Client ID と対象 OS に合わせる） */
export function buildProxyStartCmd(
  clientId: string,
  os: ProxyTargetOs = detectProxyTargetOs(),
): string {
  const id = clientId.trim() || YAHOO_CLIENT_ID_PLACEHOLDER;
  if (os === "windows") {
    return `$env:YAHOO_CLIENT_ID='${escapePowerShellSingleQuoted(id)}'
python -m pip install -r local_proxy/requirements.txt
python -m local_proxy`;
  }
  // Raspberry Pi OS / Debian 系は PEP 668 でシステム pip 禁止 → venv
  if (os === "raspios" || os === "linux") {
    return `# 初回のみ必要なら: sudo apt install -y python3-venv python3-pip
export YAHOO_CLIENT_ID=${id}
python3 -m venv .venv-proxy
.venv-proxy/bin/pip install -r local_proxy/requirements.txt
.venv-proxy/bin/python -m local_proxy`;
  }
  // Mac（bash・zsh）
  return `export YAHOO_CLIENT_ID=${id}
python3 -m pip install -r local_proxy/requirements.txt
python3 -m local_proxy`;
}

/** GitHub Pages のキオスク既定 URL */
export const PI_KIOSK_APP_URL =
  "https://kawagury.github.io/toy-cash-register/";

/**
 * Pi で proxy＋キオスク自動起動を入れるコマンド（コピー用）。
 * ブラウザ権限では systemd／autostart を触れないため、ターミナルで1回実行する。
 */
export function buildPiAutostartInstallCmd(repoDir = "~/toy-cash-register"): string {
  return `# Raspberry Pi: ページ（Chromium キオスク）＋ local_proxy 自動起動
# 事前: リポジトリ取得。Yahoo なら local_proxy/config.local.json に Client ID
# 画面の縦回転は OS のディスプレイ設定で（このスクリプトでは触らない）
# 推奨: sudo apt install -y xdotool wmctrl
# 2画面例（HDMI＝本体 / DSI＝パッド）:
#   TCR_KIOSK_OUTPUT=HDMI-A-2 TCR_PAD_OUTPUT=DSI-1 bash scripts/pi-autostart/install.sh
cd ${repoDir}
bash scripts/pi-autostart/install.sh
# 完了後に再起動 → proxy ＋ 本体（＋2枚目ならパッド）キオスク`;
}

/** Pi 自動起動の解除コマンド（コピー用） */
export function buildPiAutostartUninstallCmd(
  repoDir = "~/toy-cash-register",
): string {
  return `cd ${repoDir}
bash scripts/pi-autostart/uninstall.sh`;
}

export interface ProxyHealthResult {
  ok: boolean;
  yahoo?: boolean;
  /** プロキシが certifi の CA 束を使っているか（古いプロキシは undefined） */
  certifi?: boolean;
  /** /api/lookup まで疎通できたか（未実施は undefined） */
  lookup?: boolean;
  checkedUrl: string;
  error?: string;
}

/** 末尾スラッシュ付きのプロキシベース URL */
export function normalizeProxyBaseUrl(apiBaseUrl: string): string {
  return (apiBaseUrl.trim() || DEFAULT_LOCAL_PROXY_URL).replace(/\/?$/, "/");
}

/** 実スキャンと同じ待ちに寄せた lookup タイムアウト */
export const PROXY_LOOKUP_WARMUP_TIMEOUT_MS = 25_000;

/**
 * 起動ウォームアップ用の既知コード。
 * デモ JAN は外部 DB に無いことがあるので、実在しやすい ISBN／JAN を使う。
 */
export const LOOKUP_WARMUP_ISBN = "9784101010014";
export const LOOKUP_WARMUP_JANS = [
  "4902102072618",
  "4909411074036",
  "4901777018891",
] as const;

export type ProxyLookupProbeResult = {
  ok: boolean;
  status?: number;
  name?: string;
  error?: string;
};

/**
 * GET /api/lookup の疎通確認。
 * 商品ヒット有無は問わず、200 / 404 ならエンドポイント到達とみなす。
 */
export async function checkProxyLookup(
  apiBaseUrl: string,
): Promise<{ ok: boolean; error?: string }> {
  const probe = await probeProxyLookup(
    apiBaseUrl,
    "4901234567894",
    8000,
  );
  if (probe.status === 200 || probe.status === 404) {
    return { ok: true };
  }
  return { ok: false, error: probe.error ?? "lookup に接続できませんでした" };
}

/** 1件の lookup。到達確認とウォームアップで共用 */
export async function probeProxyLookup(
  apiBaseUrl: string,
  jan: string,
  timeoutMs = PROXY_LOOKUP_WARMUP_TIMEOUT_MS,
): Promise<ProxyLookupProbeResult> {
  const base = normalizeProxyBaseUrl(apiBaseUrl);
  try {
    const url = new URL("api/lookup", base);
    url.searchParams.set("jan", jan);
    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404) {
      return { ok: false, status: 404, error: "商品が見つかりませんでした" };
    }
    if (res.status !== 200) {
      return { ok: false, status: res.status, error: `lookup HTTP ${res.status}` };
    }
    const data = (await res.json()) as { name?: string };
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name) {
      return { ok: false, status: 200, error: "lookup 応答に商品名がありません" };
    }
    return { ok: true, status: 200, name };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "lookup に接続できませんでした";
    return { ok: false, error: message };
  }
}

/**
 * 実在しやすいコードで 200＋商品名が返るまで試す。
 * Yahoo ありは JAN の 200 を必須（ISBN 成功だけでは完了にしない）。
 * Yahoo なしは ISBN（書籍 API）を先にする。
 */
export async function warmupProxyLookup(
  apiBaseUrl: string,
  yahoo: boolean,
): Promise<ProxyLookupProbeResult & { jan?: string }> {
  const codes = yahoo
    ? [...LOOKUP_WARMUP_JANS]
    : [LOOKUP_WARMUP_ISBN, ...LOOKUP_WARMUP_JANS];
  let lastError = "照会の準備確認に失敗しました";
  for (let i = 0; i < codes.length; i++) {
    const jan = codes[i]!;
    // 初回は実スキャン並みに待ち、以降は短く打ち切る
    const timeoutMs = i === 0 ? PROXY_LOOKUP_WARMUP_TIMEOUT_MS : 12_000;
    const probe = await probeProxyLookup(apiBaseUrl, jan, timeoutMs);
    if (probe.ok) return { ...probe, jan };
    lastError = probe.error ?? lastError;
    // 接続自体が死んでいるときは残りのコードを待たない
    if (probe.status == null) {
      return { ok: false, error: lastError, jan };
    }
  }
  // Yahoo なしで JAN も ISBN もだめなら失敗。Yahoo ありは JAN 全滅で失敗。
  if (!yahoo) {
    return { ok: false, error: lastError };
  }
  return { ok: false, error: lastError };
}

/** 設定URL（空なら既定 127.0.0.1:8787）へ GET /health → 続けて lookup 疎通 */
export async function checkProxyHealth(
  apiBaseUrl: string,
): Promise<ProxyHealthResult> {
  const base = normalizeProxyBaseUrl(apiBaseUrl);
  const checkedUrl = base;
  try {
    const url = new URL("health", base);
    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return {
        ok: false,
        checkedUrl,
        error: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      yahoo?: boolean;
      certifi?: boolean;
    };
    if (!data.ok) {
      return { ok: false, checkedUrl, error: "応答が ok ではありません" };
    }

    const lookup = await checkProxyLookup(base);
    if (!lookup.ok) {
      return {
        ok: false,
        yahoo: Boolean(data.yahoo),
        certifi: typeof data.certifi === "boolean" ? data.certifi : undefined,
        lookup: false,
        checkedUrl,
        error: lookup.error ?? " /api/lookup に到達できません",
      };
    }

    return {
      ok: true,
      yahoo: Boolean(data.yahoo),
      certifi: typeof data.certifi === "boolean" ? data.certifi : undefined,
      lookup: true,
      checkedUrl,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "接続できませんでした";
    return { ok: false, checkedUrl, error: message };
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export type SystemControlAction = "close-kiosk" | "shutdown";

/**
 * 管理画面から localhost proxy 経由でキオスク終了／シャットダウン。
 * Pi のキオスクでは window.close() が効かないため proxy 側でプロセス／電源を扱う。
 */
export async function postSystemControl(
  action: SystemControlAction,
  apiBaseUrl = DEFAULT_LOCAL_PROXY_URL,
): Promise<{ ok: boolean; error?: string }> {
  const base = normalizeProxyBaseUrl(apiBaseUrl);
  const path =
    action === "shutdown" ? "api/system/shutdown" : "api/system/close-kiosk";
  try {
    const res = await fetch(new URL(path, base), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: "{}",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { message?: string; error?: string };
        detail = body.message || body.error || detail;
      } catch {
        /* ignore */
      }
      return { ok: false, error: detail };
    }
    return { ok: true };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "proxy に接続できませんでした";
    return { ok: false, error: message };
  }
}
