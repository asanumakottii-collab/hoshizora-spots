// Open-Meteo から雲量などの予報を取得（ECMWF / GFS / ICON / 気象庁MSM）
const API = "https://api.open-meteo.com/v1/forecast";

export const MODELS = [
  { id: "ecmwf_ifs025", label: "ECMWF" },
  { id: "gfs_seamless", label: "GFS" },
  { id: "icon_seamless", label: "ICON" },
  { id: "jma_msm", label: "MSM" },
];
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

// ---- 全スポットの雲量（一覧・おすすめ順用、モデル自動選択） ----
// 地点ごとにキャッシュし、スポットが増えたときは足りない地点だけ取りに行く。
// Open-Meteo の無料枠は地点の数で数える（203か所で1回あたり約200回分、1日1万回まで）ので、
// localStorage に保存してアプリを開き直しても2時間は使い回す（203か所で約130KB）
const OV_KEY = "overview-cloud-v2";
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
      latitude: part.map((s) => s.lat.toFixed(3)).join(","),
      longitude: part.map((s) => s.lng.toFixed(3)).join(","),
      hourly: "cloud_cover",
      timezone: "Asia/Tokyo",
      past_days: "1",
      forecast_days: "8",
    });
    const r = await fetch(`${API}?${q}`);
    if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
    let j = await r.json();
    if (j?.error) throw new Error(j.reason || "Open-Meteo エラー");
    if (!Array.isArray(j)) j = [j];
    j.forEach((loc, k) => ov.series.set(okey(part[k]), { t0: parseTime(loc.hourly.time[0]).getTime(), v: loc.hourly.cloud_cover }));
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
