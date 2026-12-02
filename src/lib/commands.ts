/** 操作 QR / キー共通コマンド */

export const CMD_PREFIX = "TCR:CMD:";

export type AppCommand =
  | "CHECKOUT"
  | "UNDO"
  | "CLEAR"
  | "PAY:CASH"
  | "PAY:QR"
  | "CONFIRM"
  | "SETTINGS"
  | "SOUND";

const COMMAND_SET = new Set<string>([
  "CHECKOUT",
  "UNDO",
  "CLEAR",
  "PAY:CASH",
  "PAY:QR",
  "CONFIRM",
  "SETTINGS",
  "SOUND",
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

export function commandPayload(cmd: AppCommand): string {
  return `${CMD_PREFIX}${cmd}`;
}

/** 印刷・表示用の操作 QR 一覧 */
export const OPERATION_QR_LIST: { label: string; cmd: AppCommand; key: string }[] =
  [
    { label: "会計", cmd: "CHECKOUT", key: "A" },
    { label: "取消", cmd: "UNDO", key: "Esc" },
    { label: "全クリア", cmd: "CLEAR", key: "C" },
    { label: "現金", cmd: "PAY:CASH", key: "M" },
    { label: "キャッシュレス", cmd: "PAY:QR", key: "Q" },
    { label: "預かり確定", cmd: "CONFIRM", key: "Enter" },
  ];
