# 星空スポット探索（共有版・GitHub Pages 対応）

観測地の候補を登録しておくと、選んだ夜の **雲量予報（4モデル）・空の暗さ（光害）・月・薄明・路面（雪・凍結）** をまとめて見比べ、「晴れ × 暗さ × 近さ」のおすすめ順に並べる Web サイトです。SCW・Windy・meteoblue（シーイング）・ストリートビューも1画面で開けます。

地文研究会の中で引き継げるよう、個人の Googleマップのリストへの依存をなくし、**各自がブラウザ内でスポットを登録・保存する** 形にしています。
使い方の説明書は Web版・アプリ版の共通版を1つにまとめ、このリポジトリの外（作成者の手元の `共有用マニュアル/manual.pdf`、LaTeX の元ファイルは `manual.tex`）で管理しています（アプリ版の配布用 zip には `共有用マニュアル/` フォルダごと入っています）。

## 部員の使い方

部内で共有されている URL を開くだけで、**Mac・Windows・iPhone・Android のすべて** でそのまま使えます（アプリのインストールや Zip 展開は不要です）。

1. 共有された URL をブラウザで開く。
2. 初回は一覧の「天文部共有リスト（○ か所）を取り込む」ボタンを押すと、部のおすすめ観測地をまとめて登録できます。
3. スマホでよく使うときは、ホーム画面に追加しておくとアプリのように1タップで開けます。
   - **iPhone（Safari）**：下の共有ボタン →「ホーム画面に追加」
   - **Android（Chrome）**：右上のメニュー（⋮）→「ホーム画面に追加」

## スポットの保存先

- 登録したスポットは **その端末・そのブラウザの中**（`localStorage`）にだけ保存されます。サーバーには送信・保存されません。
- そのため、別の端末や別のブラウザで開くと空に見えます。端末を移すとき・バックアップするときは「取り込み・書き出し」→「ファイルに保存」で JSON にし、別の端末で「ファイルを選ぶ」から取り込みます。
- ブラウザの履歴・サイトデータを消すとスポットも消えます。プライベートブラウズ（シークレットモード）では保存されません。

## 取り込める形式

- 天文部共有リスト（ボタン1つで取り込み）
- このサイトで書き出した JSON
- KML / KMZ（Googleマイマップの「KMLにエクスポート」で書き出したもの。点のみ）
- GeoJSON（Point のみ）
- 1行に1か所のテキスト・CSV：Googleマップの長いURL（`google.com/maps/...`）、`35.12, 138.45`、`名前, 緯度, 経度`、`35°16'57.7"N 140°17'50.5"E 名前` など

登録済みの場所から 30 m 以内のものは重複として飛ばします（既存スポットの住所が空のときは自動で補完します）。

Googleマップのリスト（中継 API を設定したとき）は、取り込んだあとも自動で更新します（開いたとき・10分以上ぶりに戻ったとき・開いている間30分ごと）。増えた場所は追加し、リストから消えた場所は、名前・場所・メモに手を加えていなければこちらからも消します。自分で削除した場所は戻しません。

## GitHub Pages での公開手順（初回・管理者向け）

このフォルダの中身を **共有版専用の GitHub リポジトリ** に置いて GitHub Pages を有効にすると、無料で公開できます（光害データ 21 MB・61 MB も GitHub の 100 MB/ファイル上限に収まるため無加工でそのまま動きます）。

> **重要**：個人版の `data/spots.json`（個人の Googleマップリスト）が含まれるリポジトリは公開（Public）にせず、必ずこの `共有版/` の中身だけを新しい専用リポジトリに入れてください。

1. GitHub で共有版用の新しい Public リポジトリ（例：`hoshizora-spots`）を作成する。
2. このフォルダ（`共有版/`）の中身をリポジトリのルートに push する（初回）：

   ```bash
   cd 共有版
   git init -b main
   git add .
   git commit -m "Initial publish"
   git remote add origin https://github.com/<ユーザ名>/<リポジトリ名>.git
   git push -u origin main
   ```

3. GitHub のリポジトリ画面 → **Settings** → **Pages** を開く。
4. **Build and deployment** の Source を **Deploy from a branch**、Branch を **`main`** / **`/(root)`** にして **Save** を押す。
5. 1〜2分ほど待つと `https://<ユーザ名>.github.io/<リポジトリ名>/` で公開されます。この URL を部内に共有してください。

### 検索エンジン非表示について

`robots.txt`（全クロール拒否）と `index.html` の `<meta name="robots" content="noindex, nofollow">` を入れてあるため、Google 検索などには載らず、URL を知っている人だけが開く形で運用できます。

## Googleマップ一括取り込み・短縮URL・気象庁積雪実況を有効にする（Cloudflare Worker・無料）

`worker/worker.js` を Cloudflare Workers（無料枠：1日10万リクエスト）にデプロイして `index.html` に URL を1行書くだけで、GitHub Pages 上（PC・スマホ両方）で **Googleマップのリスト一括取り込み・短縮リンク（`maps.app.goo.gl`）展開・気象庁の解析積雪深（実況）** がすべて動くようになります。

1. [Cloudflare](https://dash.cloudflare.com/) に無料アカウントでログインする。
2. 左メニューの **Workers & Pages** → **Create** → **Start with Hello World!**（Worker 名は例：`hoshizora-api`）→ **Deploy**。
3. **Edit code** を開き、エディタの中身をすべて消して `worker/worker.js` の内容をそのまま貼り付け → 右上の **Deploy** を押す。
4. 表示された Worker の URL（例：`https://hoshizora-api.xxxx.workers.dev`）をコピーする。
5. `index.html` の `<meta name="api-base" content="">` の `content=""` に貼り付けて commit & push する（GitHub の Web 画面から直接編集してもOK）。

> ※別の GitHub アカウントへ引き継いだときは、Cloudflare Worker の **Settings → Variables and Secrets** に環境変数 `ALLOWED_ORIGINS`（値：`https://<新しいユーザ名>.github.io`）を追加するだけで移行できます。

## 天文部共有リストを更新する（管理者向け）

1. サイトを開き、**配りたいスポットだけ**が登録された状態にする（先に「天文部共有リスト」の「取り込む」で今のリストを入れておくと漏れません）。書き出すと登録したスポットが**メモも含めてすべて**入るので、自分用のスポットが混ざらないように、共有リスト専用のブラウザ（別のブラウザやプロフィール）を使うと便利です。
2. 「取り込み・書き出し」→「書き出す」の「ファイルに保存」を押すと `hoshizora-spots-日付.json` がダウンロードされる。
3. そのファイルの名前を `club_spots.json` に変える。
4. GitHub リポジトリの `data/club_spots.json` をそのファイルで置き換える（GitHub の Web 画面から `data` フォルダを開き **Add file → Upload files** でドラッグ＆ドロップして Commit するだけでも更新できます）。
5. 1〜2分で反映され、部員が「取り込み・書き出し」→「天文部共有リスト」→「取り込む」を押すと、新しく増えた場所だけが追加されます。

## ライセンス

- このサイトのプログラムと文書（東京大学地文研究会天文部が書いたもの）は **[MIT License](LICENSE)** です。著作権表示を残せば、誰でも自由に使い・改変し・配れます。
- `vendor/` の同梱ライブラリ（MapLibre GL JS・maplibre-cog-protocol・geotiff.js・SunCalc）と、`data/lightpollution/` の光害データは、それぞれの作者のライセンスに従います。一覧と本文は **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)** にあります。
- 光害データは **CC BY-NC 4.0（出典の表示・非営利）** です。このリポジトリをまるごと使うときは、光害データの部分は非営利に限られます（有料化や広告の掲載はできません）。
- 雲量予報に使っている Open-Meteo の無料 API も **非営利の利用に限られます**（[利用条件](https://open-meteo.com/en/terms)）。
- 別の GitHub アカウントへ引き継いだときは、`js/help.js` の「出典」にある LICENSE・THIRD_PARTY_NOTICES.md へのリンク（`github.com/asanumakottii-collab/hoshizora-spots`）も新しいリポジトリの URL に書き換えてください。

## データの出典

- 光害: REI-NSB Japan Dataset 2024（Sano & Iwabuchi, CC BY-NC 4.0）。データ: https://doi.org/10.5281/zenodo.22795811 ／ 論文: Sano & Iwabuchi (2026), Advances in Atmospheric Sciences, https://doi.org/10.1007/s00376-026-6135-0
  `data/lightpollution/2024_cog_3857.tif` は Zenodo の元データ（2024.tif の全天の明るさ）に自然光 0.171168 mcd/m² を足して NSB に直し、Web メルカトルの COG に加工したもの。**非営利・出典表示** の条件で使ってください。
- 光害（補完・比較用）: World Atlas 2015（Falchi et al. 2016, CC BY-NC 4.0）。データ: GFZ Data Services, https://doi.org/10.5880/GFZ.1.4.2016.001 ／ 論文: Science Advances 2, e1600377, https://doi.org/10.1126/sciadv.1600377
  `data/lightpollution/wa2015_nsb_3857.tif` は GFZ 配布の元データ（人工光の天頂輝度）に自然光 0.171168 mcd/m² を足して NSB に直し、約1km解像度の COG に加工したもの。
  REI-NSB（全天・2024年）より暗く出るため、補完に使うときは日本で両方に値がある画素から作った換算表で REI-NSB 相当に直しています（一覧の点線の枠）。
- 光害データのライセンス（CC BY-NC 4.0）: https://creativecommons.org/licenses/by-nc/4.0/deed.ja
  出典の表示を残したままなら無料・広告なしの Web サイトで公開できますが、**非営利に限ります**（有料化や広告の掲載はできません）。
- 雲量・気温・降水・降雪など: Open-Meteo（ECMWF IFS / NOAA GFS / DWD ICON / 気象庁 MSM、CC BY 4.0）。
- 車の所要時間: OSRM（router.project-osrm.org のデモサーバー）、道路データ © OpenStreetMap contributors（ODbL）。現在地は約1km単位に丸めて送ります。渋滞・通行止めは考えない目安です。
- 地図: 国土地理院 地理院タイル。地名検索・地域名補完: OpenStreetMap（Photon）・国土地理院。
- SCW・Windy・meteoblue・Googleマップ（ストリートビュー）は各サービスの埋め込み・リンクです。

## ファイル構成

```
LICENSE                    このサイトのライセンス（MIT）
THIRD_PARTY_NOTICES.md     同梱ライブラリ・光害データのライセンスと出典
.nojekyll                  GitHub Pages で Jekyll を無効化
robots.txt                 検索エンジンからのクロールを拒否
index.html, css/, js/      サイト本体
  js/spotstore.js          スポットの保存（localStorage）・書き出し
  js/importer.js           取り込むファイル・テキストの読み取り
  js/importdialog.js       「取り込み・書き出し」画面
  js/gmapssync.js          取り込んだ Googleマップのリストの自動更新
  js/help.js               右上の「説明」（データと表示の見方）
  js/light.js              右上の月のボタンのライト（画面全体を赤か白に光らせる）
  js/helper.js             中継 API（Cloudflare Worker）の呼び出し
  js/jmasnow.js            気象庁「今後の雪」解析積雪深の読み取り（中継 API 設定時に有効）
worker/                    Cloudflare Worker 用の中継サーバー（worker.js / wrangler.toml）
vendor/                    同梱ライブラリ（MapLibre GL / COG Protocol / GeoTIFF / SunCalc）
data/club_spots.json       天文部共有リスト
data/lightpollution/       光害データ（REI-NSB 2024、World Atlas 2015）
icons/, manifest.webmanifest  スマホの「ホーム画面に追加」用アイコン・設定
```
