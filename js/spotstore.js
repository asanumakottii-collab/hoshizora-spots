// 登録したスポットの保存先（この端末のブラウザの localStorage）
// スポット: { id, name, lat, lng, addr, note, cid?, added, lists?, gpos?, edited? }
//   lists  … Googleマップのリストから取り込んだときの、そのリストの共有リンク（自動更新で使う）
//   gpos   … 取り込んだときのリスト上の位置 [緯度, 経度]（あとで座標を直しても、リストの場所と結び付けられるように）
//   edited … 名前・場所・メモを自分で変えた（リストから消えても、自動では消さない）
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
  const c = clean({ cid: hit.cid, ...s });
  // 住所は自動で補うことがあるので、名前・場所・メモが変わったときだけ「手を加えた」とする
  if (hit.lists && (c.name !== hit.name || c.lat !== hit.lat || c.lng !== hit.lng || c.note !== (hit.note || ""))) hit.edited = true;
  Object.assign(hit, c);
  saveAll(all);
  return hit;
}

export function deleteSpot(id) {
  const all = listSpots();
  const hit = all.find((x) => x.id === id);
  if (!hit) throw new Error("そのスポットが見つかりません");
  saveAll(all.filter((x) => x !== hit));
  // リストから取り込んだ場所を自分で消したときは、次の自動更新で戻ってこないよう覚えておく
  if (hit.lists?.length) dismissInLists(hit.lists, [hit]);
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

// ---- Googleマップのリストの取り込みと自動更新 ----
// 取り込んだリスト: { url, title, count, at（最後に読めた時刻）, checked（最後に確かめた時刻）, err?, tagged?, gone? }
//   gone   … このリストから取り込んだあと自分で消した場所 [{ lat, lng, cid? }]（自動更新で戻さない）
//   tagged … 自動更新ができる前に取り込んだ場所への印付けを済ませた
const LISTS_KEY = "hsc:gmapsLists";
const MAX_LISTS = 10;
const MAX_GONE = 300;
const LIST_LIMIT = 500; // Googleから一度に読めるのは 500 か所まで（それ以上は削除の判断をしない）

export function savedLists() {
  try {
    const v = JSON.parse(localStorage.getItem(LISTS_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.url === "string") : [];
  } catch {
    return [];
  }
}
export function saveLists(v) {
  try {
    localStorage.setItem(LISTS_KEY, JSON.stringify(v.slice(0, MAX_LISTS)));
  } catch {
    /* ignore */
  }
}
function updateList(url, patch) {
  const ls = savedLists();
  const x = ls.find((l) => l.url === url);
  if (!x) return;
  Object.assign(x, typeof patch === "function" ? patch(x) : patch);
  saveLists(ls);
}
// リストの自動更新をやめる（スポットは残し、そのリストとの結び付きだけ外す）
export function forgetList(url) {
  saveLists(savedLists().filter((x) => x.url !== url));
  const all = listSpots();
  let n = 0;
  for (const x of all) {
    if (!x.lists?.includes(url)) continue;
    x.lists = x.lists.filter((k) => k !== url);
    if (!x.lists.length) unlink(x);
    n++;
  }
  if (n) saveAll(all);
}
// リストを削除する：このリストだけから取り込んだスポットを消し、自動更新もやめる
// ほかのリストにも入っている場所は残す（このリストとの結び付きだけ外す）。取り込む前から登録していた場所は対象外
export function listSpotCounts(url) {
  const mine = listSpots().filter((x) => x.lists?.includes(url));
  const only = mine.filter((x) => x.lists.length === 1);
  return { only: only.length, edited: only.filter((x) => x.edited).length, shared: mine.length - only.length };
}
export function removeList(url) {
  const before = listSpots();
  const beforeLists = savedLists();
  const removed = [], rest = [];
  for (const x0 of before) {
    if (!x0.lists?.includes(url)) {
      rest.push(x0);
      continue;
    }
    const x = { ...x0, lists: x0.lists.filter((k) => k !== url) };
    if (x.lists.length) rest.push(x);
    else removed.push(x);
  }
  saveAll(rest);
  saveLists(beforeLists.filter((l) => l.url !== url));
  return { removed, before, beforeLists };
}

const unlink = (x) => {
  delete x.lists;
  delete x.gpos;
  delete x.edited;
};
const placeOf = (x) => ({ lat: x.gpos?.[0] ?? x.lat, lng: x.gpos?.[1] ?? x.lng, cid: x.cid });
function dismissInLists(urls, spots) {
  const ls = savedLists();
  for (const l of ls) {
    if (!urls.includes(l.url)) continue;
    l.gone = [...(l.gone || []), ...spots.map(placeOf)].slice(-MAX_GONE);
  }
  saveLists(ls);
}
// リスト上の1か所（it）と、登録したスポット（x）が同じ場所か
const sameItem = (it, x) => (it.cid && x.cid ? it.cid === x.cid : samePlace(it, placeOf(x)));

// Googleマップのリスト（url）の最新の中身（items）に合わせる。
//   増えた場所 … 追加（登録済みと 30 m 以内なら追加しない。自分で消した場所も戻さない）
//   消えた場所 … このリストから取り込み、手を加えていない場所だけ削除（手を加えた場所は自分のスポットとして残す）
export function syncList(url, title, items) {
  const before = listSpots();
  const all = before.map((x) => ({ ...x, ...(x.lists ? { lists: [...x.lists] } : {}) }));
  const meta = savedLists().find((l) => l.url === url);
  const gone = meta?.gone || [];
  const added = [], updated = [], removed = [], kept = [], dup = [], bad = [], skipped = [];
  const fresh = [];
  let dirty = false;
  for (const it of items) {
    let c;
    try {
      c = clean(it);
    } catch {
      bad.push(it);
      continue;
    }
    fresh.push(c);
    if (gone.some((g) => sameItem(c, g))) {
      skipped.push(c);
      continue;
    }
    const hit = all.find((x) => sameItem(c, x)) || all.find((x) => distM(x, c) < SAME_PLACE_M);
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
      // 自動更新ができる前にこのリストから取り込んだ場所（名前・座標・メモがリストと同じもの）に印を付ける
      // （初めて取り込むリストでは付けない。前から登録していた場所を、このリストのものとして扱わないように）
      const migrate = meta && !meta.tagged && !hit.lists && hit.name === c.name && hit.lat === c.lat && hit.lng === c.lng && (hit.note || "") === c.note;
      if ((hit.lists || migrate) && !hit.lists?.includes(url)) {
        hit.lists = [...(hit.lists || []), url];
        hit.gpos ??= [c.lat, c.lng];
        dirty = true;
      }
      dup.push(c);
      continue;
    }
    const spot = { id: newId(), ...c, added: Math.floor(Date.now() / 1000), lists: [url], gpos: [c.lat, c.lng] };
    all.push(spot);
    added.push(spot);
    dirty = true;
  }
  // 読めた場所が 0 件、または上限いっぱい（途中で切れている）のときは、消えたかどうか判断しない
  const canRemove = fresh.length > 0 && items.length < LIST_LIMIT;
  const rest = [];
  for (const x of all) {
    if (canRemove && x.lists?.includes(url) && !fresh.some((c) => sameItem(c, x))) {
      x.lists = x.lists.filter((k) => k !== url);
      dirty = true;
      if (x.lists.length) {
        rest.push(x); // ほかのリストにはまだある
      } else if (x.edited) {
        unlink(x); // 手を加えた場所は自分のスポットとして残す
        kept.push(x);
        rest.push(x);
      } else {
        removed.push(x);
      }
      continue;
    }
    rest.push(x);
  }
  if (dirty) saveAll(rest);
  const now = Date.now();
  const entry = { url, title, count: items.length, at: now, checked: now, tagged: true };
  saveLists([{ ...meta, ...entry, err: undefined }, ...savedLists().filter((x) => x.url !== url)]);
  return { url, title, added, updated, removed, kept, dup, bad, skipped, before, changed: dirty };
}

// syncList の結果（1つ、または続けて行った複数）を取り消す
// 追加した場所は次の更新でも戻さない・消した場所は自分のスポットとして戻す（次の更新で消えないように）
export function undoSync(results) {
  const rs = [].concat(results);
  if (!rs.length) return;
  const removedIds = new Set(rs.flatMap((r) => r.removed.map((x) => x.id)));
  saveAll(rs[0].before.map((x) => (removedIds.has(x.id) ? (unlink(x), x) : x)));
  for (const r of rs) if (r.added.length) dismissInLists([r.url], r.added);
}

export function markListChecked(url, err) {
  updateList(url, { checked: Date.now(), err: err || undefined });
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
