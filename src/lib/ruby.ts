/** 子供向け画面用のふりがな（ruby）。管理メニューでは使わない。 */

export function rb(kanji: string, reading: string): string {
  return `<ruby class="rb">${kanji}<rp>（</rp><rt>${reading}</rt><rp>）</rp></ruby>`;
}

/** よく使う語のショートカット */
export const R = {
  kaishi: () => rb("開始", "かいし"),
  /** 待受: レジ袋購入（正方形ボタン向けに改行） */
  rejiBukuroKounyu: () =>
    "レジ" + rb("袋", "ふくろ") + "を<br />" + rb("購入", "こうにゅう") + "する",
  /** 待受: マイバッグセット済み（正方形ボタン向けに改行） */
  maiBagSet: () => "マイバッグを<br />セットしました",
  /** @deprecated ポイントカードへ改名。互換エイリアス */
  kaiin: () => rb("会員", "かいいん"),
  pointo: () => "ポイント",
  pointCard: () => "ポイントカード",
  yomitori: () => rb("読", "よ") + "み" + rb("取", "と"),
  /**
   * 画面にコードを出して客のカメラで読む側（内部 mode=mpm / PAY:MPM）
   * ※ UI 文言。コマンド互換のため内部モード名は旧称のまま
   */
  cameraYomitori: () => "カメラで" + rb("読", "よ") + "み" + rb("取", "と") + "り",
  /**
   * スキャナで客のスマホ画面コードを読む側（内部 mode=cpm / PAY:CPM）
   */
  sumahoGamenYomitori: () =>
    "スマホ" + rb("画面", "がめん") + "を" + rb("読", "よ") + "み" + rb("取", "と") + "り",
  tenin: () => rb("店員", "てんいん"),
  yobu: () => rb("呼", "よ") + "ぶ",
  yobidashi: () => rb("呼", "よ") + "び" + rb("出", "だ") + "し",
  kaijo: () => rb("解除", "かいじょ"),
  /** 店員呼出の解除ボタンなど */
  kaijoShiteModoru: () => rb("解除", "かいじょ") + "して" + rb("戻", "もど") + "る",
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
  kessai: () => rb("決済", "けっさい"),
  kanryou: () => rb("完了", "かんりょう"),
  arigatou: () => "ありがとうございました",
  skip: () => rb("取消", "とりけし") + "（スキップ）",
  sousa: () => rb("操作", "そうさ"),
} as const;
