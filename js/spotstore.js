// 登録したスポットの保存先（この端末のブラウザの localStorage）
// スポット: { id, name, lat, lng, addr, note, cid?, added }
const KEY = "hsc:spots";
const FORMAT = "hoshizora-spots";

const clean = (s) => {
  const name = String(s.name ?? "").trim().slice(0, 80);
  const lat = +s.lat, lng = +s.lng;
  if (!name) throw new Error("名前を入れてください");
  if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new Error("座標が正しくありません");
  const out = {
    name,
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    addr: String(s.addr ?? "").trim().slice(0, 120),
    note: String(s.note ?? "").trim().slice(0, 500),
  };
  if (s.cid && /^\d+$/.test(String(s.cid))) out.cid = String(s.cid);
  return out;
};

let seq = 0;
const newId = () => "s" + Date.now().toString(36) + (seq++).toString(36);

export function listSpots() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function saveAll(spots) {
  try {
    localStorage.setItem(KEY, JSON.stringify(spots));
  } catch (e) {
    throw new Error("保存できませんでした（プライベートブラウズでは保存できません）");
  }
  return spots;
}

export function addSpot(s) {
  const spot = { id: newId(), ...clean(s), added: Math.floor(Date.now() / 1000) };
  saveAll([...listSpots(), spot]);
  return spot;
}

export function updateSpot(id, s) {
  const all = listSpots();
  const hit = all.find((x) => x.id === id);
  if (!hit) throw new Error("そのスポットが見つかりません");
  Object.assign(hit, clean({ cid: hit.cid, ...s }));
  saveAll(all);
  return hit;
}

export function deleteSpot(id) {
  const all = listSpots();
  const rest = all.filter((x) => x.id !== id);
  if (rest.length === all.length) throw new Error("そのスポットが見つかりません");
  saveAll(rest);
}

export function replaceAll(spots) {
  return saveAll(spots);
}

// ---- まとめて追加（取り込み） ----
// 既に登録済みの場所（30 m 以内）や、取り込む中での重複は飛ばす
const distM = (a, b) => {
  const R = 6371e3, r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
export const SAME_PLACE_M = 30;
export const samePlace = (a, b) => distM(a, b) < SAME_PLACE_M;

export function patchSpotAddrs(entries) {
  const map = entries instanceof Map ? entries : new Map(entries);
  if (!map.size) return 0;
  const all = listSpots();
  let n = 0;
  for (const x of all) {
    if (x.addr) continue;
    const addr = String(map.get(x.id) ?? "").trim().slice(0, 120);
    if (!addr) continue;
    x.addr = addr;
    n++;
  }
  if (n) saveAll(all);
  return n;
}

export function mergeSpots(items) {
  const before = listSpots();
  const all = before.map((x) => ({ ...x }));
  const added = [], updated = [], dup = [], bad = [];
  let dirty = false;
  for (const it of items) {
    let c;
    try {
      c = clean(it);
    } catch {
      bad.push(it);
      continue;
    }
    const hit = all.find((x) => distM(x, c) < SAME_PLACE_M);
    if (hit) {
      if (!hit.addr && c.addr) {
        hit.addr = c.addr;
        updated.push(hit);
        dirty = true;
      }
      if (!hit.cid && c.cid) {
        hit.cid = c.cid;
        dirty = true;
      }
      dup.push(c);
      continue;
    }
    const spot = { id: newId(), ...c, added: Math.floor(Date.now() / 1000) };
    all.push(spot);
    added.push(spot);
    dirty = true;
  }
  if (dirty) saveAll(all);
  return { added, updated, dup, bad, before };
}

// ---- 書き出し ----
export function exportData(spots = listSpots()) {
  return {
    format: FORMAT,
    version: 1,
    exported: new Date().toISOString(),
    count: spots.length,
    spots: spots.map(({ name, lat, lng, addr, note, cid }) => ({ name, lat, lng, addr, note, ...(cid ? { cid } : {}) })),
  };
}
export const isExportData = (j) => j && j.format === FORMAT && Array.isArray(j.spots);
