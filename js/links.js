// 各サイトへのリンク・埋め込みURLを組み立てる
const f6 = (n) => Number(n).toFixed(6);
const f3 = (n) => Number(n).toFixed(3);

export const LP_SITE = "https://astrotourism.jp/map/japan_lightpollution_map.html";

// ---- Google マップ ----
export const gmapsPlace = (s) =>
  s.cid ? `https://maps.google.com/?cid=${s.cid}` : `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`;
export const gmapsRoute = (s) => `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`;
// p = {lat, lng, heading?}（指定地点に最も近い撮影地点が表示される。heading は向き 0=北 90=東）
export const streetViewEmbed = (p) =>
  `https://www.google.com/maps?layer=c&cbll=${p.lat},${p.lng}&cbp=12,${p.heading || 0},0,0,0&output=svembed&hl=ja`;

// ---- SCW ----
// 予測モデル: lfm(局地)/lfm18/msm(詳細)/msm78/gsm(広域)/gsm264、element=cp(雨量・雲量)
// maxH は SCW のコマ数（lfm 21コマ=30分毎で約10時間、msm 40、msm78 79、gsm 133）に合わせた予測時間の目安
// 埋め込みは選んだ夜に合ったモデルで開く（ほかのモデル・観測への切り替えは埋め込みの中で行う）
export const SCW_FORECAST = [
  { model: "lfm", maxH: 10 },
  { model: "lfm18", maxH: 18 },
  { model: "msm", maxH: 39 },
  { model: "msm78", maxH: 78 },
  { model: "gsm", maxH: 132 },
  { model: "gsm264", maxH: 264 },
];
// 夜明けまでを1つのモデルでカバーできる、いちばん細かいモデル
export function scwRecommend(hoursToDawn) {
  for (const m of SCW_FORECAST) if (hoursToDawn <= m.maxH) return m.model;
  return "gsm264";
}
// 拡大率（zl）は付けない: iPhone の Safari / アプリ内では、SCW の中で拡大のアニメーション中に位置の移動が
// 打ち消され、スポットではなく既定の東京付近が表示されることがあるため（拡大率は SCW が前回の値を使う）
export const scwUrl = (s, model = "msm") =>
  `https://supercweather.com/?lat=${f6(s.lat)}&lng=${f6(s.lng)}&model=${model}&element=cp`;

// ---- Windy ----
// 埋め込みは ECMWF の雲量で開く（レイヤーの切り替えは埋め込みの中で行う）
export const windyEmbed = (s) =>
  "https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=mm&metricTemp=%C2%B0C" +
  "&metricWind=m%2Fs&zoom=8&overlay=clouds&product=ecmwf&level=surface" +
  `&lat=${f3(s.lat)}&lon=${f3(s.lng)}&detailLat=${f3(s.lat)}&detailLon=${f3(s.lng)}&detail=true&marker=true&message=true`;

// ---- meteoblue ----
const mbCoord = (s) =>
  `${Math.abs(s.lat).toFixed(3)}${s.lat >= 0 ? "N" : "S"}${Math.abs(s.lng).toFixed(3)}${s.lng >= 0 ? "E" : "W"}`;
export const seeingWidget = (s) =>
  `https://www.meteoblue.com/ja/weather/widget/seeing/${mbCoord(s)}?geoloc=fixed&noground=0`;
// 通常ページ（iPhoneアプリでタブの上に重ねて出す）
export const seeingPage = (s) => `https://www.meteoblue.com/ja/weather/outdoorsports/seeing/${mbCoord(s)}`;

// ---- 気象庁「今後の雪」（積雪の深さ）をその地点で開く ----
export const jmaSnowPage = (s) =>
  `https://www.jma.go.jp/bosai/snow/#zoom:10/lat:${f6(s.lat)}/lon:${f6(s.lng)}/colordepth:normal/elements:snowd`;
