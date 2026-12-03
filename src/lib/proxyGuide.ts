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
#    Mac/Linux/Pi:
export YAHOO_CLIENT_ID=あなたのClientID
#    Windows (cmd): set YAHOO_CLIENT_ID=あなたのClientID
#    Windows (PowerShell): $env:YAHOO_CLIENT_ID="あなたのClientID"
#    または: cp local_proxy/config.local.example.json local_proxy/config.local.json を編集
# 3) リポジトリルートで起動
cd toy-cash-register   # 展開先に合わせて変更
python3 -m local_proxy
# 4) ブラウザの管理メニューで「起動確認」→ 成功なら URL 保存＆外部DB補助 ON
# 既定: ${DEFAULT_LOCAL_PROXY_URL}
`;

/** 起動コマンドに埋め込むときのプレースホルダ（未入力時） */
export const YAHOO_CLIENT_ID_PLACEHOLDER = "あなたのClientID";

/** ターミナルへ貼る起動コマンド（Client ID を埋め込み） */
export function buildProxyStartCmd(clientId: string): string {
  const id = clientId.trim() || YAHOO_CLIENT_ID_PLACEHOLDER;
  return `export YAHOO_CLIENT_ID=${id}
python3 -m local_proxy`;
}

/** @deprecated 互換。新規は buildProxyStartCmd を使う */
export const PROXY_START_CMD = buildProxyStartCmd("");

export interface ProxyHealthResult {
  ok: boolean;
  yahoo?: boolean;
  checkedUrl: string;
  error?: string;
}

/** 設定URL（空なら既定 127.0.0.1:8787）へ GET /health */
export async function checkProxyHealth(
  apiBaseUrl: string,
): Promise<ProxyHealthResult> {
  const base = (apiBaseUrl.trim() || DEFAULT_LOCAL_PROXY_URL).replace(
    /\/?$/,
    "/",
  );
  const checkedUrl = base;
  try {
    const url = new URL("health", base);
    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return {
        ok: false,
        checkedUrl,
        error: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { ok?: boolean; yahoo?: boolean };
    if (!data.ok) {
      return { ok: false, checkedUrl, error: "応答が ok ではありません" };
    }
    return {
      ok: true,
      yahoo: Boolean(data.yahoo),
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
