/** 操作 QR / Code128 / キー共通コマンド */

export const CMD_PREFIX = "TCR:CMD:";

export type DigitChar =
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9";

export type AppCommand =
  | "START"
  | "MEMBER:YES"
  | "MEMBER:NO"
  | "CHECKOUT"
  | "UNDO"
  | "CLEAR"
  | "PAY:CASH"
  | "PAY:QR"
  | "PAY:CPM"
  | "PAY:MPM"
  /** スマホ画面読み取り待ちで、客の決済コードの代わりに読むデモ用 */
  | "PAY:CPM:OK"
  | "CONFIRM"
  | "SETTINGS"
  | "SOUND"
  /** 宅内プロキシの起動確認（桁欠け復旧・接続復旧用） */
  | "PROXY:CHECK"
  | "BACKSPACE"
  | "ABORT"
  /** 電源オフ（確認ダイアログ→localhost proxy） */
  | "SHUTDOWN"
  | "STAFF:CALL"
  | "STAFF:ACK"
  | `DIGIT:${DigitChar}`;

const BASE_COMMANDS = [
  "START",
  "MEMBER:YES",
  "MEMBER:NO",
  "CHECKOUT",
  "UNDO",
  "CLEAR",
  "PAY:CASH",
  "PAY:QR",
  "PAY:CPM",
  "PAY:MPM",
  "PAY:CPM:OK",
  "CONFIRM",
  "SETTINGS",
  "SOUND",
  "PROXY:CHECK",
  "BACKSPACE",
  "ABORT",
  "SHUTDOWN",
  "STAFF:CALL",
  "STAFF:ACK",
] as const;

const COMMAND_SET = new Set<string>([
  ...BASE_COMMANDS,
  ..."0123456789".split("").map((d) => `DIGIT:${d}`),
]);

export function isCommandPayload(text: string): boolean {
  const t = text.trim().toUpperCase();
  return t.startsWith(CMD_PREFIX);
}

export function parseCommand(text: string): AppCommand | null {
  const t = text.trim().toUpperCase();
  if (!t.startsWith(CMD_PREFIX)) return null;
  const rest = t.slice(CMD_PREFIX.length);
  if (COMMAND_SET.has(rest)) return rest as AppCommand;
  return null;
}

/**
 * スキャナの逐次入力向け。いまの文字列が他コマンドの接頭辞ならまだ確定しない。
 * 例: PAY:CPM は PAY:CPM:OK の手前なので即確定しない。
 */
export function parseCompleteCommand(text: string): AppCommand | null {
  const cmd = parseCommand(text);
  if (!cmd) return null;
  const rest = text.trim().toUpperCase().slice(CMD_PREFIX.length);
  for (const candidate of COMMAND_SET) {
    if (candidate !== rest && candidate.startsWith(rest)) {
      return null;
    }
  }
  return cmd;
}

export function commandPayload(cmd: AppCommand): string {
  return `${CMD_PREFIX}${cmd}`;
}

export function isDigitCommand(
  cmd: AppCommand,
): cmd is `DIGIT:${DigitChar}` {
  return cmd.startsWith("DIGIT:");
}

export function digitFromCommand(cmd: `DIGIT:${DigitChar}`): DigitChar {
  return cmd.slice(6) as DigitChar;
}

export type OpSheetGroup = "flow" | "action" | "digit";

/** 印刷・表示用の操作一覧（キー／スキャナ操作と対応） */
export const OPERATION_SHEET_LIST: {
  label: string;
  cmd: AppCommand;
  key: string;
  group: OpSheetGroup;
}[] = [
  {
    label: "会計開始（レジ袋／マイバッグ）",
    cmd: "START",
    key: "Enter",
    group: "flow",
  },
  { label: "ポイントカードあり", cmd: "MEMBER:YES", key: "Y", group: "flow" },
  { label: "ポイントカードなし", cmd: "MEMBER:NO", key: "N", group: "flow" },
  { label: "会計", cmd: "CHECKOUT", key: "A", group: "action" },
  {
    label: "戻る／行選択取消（店員解除後）",
    cmd: "UNDO",
    key: "Esc",
    group: "action",
  },
  {
    label: "全クリア（店員解除後・確認あり）",
    cmd: "CLEAR",
    key: "C",
    group: "action",
  },
  { label: "現金", cmd: "PAY:CASH", key: "M", group: "action" },
  { label: "キャッシュレス", cmd: "PAY:QR", key: "Q", group: "action" },
  {
    // 表示: 客のスマホ画面をスキャナで読む（内部 CPM / キー1）
    label: "スマホ画面を読み取り（旧CPM）",
    cmd: "PAY:CPM",
    key: "1",
    group: "action",
  },
  {
    // 表示: 画面コードを客のカメラで読む（内部 MPM / キー2）
    label: "カメラで読み取り（旧MPM）",
    cmd: "PAY:MPM",
    key: "2",
    group: "action",
  },
  {
    // スマホ画面読み取り待ちで、客の決済QRの代わりに読む
    label: "スマホ決済コード（デモ・客画面の代わり）",
    cmd: "PAY:CPM:OK",
    key: "（読取）",
    group: "action",
  },
  { label: "お預かり確定／読取完了", cmd: "CONFIRM", key: "Enter", group: "action" },
  { label: "効果音", cmd: "SOUND", key: "S", group: "action" },
  {
    label: "プロキシ起動確認",
    cmd: "PROXY:CHECK",
    key: "（コード／パッド）",
    group: "action",
  },
  { label: "管理メニュー", cmd: "SETTINGS", key: ",", group: "action" },
  { label: "中断（確認→待ち受けへ）", cmd: "ABORT", key: "X", group: "action" },
  {
    label: "シャットダウン（確認→電源オフ）",
    cmd: "SHUTDOWN",
    key: "（コード）",
    group: "action",
  },
  { label: "店員を呼ぶ", cmd: "STAFF:CALL", key: "H", group: "action" },
  { label: "店員呼出の解除", cmd: "STAFF:ACK", key: "（管理）", group: "action" },
  { label: "0", cmd: "DIGIT:0", key: "0", group: "digit" },
  { label: "1", cmd: "DIGIT:1", key: "1", group: "digit" },
  { label: "2", cmd: "DIGIT:2", key: "2", group: "digit" },
  { label: "3", cmd: "DIGIT:3", key: "3", group: "digit" },
  { label: "4", cmd: "DIGIT:4", key: "4", group: "digit" },
  { label: "5", cmd: "DIGIT:5", key: "5", group: "digit" },
  { label: "6", cmd: "DIGIT:6", key: "6", group: "digit" },
  { label: "7", cmd: "DIGIT:7", key: "7", group: "digit" },
  { label: "8", cmd: "DIGIT:8", key: "8", group: "digit" },
  { label: "9", cmd: "DIGIT:9", key: "9", group: "digit" },
  { label: "1文字消す", cmd: "BACKSPACE", key: "Backspace", group: "digit" },
];

/** @deprecated 互換エイリアス — action グループのみ */
export const OPERATION_QR_LIST = OPERATION_SHEET_LIST.filter(
  (x) => x.group === "action",
).map(({ label, cmd, key }) => ({ label, cmd, key }));
