// 光害の表示と地点ごとの値の読み取り
// - REI-NSB Japan Dataset 2024（日本。島の一部などに空白がある）
// - World Atlas 2015（全世界。REI-NSB の空白の補完と比較に使う）
// 配色はどちらも astrotourism.jp の光害マップと同じ NSB カラーマップ
export const COG_URL = new URL("data/lightpollution/2024_cog_3857.tif", location.href).href;
// WA2015 は人工光の輝度に自然光 0.171168 mcd/m² を足して NSB に直し、×100 の整数で保存（0 = 範囲外）
// 作り方は tools/wa2015.py
export const WA_URL = new URL("data/lightpollution/wa2015_nsb_3857.tif", location.href).href;
// 補完表示用（同じファイル。色付けを REI-NSB 相当の値で行うため別の名前で登録する）
const WA_MIX_URL = WA_URL + "?rei";

// WA2015 → REI-NSB 相当への換算表
// WA2015 は天頂の明るさ（2014年の衛星データ）、REI-NSB は全天の明るさ（2024年）なので、
// 同じ場所でも WA2015 の方が暗く（数値が大きく）出る。明るい場所ほど差が大きい（市街地で約1.8、暗い山地で約0.1）。
// 日本で両方に値がある約930万画素の、WA2015 の値ごとの REI-NSB の中央値（tools/wa2015.py compare）
const WA_TO_REI = [
  [17.84, 15.99], [18.31, 16.43], [18.77, 16.93], [19.29, 17.52], [19.77, 18.11],
  [20.28, 18.7], [20.79, 19.35], [21.13, 19.92], [21.39, 20.36], [21.65, 20.85],
  [21.84, 21.35], [21.92, 21.66], [21.96, 21.88], [22.0, 22.0],
];
export function waToRei(w) {
  const t = WA_TO_REI;
  if (w <= t[0][0]) return w - (t[0][0] - t[0][1]);
  if (w >= t[t.length - 1][0]) return t[t.length - 1][1];
  for (let i = 1; i < t.length; i++) {
    if (w <= t[i][0]) {
      const [x0, y0] = t[i - 1], [x1, y1] = t[i];
      return Math.round((y0 + ((w - x0) / (x1 - x0)) * (y1 - y0)) * 100) / 100;
    }
  }
}

export const NSB_STOPS = [
  [0, [255, 255, 255]],
  [18, [255, 82, 255]],
  [19, [255, 0, 4]],
  [19.5, [255, 157, 0]],
  [20, [255, 251, 0]],
  [20.5, [0, 255, 64]],
  [20.75, [0, 129, 11]],
  [21, [0, 123, 255]],
  [21.25, [8, 0, 255]],
  [21.5, [22, 40, 93]],
  [22, [0, 0, 0]],
];

export function nsbRgb(v) {
  const s = NSB_STOPS;
  if (v <= s[0][0]) return s[0][1];
  if (v >= s[s.length - 1][0]) return s[s.length - 1][1];
  for (let i = 1; i < s.length; i++) {
    if (v <= s[i][0]) {
      const [t0, c0] = s[i - 1];
      const [t1, c1] = s[i];
      const f = (v - t0) / (t1 - t0);
      return c0.map((c, j) => Math.round(c + f * (c1[j] - c)));
    }
  }
  return s[s.length - 1][1];
}
export const nsbCss = (v) => (v == null ? "transparent" : `rgb(${nsbRgb(v).join(",")})`);

// 暗さの目安（REI-NSB は全天の輝度なので天頂SQMより少し明るめに出る）
export function nsbLabel(v) {
  if (v == null) return "不明";
  if (v >= 21.5) return "非常に暗い";
  if (v >= 21.0) return "暗い";
  if (v >= 20.5) return "やや暗い";
  if (v >= 20.0) return "郊外並み";
  if (v >= 19.0) return "明るい";
  return "市街地";
}

export const LP_ATTRIBUTION =
  '光害: <a href="https://doi.org/10.5281/zenodo.22795811" target="_blank" rel="noopener">REI-NSB Japan Dataset</a> (Sano &amp; Iwabuchi, <a href="https://creativecommons.org/licenses/by-nc/4.0/deed.ja" target="_blank" rel="noopener">CC BY-NC 4.0</a>、NSB に換算・加工)';
export const WA_ATTRIBUTION =
  '光害: World Atlas 2015 (Falchi et al. 2016, <a href="https://doi.org/10.5880/GFZ.1.4.2016.001" target="_blank" rel="noopener">GFZ Data Services</a> / ' +
  '<a href="https://doi.org/10.1126/sciadv.1600377" target="_blank" rel="noopener">Sci. Adv. 2, e1600377</a>, ' +
  '<a href="https://creativecommons.org/licenses/by-nc/4.0/deed.ja" target="_blank" rel="noopener">CC BY-NC 4.0</a>、NSB に換算・加工)';

// 地図に出す光害レイヤー
//   mix: REI-NSB 2024（空白は WA2015 で補完） / rei: REI-NSB 2024 のみ / wa: World Atlas 2015 のみ
export const LP_SOURCES = {
  mix: { label: "REI-NSB 2024+WA2015", attribution: LP_ATTRIBUTION + " / " + WA_ATTRIBUTION },
  rei: { label: "REI-NSB 2024", attribution: LP_ATTRIBUTION },
  wa: { label: "World Atlas 2015", attribution: WA_ATTRIBUTION },
};

const TRANSPARENT = [0, 0, 0, 0];
let protocolAdded = false;
function setupProtocols() {
  if (protocolAdded) return;
  if (!window.MaplibreCOGProtocol) throw new Error("COG ライブラリを読み込めませんでした");
  maplibregl.addProtocol("cog", MaplibreCOGProtocol.cogProtocol);
  MaplibreCOGProtocol.setColorFunction(COG_URL, (pixel, color) => {
    const v = pixel[0];
    if (!(v > 0) || v > 22) return color.set(TRANSPARENT);
    const [r, g, b] = nsbRgb(v);
    color.set([r, g, b, 255]);
  });
  // 22.00（人工光がほぼ無い）は塗らない。海の上がすべて黒くなるのを避けるため
  const waColor = (conv) => (pixel, color) => {
    const u = pixel[0];
    if (!(u > 0) || u >= 2200) return color.set(TRANSPARENT);
    const [r, g, b] = nsbRgb(conv(u / 100));
    color.set([r, g, b, 255]);
  };
  MaplibreCOGProtocol.setColorFunction(WA_URL, waColor((v) => v)); // WA2015 のみ: そのままの値
  MaplibreCOGProtocol.setColorFunction(WA_MIX_URL, waColor(waToRei)); // 補完: REI-NSB 相当に換算
  // 補完表示: 同じタイルの WA2015 の上に REI-NSB を重ねて 1 枚にする（REI の空白だけ WA2015 が見える）
  maplibregl.addProtocol("lpmix", async (params) => {
    const m = params.url.match(/(\d+)\/(\d+)\/(\d+)$/);
    if (!m) throw new Error("bad lpmix url " + params.url);
    const zxy = `${m[1]}/${m[2]}/${m[3]}`;
    const tiles = await Promise.allSettled(
      [WA_MIX_URL, COG_URL].map((u) => MaplibreCOGProtocol.cogProtocol({ type: "image", url: `cog://${u}/${zxy}` })),
    );
    const ok = tiles.filter((t) => t.status === "fulfilled");
    if (!ok.length) throw tiles[0].reason;
    const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement("canvas"), { width: 256, height: 256 });
    const ctx = c.getContext("2d");
    for (const t of ok) ctx.drawImage(t.value.data, 0, 0); // WA2015 → REI-NSB の順に重ねる
    return { data: await createImageBitmap(c) };
  });
  protocolAdded = true;
}

function lpSourceDef(kind) {
  if (kind === "rei") return { type: "raster", url: "cog://" + COG_URL, tileSize: 256 };
  if (kind === "wa") return { type: "raster", url: "cog://" + WA_URL, tileSize: 256 };
  // 補完: 全世界のタイル。拡大の上限は REI-NSB に合わせる（それ以上は引き伸ばし）
  return { type: "raster", tiles: ["lpmix://{z}/{x}/{y}"], tileSize: 256, minzoom: 0, maxzoom: 8 };
}

export function addLightPollution(map, { opacity = 0.55, visible = true, source = "mix", beforeId } = {}) {
  setupProtocols();
  if (!LP_SOURCES[source]) source = "mix";
  map.addSource("lp", { ...lpSourceDef(source), attribution: LP_SOURCES[source].attribution });
  map.addLayer(
    {
      id: "lp",
      type: "raster",
      source: "lp",
      paint: { "raster-opacity": opacity, "raster-resampling": "nearest" },
      layout: { visibility: visible ? "visible" : "none" },
    },
    beforeId,
  );
}

// 表示するデータを切り替える（レイヤーの位置・濃さ・表示/非表示はそのまま）
export function setLightPollutionSource(map, source) {
  if (!map.getLayer("lp")) return;
  const layers = map.getStyle().layers;
  const idx = layers.findIndex((l) => l.id === "lp");
  const beforeId = layers[idx + 1]?.id;
  const opacity = map.getPaintProperty("lp", "raster-opacity");
  const visible = map.getLayoutProperty("lp", "visibility") !== "none";
  map.removeLayer("lp");
  map.removeSource("lp");
  addLightPollution(map, { opacity, visible, source, beforeId });
}

// ---- 地点の NSB 値を読む ----
let imgPromise = null;
function image() {
  imgPromise ??= GeoTIFF.fromUrl(COG_URL)
    .then((t) => t.getImage())
    .catch((e) => {
      imgPromise = null; // 次に読むときに取り直す
      throw e;
    });
  return imgPromise;
}
const R = 6378137;
export async function sampleNSB(lat, lng) {
  const img = await image();
  const [minX, , , maxY] = img.getBoundingBox();
  const [rx, ry] = img.getResolution();
  const x = (R * lng * Math.PI) / 180;
  const y = R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const px = Math.floor((x - minX) / rx);
  const py = Math.floor((maxY - y) / Math.abs(ry));
  if (px < 0 || py < 0 || px >= img.getWidth() || py >= img.getHeight()) return null;
  const r = await img.readRasters({ window: [px, py, px + 1, py + 1] });
  const v = r[0][0];
  return v > 0 && v <= 23 ? Math.round(v * 100) / 100 : null;
}

// ---- 地点の WA2015 の値を読む ----
let waPromise = null;
function waImage() {
  waPromise ??= GeoTIFF.fromUrl(WA_URL)
    .then((t) => t.getImage())
    .catch((e) => {
      waPromise = null; // 次に読むときに取り直す
      throw e;
    });
  return waPromise;
}
export async function sampleWA(lat, lng) {
  const img = await waImage();
  const [minX, minY, maxX, maxY] = img.getBoundingBox();
  const [rx, ry] = img.getResolution();
  const x = (R * lng * Math.PI) / 180;
  const y = R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  if (!(x >= minX && x < maxX && y > minY && y <= maxY)) return null;
  const px = Math.floor((x - minX) / rx);
  const py = Math.floor((maxY - y) / Math.abs(ry));
  if (px < 0 || py < 0 || px >= img.getWidth() || py >= img.getHeight()) return null;
  const r = await img.readRasters({ window: [px, py, px + 1, py + 1] });
  const u = r[0][0];
  return u > 0 ? u / 100 : null;
}

// 両方を読む。{ rei, wa } （データの無い方は null）
// REI-NSB の読み取りの失敗（通信など）は例外にする。WA2015 の失敗は wa: null とし、
// err: true を付けてキャッシュしない（REI-NSB の値は出す）
export async function sampleLP(lat, lng) {
  let err = false;
  const [rei, wa] = await Promise.all([
    sampleNSB(lat, lng),
    sampleWA(lat, lng).catch((e) => {
      console.warn("WA2015 読み取り失敗", e);
      err = true;
      return null;
    }),
  ]);
  return err ? { rei, wa, err } : { rei, wa };
}

// 地点の空の暗さとして使う値。REI-NSB を優先し、空白のところは WA2015 を REI-NSB 相当に換算して補完
// lp が undefined（読み取り中）なら undefined、どちらも無ければ null
export function lpBest(lp) {
  if (lp === undefined) return undefined;
  if (lp == null) return null;
  if (lp.rei != null) return { v: lp.rei, src: "rei" };
  if (lp.wa != null) return { v: waToRei(lp.wa), src: "wa" };
  return null;
}

// 複数地点をまとめて（ブラウザに結果をキャッシュ）
const CACHE_KEY = "hsc:nsb-cache-2024-wa2015";
function loadCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
  } catch {
    return {};
  }
}
function saveCache(c) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    /* 保存できなくても動作には影響なし */
  }
}
export const nsbKey = (lat, lng) => `${lat.toFixed(4)},${lng.toFixed(4)}`;

export async function sampleMany(points, onEach) {
  const cache = loadCache();
  const todo = [];
  for (const p of points) {
    const k = nsbKey(p.lat, p.lng);
    if (k in cache) onEach(p, cache[k]);
    else todo.push(p);
  }
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const p = todo[i++];
      let v = null;
      try {
        v = await sampleLP(p.lat, p.lng).catch(async () => {
          await new Promise((r) => setTimeout(r, 600)); // 一時的な読み込み失敗は1回だけ再試行
          return sampleLP(p.lat, p.lng);
        });
      } catch (e) {
        console.warn("光害データ読み取り失敗", p.name, e);
        onEach(p, null);
        continue;
      }
      if (!v.err) cache[nsbKey(p.lat, p.lng)] = v;
      onEach(p, v);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (todo.length) saveCache(cache);
}
