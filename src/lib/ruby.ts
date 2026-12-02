/** 子供向け画面用のふりがな（ruby）。管理メニューでは使わない。 */

export function rb(kanji: string, reading: string): string {
  return `<ruby>${kanji}<rp>（</rp><rt>${reading}</rt><rp>）</rp></ruby>`;
}

/** よく使う語のショートカット */
export const R = {
  kaishi: () => rb("開始", "かいし"),
  /** 待受: レジ袋購入 */
  rejiBukuroKounyu: () =>
    "レジ" + rb("袋", "ふくろ") + "を" + rb("購入", "こうにゅう") + "する",
  /** 待受: マイバッグセット済み */
  maiBagSet: () => "マイバッグをセットしました",
  kaiin: () => rb("会員", "かいいん"),
  yomitori: () => rb("読", "よ") + "み" + rb("取", "と"),
  tenin: () => rb("店員", "てんいん"),
  yobu: () => rb("呼", "よ") + "ぶ",
  yobidashi: () => rb("呼", "よ") + "び" + rb("出", "だ") + "し",
  kaijo: () => rb("解除", "かいじょ"),
  modoru: () => rb("戻", "もど") + "る",
  machiuke: () => rb("待", "ま") + "ち" + rb("受", "う") + "け",
  chudan: () => rb("中断", "ちゅうだん"),
  goukei: () => rb("合計", "ごうけい"),
  tensuu: () => rb("点数", "てんすう"),
  kari: () => rb("仮", "かり"),
  shouhin: () => rb("商品", "しょうひん"),
  kariShouhin: () => rb("仮商品", "かりしょうひん"),
  kaikei: () => rb("会計", "かいけい"),
  torikeshi: () => rb("取消", "とりけし"),
  zen: () => rb("全", "ぜん"),
  genkin: () => rb("現金", "げんきん"),
  azukari: () => "お" + rb("預", "あず") + "かり",
  otsuri: () => "おつり",
  kakutei: () => rb("確定", "かくてい"),
  shiharai: () => rb("支払", "しはら") + "い",
  houhou: () => rb("方法", "ほうほう"),
  erabu: () => rb("選", "えら") + "んで",
  fukuro: () => rb("袋", "ふくろ"),
  dai: () => rb("台", "だい"),
  osu: () => rb("押", "お") + "して",
  kuhuu: () => rb("空", "から"),
  naiyou: () => rb("内容", "ないよう"),
  kieru: () => rb("消", "き") + "えます",
  sukoshi: () => rb("少々", "しょうしょう"),
  matsu: () => "お" + rb("待", "ま") + "ち",
  kaijoSuru: () => rb("解除", "かいじょ") + "します",
  kanri: () => rb("管理", "かんり"),
  menyu: () => "メニュー",
  tanika: () => rb("単価", "たんか"),
  chokuzen: () => rb("直前", "ちょくぜん"),
  scanMachi: () => "スキャン" + rb("待", "ま") + "ち",
  ten: () => rb("点", "てん"),
  shoukei: () => rb("小計", "しょうけい"),
  gamen: () => rb("画面", "がめん"),
  hyoji: () => rb("表示", "ひょうじ"),
  kyaku: () => rb("客", "きゃく"),
} as const;
