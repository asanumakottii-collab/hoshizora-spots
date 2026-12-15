// 気象庁「今後の雪」の解析積雪深（実況）を、スポットの位置の地図タイルの色から読む。
// 気象庁のサーバーはブラウザからの直接の読み取り（CORS）を許していないので、同じサーバーの /api/jma で中継して取る。
// 出典: 気象庁ホームページ（https://www.jma.go.jp/bosai/snow/）
const appMeta = typeof document !== "undefined" ? document.querySelector('meta[name="app-id"]') : null;
const apiBase = (typeof document !== "undefined" ? document.querySelector('meta[name="api-base"]')?.content || "" : "").trim().replace(/\/+$/, "");
const SHARE_WEB = appMeta?.content === "hoshizora-share" && appMeta?.dataset.mode !== "local";
export const JMA_ENABLED = !SHARE_WEB || !!apiBase;
const API = `${apiBase ? apiBase + "/" : ""}api/jma?path=`;
const DIR = "bosai/jmatile/data/snow/";
const Z = 10; // タイルの拡大段階（解析は約5km格子なので十分細かい）

// 凡例の色 → 積雪の深さ（cls は 1 が一番浅い）
export const JMA_SNOW_CLASSES = [
  { rgb: [160, 210, 255], label: "5cm未満" },
  { rgb: [33, 140, 255], label: "5〜20cm" },
  { rgb: [0, 65, 255], label: "20〜50cm" },
  { rgb: [250, 245, 0], label: "50〜100cm" },
  { rgb: [255, 153, 0], label: "100〜150cm" },
  { rgb: [255, 40, 0], label: "150〜200cm" },
  { rgb: [180, 0, 104], label: "200cm以上" },
];
const TOLERANCE = 24; // 色のずれの許容（各成分の差）

// 気象庁の解析の範囲（日本）。海外のスポットでは呼ばない
export function inJmaArea(lat, lng) {
  if (lat < 24 || lat > 45.6 || lng < 122.5 || lng > 146.5) return false;
  if (lat > 34.8 && lng < 130.0) return false; // 朝鮮半島
  if (lat > 33.0 && lng < 128.6) return false; // 済州島・朝鮮半島の南西
  if (lat > 41.6 && lng < 139.3) return false; // 沿海州
  return true;
}

// 色 → { cls, label }（cls 0 = 積雪なし）。表のどれにも当たらなければ null
export function classifyColor(r, g, b, a) {
  if (a < 128) return { cls: 0, label: "なし" }; // 透明（タイルの透明は 255,255,255,0 と 0,0,0,0 の2種類ある）
  let best = null, bestD = Infinity;
  JMA_SNOW_CLASSES.forEach((c, i) => {
    const dd = Math.max(Math.abs(c.rgb[0] - r), Math.abs(c.rgb[1] - g), Math.abs(c.rgb[2] - b));
    if (dd < bestD) [best, bestD] = [i, dd];
  });
  return bestD <= TOLERANCE ? { cls: best + 1, label: JMA_SNOW_CLASSES[best].label } : null;
}

// "20261211210000"（UTC）→ Date
const utc14 = (s) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12)));

let timesCache = null;
async function latestAnalysis() {
  if (timesCache && Date.now() - timesCache.at < 10 * 60e3) return timesCache.base;
  const r = await fetch(API + encodeURIComponent(DIR + "targetTimes.json"));
  if (!r.ok) throw new Error(`中継 ${r.status}`);
  const list = await r.json();
  // basetime と validtime が同じものが解析（実況）。ほかは数時間先の予報
  const bases = list.filter((e) => e.basetime === e.validtime && e.elements?.includes("snowd")).map((e) => e.basetime).sort();
  if (!bases.length) throw new Error("解析積雪深の時刻が見つかりません");
  timesCache = { at: Date.now(), base: bases[bases.length - 1] };
  return timesCache.base;
}

function tileOf(lat, lng, z) {
  const n = 2 ** z;
  const x = ((lng + 180) / 360) * n;
  const rad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  return { x: Math.floor(x), y: Math.floor(y), px: Math.min(255, Math.floor((x % 1) * 256)), py: Math.min(255, Math.floor((y % 1) * 256)) };
}

async function readPixel(blob, px, py) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  g.drawImage(bmp, px, py, 1, 1, 0, 0, 1, 1);
  bmp.close?.();
  return g.getImageData(0, 0, 1, 1).data;
}

const key = (lat, lng) => `${lat.toFixed(3)},${lng.toFixed(3)}`;
const cache = new Map(); // key → { at, value }
const pending = new Map();
const TTL_OK = 30 * 60e3;
const TTL_ERR = 60e3; // 失敗は少し待ってから取り直す

// 同期で読む（まだ無ければ undefined、範囲外なら null）
export function jmaSnowCached(lat, lng) {
  if (!JMA_ENABLED || !inJmaArea(lat, lng)) return null;
  const hit = cache.get(key(lat, lng));
  if (!hit) return undefined;
  return Date.now() - hit.at < (hit.value.ok ? TTL_OK : TTL_ERR) ? hit.value : undefined;
}

// → null（範囲外）/ { ok: true, cls, label, at } / { ok: false, error }
export async function fetchJmaSnow(lat, lng) {
  if (!JMA_ENABLED || !inJmaArea(lat, lng)) return null;
  const k = key(lat, lng);
  const hit = jmaSnowCached(lat, lng);
  if (hit !== undefined) return hit;
  if (pending.has(k)) return pending.get(k);
  const p = (async () => {
    let value;
    try {
      const base = await latestAnalysis();
      const t = tileOf(lat, lng, Z);
      const r = await fetch(API + encodeURIComponent(`${DIR}${base}/none/${base}/surf/snowd/${Z}/${t.x}/${t.y}.png`));
      if (!r.ok) throw new Error(`中継 ${r.status}`);
      const [R, G, B, A] = await readPixel(await r.blob(), t.px, t.py);
      const c = classifyColor(R, G, B, A);
      if (!c) throw new Error(`凡例にない色 ${R},${G},${B}`);
      value = { ok: true, ...c, at: utc14(base) };
    } catch (e) {
      value = { ok: false, error: e.message };
    }
    cache.set(k, { at: Date.now(), value });
    pending.delete(k);
    return value;
  })();
  pending.set(k, p);
  return p;
}
