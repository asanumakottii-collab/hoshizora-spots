// スポットの追加・編集・削除ダイアログ（保存先はこの端末のブラウザ。spotstore.js）
import { sampleLP, lpBest, nsbLabel, nsbCss } from "./lightpollution.js";
import { searchPlaces, reversePref } from "./placesearch.js";
import { addSpot, updateSpot, deleteSpot } from "./spotstore.js";
import { hasApiBase, resolveMapUrl } from "./helper.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---- 入力から座標を読み取る ----
// 対応: 「35.123, 138.456」/ 35°16'57.7"N 140°17'50.5"E / GoogleマップのURL（!3d!4d, @lat,lng, q=…）
const SHORT_LINK = /^https?:\/\/(maps\.app\.goo\.gl\/|goo\.gl\/maps\/)/i;
const ok = (lat, lng, name = null) =>
  isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat: +lat.toFixed(6), lng: +lng.toFixed(6), name } : null;

export function parseLocation(raw) {
  const t = (raw || "").trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) {
    let name = null;
    const pm = t.match(/\/maps\/place\/([^/@?]+)/);
    if (pm) {
      try {
        name = decodeURIComponent(pm[1].replace(/\+/g, " "));
      } catch {
        name = null;
      }
      if (name && (/°/.test(name) || /^-?\d+(\.\d+)?,/.test(name))) name = null;
    }
    // 複数の !3d...!4d... がある URL（検索後に別ピンを開いたとき等）は末尾が現在選択中の場所
    const bang = [...t.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)].pop();
    if (bang) return ok(+bang[1], +bang[2], name);
    const tries = [
      /[?&](?:q|query|ll|destination|daddr|cbll|viewpoint|center)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i,
      /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
      // google.com/maps/search/35.1,138.4 や /maps/place/35.1,138.4 など、パスに座標があるもの
      /\/maps\/(?:search|place|dir)\/(?:[^/]*\/)?(-?\d{1,2}\.\d+)(?:,|%2C)\s*\+?(-?\d{1,3}\.\d+)/i,
    ];
    for (const re of tries) {
      const m = t.match(re);
      if (m) return ok(+m[1], +m[2], name);
    }
    return null;
  }
  const d = t.match(/(\d+)\s*°\s*(\d+)\s*['′]\s*([\d.]+)\s*["″]?\s*([NS])[\s,、]*(\d+)\s*°\s*(\d+)\s*['′]\s*([\d.]+)\s*["″]?\s*([EW])/i);
  if (d) {
    const lat = (+d[1] + d[2] / 60 + d[3] / 3600) * (/s/i.test(d[4]) ? -1 : 1);
    const lng = (+d[5] + d[6] / 60 + d[7] / 3600) * (/w/i.test(d[8]) ? -1 : 1);
    return ok(lat, lng);
  }
  const m = t.match(/(-?\d{1,2}(?:\.\d+)?)\s*[,、，\s]\s*(-?\d{1,3}(?:\.\d+)?)/);
  return m ? ok(+m[1], +m[2]) : null;
}

const dist = (a, b) => {
  const R = 6371e3, r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// ---- ダイアログ ----
let ctx = null;
let timer = null;
let seq = 0;

export function initSpotDialog() {
  const dlg = $("#spotDlg");
  const f = $("#spotForm");
  f.where.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(readWhere, 500);
  });
  f.where.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return; // 変換確定の Enter は無視
    e.preventDefault();
    clearTimeout(timer);
    timer = null;
    readWhere();
  });
  $("#dlgInfo").addEventListener("click", (e) => {
    const b = e.target.closest("[data-pick]");
    if (b) return pick(+b.dataset.pick);
    if (e.target.closest("[data-back]")) renderResults();
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    save();
  });
  $("#dlgCancel").addEventListener("click", () => dlg.close());
  $("#dlgDelete").addEventListener("click", remove);
}

/**
 * mode: "add" | "edit"
 * spot: 初期値（{lat,lng,name?,note?,id?}）
 * spots: 既存スポット（近くの重複チェック用）
 * onDone({action, id})
 */
export function openSpotDialog({ mode, spot = null, spots = [], center = null, onDone }) {
  const dlg = $("#spotDlg");
  const f = $("#spotForm");
  ctx = {
    mode,
    id: spot?.id || null,
    coords: spot ? { lat: spot.lat, lng: spot.lng } : null,
    addr: mode === "edit" ? spot?.addr || "" : "",
    picked: null,
    results: [],
    autoName: "",
    center,
    spots,
    onDone,
    busy: false,
  };
  $("#dlgTitle").textContent = mode === "edit" ? "スポットを編集" : "スポットを追加";
  f.where.value = spot ? `${(+spot.lat).toFixed(5)}, ${(+spot.lng).toFixed(5)}` : "";
  f.sname.value = mode === "edit" || (spot?.name && !spot.custom) ? spot?.name || "" : "";
  f.snote.value = mode === "edit" ? spot?.note || "" : "";
  $("#dlgDelete").hidden = mode !== "edit";
  $("#dlgError").textContent = "";
  showInfo();
  dlg.showModal();
  (ctx.coords ? f.sname : f.where).focus();
}

async function readWhere() {
  const f = $("#spotForm");
  const text = f.where.value.trim();
  const my = ++seq;
  $("#dlgError").textContent = "";
  if (!text) {
    ctx.coords = null;
    return showInfo();
  }
  let p = null;
  if (SHORT_LINK.test(text)) {
    if (!hasApiBase()) {
      ctx.coords = null;
      $("#dlgInfo").innerHTML = `<span class="err">短い共有リンク（maps.app.goo.gl）はブラウザから直接読み取れません</span><span class="muted">リンクを開いた先の長いURL（google.com/maps/…）か、Googleマップで場所を長押しして出る座標（35.12345, 138.12345）を貼るか、地名で検索して登録してください。</span>`;
      return;
    }
    $("#dlgInfo").innerHTML = `<span class="muted">共有リンクを展開中…</span>`;
    try {
      const full = await resolveMapUrl(text);
      if (my !== seq) return;
      p = parseLocation(full);
      if (!p) throw new Error("このリンクからは座標を読み取れませんでした（場所のリンクを貼ってください）");
    } catch (e) {
      if (my !== seq) return;
      ctx.coords = null;
      $("#dlgInfo").innerHTML = `<span class="err">${esc(e.message || "リンクを展開できませんでした")}</span><span class="muted">代わりに、地名で検索する・地図をタップして「スポットに追加」・Googleマップで場所を長押しして出る座標（35.12345, 138.12345）を貼る、のどれかで登録できます。</span>`;
      return;
    }
  } else {
    p = parseLocation(text);
  }
  if (my !== seq) return;
  if (p) {
    ctx.coords = { lat: p.lat, lng: p.lng };
    ctx.addr = "";
    ctx.picked = null;
    if (p.name && !f.sname.value.trim()) f.sname.value = p.name;
    return showInfo();
  }
  if (/^https?:\/\//i.test(text)) {
    ctx.coords = null;
    $("#dlgInfo").innerHTML = `<span class="err">このURLからは座標を読み取れませんでした（場所を開いたときのURLを貼ってください）</span>`;
    return;
  }
  // 座標でもURLでもなければ、地名・施設名として検索
  ctx.coords = null;
  ctx.picked = null;
  if (text.length < 2) return showInfo();
  $("#dlgInfo").innerHTML = `<span class="muted">「${esc(text)}」を検索中…</span>`;
  try {
    const res = await searchPlaces(text, ctx.center);
    if (my !== seq) return;
    ctx.results = res;
    renderResults();
  } catch (e) {
    if (my !== seq) return;
    $("#dlgInfo").innerHTML = `<span class="err">${esc(e.message)}</span>`;
  }
}

function renderResults() {
  const box = $("#dlgInfo");
  ctx.coords = null;
  ctx.picked = null;
  if (!ctx.results.length) {
    box.innerHTML = `<span class="muted">見つかりませんでした。別の呼び方や住所で試すか、GoogleマップのURL・共有リンクを貼り付けてください。</span>`;
    return;
  }
  box.innerHTML = `<ul class="place-results">${ctx.results
    .map(
      (r, i) =>
        `<li><button type="button" data-pick="${i}"><b>${esc(r.name)}</b><span>${esc([r.type, r.area].filter(Boolean).join(" · "))}</span></button></li>`,
    )
    .join("")}</ul><div class="muted small">検索: OpenStreetMap（Photon）・国土地理院</div>`;
}

function pick(i) {
  const r = ctx.results[i];
  if (!r) return;
  const f = $("#spotForm");
  ctx.coords = { lat: +r.lat.toFixed(6), lng: +r.lng.toFixed(6) };
  ctx.addr = r.addr || "";
  ctx.picked = r;
  const cur = f.sname.value.trim();
  if (!cur || cur === ctx.autoName) {
    f.sname.value = r.name;
    ctx.autoName = r.name;
  }
  showInfo();
  f.sname.focus();
}

function showInfo() {
  const box = $("#dlgInfo");
  const c = ctx?.coords;
  if (!c) {
    box.innerHTML = `<span class="muted">地名・施設名で検索するか、座標・GoogleマップのURL・共有リンクを貼り付けてください。地図をクリックして「スポットに追加」からも追加できます。</span>`;
    return;
  }
  const near = ctx.spots
    .filter((s) => s.id == null || s.id !== ctx.id)
    .map((s) => ({ s, d: dist(c, s) }))
    .filter((x) => x.d < 300)
    .sort((a, b) => a.d - b.d)[0];
  const picked = ctx.picked
    ? `<div class="picked">選択中：<b>${esc(ctx.picked.name)}</b>${ctx.addr && ctx.addr !== ctx.picked.name ? `（${esc(ctx.addr)}）` : ""} <button type="button" class="link-btn" data-back>検索結果に戻る</button></div>`
    : "";
  box.innerHTML = `${picked}<div>📍 ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)} <span data-nsb class="muted">空の暗さを読み取り中…</span></div>${
    near ? `<div class="warn">近くに「${esc(near.s.name)}」があります（約${Math.round(near.d)} m）</div>` : ""
  }`;
  const my = seq;
  ctx.addrPromise = null;
  if (!ctx.addr) {
    ctx.addrPromise = reversePref(c.lat, c.lng).then((a) => {
      if (my === seq && a && !ctx.addr) ctx.addr = a;
    });
  }
  sampleLP(c.lat, c.lng)
    .then((lp) => {
      if (my !== seq || !box.querySelector("[data-nsb]")) return;
      const b = lpBest(lp);
      box.querySelector("[data-nsb]").innerHTML =
        b == null
          ? "・光害データなし"
          : `・空の暗さ <b style="color:${nsbCss(b.v)};text-shadow:0 0 1px #000">${b.v.toFixed(2)}</b>（${nsbLabel(b.v)}${b.src === "wa" ? "・WA2015 で補完" : ""}）`;
    })
    .catch(() => {});
}

async function save() {
  if (ctx.busy) return;
  const f = $("#spotForm");
  if (timer) {
    clearTimeout(timer);
    timer = null;
    await readWhere();
  }
  const err = $("#dlgError");
  if (!ctx.coords) return (err.textContent = ctx.results.length && f.where.value.trim() ? "検索結果から場所を選んでください" : "場所を検索するか、座標を入れてください");
  const name = f.sname.value.trim();
  if (!name) return (err.textContent = "名前を入れてください");
  ctx.busy = true;
  try {
    if (!ctx.addr && ctx.addrPromise) {
      await Promise.race([ctx.addrPromise, new Promise((r) => setTimeout(r, 800))]);
    }
    const action = ctx.mode === "edit" ? "update" : "add";
    const data = { name, note: f.snote.value.trim(), addr: ctx.addr || "", ...ctx.coords };
    const saved = action === "add" ? addSpot(data) : updateSpot(ctx.id, data);
    $("#spotDlg").close();
    ctx.onDone?.({ action, id: saved.id });
  } catch (e) {
    err.textContent = e.message;
  } finally {
    ctx.busy = false;
  }
}

async function remove() {
  if (ctx.busy || !ctx.id) return;
  const name = $("#spotForm").sname.value.trim() || "このスポット";
  if (!confirm(`「${name}」を削除しますか？\nこの操作は元に戻せません。`)) return;
  ctx.busy = true;
  try {
    deleteSpot(ctx.id);
    $("#spotDlg").close();
    ctx.onDone?.({ action: "delete", id: ctx.id });
  } catch (e) {
    $("#dlgError").textContent = e.message;
  } finally {
    ctx.busy = false;
  }
}
