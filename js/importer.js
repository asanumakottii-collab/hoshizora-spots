// 取り込むファイル・貼り付けた文字から、スポットの候補を読み取る
// 対応: このサイトの書き出しファイル(JSON) / GeoJSON / KML（Googleマイマップの書き出し）/
//       1行に1か所のテキスト・CSV（GoogleマップのURL・座標・「名前, 緯度, 経度」など）
import { parseLocation } from "./spotdialog.js";
import { isExportData } from "./spotstore.js";

const SHORT_LINK = /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps)\/[\w\-?=&%.]+/i;
// GoogleマップのURLは「@35.1,138.4」のようにカンマを含むので、空白・引用符までをURLとみなす
const URL_RE = /https?:\/\/[^\s"'<>]+/i;

// → { items: [{name, lat, lng, addr, note}], unresolved: [{line, url, name}], skipped: [行], kind }
export function parseImport(text, filename = "") {
  const t = (text || "").replace(/^﻿/, "").trim();
  if (!t) return { items: [], unresolved: [], skipped: [], kind: "空" };
  if (/^[[{]/.test(t)) {
    let j = null;
    try {
      j = JSON.parse(t);
    } catch {
      /* JSON でなければテキストとして読む */
    }
    if (j) return fromJson(j);
  }
  if (/\.kml$/i.test(filename) || /<kml[\s>]/i.test(t.slice(0, 2000))) return fromKml(t);
  return fromLines(t);
}

function fromJson(j) {
  if (isExportData(j)) return { items: j.spots.map(pickFields), unresolved: [], skipped: [], kind: "書き出しファイル" };
  if (Array.isArray(j)) return { ...splitValid(j.map(pickFields)), unresolved: [], kind: "JSON" };
  if (j.type === "FeatureCollection" || j.type === "Feature") {
    const feats = j.type === "Feature" ? [j] : j.features || [];
    const items = [];
    const skipped = [];
    for (const f of feats) {
      const p = f.properties || {};
      const c = f.geometry?.type === "Point" ? f.geometry.coordinates : null;
      const loc = p.location || p.Location || {};
      const name = p.name || p.title || p.Title || loc.name || loc["Business Name"] || "";
      const mapUrl = p.google_maps_url || p["Google Maps URL"] || p.url || "";
      // 座標が [0,0] のもの（Googleの書き出しで座標が無い場所）はURLから読めるか試す
      let lat = c?.[1], lng = c?.[0];
      if (!c || (lat === 0 && lng === 0)) {
        const fromUrl = parseLocation(mapUrl);
        if (fromUrl) ({ lat, lng } = fromUrl);
        else {
          skipped.push(name || JSON.stringify(p).slice(0, 60));
          continue;
        }
      }
      const cid = mapUrl.match(/[?&]cid=(\d+)/)?.[1];
      items.push({
        name: name || `${(+lat).toFixed(4)}, ${(+lng).toFixed(4)}`,
        lat,
        lng,
        addr: p.address || loc.address || loc.Address || "",
        note: p.description || p.note || p.Note || "",
        ...(cid ? { cid } : {}),
      });
    }
    return { items, unresolved: [], skipped, kind: "GeoJSON" };
  }
  if (Array.isArray(j.spots)) return { ...splitValid(j.spots.map(pickFields)), unresolved: [], kind: "JSON" };
  return { items: [], unresolved: [], skipped: ["読み取れる形式ではありません"], kind: "JSON" };
}

const pickFields = (s) => ({ name: s.name ?? s.title ?? "", lat: s.lat ?? s.latitude, lng: s.lng ?? s.lon ?? s.longitude, addr: s.addr ?? s.address ?? "", note: s.note ?? s.memo ?? "", cid: s.cid });
const splitValid = (arr) => {
  const items = [], skipped = [];
  for (const s of arr) (isFinite(+s.lat) && isFinite(+s.lng) && s.lat !== "" && s.lng !== "" ? items : skipped).push(s.name ? s : { ...s, name: s.name || `${(+s.lat).toFixed(4)}, ${(+s.lng).toFixed(4)}` });
  return { items, skipped: skipped.map((s) => s.name || "?") };
};

function fromKml(t) {
  const doc = new DOMParser().parseFromString(t, "application/xml");
  if (doc.querySelector("parsererror")) return { items: [], unresolved: [], skipped: ["KML を読み取れませんでした"], kind: "KML" };
  const items = [], skipped = [];
  for (const pm of doc.getElementsByTagName("Placemark")) {
    const name = pm.getElementsByTagName("name")[0]?.textContent.trim() || "";
    const pt = pm.getElementsByTagName("Point")[0];
    const coord = pt?.getElementsByTagName("coordinates")[0]?.textContent.trim();
    if (!coord) {
      skipped.push(name || "（名前なし・点ではない図形）");
      continue;
    }
    const [lng, lat] = coord.split(/[\s,]+/).map(Number);
    const desc = (pm.getElementsByTagName("description")[0]?.textContent || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const addr = pm.getElementsByTagName("address")[0]?.textContent.trim() || "";
    items.push({ name: name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`, lat, lng, addr, note: desc });
  }
  return { items, unresolved: [], skipped, kind: "KML" };
}

// 1行に1か所。行の中のURLか座標を探し、残りの文字を名前にする
function fromLines(t) {
  const items = [], unresolved = [], skipped = [];
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const short = line.match(SHORT_LINK);
    const url = line.match(URL_RE)?.[0];
    const rest = (s) =>
      line
        .replace(s, " ")
        .replace(/^["']|["']$/g, "")
        .split(/[,\t，、]/)
        .map((x) => x.trim().replace(/^["']|["']$/g, ""))
        .filter((x) => x && !/^-?\d+(\.\d+)?$/.test(x))
        .join(" ")
        .trim();
    if (short) {
      unresolved.push({ line, url: short[0], name: rest(short[0]) });
      continue;
    }
    if (url) {
      const p = parseLocation(url);
      if (p) items.push({ name: rest(url) || p.name || `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`, lat: p.lat, lng: p.lng });
      else skipped.push(line);
      continue;
    }
    // 「名前, 緯度, 経度」「緯度, 経度, 名前」「35°…N 139°…E 名前」など
    const DMS = /\d+\s*°\s*\d+\s*['′]\s*[\d.]+\s*["″]?\s*[NSEW]/gi;
    const PAIR = /(-?\d{1,2}\.\d+)\s*[,、，\t\s]+\s*(-?\d{1,3}\.\d+)/g;
    let p = null, matchedSpan = null;
    if (/°/.test(line)) p = parseLocation(line);
    else {
      // 名前に小数（例: 1.5合目）が含まれていても誤認しないよう、隣接する座標ペアを優先する
      const pairs = [...line.matchAll(PAIR)]
        .map((m) => ({ lat: +m[1], lng: +m[2], raw: m[0], dec: Math.min((m[1].split(".")[1] || "").length, (m[2].split(".")[1] || "").length) }))
        .filter((x) => Math.abs(x.lat) <= 90 && Math.abs(x.lng) <= 180);
      const best = pairs.filter((x) => x.dec >= 2).pop() || pairs.pop();
      if (best) {
        p = { lat: best.lat, lng: best.lng };
        matchedSpan = best.raw;
      }
    }
    if (!p) {
      skipped.push(line);
      continue;
    }
    const stripped = matchedSpan ? line.replace(matchedSpan, " ") : line.replace(DMS, " ");
    const name = stripped
      .split(/[,\t，、]/)
      .map((x) => x.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean)
      .join(" ")
      .trim();
    items.push({ name: name || `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`, lat: p.lat, lng: p.lng });
  }
  return { items, unresolved, skipped, kind: "テキスト" };
}

// KMZ（ZIP圧縮された KML）から中の最初の .kml ファイルを取り出してテキストで返す
export async function extractKmz(buf) {
  const bytes = new Uint8Array(buf);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End of Central Directory (0x06054b50) を末尾から探す
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("KMZ ファイルを読み取れませんでした（Googleマイマップで「KMZ ではなく KML にエクスポート」を選んで書き出してください）");
  const cdOffset = dv.getUint32(eocd + 16, true);
  const cdCount = dv.getUint16(eocd + 10, true);
  const dec = new TextDecoder("utf-8");
  let pos = cdOffset;
  for (let n = 0; n < cdCount && pos + 46 <= bytes.length; n++) {
    if (dv.getUint32(pos, true) !== 0x02014b50) break;
    const method = dv.getUint16(pos + 10, true);
    const compSize = dv.getUint32(pos + 20, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const locOffset = dv.getUint32(pos + 42, true);
    const fname = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    if (!/\.kml$/i.test(fname)) continue;
    const locNameLen = dv.getUint16(locOffset + 26, true);
    const locExtraLen = dv.getUint16(locOffset + 28, true);
    const dataStart = locOffset + 30 + locNameLen + locExtraLen;
    const slice = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 0) return dec.decode(slice);
    if (method === 8 && typeof DecompressionStream !== "undefined") {
      const stream = new Blob([slice]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).text();
    }
    throw new Error("このブラウザでは KMZ を展開できません。Googleマイマップで「KMZ ではなく KML にエクスポート」にチェックして書き出してください。");
  }
  throw new Error("KMZ の中に KML ファイルが見つかりませんでした");
}
