// 「説明」ダイアログ：データの出どころと表示の見方
// 本体と共有版で同じファイル（違うところは SHARE で分ける）。
// しきい値などの数字は、なるべく各モジュールの定数から読んで出す（コードを変えても説明がずれないように）。
import { MODELS, MSM_FILL, CLOUD_LEVELS } from "./forecast.js";
import { ROAD_RULE, ROAD_LEVELS } from "./road.js";
import { SCW_FORECAST } from "./links.js";
import { nsbCss, nsbLabel, NSB_STOPS } from "./lightpollution.js";

const appMeta = document.querySelector('meta[name="app-id"]');
const SHARE = appMeta?.content === "hoshizora-share";
const LOCAL_APP = !SHARE || appMeta?.dataset.mode === "local";
const HAS_API = LOCAL_APP || !!(document.querySelector('meta[name="api-base"]')?.content || "").trim();
const HOUR = 3600e3;
const a = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
const lv = (i) => `<span class="h-lv ${ROAD_LEVELS[i].cls}">${ROAD_LEVELS[i].label}</span>`;

// ---------- 各項目（when: false の項目は出さない） ----------
const SECTIONS = [
  {
    id: "overview",
    title: "画面の見方",
    body: () => `
      <ul>
        <li><b>上の日付</b>…観測する夜を選びます。‹ › で前後の夜へ、日付を押すと7夜の一覧から選べます（スマホでは日付を左右にスワイプしても前後の夜へ）。朝7時より前は、まだ「昨夜」を「今夜」として扱います。</li>
        <li><b>一覧</b>…左の数字が空の暗さ（光害）、右の％が選んだ夜の雲量です。並びは「おすすめ順」（下の項目）。絞り込み欄でスポット名・都道府県・住所・メモを検索できます。${SHARE ? (HAS_API ? "「＋ 追加」から1か所ずつ登録、「取り込み・書き出し」から天文部共有リスト・Googleマップのリスト・ファイルの取り込みやバックアップができます。" : "「＋ 追加」から1か所ずつ登録、「取り込み・書き出し」から天文部共有リストやファイル（JSON・KML/KMZ・GeoJSON・座標テキスト）の取り込みやバックアップができます。") : ""}</li>
        <li><b>地図</b>…ピンの色が選んだ夜の雲量（白いほど晴れ）。左上のパネル（閉じると「地図設定」ボタン）で光害マップや背景地図を切り替えられます。<b>地図をクリックすると、登録していない場所</b>も同じように調べられます。</li>
        <li><b>詳細</b>…「予報まとめ」「現地の様子（ストリートビュー）」「SCW」「Windy」「meteoblue」のタブで、選んだスポットの情報を切り替えて見ます。見出しの「全画面」で画面いっぱいに広げられます（<kbd>Esc</kbd> キーか「✕ 閉じる」で戻る）。</li>
        <li><b>月のボタン</b>（右上）…ライト。画面全体を赤か白の一色に光らせて、手元を照らすライトの代わりにします（明るさも変えられます）。赤は緑・青を含まない赤で、目の暗順応を保ちやすい色です。赤でも明るいと暗順応は落ちるので、できるだけ暗くして使ってください（端末の画面の明るさも下げるとより暗くなります）。</li>
      </ul>
      <p class="h-note">PC では地図の左右の端の矢印（またはキーボードの <kbd>[</kbd> <kbd>]</kbd>）で一覧・詳細を隠せます。境目をドラッグして幅を変えられます（ダブルクリックで元の幅）。</p>
      <p class="h-note"><label class="switch"><input type="checkbox" id="hPaneKeys" checked><span><kbd>[</kbd> <kbd>]</kbd> キーで一覧・詳細を開閉する</span></label>（読み上げソフトや音声入力のキー操作とぶつかるときは外してください）</p>`,
  },
  {
    id: "rank",
    title: "おすすめ順",
    body: () => `
      <p>一覧は、次の3つをそれぞれ0〜100点にして重みを付けて足した点数の高い順に並びます。</p>
      <table class="h-tbl">
        <tr><th>項目</th><th>重み</th><th>点数の付け方</th></tr>
        <tr><td>晴れ</td><td>45%</td><td>100 − 選んだ夜の暗い時間の平均雲量（％）</td></tr>
        <tr><td>暗さ</td><td>30%</td><td>空の暗さ 19.0 で0点 〜 21.8 で100点</td></tr>
        <tr><td>近さ</td><td>25%</td><td>現在地からの直線距離。0km で100点、50km で約72点、100km で約51点、200km で約26点</td></tr>
      </table>
      <p class="h-note">値が分からないとき（予報の範囲外・光害データなし・現在地が未取得）は、晴れ50点・暗さ40点・近さ50点として計算します。</p>`,
  },
  {
    id: "lp",
    title: "光害（空の暗さ）の値",
    body: () => {
      const rows = [
        [21.5, null], [21.0, 21.5], [20.5, 21.0], [20.0, 20.5], [19.0, 20.0], [null, 19.0],
      ].map(([lo, hi]) => {
        const v = lo ?? hi - 0.5;
        const range = lo == null ? `${hi.toFixed(1)} 未満` : hi == null ? `${lo.toFixed(1)} 以上` : `${lo.toFixed(1)} 〜 ${hi.toFixed(1)}`;
        return `<tr><td><span class="h-sw" style="--c:${nsbCss(v + 0.2)}"></span>${range}</td><td>${nsbLabel(v)}</td></tr>`;
      });
      const grad = NSB_STOPS.filter((s) => s[0] >= 17).map((s) => `rgb(${s[1].join(",")}) ${((s[0] - 17) / 5) * 100}%`);
      return `
      <p>数字は<b>夜空の明るさ（NSB: Night Sky Brightness）</b>で、単位は mag/arcsec²（1平方秒角あたりの等級）。星の等級と同じく<b>数字が大きいほど暗い（＝良い）</b>空です。1 違うと明るさは約2.5倍、0.5 違うと約1.6倍違います。人工の光が全く無くても、大気自体の光などで 22 前後が上限です。</p>
      <div class="h-grad" style="background:linear-gradient(90deg,${grad.join(",")})"></div>
      <div class="h-ticks"><span>明 17</span><span>19</span><span>21</span><span>22 暗</span></div>
      <table class="h-tbl">
        <tr><th>値</th><th>目安</th></tr>
        ${rows.join("")}
      </table>
      <h4>2つのデータ</h4>
      <ul>
        <li><b>REI-NSB 2024</b>（日本）…2024年の衛星データから計算した<b>全天</b>（空全体）の明るさ。このサイトの基本の値です。全天の平均なので、天頂（真上）を測る SQM の実測より少し明るめ（数字が小さめ）に出ます。島の一部などに空白があります。</li>
        <li><b>World Atlas 2015</b>（全世界）…2014年の衛星データから計算した<b>天頂</b>の明るさ。REI-NSB の空白を埋めるのと、海外のスポットに使います。</li>
      </ul>
      <p>同じ場所でも WA2015 の方が暗く（数字が大きく）出ます（市街地で約1.8、暗い山地で約0.1）。そこで、REI-NSB に値が無い場所では WA2015 の値を <b>REI-NSB 相当に換算</b>して出し、一覧ではその数字を<span class="nsb alt dark h-inline" style="--c:${nsbCss(21)}">21.0</span>のように<b>点線の枠</b>で示します。予報まとめの<b>「空の暗さ（光害）」のカードをタップ（クリック）</b>すると、両方の値（小数第2位まで）と差（WA2015 − REI-NSB）を見比べられます。地図をクリックした地点でも同じ値が出ます。</p>
      <p class="h-note">どちらも「晴れて月の無い夜」の値です。月明かり・薄明・天の川の明るさは入っていません。地図の光害レイヤーは「REI-NSB 2024+WA2015（補完）」「REI-NSB 2024 のみ」「World Atlas 2015 のみ」を切り替えられます。</p>`;
    },
  },
  {
    id: "models",
    title: "雲量予報（ECMWF・GFS・ICON・MSM）",
    body: () => `
      <p>「予報まとめ」の雲量は、性質の違う4つの数値予報モデルを ${a("https://open-meteo.com/", "Open-Meteo")} から取って並べています。モデルが<b>そろって晴れ</b>なら信頼度が高く、<b>割れている</b>ときは予報が不確かだと読みます。</p>
      <table class="h-tbl">
        <tr><th>モデル</th><th>作っているところ</th><th>範囲・格子</th><th>このサイトで見られる先</th></tr>
        <tr><td><b>${MODELS[0].label}</b></td><td>ヨーロッパ中期予報センター</td><td>全球・約25km</td><td>7夜すべて</td></tr>
        <tr><td><b>${MODELS[1].label}</b></td><td>アメリカ海洋大気庁（NOAA）</td><td>全球・約13km</td><td>7夜すべて</td></tr>
        <tr><td><b>${MODELS[2].label}</b></td><td>ドイツ気象局（DWD）</td><td>全球・約13km</td><td>約7日先まで</td></tr>
        <tr><td><b>${MODELS[3].label}</b></td><td>気象庁（メソモデル）</td><td>日本周辺・約5km</td><td>約3日先まで</td></tr>
      </table>
      <ul>
        <li><b>ECMWF</b>…数日〜1週間先の大きな流れ（高気圧・低気圧・前線の位置）に強いとされる全球モデル。格子が粗いので、山の地形でできる雲は表しきれません。</li>
        <li><b>GFS</b>…アメリカの全球モデル。ECMWF とは独立に作られているので、2つが一致するかどうかが目安になります。</li>
        <li><b>ICON</b>…ドイツの全球モデル。ヨーロッパの気象機関のモデルですが、ECMWF とは別に作られています。</li>
        <li><b>MSM</b>…気象庁のメソモデル。格子が細かく、山沿いの雲・冬の日本海側の雪雲・海からの雲など、<b>地形の影響を一番よく表します</b>。単独の当たりやすさはほかのモデルと同じくらいですが、<b>外れ方がほかと似ていない</b>ので、混ぜると平均が当たりやすくなります。雲量の平均と路面の判定では、ほかのモデルより重く扱います（雲量の重みは、過去約1年の予報と飛行場の夜の目視観測を比べて選んだ値）。SCW の「詳細」と同じモデルです。予報期間が短いので、先の夜は「·」（データなし）になります。</li>
      </ul>
      <h4>予報まとめの読み方</h4>
      <ul>
        <li><b>暗い時間</b>…天文薄明の外（太陽が地平線の下18°より深い時間）。判定や一覧の雲量はこの時間の平均です。</li>
        <li><b>判定</b>…4モデルの<b>加重平均</b>（重みは ${MODELS.map((m) => `${m.label} ${m.weight}`).join("・")}。時間ごとに平均）の雲量が ${CLOUD_LEVELS.slice(0, 4).map((l) => `${l.max}%以下「${l.label}」`).join("、")}、それより上「${CLOUD_LEVELS[4].label}」。過去約1年の前日の予報を飛行場の観測と比べると、実際に雲量20%以下だった夜は「晴れ予想」で約7割、「おおむね晴れ」で約4割でした（山では違うことがあり、先の夜ほど外れやすくなります）。モデルの最大と最小の差が20%以上で「モデル間の差」、40%以上で「大きく割れています」と出します。</li>
        <li><b>MSM が無い夜の平均</b>…MSM は雲を少なめに出すので、抜けると平均が高く出ます。届かない時間は「ほかのモデルの平均×${MSM_FILL}」を MSM の代わりに入れて、近い夜と同じ基準で比べられるようにしています。そのため、表の3モデルの値より少し低くなります。海外など、MSM の範囲外の場所では補いません。</li>
        <li><b>表の「空」の行</b>…暗夜・天文薄明・薄明（航海・市民）を色で区別。<b>「月」の行</b>は月の高度で、色が濃いほど明るい（輝面比が大きく高い）月です。</li>
        <li><b>上層・中層・下層</b>（スイッチで表示）…上層は巻雲などの薄い雲で、眼視では星が透けることもありますが写真では光が散らされます。下層の雲は標高の高いスポットなら雲の上に出られることがあります（雲海）。</li>
        <li><b>気温・湿度・風速</b>…MSM の値（無い時間は ECMWF）。湿度90%以上は夜露に注意（レンズヒーター）、風速8m/s以上は強調表示（望遠鏡が揺れやすい）。</li>
        <li><b>標高</b>…Open-Meteo の約90m格子の標高データです。急な山腹や駐車場では実際の標高と数十mずれることがあります。</li>
        <li><b>一覧・地図ピンの雲量</b>…予報まとめの判定と同じ、4モデルの加重平均です（取得した時刻がずれると、少し違うことがあります）。</li>
      </ul>`,
  },
  {
    id: "sites",
    title: "Windy・SCW・meteoblue の使い分け",
    body: () => `
      <table class="h-tbl">
        <tr><th>いつ</th><th>見るもの</th><th>何を確かめるか</th></tr>
        <tr><td>1週間〜3日前</td><td>予報まとめ・Windy</td><td>大きな流れ。高気圧に覆われるか、前線・低気圧がいつ通るか。ECMWF・GFS・ICON がそろっているか。</td></tr>
        <tr><td>前日〜当日</td><td>SCW（予測）</td><td>気象庁の細かいモデルで、スポット周辺の雲が何時に来て何時に抜けるか。</td></tr>
        <tr><td>出発前・現地</td><td>SCW（観測）</td><td>今の実際の雲。予報とのずれ、雲が動いて来る方向と速さ。</td></tr>
        <tr><td>惑星・月・高倍率</td><td>meteoblue</td><td>シーイング（大気の揺らぎ）とジェット気流。雲が無くても星像が揺れる夜を見分ける。</td></tr>
      </table>
      <ul>
        <li><b>Windy</b>…世界中の気象モデルを地図の上で切り替えて比べられます。雲・風・前線が<b>どう動いていくか</b>をアニメーションで見るのに向いています。埋め込みは ECMWF の雲量で開きます（モデルや表示の切り替えは埋め込みの中で）。</li>
        <li><b>SCW</b>（${a("https://supercweather.com/", "supercweather.com")}）…気象庁の局地・詳細・広域モデルを細かい時間刻みで見られます。日本で<b>近い夜の雲を読むなら一番頼りになります</b>。下の2項目も参照。</li>
        <li><b>meteoblue</b>（Astronomy Seeing）…雲量（低・中・高層）に加えて、<b>シーイング</b>（星像の揺らぎ、秒角 arcsec。小さいほど良い）、ジェット気流の強さなどを1時間ごとに表にしたもの。星雲・星団より、惑星や二重星など細かいものを見る・撮るときに役立ちます。ブラウザでは埋め込み用の簡易表示（気温・湿度・全雲量・arcsec）${SHARE ? "" : "、iPhoneアプリでは通常のページ"}を出します。</li>
        <li><b>現地の様子（ストリートビュー）</b>…下の航空写真をクリック、または青いピンをドラッグすると、その地点からスポット方向を向いたストリートビューに切り替わります。駐車場の広さ・街灯・開け具合の確認に使えます（左上のボタンで地図／航空写真の切替・スポットに戻る）。</li>
      </ul>
      <p class="h-note">埋め込みの SCW・Windy には、それぞれのサイトのログイン状態が引き継がれないことがあります。会員向けの機能を使うときは、そのサイトを別のタブで開いてください。</p>`,
  },
  {
    id: "scwmodels",
    title: "SCW の局地・詳細・広域",
    body: () => {
      const info = {
        lfm: ["局地", "局地モデル（LFM）", "約2km", "30分ごと"],
        lfm18: ["局地（18時間）", "局地モデル（LFM）", "約2km", "30分ごと"],
        msm: ["詳細", "メソモデル（MSM）", "約5km", "1時間ごと"],
        msm78: ["詳細（78時間）", "メソモデル（MSM）", "約5km", "1時間ごと"],
        gsm: ["広域", "全球モデル（GSM）", "約20km", "1時間ごと"],
        gsm264: ["広域（11日）", "全球モデル（GSM）", "約20km", "1時間ごと（後半は3時間）"],
      };
      const fmt = (h) => (h >= 48 ? `約${Math.round(h / 24)}日（${h}時間）` : `約${h}時間`);
      const rows = SCW_FORECAST.map((m) => {
        const [name, model, grid, step] = info[m.model] || [m.model, "", "", ""];
        return `<tr><td><b>${name}</b></td><td>${model}</td><td>${grid}</td><td>${step}</td><td>${fmt(m.maxH)}先まで</td></tr>`;
      });
      return `
      <p>SCW の「予測」では、気象庁の3つのモデルを選べます。<b>細かいモデルほど予報できる時間が短い</b>ので、夜までの時間で使い分けます。</p>
      <table class="h-tbl">
        <tr><th>SCW</th><th>気象庁のモデル</th><th>格子</th><th>刻み</th><th>予報の長さ</th></tr>
        ${rows.join("")}
      </table>
      <ul>
        <li><b>局地</b>…一番細かく、毎時更新。山や谷でできる雲・霧、夕方からの急な変化に強い。<b>当夜の数時間先</b>を見るときに。</li>
        <li><b>詳細</b>…日本の天気予報の中心になるモデル。<b>今夜〜明後日</b>の雲の出入りを見るときに。予報まとめの MSM と同じモデルです。</li>
        <li><b>広域</b>…地球全体を計算する粗いモデルで、<b>数日〜1週間先の傾向</b>用。細かい雲の位置は当てにしないでください。</li>
      </ul>
      <p class="h-note">このサイトの SCW タブは、選んだ夜の<b>夜明けまでを1つで見られる一番細かいモデル</b>で自動的に開きます（今夜なら局地や詳細、数日先なら広域）。ほかのモデルへの切り替えは SCW の画面の中でできます。SCW の一部のモデル・期間は会員向けのため、ログインしていない状態では短い範囲しか表示されないことがあります。数値予報には誤差があり、とくに広域（週間）の先の予報は外れることもあります。</p>`;
    },
  },
  {
    id: "scwobs",
    title: "SCW の観測タブ",
    body: () => `
      <p>SCW 画面の「<b>観測</b>」は予報ではなく、<b>実際に観測された今の状態</b>です（「予測」と切り替え）。10分ごとの画像を、過去半日ほどさかのぼって動かせます。</p>
      <ul>
        <li><b>衛星画像</b>…気象衛星ひまわりの画像。夜は赤外の画像なので、夜でも雲の位置が分かります。</li>
        <li><b>雲形</b>…観測から推定した雲の種類（上層の薄い雲か、厚い雲か など）。</li>
        <li><b>雲量</b>…観測から求めた雲の量。</li>
        <li><b>風向・風速／気温</b>…観測にもとづく今の分布。</li>
      </ul>
      <h4>使い方</h4>
      <ul>
        <li><b>出発前と現地に着いてから</b>、予報（予測）と実際の雲がずれていないかを見ます。</li>
        <li>コマ送りで<b>雲の動く向きと速さ</b>を見ると、スポットに雲が来る・抜ける時刻を予報より正確に読めることがあります。</li>
        <li>赤外の画像では、地面と温度が近い<b>低い雲や霧は写りにくい</b>点に注意してください。</li>
      </ul>`,
  },
  {
    id: "road",
    title: "路面（雪・凍結）の判定条件",
    body: () => {
      const R = ROAD_RULE;
      const h = (ms) => Math.round(ms / HOUR);
      return `
      <p>${HAS_API ? "スポット地点の4モデルの予報（気温・降水・降雪・積雪）と、気象庁の積雪の実況から、その夜の路面の状態を4段階で出します。" : "スポット地点の4モデルの予報（気温・降水・降雪・積雪）から、その夜の路面の状態を4段階で出します。"}見る時間は<b>日没の${h(R.before)}時間前〜日の出の${h(R.after)}時間後</b>（行き・滞在・帰りの運転を含める）です。</p>
      <table class="h-tbl">
        <tr><th>判定</th><th>条件（モデルごと。上から順に当てはめる）</th></tr>
        <tr><td>${lv(3)}</td><td>見る時間の降雪が ${R.snowNight}cm 以上／積雪 ${R.snowDepth}cm 以上／見る時間の前${h(R.snowBack)}時間の降雪が ${R.snowRecent}cm 以上</td></tr>
        <tr><td>${lv(2)}</td><td>最低気温 ${R.freeze}℃以下 かつ 路面が濡れている（見る時間の始まりの${h(R.rainBack)}時間前から終わりまでの降水が ${R.wet}mm 以上）</td></tr>
        <tr><td>${lv(1)}</td><td>最低気温 ${R.chill}℃以下（乾いていても、橋の上・日陰・沢沿いは凍ることがある）</td></tr>
        <tr><td>${lv(0)}</td><td>どれにも当たらない（「安全」という意味ではありません）</td></tr>
      </table>
      <ul>
        <li><b>まとめ方</b>…<b>MSM の段階を軸に</b>し、ほかのモデルが<b>2つ以上</b>それより上の段階に届いていれば引き上げます（1つだけなら外します）。MSM には積雪の深さが無く、前からの雪を見落とすことがあるので、<b>MSM で下げることはしません</b>。MSM が届かない夜は、2つ以上のモデルが届いている段階のうち一番上です。判定できるモデルが1つだけなら、その段階です。</li>
        <li>見る時間の${Math.round(R.coverage * 100)}%以上に予報があるモデルだけを使います。予報の範囲外の夜は「判定できず」です。積雪の深さは MSM には無いので、ほかのモデルの値を使います。</li>${HAS_API ? `
        <li><b>気象庁の実況</b>…${a("https://www.jma.go.jp/bosai/snow/", "気象庁「今後の雪」")}の解析積雪深で、スポットに今積雪があれば、${h(R.jmaFresh)}時間以内の夜は「${ROAD_LEVELS[3].label}」、それより先の夜は少なくとも「${ROAD_LEVELS[2].label}」（融け残り）にします。日本国内のスポットだけです。</li>` : ""}
        <li>カードを<b>クリック（タップ）またはマウスを乗せる</b>と、モデルごとの判定と理由（降雪量・最低気温など）が出ます。</li>
      </ul>
      <p class="h-note">スポット地点だけの目安です。途中の峠・冬季閉鎖・チェーン規制は、道路管理者や日本道路交通情報センター（JARTIC）などの道路情報で確かめてください。</p>`;
    },
  },
  {
    id: "drive",
    title: "現在地からの所要時間",
    body: () => `
      <ul>
        <li><b>現在地</b>…端末の位置情報を使います。起動したときに自動で取り、一覧の「現在地」ボタンで取り直せます（初回はブラウザ・アプリの許可が必要）。取った現在地は次回のためにこの端末に保存します。</li>
        <li><b>経路</b>…${a("https://project-osrm.org/", "OSRM")}（OpenStreetMap の道路データを使う経路検索）で、現在地からスポットまでの車の経路を調べます。送る現在地は<b>小数2桁（約1km単位）に丸めて</b>います。</li>
        <li><b>表示</b>…目安なので5分単位に丸め、「約」を付けています。右の km は経路の道のりです。</li>
        <li><b>渋滞・信号待ち・通行止め・冬季閉鎖は考えていない</b>ため、Googleマップより短めに出ることが多いです。出発前は詳細の「Googleマップ」ボタンから経路を確かめてください。</li>
        <li>フェリーが必要な場所（島など）や、道でつながっていない場所は「車の経路なし」と出ます。</li>
        <li>同じ現在地・スポットの結果は、ページを開いている間（最長1日）使い回します。</li>
      </ul>`,
  },
  {
    id: "moon",
    title: "月と暗い時間",
    body: () => `
      <ul>
        <li><b>月齢</b>は新月からの日数（0＝新月、約15＝満月）、<b>輝面</b>は月の光っている面の割合です。輝面が大きく高く昇っている月は、光害と同じように空を明るくして暗い天体を消してしまいます。</li>
        <li>予報まとめの<b>「暗い時間」のカードをタップ（クリック）</b>すると、その夜の月の形・月齢・輝面・月の出・月の入・南中の時刻と高度、日没・日の出、月のない暗い時間をまとめて表示します（もう一度タップで閉じる）。時刻は選んだスポットの位置で計算します。</li>
        <li>予報まとめの<b>「暗い時間（天文薄明の外）」</b>と表の「月」の行を見比べると、<b>月が沈んでいて空が真っ暗な時間</b>が分かります。</li>
        <li>日没・薄明・月はすべて計算値です（${a("https://github.com/mourner/suncalc", "SunCalc")}）。地形による山の影などは考えていません。</li>
      </ul>`,
  },
  {
    id: "textimport",
    title: "テキストでまとめて登録",
    when: SHARE,
    body: () => `
      <p>「取り込み・書き出し」→「ファイル・貼り付けから取り込む」の欄に<b>1行に1か所</b>ずつ書いて「貼り付けた内容を取り込む」を押すと、まとめて登録できます。メモ帳などで作ったテキスト（.txt）や CSV（.csv）は「ファイルを選ぶ」からも読めます。</p>
      <h4>1行の書き方</h4>
      <table class="h-tbl">
        <tr><th>書き方</th><th>例</th></tr>
        <tr><td>名前, 緯度, 経度</td><td><code>野辺山高原, 35.9493, 138.4725</code></td></tr>
        <tr><td>緯度, 経度, 名前</td><td><code>35.9493, 138.4725, 野辺山高原</code></td></tr>
        <tr><td>座標だけ</td><td><code>35.9493, 138.4725</code>（名前は座標になります。あとで「編集」で直せます）</td></tr>
        <tr><td>度分秒</td><td><code>35°56'57.5"N 138°28'21.0"E 野辺山高原</code></td></tr>
        <tr><td>GoogleマップのURL</td><td><code>野辺山高原 https://www.google.com/maps/place/…/@35.9493,138.4725,15z/…</code>（PC で場所を開いたときのアドレス欄の URL。名前を書かなければ URL の中の場所名を使います）</td></tr>
        <tr><td>短い共有リンク</td><td><code>野辺山高原 https://maps.app.goo.gl/…</code>（スマホの「共有」でコピーしたリンク）${HAS_API ? "" : "<br>※ このサイトでは読み取れません。長い URL か座標で書いてください"}</td></tr>
      </table>
      <h4>決まりごと</h4>
      <ul>
        <li><b>区切り</b>は、カンマ（, ，）・読点（、）・タブのどれでもかまいません。表計算ソフトの「名前｜緯度｜経度」の3列をコピーして貼り付けても読めます。</li>
        <li><b>座標</b>は「緯度, 経度」の順に並べ、小数点つきで書きます（Googleマップで場所を長押し・右クリックすると出る <code>35.9493, 138.4725</code> の形）。<code>35, 138</code> のような整数だけの座標は読めません。</li>
        <li><b>名前</b>は、座標や URL 以外の文字です。座標の前でも後ろでもかまいません。「1.5合目」のように数字を含む名前も使えます。</li>
        <li><b>メモ</b>はテキストの行には付けられません（座標や URL 以外の文字はすべて名前になります）。メモも一緒に入れたいときは、下の JSON の形で書いてください。</li>
        <li>空の行は飛ばします。見出しの行（<code>名前,緯度,経度</code>）のように場所が読めない行も飛ばし、取り込んだあと「読み取れなかった行」に一覧で出ます。</li>
        <li>登録済みの場所や、同じテキストの中の場所から 30 m 以内のものは、重複として飛ばします。取り込んだ直後なら「この取り込みを取り消す」で元に戻せます。</li>
        <li>ファイルは <b>UTF-8</b> で保存してください。Excel の CSV は「CSV UTF-8（コンマ区切り）」で保存しないと、名前が文字化けします。</li>
      </ul>
      <h4>メモも付けるとき（JSON）</h4>
      <p>次の形で書くと、名前・座標と一緒にメモも入ります（<code>name</code> が名前、<code>lat</code> が緯度、<code>lng</code> が経度、<code>note</code> がメモ。<code>note</code> は省けます）。複数のときは <code>{ }</code> をカンマで区切って並べます。</p>
      <pre class="h-code">[
  { "name": "野辺山高原", "lat": 35.9493, "lng": 138.4725, "note": "トイレあり・南が開けている" }
]</pre>
      <p class="h-note">このほか、このサイトで書き出した JSON・Googleマイマップの KML / KMZ・GeoJSON も、そのまま「ファイルを選ぶ」で読めます。</p>`,
  },
  {
    id: "data",
    title: "データの更新と送られる情報",
    body: () => `
      <ul>
        <li><b>更新</b>…予報は開くたびに取り直します（ページを開いている間、同じ地点は20分、一覧の雲量は2時間のあいだ使い回し）。光害は手元のデータを読むだけなので変わりません。</li>
        <li>${LOCAL_APP
          ? "<b>オフライン</b>…地図表示・光害・月・薄明の計算ライブラリと光害データは手元に同梱されているため、電波の届かない観測地でもスポット一覧・メモ・空の暗さ・月や薄明の時刻は確認できます（天気予報・背景地図・ストリートビューの取得には通信が必要）。"
          : "<b>通信</b>…光害データ・地図・天気予報の読み込みには通信が必要です（一度開いたページの一覧・メモ・月や薄明の時刻は端末内で計算します）。"}</li>
        <li><b>スポットの座標</b>は、予報や地図を出すために Open-Meteo・SCW・Windy・meteoblue・Google（ストリートビュー・マップ）${HAS_API ? "・気象庁（中継して取得）" : ""}に送られます。場所検索や追加時の地域名補完には OpenStreetMap（Photon）・国土地理院を使います。</li>
        <li><b>現在地</b>は約1km単位に丸めて、所要時間の経路検索（OSRM）にだけ送ります。おすすめ順の距離は端末の中で計算します。</li>
        <li>${SHARE
          ? `<b>スポットの保存先</b>…この端末のブラウザの中にだけ保存されます（別のブラウザでは別扱いになり、ブラウザのデータ消去で消えます）。ときどき「取り込み・書き出し」→「ファイルに保存」でバックアップしてください。取り込みは天文部共有リスト${HAS_API ? "・Googleマップのリスト" : ""}・JSON・KML/KMZ・GeoJSON・URL/座標テキストに対応しています。${HAS_API ? "取り込んだGoogleマップのリストは、開いたとき・30分ごとに自動で更新します（増えた場所を追加し、消えた場所は手を加えていなければこちらからも消します）。" : ""}`
          : "スポットは Googleマップの「星」リストを定期的に確認して取り込みます（一覧の更新ボタンで今すぐ確認）。サイトで追加したスポットはこのサイトの中だけに保存されます。"}</li>
      </ul>`,
  },
  {
    id: "credits",
    title: "出典",
    body: () => `
      <ul class="h-credits">
        <li>雲量・気温など: ${a("https://open-meteo.com/", "Open-Meteo")}（ECMWF IFS 0.25° / NOAA GFS / DWD ICON / 気象庁 MSM、CC BY 4.0）</li>
        <li>光害: REI-NSB Japan Dataset（Sano &amp; Iwabuchi、データ ${a("https://doi.org/10.5281/zenodo.22795811", "doi:10.5281/zenodo.22795811")} ／ 論文 Adv. Atmos. Sci. (2026) ${a("https://doi.org/10.1007/s00376-026-6135-0", "doi:10.1007/s00376-026-6135-0")}）、${a("https://creativecommons.org/licenses/by-nc/4.0/deed.ja", "CC BY-NC 4.0")}。元データ（全天の明るさ）に自然光を足して NSB に直し、Web メルカトルの COG に加工しています</li>
        <li>光害（補完・比較用）: World Atlas 2015（Falchi et al. 2016、${a("https://doi.org/10.5880/GFZ.1.4.2016.001", "GFZ Data Services")} ／ ${a("https://doi.org/10.1126/sciadv.1600377", "Sci. Adv. 2, e1600377")}）、${a("https://creativecommons.org/licenses/by-nc/4.0/deed.ja", "CC BY-NC 4.0")}。元データ（人工光の天頂輝度）に自然光を足して NSB に直し、約1km 解像度の COG に加工しています</li>
        <li>光害データはどちらも<b>非営利</b>の利用に限ります（出典を表示すれば、部の外にも非営利で配れます）</li>${HAS_API ? `
        <li>積雪の実況: ${a("https://www.jma.go.jp/bosai/snow/", "気象庁「今後の雪」")}（出典: 気象庁ホームページ）</li>` : ""}
        <li>車の経路: ${a("https://project-osrm.org/", "OSRM")} / © ${a("https://www.openstreetmap.org/copyright", "OpenStreetMap contributors")}</li>
        <li>背景地図・地名検索: ${a("https://maps.gsi.go.jp/development/ichiran.html", "国土地理院（地理院タイル・地名検索・逆ジオコーダ）")} / OpenStreetMap（${a("https://photon.komoot.io/", "Photon")}）</li>
        <li>同梱ライブラリ: ${a("https://maplibre.org/", "MapLibre GL JS")}（BSD-3-Clause） / ${a("https://github.com/geomatico/maplibre-cog-protocol", "maplibre-cog-protocol")}（MIT） / ${a("https://geotiffjs.github.io/", "geotiff.js")}（MIT） / ${a("https://github.com/mourner/suncalc", "SunCalc")}（BSD-2-Clause）。主な依存も含めた一覧とライセンス本文は ${a("https://github.com/asanumakottii-collab/hoshizora-spots/blob/main/THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md")}</li>
        <li>埋め込み: ${a("https://supercweather.com/", "SCW")} / ${a("https://www.windy.com/", "Windy")} / ${a("https://www.meteoblue.com/", "meteoblue")} / Google ストリートビュー</li>
${SHARE && !LOCAL_APP ? `
        <li>このサイトのプログラム: © 2026 東京大学地文研究会天文部、${a("https://github.com/asanumakottii-collab/hoshizora-spots/blob/main/LICENSE", "MIT License")}</li>` : ""}
      </ul>`,
  },
].filter((s) => s.when !== false);

// ---------- ダイアログ ----------
let dlg = null;
function build() {
  dlg = document.createElement("dialog");
  dlg.className = "dlg help-dlg";
  dlg.id = "helpDlg";
  dlg.setAttribute("aria-labelledby", "helpTitle");
  dlg.innerHTML = `
    <div class="help-head">
      <h2 id="helpTitle">説明 <small>データと表示の見方</small></h2>
      <button type="button" class="icon-btn help-close" aria-label="閉じる" title="閉じる（Esc）">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg>
      </button>
    </div>
    <div class="help-wrap">
      <nav class="help-toc" aria-label="項目">${SECTIONS.map((s) => `<a href="#help-${s.id}" data-sec="${s.id}">${s.title}</a>`).join("")}</nav>
      <div class="help-body">${SECTIONS.map((s) => `<section id="help-${s.id}"><h3>${s.title}</h3>${s.body()}</section>`).join("")}</div>
    </div>`;
  document.body.append(dlg);
  const body = dlg.querySelector(".help-body");
  dlg.querySelector(".help-close").addEventListener("click", () => dlg.close());
  // 背景（ダイアログの外）のクリックで閉じる
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  // 目次: URL のハッシュ（#spot=… など）を書き換えないよう、スクロールだけする
  dlg.querySelector(".help-toc").addEventListener("click", (e) => {
    const l = e.target.closest("[data-sec]");
    if (!l) return;
    e.preventDefault();
    const sec = body.querySelector(`#help-${l.dataset.sec}`);
    body.scrollTo({ top: sec.offsetTop - 4, behavior: "smooth" }); // .help-body は position: relative
  });
  // いま読んでいる項目を目次で強調
  const toc = dlg.querySelector(".help-toc");
  const links = [...toc.querySelectorAll("[data-sec]")];
  const mark = () => {
    const y = body.scrollTop + 40;
    let cur = SECTIONS[0].id;
    for (const s of SECTIONS) if (body.querySelector(`#help-${s.id}`).offsetTop <= y) cur = s.id;
    links.forEach((l) => l.toggleAttribute("aria-current", l.dataset.sec === cur));
    // 目次が横並び（スマホ）・縦並び（PC）でスクロールするとき、強調した項目が見えるように（ページ自体は動かさない）
    const on = links.find((l) => l.dataset.sec === cur);
    if (on) {
      const t = on.offsetLeft, u = on.offsetTop; // .help-toc は position: relative
      if (t < toc.scrollLeft || t + on.offsetWidth > toc.scrollLeft + toc.clientWidth) toc.scrollLeft = t - 8;
      if (u < toc.scrollTop || u + on.offsetHeight > toc.scrollTop + toc.clientHeight) toc.scrollTop = u - 8;
    }
  };
  body.addEventListener("scroll", mark, { passive: true });
  mark();
}

export function openHelp(sec) {
  if (!dlg) build();
  dlg.showModal();
  const body = dlg.querySelector(".help-body");
  const el = sec && body.querySelector(`#help-${sec}`);
  body.scrollTop = el ? el.offsetTop - 4 : 0;
  body.dispatchEvent(new Event("scroll"));
}
