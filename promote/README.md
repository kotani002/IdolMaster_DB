# アイマス楽曲プレゼンシート

アイドルマスターの「A ブランドのおすすめ曲」をプレゼンする画像を作れる、非公式のファンメイドツールです。Cloudflare Pages で公開している静的サイトです（ビルド不要）。

公開URL：https://imasfan-presen.pages.dev/

旧URL（GitHub Pages の `kotani002.github.io/IdolMaster_DB/promote/`、Cloudflare Workers の `imas-presen-songs.283production-staff.workers.dev`）で開くと、新URLへ自動で移動します。

## ページ

| URL | ページ |
|---|---|
| `/` | トップ（入口）。「プレゼンシートを作る」「履修ガチャを引く」へ分ける（`index.html`） |
| `/sheet` | プレゼンシート（エディタ。`sheet.html`。以前はトップページだった） |
| `/view?s=…`・`/view#…` | 共有ページ（共有URLで開く。`view.html`） |
| `/gacha` | 履修ガチャ（`gacha.html`） |

## 管理・追加の手引き

### 変更の流れ

1. 作業用のブランチを作る（`release` に直接 commit しない。`release` に push すると、すぐ公開サイトに出る）。
2. ファイルを変える。
3. 手元で確認する：`promote` フォルダで `python -m http.server 8765` を実行し、http://localhost:8765/sheet.html などを開く（手元では `.html` を付けて開く。短い共有URLは作れず、長いURLになる）。
4. **`python scripts/update_versions.py` を実行する**（JS・CSS・画像を変えたときは必ず。読み込む所の `?v=` を中身に合わせて付け直し、`_headers` の CSP も作り直す）。
5. commit して、作業用のブランチを push する。GitHub Pages の確認用URL（`https://kotani002.github.io/IdolMaster_DB/preview/<ブランチ名>/promote/`。一覧は `…/preview/`）で、スマホからも確認できる（短い共有URL・Cloudflare の設定は効かない）。
6. 問題なければ `release` にマージして push する → Cloudflare Pages が自動で公開する。

### よくある作業と、変える場所

| やりたいこと | 変える場所 |
|---|---|
| ハッシュタグ・ポストの文章・画像の下の帯・1枚の画像の曲数・画像の解像度（`IMAGE_SCALE`）と JPEG の品質（`IMAGE_QUALITY`）・「名無しP」 | `assets/config.js` |
| ページごとのサブスクのボタン（Apple Music・Spotify・YouTube など） | `assets/config.js` の `LINKS`（サービスを足すときは `assets/common.js` の `musicLinks` と `style.css` の `.v-link.名前`） |
| 試聴のフェードの秒数 | `assets/config.js` |
| 曲数・歌って欲しいアイドルの人数・プレゼン内容の文字数の上限 | `assets/share.js` の `LIMITS`（共有URLの形式に関わる。小さくすると、それより多い共有済みURLが開けなくなる） |
| お題の候補を足す | `data/themes.json` の**末尾**に足す（並べ替え・削除はしない） |
| 曲の形式・ユニット名・タグ・略称・「歌：…」の表示 | `/gacha?edit=1` で編集 →「書き出す」→ `data/song_tags.json` に置いて commit |
| タグの言葉を変える・足す | `data/song_tags.json` の `attrs`（全ブランド）・`brand_attrs`（ブランド限定） |
| 対バンライブなどの出演者 | `data/events.json` |
| ジャケットを手で決める | `data/jacket_overrides.json`（詳しくは「ジャケットを更新する」） |
| ブランドを足す | `scripts/fetch_data.py` の `BRANDS`・`data/brands.json`・`assets/share.js` の `BRAND_CODES`（**末尾**に足す） |
| ページに直接書いた `<script>` を変えた | `python scripts/update_versions.py`（CSP も作り直す） |
| 見た目 | `assets/style.css`（`.x-*` 出力画像・`.v-*` 共有ページ・`.g-*` 履修ガチャ・`.hub-*` トップ） |

### 各ファイルの役割（JavaScript）

- `assets/config.js`：変えてよい設定（文言・ボタン・数）。
- `assets/common.js`：3つのページで使う部品（要素の作成・データの読み込み・色・ジャケット・「歌：…」・試聴・サブスクのリンク）。
- `assets/share.js`：共有URLの形式（シートを詰めて URL にする・読み戻す）と上限（`LIMITS`）。`functions/` も使う。
- `assets/app.js`：プレゼンシート。`assets/view.js`：共有ページ。`assets/gacha.js`：履修ガチャ。

## 履修ガチャ（/gacha）

- 知らないブランドの曲を1曲ずつ引いて、その場でお試し視聴（Apple Music・約30秒）できます。候補は、試聴できる曲（`data/previews.json`）と、試聴が無くてもジャケット（`data/jackets.json`）がある曲です。試聴が無い曲は、▶ の代わりに「この曲はお試し視聴がありません」と出し、その下でサブスクへ誘導します（「気になったら、サブスクで探してみよう」と各サブスクのボタン）。サブスクのリンクを開くと履修した曲に記録します。
- 条件は「ブランド」→「どんな曲？」（おまかせ／全体歌唱曲／ユニット曲／ソロ曲／ブランドを越えた曲（越境曲）／XENOGLOSSIA（アニメの曲。当てはまる曲があるブランドにだけ出る。「おまかせ」では出ず、選んだときだけ出る）。876プロは vα-liv とディアリースターズの2つでできているので、全体歌唱曲・ソロ曲をグループ別に「vα-liv全体歌唱曲」（レトラ・上水流宇宙・灯里愛夏の3人が歌う曲）「vα-livソロ曲」「ディアリ全体歌唱曲」（日高愛・水谷絵理・秋月涼の3人が歌う曲）「ディアリソロ曲」に分け、0曲の形式（ユニット曲）は出さない）→「ユニット」（ユニット曲のとき）→「タグ」（属性。付いている曲があるものだけ。最初は全部選ばれていて、選択を外したタグが付いた曲は出なくなる。タグの無い曲はいつも候補に入る）。
- 曲ごとの方向性（`data/song_tags.json`）：
  - 形式（全体曲・ユニット曲・ソロ曲・越境曲・XENOGLOSSIA）とユニット名：書いていなければ曲のデータから自動で決まります（越境曲タグ → 越境曲、全体曲タグ → 全体、歌唱者1人 → ソロ、ユニット名あり → ユニット）。「XENOGLOSSIA」は自動では付かないので `form` に書きます。
  - タグ（属性）：1曲に最大5つ。どのブランドにも付けられるタグ（`attrs`：かっこいい・かわいい・メロい・おしゃれ・盛り上がる・エモい・切ない・しっとり・爽やか・元気・ダーク・ロック・ダンス・コール曲・レトロ・恋愛ソング・劇中劇）と、そのブランドの曲だけに付けられるタグ（`brand_attrs`：シンデレラ＝キュート・クール・パッション、SideM＝インテリ・フィジカル・メンタル、ミリオン＝フェアリー・プリンセス・エンジェル、シャニマス＝Luna・Stella・Sol）があります。言葉は `attrs`・`brand_attrs` を書き換えれば変えられます。「越境」のタグはありません（越境曲は形式の「ブランドを越えた曲」で選びます）。
  - 歌唱者の属性からの仮置きタグ：`python scripts/attribute_tags.py` で、シンデレラ（キュート→かわいい・クール→かっこいい・パッション→元気）・ミリオン（プリンセス→かわいい・フェアリー→かっこいい・エンジェル→元気）・SideM（インテリ→かっこいい・メンタル→爽やか・フィジカル→元気）の曲にタグを足しています（ソロ曲は歌唱者の属性、ユニット曲は過半数の属性、全体曲・越境曲は付けない。属性曲はブランド限定タグに合わせる）。シャニマスは曲がユニット単位なので、ユニットの雰囲気でそのユニットだけのユニット曲に1つ（イルミネ→爽やか・アンティーカ→かっこいい・放クラ→元気・アルストロメリア→かわいい・ストレイライト→かっこいい・ノクチル→爽やか・シーズ→おしゃれ・コメティック→ロック）。普通のタグなので編集画面で付け外しできます。アイドルの属性は `scripts/idol_attributes.json`（`--refresh` で取り直し）、足したタグは `scripts/attribute_tags_added.json`（`--undo` でまとめて外せる）。
  - 略称（`aliases`）：プレゼンシートの曲の検索用（「ハピラキ」など）。
  - 「歌：…」の表示（`singer`）：ジャケットの下に出す歌唱者（「ALSTROMERIA」など）。空なら曲のデータから自動（ユニット名、無ければメンバー名）。プレゼンシート・出力する画像・共有ページ・履修ガチャのすべてに出ます。
  - 形：`{ "attrs": [...], "brand_attrs": { "cg": [...] }, "songs": { "ブランド:曲ID": { "form": "whole|unit|solo|crossover|xenoglossia", "units": [...], "attrs": [...], "aliases": [...], "singer": "..." } } }`
- 引いた曲には、形式・ユニット名と「タグ：」（付いている属性）が出ます。別のブランドに変えると、引いて表示している曲（と試聴）は消えます。
- **方向性の編集（管理者用）**：`/gacha?edit=1` を開くと、1回に **1／5／10曲** 引けて、引いた曲ごとにその場で試聴しながら形式・ユニット名・**「歌：…」の表示**・属性・**略称**（プレゼンシートの曲の検索用。「ハピラキ」など、表記ゆれは検索側で吸収するので1通りでよい）を付けられます（属性が無い曲は「タグ：未設定」と出ます）。下にはブランドの曲の一覧もあり、そこでも付けられます（同じ曲の表示はどちらで変えても揃います）。編集はその端末の下書き（localStorage）に保存され、編集画面を開いている間はガチャにも反映されます。「書き出す」で `song_tags.json` を保存し、`data/` に置いて commit すると全員のガチャに反映されます（サーバーは使いません）。
- 引いた曲から「Apple Musicで聴く」「Spotify・YouTube Music・Amazon Musicで探す」へ移れます。
- **履修した曲**：引いた曲を試聴すると「履修した」として記録され、引いた曲に「✓ 履修済み」が付きます。下の「📖 〇〇で履修した曲」に、選んでいるブランドで履修した曲が新しい順に出ます（履修数／引ける曲数・日付・Apple Music／Spotify・感想を書く）。記録はその端末（ブラウザ）の localStorage（`imas-gacha-studied-v1`）だけに保存され、1曲ずつ／ブランドごとに消せます。管理者用の編集画面（`?edit=1`）では記録しません。
- 「プレゼンシートに感想を書く」でプレゼンシートへ移り、その曲のカードが入ります（`sheet#add=ブランド:曲ID`。シートが別のブランドなら切り替えの確認が出ます）。

## プレゼンシートでできること

- 名前を入力できます（未入力なら「名無しP」）。おすすめするブランド（A）を選べます。初めて開いたときは、使い方のあとに好きなブランドを聞いて、その答えを入れます（選ぶ前と、選ばずに閉じたときは「全ブランド」）。
- 1曲ごとにカードを作れます。カードには次の内容を入れられます。
  - お題（○○な曲）：既定のお題から選ぶことも、自由に入力することもできます（`data/themes.json`）。
  - 曲名：A ブランドの曲を検索できます（ひらがな・カタカナどちらでも可）。ユニット名（一部やよみでも可）を入れるとそのユニットの曲が、アイドル名（漢字なら1文字から）を入れるとその人が歌った曲が、歌う人数が少ない順に出ます。略称（`data/song_tags.json` の `aliases`）や、読みが近い曲（「はぴらき」→ハッピー☆ラッキー☆ジェットマシーン）でも探せます。リストにない曲は自由に入力できます。
  - ジャケット：曲を選ぶと公式ジャケットが自動で入ります（自分の画像は設定できません）。公式ジャケットが複数ある曲は選べます。
  - プレゼン内容：自由に書けます。
  - 歌って欲しいアイドル：初期表示はその曲のブランドのアイドル。ブランドのタグや、対バンライブの出演者のタグ（「デレミリ対バン」「エムシャニ対バン」。Day1/Day2 で絞り込み、`data/events.json`）で切り替えられます。リストにない名前やユニット名も追加できます。
- 「＋ 新しい曲を追加する」でカードを増やせます（**8曲まで**。歌って欲しいアイドルは**1曲10人まで**（「○○全員」・ユニット名のタグも1人と数えます）。数は共有URLの `assets/share.js` の `LIMITS` で決めていて、プレゼンシートもそれを使います）。並べ替え（↑↓）と削除もできます。
- 入力内容はブラウザに自動保存されます。
- 「画像を作る」で JPEG（品質は `assets/config.js` の `IMAGE_QUALITY`。コピーのときだけ PNG）を出力し、保存・コピー・共有・X へのポストができます。
  - 画像は**4曲で1枚**（`assets/config.js` の `SONGS_PER_IMAGE`）。4曲の画像は横長 4:3（1500×1125、2列×2段）、3曲以下の画像は縦長 3:4（1350×1800、縦に並べる）。
  - 入りきらない文（名前・お題・曲名・歌・プレゼン内容）と、2行に入りきらない歌って欲しいアイドルは「…」で省略します（`assets/app.js` の `fitSheet`）。縦長の画像では、プレゼン内容を最低2行出します。
- 同じ画面に**共有URL**が出ます。X へのポストの投稿文にも入ります。開いた人は、ブラウザで曲・お題・プレゼン内容・歌って欲しいアイドルを見て、曲を Apple Music の試聴（約30秒）で聴けます（`view.html`）。「続けて試聴する」で上から順に流せます。各曲に「Apple Musicで聴く」「Spotifyで探す」「YouTubeで探す」のリンクがあります（`assets/config.js` の `LINKS`）。Xにポストの文章と画像の下には「▶ 紹介した曲は、…お試し視聴できます」と入れ、URLの先で試聴できると分かるようにしています（文言は `assets/config.js`）。
  - 共有URLは**短いURL**（例：`https://imasfan-presen.pages.dev/view?s=Ab3dEf7h`）です。シートを ID の並びにした「コード」（プレゼン内容も入る）を、Cloudflare Pages Functions（リポジトリ直下の `functions/api/share.js`）で **D1** に保存し、8文字の ID で開きます。同じシートは同じ ID になります。
  - 短いURLを作れないとき（D1 の無料枠を超えた日・作りすぎで断られた・手元の `python -m http.server` など）は、コードを URL の `#` 以降に入れた**長いURL**（`view#c…`）を出します。こちらはサーバーに保存しません。以前の形式 `view#b…`（プレゼン内容なし）も開けます。
  - 作りすぎ防止：同じ接続元から10分間に30件まで（接続元はハッシュにして保存し、ほかには使いません）。
  - **公開サイトの設定（初回だけ）**：Cloudflare ダッシュボードで D1 データベース（例：`imas-presen-share`）を作り、Pages プロジェクトの「設定 → バインディング」で **D1 データベース・変数名 `DB`** として結び付けて、再デプロイします。テーブル `shares` は最初に使ったときに自動で作られます。結び付けていない間は長いURLになります。
  - **動いているかの確認**：https://imasfan-presen.pages.dev/api/share/AAAAAAAA を開き、`{"error":"not found"}` なら正常、`{"error":"not configured"}` なら D1 の結び付けがまだ、トップページが出るなら `functions/` が読み込まれていません（`functions/` は公開フォルダの `promote/` ではなく、リポジトリ直下に置く必要があります）。
  - 形式（`assets/share.js`）：曲は曲ID、歌って欲しいアイドルはアイドルID、お題は `data/themes.json` の番号、ブランドは `BRAND_CODES` の番号にして、ビット単位で詰めています。名前や色は共有ページがデータから引きます。リストにない曲名・お題・名前、「Day1全員」などのタグだけは文字のまま入ります。
  - **番号を変えないこと**：共有済みの URL が別の曲・人・お題を指してしまうため、次のものは並べ替え・削除をしません（末尾への追加はできます）。
    - `data/themes.json` の並び
    - `assets/share.js` の `BRAND_CODES` の並び
    - アイドル・曲の ID（ふじわらはじめの ID。手で足したアイドルの文字の ID（`cg-chinatsu` など）も変えない）
- セキュリティ：共有URLの中身は誰でも作れるので、共有ページは中身を文字としてだけ表示し、データは実在する項目だけを引きます。長さ・件数に上限があり、壊れた URL は開きません。`_headers` で CSP（読み込んでよい場所の制限）・HSTS（https だけで開かせる）・iframe への埋め込み禁止などを設定しています。

## ファイル構成

```
index.html              トップ（入口）。旧URLからの転送もここ
sheet.html              プレゼンシート（エディタ）
view.html               共有ページ（共有URLで開くシートの閲覧・お試し視聴）
gacha.html              履修ガチャ
assets/style.css        見た目（.x-* は出力画像用、.v-* は共有ページ用、.hub-* はトップ、.g-* は履修ガチャ）
assets/app.js           プレゼンシートの処理（履修ガチャからの曲の追加 sheet#add=… も）
assets/share.js         共有URLの作成・読み取り（app.js と view.js と functions が使う）
../functions/           Cloudflare Pages Functions（promote の中ではなくリポジトリ直下に置く。短い共有URL：api/share.js が保存、api/share/[id].js が読み出し。保存先は D1）
assets/config.js        変えてよい設定（ハッシュタグ・ポストの文章・ページごとのサブスクのボタン・試聴のフェードなど）
assets/common.js        3つのページの共通部品（試聴の再生とフェード・ジャケット・「歌：…」・サブスクのリンクなど）
assets/view.js          共有ページの処理（試聴は iTunes の lookup API で、開いたときに試聴URLを取る）
assets/gacha.js         履修ガチャの処理
data/song_tags.json     履修ガチャの曲の方向性（形式・ユニット名・属性。/gacha?edit=1 で編集して書き出す）
data/previews.json      楽曲ID → Apple Music の trackId（試聴用。scripts/fetch_previews_itunes.py で作成）
data/brands.json        ブランド定義（名前・テーマカラー）
data/themes.json        お題の候補（共有URLが番号で参照するので、並べ替え・削除はしない。追加は末尾に）
_redirects              公開サイトで README・scripts・.claude などサイトに使わないファイルを開かれたらトップへ移す（GitHub 上では見えるので秘密は置かない）
_headers                Cloudflare Pages のヘッダー（キャッシュ・CSP などのセキュリティ設定。CSP は scripts/update_csp.py で作る）
scripts/update_versions.py  読み込むファイルの ?v= を中身に合わせて付け直し、CSP も作り直す（ファイルを変えたら commit 前に必ず実行）
scripts/update_csp.py   _headers の CSP を作り直す（update_versions.py からも呼ばれる）
data/events.json        イベントの出演者（デレミリ対バン・エムシャニ対バン Day1/Day2。公式の出演者ページを見て手で更新）
data/jacket_cds.json    ジャケットの下に出す「収録CD：「…」」（「ブランド:曲ID」→ CD名。手で書く）
data/jackets.json       楽曲ID → ジャケットURL の対応表（任意。書いた曲は選曲時に自動で入る）
data/songs/<brand>.json ブランド別の曲一覧（自動生成。units に歌唱ユニット名）
data/units.json         ユニット名 → よみ（自動生成。ひらがなでユニット検索するため）
data/idols/<brand>.json ブランド別のアイドル一覧（自動生成）
scripts/fetch_data.py   ふじわらはじめ API から songs / idols を生成
scripts/fetch_jackets.py 公式ディスコグラフィーからジャケットURLを照合
scripts/jackets_csv.py  ジャケット未登録曲の CSV 書き出し / 取り込み
scripts/make_icon.py    アイコンと、SNS に URL を貼ったときの小さいカードの画像（assets/card.png）を生成
scripts/make_ogp.py     以前の大きいカード画像（assets/ogp.png）を生成（今のページでは使わない。投稿済みのカードと、旧URLからの転送の確認用に残している）
```

データは2日に1回（日本時間 3:00）、リポジトリ直下の `.github/workflows/update-promote-data.yml` で自動更新します（GitHub Actions はリポジトリ直下のものしか動かないため、ワークフローはそこにあります。定期実行には既定のブランチ（develop）にあるファイルが使われます）。曲・アイドルの一覧（`fetch_data.py`）を取り直し、お試し視聴とジャケットが未登録の曲を Apple Music で探して（`fetch_previews_itunes.py`・`fetch_jackets_itunes.py --apply`）、変わったものがあれば `release` に commit します。急ぐときは Actions 画面から手動で実行するか、手元で同じスクリプトを実行して commit します。

手元で iTunes を探すときは `scripts/.cache/itunes/` に前回の検索結果が残っているため、後から配信が始まった曲が見つからないことがあります。そのときは該当する検索のキャッシュを消してから実行してください（自動更新ではキャッシュを持たないので毎回取り直します）。

## 公開手順（Cloudflare Pages）

`release` ブランチの `promote/` フォルダを公開しています。`release` に push すると自動で公開されます。

Cloudflare のダッシュボード → Workers & Pages → `imasfan-presen`（Pages）→ 設定 の内容：

- Git リポジトリ：`kotani002/IdolMaster_DB`
- プロダクション ブランチ：`release`（プレビューのブランチは「なし」。`release` 以外の push では公開されない）
- ビルド コマンド：（なし）
- ビルド出力ディレクトリ：`promote`（リポジトリ直下には別サイトの index.html があるため、`promote/index.html` をトップページにする）

以前の公開先 Cloudflare Workers の `imas-presen-songs` も、同じく `release` の `promote/` を公開し続けています（共有済みの旧URL用）。こちらで開くと `index.html` の処理で新URLへ移動します。

GitHub の Settings → Actions → General → Workflow permissions は「Read and write」にします（ワークフローでデータを更新したときのコミット用）。

公開URLを変えた場合は、`index.html` の旧URLからの転送先（`NEW_SITE`）・`canonical`・`og:url`・`og:image`・`twitter:image` も書き換えてください。

## ローカルで確認する

`fetch` で JSON を読み込むため、ファイルを直接開くのではなくローカルサーバーで表示してください。

```bash
python -m http.server 8765
```

## データを更新する

```bash
python scripts/fetch_data.py
```

ブランドを追加するときは、`scripts/fetch_data.py` の `BRANDS` と `data/brands.json` の両方に追記します。例：シャイニーカラーズは `music_type: "sc"`、`production: "sc"`、学園アイドルマスターは `music_type: "gakuen"`、`production: "gakuen"`。
アイドルの色はふじわらはじめの一覧から取ります。SideM はふじわらはじめに色が無いので、[imas-db.jp のカラーコード一覧](https://imas-db.jp/misc/color.html) から取ります（`BRANDS` の `imasdb_colors`）。
ユニット名（曲検索用）はふじわらはじめのユニット一覧と API から取ります。全ユニットで歌う曲（ブランド全員のユニットが付いた曲か、5ユニット以上が歌う曲）は個別のユニット名では出さず、「全体曲」で探せるようにしています（`scripts/fetch_data.py` の `whole_song_units`）。
ブランドの垣根を越えた曲（VOY@GER・なんどでも笑おう・スタマスの曲など）は「越境曲」として、`CROSSOVER_SONGS` に書いたブランドの曲一覧に入れ、「越境曲」で検索できます。スタマスの曲は「スターリットシーズン」「スタマス」でも出ます（`CROSSOVER_TAGS`）。ブランドごとに別の盤が出ている曲は、`data/jackets.json` の「ブランド:曲ID」にそのブランドの盤のジャケットを入れ、無いブランドは `data/jacket_overrides.json` の `_all`（既定のジャケット）を使います。
シンデレラの「ゴキゲンParty Night」「ススメ☆オトメ」「Near to You」「認めてくれなくたっていいよ」は、Cute/Cool/Passion jewelries! と MASTER アルバムで歌うメンバーが違うので、「曲名 (Ver.Cute)」のようにバージョン別の曲に分けています（`SPLIT_VERSIONS`。曲ID は「元の曲ID-キー」）。SideM の「MEET THE WORLD!」も WORLD TRE@SURE 01〜13 の国別版に分け、元の曲（UNIT COLLECTION 版）も残しています（`SPLIT_KEEP_BASE`）。
Migratory Echoes（シャニマス）はユニットごとに曲調とジャケットが違うので、「Migratory Echoes (ユニット名Ver.)」を別の曲として登録しています（`EXTRA_SONGS` と `data/jacket_overrides.json`）。ユニットだけ取り直すときは `python scripts/fetch_data.py units`（約300ユニット分を取るので10分ほどかかります）。
`python scripts/fetch_data.py sc` のようにブランドを指定すると、そのブランドだけを取り直します（歌唱者もそのブランドのアイドル分だけ調べ、前回の内容に足します）。

## ジャケットを更新する

```bash
python scripts/fetch_jackets.py cg
python scripts/fetch_jackets.py ml
python scripts/fetch_jackets.py sc
python scripts/fetch_jackets.py sidem
python scripts/fetch_jackets.py gm
```

公式のディスコグラフィーから各CDのジャケット・発売日・収録曲を取得し、`data/songs/<brand>.json` の曲名と照合して `data/jackets.json` に書き込みます。

- 取得元：シンデレラガールズは公式ポータル、ミリオンライブ・シャイニーカラーズ・SideM はランティスのサイト、学園アイドルマスターは公式レーベルサイト（`scripts/fetch_jackets.py` の `SOURCES`）。
- 同じ曲が複数のCDに入っている場合は、本人歌唱版が入ったCDのうち一番早く発売されたもののジャケットを使います。ライブBD・カラオケ版は、CDで見つからない曲にだけ使います。
- SideM の F＠NTASTIC COMBINATION のように2つのユニットが同じ曲をそれぞれのCDで出している曲は、両方のジャケットを `data/jacket_alts.json` に書き出し、サイトのジャケット画面で「公式ジャケットから選ぶ」として切り替えられます（`scripts/fetch_jackets.py` の `ALT_SERIES`）。
- ジャケットが別の曲の名前の CD になっている曲（カップリング曲など）は、`data/jacket_cds.json` に `"cg:89": "Tulip"` のように書くと、ジャケットの下に「収録CD：「Tulip」」と出ます（学マスは、今は対象の曲なし）。自動では増えません。ジャケットを変えたときは、ここも直してください。
- 使うジャケットを手で決めた曲は `data/jacket_overrides.json`（ブランド → 曲ID → ジャケットURL）に書きます。ここに書いた曲は、照合結果より優先されます。公式サイトに画像が無いCDは、画像を `assets/jackets/` に置いて `assets/jackets/ファイル名.jpg` と書けます（ボーカルコレクション 01・02）。1つのブランドだけ変えたいときは、曲IDを `961:3551` のように書きます。
- 取得したページは `scripts/.cache/` に保存されます。照合ルールだけ変えたいときは `--offline` を付ければ再取得しません。
- 照合できなかった曲は `scripts/.cache/<brand>_unmatched.txt` に出力されます。
- 公式で見つからなかった曲は、iTunes Search API（Apple Music）でも探せます。`python scripts/fetch_jackets_itunes.py` で結果を `scripts/.cache/itunes_report.txt` に出し、内容を確認してから `--apply` で `data/jackets.json` に書き込みます（設定済みのジャケットは変えません。出典はサイト下部に記載）。
- それでも見つからない曲は、サイト上で「NOW PRINTING...」画像になります。

### 公式のジャケットを Apple Music のジャケットに置き換える

```bash
python scripts/jacket_review.py build   # 比べるデータを作る
python scripts/jacket_review.py serve   # http://127.0.0.1:8765/ で見比べて決める
python scripts/jacket_review.py apply   # 「Apple にする」と決めた曲を書き込む
```

Apple Music 以外のジャケットの曲を、お試し視聴と同じ trackId（`data/previews.json`）の Apple Music のジャケットと並べて表示し、1曲ずつ「既存のまま／Apple にする／保留」を決めます（キー操作：`1` 既存・`2` Apple・`3` 保留・`J`/`K` 移動・`Space` 拡大）。決めた内容は `scripts/jacket_review_decisions.json` にすぐ保存されます。`apply` は `data/jackets.json` と `data/jacket_overrides.json` の両方に書くので、`fetch_jackets.py` を実行し直しても公式のジャケットには戻りません。trackId が無い曲は対象外です（`scripts/.cache/jacket_review/no_track.txt`）。

盤ごとにジャケットが違う曲は「複数パターン…」（キー `4`）で、候補（既存・登録済みの別盤・Apple Music で見つかった盤・貼り付けた画像 URL）から複数選び、サイトで選ぶときの名前（例：A盤・B盤）を付けます。「既定」にしたものがサイトで最初に使われます。`apply` で `data/jacket_alts.json`（サイトのジャケット画面で選べる）と `data/jacket_alts_manual.json` に書きます。`fetch_jackets.py` は `jacket_alts_manual.json` を読むので、作り直しても消えません。

### 照合できなかった曲を手作業で登録する

```bash
python scripts/jackets_csv.py export
```

ジャケットが未登録の曲を、全ブランド分まとめて `jackets_todo.csv` に書き出します（Excel で開けます）。`jacket_url` 列に画像URLを記入して保存したら、次のコマンドで取り込みます。

```bash
python scripts/jackets_csv.py import
```

`jacket_url` を記入した行だけが `data/jackets.json` に追加されます。空欄の行は何も変更しません。

## お試し視聴のデータを更新する

```bash
python scripts/fetch_previews_itunes.py          # 全ブランド
python scripts/fetch_previews_itunes.py sc       # ブランドを指定
python scripts/fetch_previews_itunes.py sc --redo  # 登録済みの曲も探し直す
```

iTunes Search API で各曲の Apple Music の trackId を探し、`data/previews.json` に書きます。照合のしかたはジャケット（`fetch_jackets_itunes.py`）と同じです。ただし、カラオケ・インスト・ソロリミックスは使いません。歌唱者の名前が入った結果を優先します。結果は `scripts/.cache/previews_report.txt` に出るので、取り違えが無いか確認してください。API は1分あたり約20回までなので、初回は1ブランド数十分かかります。2回目以降は `scripts/.cache/itunes/` の保存分を使うので速くなります。登録済みの曲は、`--redo` を付けない限り探し直しません。

試聴URL（previewUrl）は変わることがあるので保存していません。共有ページを開いたときに、trackId で lookup API へまとめて1回だけ問い合わせます。

## ライセンス・クレジット

- 楽曲・アイドルデータは [アイマス楽曲DB ふじわらはじめ](https://fujiwarahaji.me/) の API を利用しています（[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.ja)）。非営利で利用し、クレジット表記を残してください。
- 楽曲・ジャケット等の著作権は各権利者に帰属します。© BANDAI NAMCO Entertainment Inc.
- お試し視聴は Apple Music のプレビュー（iTunes Search API）を使っています。共有ページに「Apple Musicで聴く」リンクと出典を載せています。
- URL で埋め込んだジャケット画像は、配信元が CORS を許可していない場合、画像出力の時だけ `images.weserv.nl`（画像プロキシ）経由で読み込みます。
