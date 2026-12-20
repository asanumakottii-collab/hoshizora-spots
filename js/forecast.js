// Open-Meteo から雲量などの予報を取得（ECMWF / GFS / ICON / 気象庁MSM）
const API = "https://api.open-meteo.com/v1/forecast";

// weight は雲量の平均（予報まとめ・一覧・地図ピン）と路面の判定での重み。MSM を2倍にする（4モデルがそろえば MSM が4割）。
// 2 は、過去の予報と夜の目視観測の突き合わせで決めた値（README のメモ「MSM の重みの根拠」）。
// 2 未満にすると、路面の判定（road.js の VOTES）で MSM 1つでは段階が決まらなくなる
export const MODELS = [
  { id: "ecmwf_ifs025", label: "ECMWF", weight: 1 },
  { id: "gfs_seamless", label: "GFS", weight: 1 },
  { id: "icon_seamless", label: "ICON", weight: 1 },
  { id: "jma_msm", label: "MSM", weight: 2 },
];
// MSM は約3日先までしか無く、ほかより雲を少なめに出す。抜けた時間をそのまま残りで平均すると約9ポイント高く出るので、
// 「ほかのモデルの平均 × 0.65」を MSM の代わりに入れて水準をそろえる（README のメモ「MSM が無い時間の補正」）
export const MSM_FILL = 0.65;

// 雲量（暗い時間の平均、%）の段階。予報まとめの判定と地図ピンで共通。pin は地図ピンの色、r は半径
export const CLOUD_LEVELS = [
  { max: 10, cls: "good", label: "晴れ予想", pin: "#ffffff", r: 6.5 },
  { max: 20, cls: "fair", label: "おおむね晴れ", pin: "#b0bfd9", r: 6 },
  { max: 45, cls: "mid", label: "晴れ間あり", pin: "#7a87a0", r: 5.5 },
  { max: 70, cls: "poor", label: "雲が多い", pin: "#454e60", r: 4.5 },
  { max: 100, cls: "bad", label: "曇り予想", pin: "#454e60", r: 4.5 },
];
// 画面に出す数字と段階が食い違わないよう、四捨五入した値で決める
export const cloudLevel = (c) => CLOUD_LEVELS.find((l) => Math.round(c) <= l.max) || CLOUD_LEVELS.at(-1);
const CLOUD_VARS = ["cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high"];
// 路面（雪・凍結）の判定用に降水量・降雪量（cm）・積雪深（m、MSM には無い）も取る
const EXTRA_VARS = ["temperature_2m", "relative_humidity_2m", "dew_point_2m", "wind_speed_10m", "precipitation", "snowfall", "snow_depth"];

const parseTime = (t) => new Date(`${t}:00+09:00`);

// ---- 1地点の詳細（4モデル） ----
const detailCache = new Map();
export async function fetchDetail(lat, lng) {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const hit = detailCache.get(key);
  if (hit && Date.now() - hit.at < 20 * 60e3) return hit.data;
  const q = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lng.toFixed(4),
    hourly: [...CLOUD_VARS, ...EXTRA_VARS].join(","),
    models: MODELS.map((m) => m.id).join(","),
    timezone: "Asia/Tokyo",
    wind_speed_unit: "ms",
    past_days: "4", // 路面の判定で夜の前72時間の降雪までさかのぼるため
    forecast_days: "8",
  });
  const r = await fetch(`${API}?${q}`);
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(j.reason || "Open-Meteo エラー");
  const times = j.hourly.time.map(parseTime);
  const series = {};
  for (const m of MODELS) {
    series[m.id] = {};
    for (const v of [...CLOUD_VARS, ...EXTRA_VARS]) series[m.id][v] = j.hourly[`${v}_${m.id}`] || [];
  }
  const data = { times, series, elevation: j.elevation };
  detailCache.set(key, { at: Date.now(), data });
  return data;
}

// ---- 全スポットの雲量（一覧・おすすめ順用。予報まとめと同じ、4モデルの重み付き平均） ----
// 地点ごとにキャッシュし、スポットが増えたときは足りない地点だけ取りに行く。
// Open-Meteo の無料枠は地点の数で数える（203か所で1回あたり約200回分、1日1万回まで）ので、
// localStorage に保存してアプリを開き直しても2時間は使い回す（203か所で約200KB）
const OV_KEY = "overview-cloud-v5"; // 重みや計算を変えたら番号を上げる（保存済みの平均を使わないように）
const okey = (s) => `${s.lat.toFixed(3)},${s.lng.toFixed(3)}`;
export async function fetchOverview(spots, prev = null, { maxAgeMin = 120 } = {}) {
  let ov = prev;
  if (!ov) {
    try {
      const c = JSON.parse(localStorage.getItem(OV_KEY) || "null");
      if (c) ov = { at: c.at, series: new Map(c.series) };
    } catch {
      /* キャッシュなし */
    }
  }
  if (!ov || Date.now() - ov.at > maxAgeMin * 60e3) ov = { at: Date.now(), series: new Map() };
  const missing = [...new Map(spots.filter((s) => !ov.series.has(okey(s))).map((s) => [okey(s), s])).values()];
  const CHUNK = 50;
  for (let i = 0; i < missing.length; i += CHUNK) {
    const part = missing.slice(i, i + CHUNK);
    const q = new URLSearchParams({
      latitude: part.map((s) => s.lat.toFixed(4)).join(","), // 桁数は fetchDetail と同じに（違うと別の格子の値になる地点がある）
      longitude: part.map((s) => s.lng.toFixed(4)).join(","),
      hourly: "cloud_cover",
      models: MODELS.map((m) => m.id).join(","), // 4つでも、API の数え方では1地点1回分のまま（変数10個まで）
      timezone: "Asia/Tokyo",
      past_days: "1",
      forecast_days: "8",
    });
    const r = await fetch(`${API}?${q}`);
    if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
    let j = await r.json();
    if (j?.error) throw new Error(j.reason || "Open-Meteo エラー");
    if (!Array.isArray(j)) j = [j];
    j.forEach((loc, k) => {
      const h = loc.hourly;
      const v = weightedMean(h.time.length, (m, i) => h[`cloud_cover_${m.id}`]?.[i]);
      ov.series.set(okey(part[k]), { t0: parseTime(h.time[0]).getTime(), v: v.map((x) => (x == null ? null : Math.round(x * 10) / 10)) });
    });
  }
  if (missing.length) {
    try {
      localStorage.setItem(OV_KEY, JSON.stringify({ at: ov.at, series: [...ov.series] }));
    } catch {
      /* 保存できなくても問題なし */
    }
  }
  return ov;
}

// 一覧用：その地点の指定時間帯の平均雲量
export function overviewCloud(ov, s, from, to) {
  const e = ov?.series.get(okey(s));
  if (!e) return null;
  let sum = 0, n = 0;
  for (let i = 0; i < e.v.length; i++) {
    const t = e.t0 + i * 3600e3;
    if (t >= +from && t <= +to && e.v[i] != null) {
      sum += e.v[i];
      n++;
    }
  }
  return n ? sum / n : null;
}

// 時間ごとの、モデルの重み付き平均の雲量。データの無いモデルは外し、残りのモデルの重みで平均する。
// MSM だけは、無い時間を MSM_FILL で補う（MSM の範囲外＝海外などで1時間も無い地点は補わない）
function weightedMean(n, get) {
  const msm = MODELS.find((m) => m.id === "jma_msm");
  const hasMsm = Array.from({ length: n }, (_, i) => get(msm, i)).some((v) => v != null);
  return Array.from({ length: n }, (_, i) => {
    let sum = 0, w = 0;
    for (const m of MODELS) {
      const v = get(m, i);
      if (v == null) continue;
      sum += v * m.weight;
      w += m.weight;
    }
    if (w && hasMsm && get(msm, i) == null) {
      sum += (sum / w) * MSM_FILL * msm.weight;
      w += msm.weight;
    }
    return w ? sum / w : null;
  });
}
export const weightedCloud = (d) => weightedMean(d.times.length, (m, i) => d.series[m.id].cloud_cover[i]);

// 指定時間帯の平均（null は無視）
export function meanBetween(times, values, from, to) {
  let sum = 0, n = 0;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t >= from && t <= to && values[i] != null) {
      sum += values[i];
      n++;
    }
  }
  return n ? sum / n : null;
}
