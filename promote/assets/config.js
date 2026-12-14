// サイトの設定（文言・表示するボタン・数など）。ここを書き換えれば、各ページの処理を読まなくても変えられる。
// プレゼンシート（app.js）・共有ページ（view.js）・履修ガチャ（gacha.js）・共通部品（common.js）が読み込む。
// 変えたら、commit の前に python scripts/update_versions.py を実行する（?v= の付け直し）。
//
// ※ 曲数・歌って欲しいアイドルの人数・文字数の上限は、共有URLの形式に関わるので share.js の LIMITS にある。

// ---------------------------------------------------------------- プレゼンシート・出力する画像
export const HASHTAG = "#アイマス楽曲プレゼン"; // 画像の下・ポストの文章に入る
export const DEFAULT_NAME = "名無しP"; // プロデューサー名が空のとき
export const SONGS_PER_IMAGE = 4; // 1枚の画像に入れる曲数（多いときは何枚かに分ける）
// 画像の解像度（シートの大きさの何倍で画像にするか）。1.25 で横長 1500×1125・縦長 1350×1800。大きくすると文字がくっきり、ファイルは重くなる（ユーザー判断）
export const IMAGE_SCALE = 1.25;
// 画像の JPEG の品質（0〜1）。PNG だとジャケットの絵で約1MBになるので JPEG にする（0.92 で約330KB。ユーザー判断）
export const IMAGE_QUALITY = 0.92;
// Xにポスト・共有のときの文章（URLの真上に入れて、画像だけ見て通り過ぎないようにする）
export const LISTEN_LEAD = "▶ 紹介した曲は、このURLからお試し視聴できます";
// 画像の下の帯（画像だけ転載されても、共有URLから試聴できると分かるように）
export const LISTEN_BAND = "▶ 紹介した曲は、共有URLからお試し視聴できます";

// ---------------------------------------------------------------- サブスクへのボタン
// どのページにどのボタンを出すか（左から順に並ぶ）。使える名前は common.js の musicLinks にあるもの：
//   apple（Apple Musicで聴く／探す）・spotify・youtube（YouTube）・ytmusic（YouTube Music）・amazon（Amazon Music）
export const LINKS = {
  view: ["apple", "spotify", "youtube"], // 共有ページ
  gacha: ["apple", "spotify", "ytmusic", "amazon"], // 履修ガチャで引いた曲
  gachaSmall: ["apple", "spotify"], // 履修ガチャの「履修した曲」の一覧・管理者用の小さなカード
};

// ---------------------------------------------------------------- お試し視聴（Apple Music・約30秒）
export const FADE_IN_SEC = 2.0; // 再生開始：0 からこの秒数で上げる
export const FADE_OUT_SEC = 0.6; // 停止・曲の切り替え：この秒数で下げてから止める
export const END_FADE_SEC = 3.0; // 試聴の終わり：最後のこの秒数で下げきる（いきなり切れないように）
