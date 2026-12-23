import * as L from "./links.js";
import { MODELS, CLOUD_LEVELS, cloudLevel, fetchDetail, fetchOverview, overviewCloud, meanBetween, weightedCloud } from "./forecast.js";
import { initSpotDialog, openSpotDialog } from "./spotdialog.js";
import { initImportDialog, openImportDialog, peekClubList, importClubQuick, refreshListsView } from "./importdialog.js";
import { listSpots, samePlace, patchSpotAddrs, undoSync } from "./spotstore.js";
import { startListSync, describeSync } from "./gmapssync.js";
import { prefOf, reversePref } from "./placesearch.js";
import { addLightPollution, setLightPollutionSource, LP_SOURCES, sampleMany, sampleLP, lpBest, waToRei, nsbCss, nsbRgb, nsbLabel, NSB_STOPS } from "./lightpollution.js";
import { nightList, nightInfo, darkWindow, hm, mdw, jstParts, sunAlt, moonAlt, skyState, SKY_LABEL, moonSvg, moonPhaseName, moonEvents } from "./astro.js";
import { roadRisk, roadTooltip } from "./road.js";
import { fetchJmaSnow, jmaSnowCached, JMA_ENABLED } from "./jmasnow.js";
import { fetchDrive, driveCached, fmtDuration } from "./drive.js";
import { initPaneResize } from "./panesize.js";
import { openHelp } from "./help.js";
import { initLight } from "./light.js";

// ---------- 小物 ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const HOUR = 3600e3;
const isMobile = () => matchMedia("(max-width: 899px)").matches;

const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem("hsc:" + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem("hsc:" + k, JSON.stringify(v));
    } catch {
      /* プライベートモード等では保存しない */
    }
  },
};

const settings = {
  lpVisible: store.get("lpVisible", true),
  lpOpacity: store.get("lpOpacity", 0.3),
  lpSource: store.get("lpSource", "mix"),
  basemap: store.get("basemap", "pale"),
  showLayers: store.get("showLayers", false),
  showList: store.get("showList", true),
  showDetail: store.get("showDetail", true),
  showMapPanel: store.get("showMapPanel", true),
  paneKeys: store.get("paneKeys", true), // [ ] キーで一覧・詳細を開閉する（説明の画面で切れる）
};
let paneSize = null; // 一覧・詳細の幅（panesize.js）
const setSetting = (k, v) => {
  settings[k] = v;
  store.set(k, v);
};

const state = {
  spots: [],
  saved: [],
  clubMeta: null,
  nights: nightList(7),
  night: 0,
  sel: null,
  tab: "summary",
  ov: null,
  ovError: null,
  here: store.get("here", null),
  q: "",
  nsbDone: 0,
};

let map, hoverPopup, pointPopup, customMarker;
let mapMoved = false; // 地図を（ユーザー操作やスポット選択で）動かしたか
// iPhoneアプリで meteoblue の通常ページを重ねて出す仕組み（「meteoblue」タブ。詳しくは mbNativeState の上）
const mbNative = window.webkit?.messageHandlers?.starspotsMB || null;
// 全画面表示できるタブ（setFullscreen）
const FS_TABS = { summary: "予報まとめ", scene: "現地の様子", scw: "SCW", windy: "Windy", seeing: "meteoblue" };
let mbNativeLast = "", mbNativeRaf = 0;

// ---------- 起動（呼び出しはファイルの最後。下の const を先に用意するため） ----------
async function init() {
  if (!window.maplibregl || !window.SunCalc || !window.GeoTIFF) {
    throw new Error("地図・計算ライブラリを読み込めませんでした。ページを再読み込みしてください。");
  }
  if (mbNative) {
    $("#mbFrame").hidden = true;
    $("#mbNote").hidden = false;
  }
  bindUI();
  await loadSpots();
  if (!state.spots.length) {
    peekClubList().then((c) => {
      state.clubMeta = c;
      if (!state.spots.length) renderList();
    });
  }
  renderNights();
  renderList();
  if (!state.spots.length && isMobile()) setView("list"); // 初めて開いたスマホでは登録の案内を先に見せる
  const mapReady = initMap(); // 地図の読み込みを待たずに一覧・詳細を出す
  restoreFromHash();
  loadNSB();
  loadOverview();
  backfillAddresses();
  locate({ quiet: true }); // おすすめ順に近さを入れるため、起動のたびに現在地を取り直す
  startListSync({ onSynced: onListsSynced });
  await mapReady;
  updateMapData();
  setInterval(() => {
    // 日付が変わったら夜の一覧を更新
    const n = nightList(7);
    if (n[0].getTime() !== state.nights[0].getTime()) {
      state.nights = n;
      renderNights();
      onNightChange();
    }
  }, 10 * 60e3);
}

// 登録したスポット（この端末のブラウザに保存。spotstore.js）
function loadSpots() {
  state.saved = listSpots();
  setSpots();
}

const skey = (s) => `${(+s.lat).toFixed(5)},${(+s.lng).toFixed(5)}`;
const mapCenter = () => (map ? { lat: map.getCenter().lat, lng: map.getCenter().lng } : null);
// state.spots を作り直す（読み取り済みの光害値・雲量は引き継ぐ）
function setSpots() {
  const prev = new Map(state.spots.map((s) => [skey(s), s]));
  const all = state.saved.map((s) => ({ ...s, src: "local", addr: s.addr || "", pref: prefOf(s.addr), note: s.note || "" }));
  state.spots = all.map((s, i) => {
    const p = prev.get(skey(s));
    return { ...s, i, lp: p ? p.lp : undefined, cloud: p ? p.cloud : null };
  });
  // 選択中のスポットを作り直した一覧の中のものに付け替える（消えていれば null）
  if (state.sel && !state.sel.custom) {
    const cur = state.sel;
    state.sel = state.spots.find((s) => s.id === cur.id) || null;
  }
  updateDistances();
}

// 住所（地域名）が空のスポットをバックグラウンドで補完し、地域名での絞り込み・表示に反映する
// 1) 同梱の天文部共有リストと 30m 以内で一致すればその住所を即座に補完（オフラインでも動作）
// 2) 残りの国内スポットは国土地理院の逆ジオコーダで都道府県・町字名を補完
const addrTried = new Set();
async function backfillAddresses() {
  const missing = state.saved.filter((s) => !s.addr && !addrTried.has(s.id));
  if (!missing.length) return;
  missing.forEach((s) => addrTried.add(s.id));
  const apply = (patches) => {
    if (!patchSpotAddrs(patches)) return;
    loadSpots();
    renderList();
    if (state.sel && !state.sel.custom) renderDetailHeader();
  };
  const rest = [];
  const club = await peekClubList();
  if (club?.spots?.length) {
    const patches = new Map();
    for (const s of missing) {
      const m = club.spots.find((c) => c.addr && samePlace(s, c));
      if (m) patches.set(s.id, m.addr);
      else rest.push(s);
    }
    apply(patches);
  } else {
    rest.push(...missing);
  }
  const jp = rest.filter((s) => s.lat > 20 && s.lat < 46 && s.lng > 122 && s.lng < 154);
  if (!jp.length) return;
  const patches = new Map();
  let idx = 0;
  const worker = async () => {
    while (idx < jp.length) {
      const s = jp[idx++];
      const addr = await reversePref(s.lat, s.lng);
      if (addr) patches.set(s.id, addr);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, jp.length) }, worker));
  apply(patches);
}

// 一覧が変わったあと（追加・編集・削除・取り込み）
function refreshSpots() {
  const hadSel = state.sel && !state.sel.custom;
  loadSpots();
  computeNightClouds();
  updateMapData();
  renderList();
  loadNSB();
  loadOverview();
  backfillAddresses();
  if (hadSel && !state.sel) clearDetail();
  else if (state.sel && !state.sel.custom) renderDetailHeader();
}
function clearDetail() {
  setFullscreen(false);
  state.sel = null;
  markSelectedOnMap();
  $$("#spotList .spot.selected").forEach((el) => el.classList.remove("selected"));
  $("#detail").hidden = true;
  $("#detailEmpty").hidden = false;
  updateDetailToggleLabel();
  writeHash();
}

function onLocalSaved({ action, id }) {
  refreshSpots();
  if (action === "delete") {
    toast("削除しました");
    return;
  }
  const s = state.spots.find((x) => x.id === id);
  if (s) select(s, { fly: true });
  toast(action === "add" ? `「${s?.name}」を追加しました` : "保存しました");
}

function openAdd(spot = null) {
  openSpotDialog({ mode: "add", spot, spots: state.spots, center: mapCenter(), onDone: onLocalSaved });
}

// 取り込んだ Googleマップのリストが自動更新で変わったとき（gmapssync.js）
function onListsSynced(rs) {
  refreshSpots();
  refreshListsView();
  toast(describeSync(rs), {
    label: "取り消す",
    run: () => {
      undoSync(rs);
      refreshSpots();
      refreshListsView();
      toast("自動更新を取り消しました（取り消した場所は、次の自動更新でも戻しません）");
    },
  });
}

// ---------- UI イベント ----------
function bindUI() {
  if (isMobile()) $("#legendBox").open = false;
  initSpotDialog();
  initImportDialog({ onChanged: refreshSpots });
  paneSize = initPaneResize({
    layout: $("#layout"),
    get: (k) => store.get(k, null),
    set: (k, v) => store.set(k, v),
    onChange: () => map?.resize(),
  });
  applyPanes();
  applyMapPanel();
  watchMapWidth();
  $("#mapPanelClose").addEventListener("click", () => toggleMapPanel(false));
  $("#mapPanelOpen").addEventListener("click", () => toggleMapPanel(true));
  $("#toggleList").addEventListener("click", () => togglePane("list"));
  $("#toggleDetail").addEventListener("click", () => togglePane("detail"));
  $("#dFull").addEventListener("click", () => setFullscreen(true));
  $("#fsClose").addEventListener("click", () => setFullscreen(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.documentElement.classList.contains("fs-on") && !document.querySelector("dialog[open]")) {
      setFullscreen(false);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || isMobile()) return;
    if (e.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
    if (!settings.paneKeys) return;
    if (e.key === "[") togglePane("list");
    else if (e.key === "]") togglePane("detail");
  });
  $("#helpBtn").addEventListener("click", () => {
    openHelp();
    const k = $("#hPaneKeys");
    if (k) k.checked = settings.paneKeys;
  });
  // 説明の画面の「[ ] キーで一覧・詳細を開閉する」
  document.addEventListener("change", (e) => {
    if (e.target.id !== "hPaneKeys") return;
    setSetting("paneKeys", e.target.checked);
    applyPanes(); // 開閉ボタンの説明（title）からキーの案内を外す・戻す
  });
  $("#addSpotBtn").addEventListener("click", () => openAdd());
  $("#ioBtn").addEventListener("click", () => openImportDialog());
  // 一覧が空のときの案内のボタン
  $("#spotList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-empty]");
    if (b?.dataset.empty === "club") {
      importClubQuick().then((r) => {
        if (!r) return toast("天文部共有リストを読み込めませんでした");
        fitMapToSpots();
        toast(`天文部共有リストから ${r.added.length} か所を取り込みました`);
      });
      return;
    }
    if (b?.dataset.empty === "add") openAdd();
    if (b?.dataset.empty === "io") openImportDialog();
  });
  const sl = $("#spotList");
  sl.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "mouse") listHold.pointer = true;
  });
  sl.addEventListener("pointerleave", () => {
    listHold.pointer = false;
    flushList();
  });
  const holdForTouch = () => {
    listHold.touchUntil = Date.now() + 1500;
    clearTimeout(holdForTouch.t);
    holdForTouch.t = setTimeout(flushList, 1600);
  };
  sl.addEventListener("touchstart", holdForTouch, { passive: true });
  sl.addEventListener("scroll", () => {
    if (Date.now() < listHold.touchUntil) holdForTouch();
  }, { passive: true });
  sl.addEventListener("focusout", () => setTimeout(flushList));
  $("#spotList").addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const li = e.target.closest("[data-i]");
    if (!li) return;
    e.preventDefault();
    select(state.spots[+li.dataset.i], { fly: true });
  });
  $("#tabSummary").addEventListener("click", (e) => {
    const card = e.target.closest("#sumRoad.road, #sumDark, #sumNsb.lp");
    if (!card) return;
    const det = card.querySelector(".road-detail, .moon-detail, .lp-detail");
    if (!det) return;
    det.hidden = !det.hidden;
    card.setAttribute("aria-expanded", String(!det.hidden));
    if (card.id === "sumDark") darkOpen = !det.hidden;
    if (card.id === "sumNsb") lpOpen = !det.hidden;
  });
  $("#tabSummary").addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest("#sumRoad.road, #sumDark, #sumNsb.lp");
    if (!card) return;
    e.preventDefault();
    card.click();
  });
  $("#dActions").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b || !state.sel) return;
    if (b.dataset.act === "add") openAdd(state.sel);
    if (b.dataset.act === "edit") openSpotDialog({ mode: "edit", spot: state.sel, spots: state.spots, center: mapCenter(), onDone: onLocalSaved });
  });
  $("#q").addEventListener("input", (e) => {
    state.q = e.target.value.trim();
    renderList();
  });
  $("#locBtn").addEventListener("click", () => locate());
  initLight({ store, button: $("#lightBtn") }); // 右上の月のボタン：画面全体を赤か白に光らせるライト（js/light.js）
  $("#tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) setTab(b.dataset.tab);
  });
  $("#tabs").addEventListener("keydown", (e) => {
    const tabs = $$("#tabs [role=tab]");
    const i = tabs.indexOf(e.target);
    if (i < 0) return;
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next == null) return;
    e.preventDefault();
    const b = tabs[(next + tabs.length) % tabs.length];
    setTab(b.dataset.tab);
    b.focus();
  });
  $("#mobileNav").addEventListener("click", (e) => {
    const b = e.target.closest("[data-view]");
    if (b) setView(b.dataset.view);
  });
  $("#spotList").addEventListener("click", (e) => {
    const li = e.target.closest("[data-i]");
    if (li) select(state.spots[+li.dataset.i], { fly: true });
  });
  bindNightPick();

  const lpT = $("#lpToggle"), lpO = $("#lpOpacity"), lpS = $("#lpSource"), bm = $("#basemap");
  lpT.checked = settings.lpVisible;
  lpO.value = settings.lpOpacity;
  lpS.innerHTML = Object.entries(LP_SOURCES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("");
  if (!LP_SOURCES[settings.lpSource]) settings.lpSource = "mix";
  lpS.value = settings.lpSource;
  lpS.addEventListener("change", () => {
    setSetting("lpSource", lpS.value);
    if (map?.getLayer("lp")) setLightPollutionSource(map, lpS.value);
  });
  bm.value = settings.basemap;
  lpT.addEventListener("change", () => {
    setSetting("lpVisible", lpT.checked);
    if (map?.getLayer("lp")) map.setLayoutProperty("lp", "visibility", lpT.checked ? "visible" : "none");
  });
  lpO.addEventListener("input", () => {
    setSetting("lpOpacity", +lpO.value);
    if (map?.getLayer("lp")) map.setPaintProperty("lp", "raster-opacity", +lpO.value);
  });
  bm.addEventListener("change", () => {
    setSetting("basemap", bm.value);
    applyBasemap();
  });
  window.addEventListener("hashchange", () => {
    if (location.hash !== lastHash) restoreFromHash();
  });
}

// ---- 一覧・詳細パネルの開閉 ----
// 地図左上の設定パネル（光害・背景・凡例）の表示/非表示
// PC で地図の列が狭いとき（一覧と詳細を両方開いた小さめの画面）は、パネルが地図をほぼ覆ってしまうので
// 「地図設定」ボタンに畳んでおく。そのあと自分で開いたら、狭いままでも開いておく
const mapPanelFit = { narrow: false, forced: false };
const mapPanelShown = () => settings.showMapPanel && (!mapPanelFit.narrow || mapPanelFit.forced);
function watchMapWidth() {
  new ResizeObserver(() => {
    const narrow = !isMobile() && $("#map").clientWidth < 420;
    if (narrow === mapPanelFit.narrow) return;
    mapPanelFit.narrow = narrow;
    if (!narrow) mapPanelFit.forced = false;
    applyMapPanel();
  }).observe($("#map"));
}
function applyMapPanel() {
  const on = mapPanelShown();
  $("#mapPanel").hidden = !on;
  $("#mapPanelOpen").hidden = on;
  $("#mapPanelOpen").setAttribute("aria-expanded", String(on));
}
function toggleMapPanel(on = !mapPanelShown()) {
  setSetting("showMapPanel", on);
  mapPanelFit.forced = on && mapPanelFit.narrow;
  applyMapPanel();
  (on ? $("#mapPanelClose") : $("#mapPanelOpen")).focus();
}

function applyPanes() {
  const lay = $("#layout");
  lay.dataset.list = settings.showList ? "on" : "off";
  lay.dataset.detail = settings.showDetail ? "on" : "off";
  const tl = $("#toggleList"), td = $("#toggleDetail");
  tl.setAttribute("aria-expanded", String(settings.showList));
  td.setAttribute("aria-expanded", String(settings.showDetail));
  const k = (c) => (settings.paneKeys ? `（${c} キー）` : "");
  tl.title = (settings.showList ? "一覧を隠す" : "一覧を表示") + k("[");
  td.title = (settings.showDetail ? "詳細を隠す" : "詳細を表示") + k("]");
  updateDetailToggleLabel();
  paneSize?.apply(); // 片方を開閉したとき、もう片方の幅が収まるよう詰め直す
  requestAnimationFrame(() => map?.resize());
}
function updateDetailToggleLabel() {
  $("#toggleDetailLabel").textContent = state.sel ? state.sel.name : "詳細";
}
function togglePane(which) {
  const key = which === "list" ? "showList" : "showDetail";
  setSetting(key, !settings[key]);
  applyPanes();
}

function setView(v) {
  $("#layout").dataset.view = v;
  $$("#mobileNav button").forEach((b) => b.toggleAttribute("aria-current", b.dataset.view === v));
  if (v === "map") requestAnimationFrame(() => map?.resize());
}

let toastTimer;
// act: { label, run } を渡すと、ボタン付きで少し長めに出す（「取り消す」など）
function toast(msg, act) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.toggle("has-act", !!act);
  if (act) {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "toast-act", textContent: act.label });
    b.addEventListener("click", () => {
      t.classList.remove("show", "has-act");
      act.run();
    }, { once: true });
    t.append(" ", b);
  }
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show", "has-act"), act ? 10e3 : 3200);
}

function listStatus(msg) {
  const el = $("#listStatus");
  el.hidden = !msg;
  el.textContent = msg || "";
}

// ---------- 夜の選択（「‹ 今夜 12/17(木) ›」。日付を押すと7夜の一覧、左右スワイプでも前後へ） ----------
const nightTag = (i) => (i === 0 ? "今夜" : i === 1 ? "明日" : "");
function renderNights() {
  const i0 = state.night;
  const tag = nightTag(i0);
  $("#nightCur").innerHTML = `${tag ? `<b>${tag}</b>` : ""}<span>${mdw(state.nights[i0])}</span>`;
  $("#nightCur").setAttribute("aria-label", `観測する夜：${tag ? tag + " " : ""}${mdw(state.nights[i0])}（押すと一覧）`);
  $("#nightPrev").disabled = i0 <= 0;
  $("#nightNext").disabled = i0 >= state.nights.length - 1;
  $("#nights").innerHTML = state.nights
    .map((n, i) => `<button type="button" data-n="${i}" aria-pressed="${i === i0}"><b>${nightTag(i)}</b><span>${mdw(n)}</span></button>`)
    .join("");
}
function setNight(n) {
  n = Math.max(0, Math.min(state.nights.length - 1, n));
  if (n === state.night) return;
  state.night = n;
  renderNights();
  onNightChange();
}
function openNightList(open, focusCur) {
  const list = $("#nights"), cur = $("#nightCur");
  list.hidden = !open;
  cur.setAttribute("aria-expanded", String(open));
  if (open) list.querySelector('[aria-pressed="true"]')?.focus();
  else if (focusCur) cur.focus();
}
function bindNightPick() {
  const pick = $("#nightPick"), cur = $("#nightCur"), list = $("#nights");
  $("#nightPrev").addEventListener("click", () => setNight(state.night - 1));
  $("#nightNext").addEventListener("click", () => setNight(state.night + 1));
  cur.addEventListener("click", () => {
    if (swiped) return; // スワイプのあとの click では開かない
    openNightList(list.hidden);
  });
  list.addEventListener("click", (e) => {
    const b = e.target.closest("[data-n]");
    if (!b) return;
    openNightList(false, true);
    setNight(+b.dataset.n);
  });
  pick.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !list.hidden) {
      e.preventDefault();
      e.stopPropagation();
      openNightList(false, true);
    } else if (!list.hidden && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const bs = [...list.querySelectorAll("button")];
      const i = bs.indexOf(document.activeElement);
      bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length]?.focus();
    } else if (list.hidden && e.target === cur && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      setNight(state.night + (e.key === "ArrowRight" ? 1 : -1));
    }
  });
  // 一覧の外を押す・フォーカスが外へ出たら閉じる
  document.addEventListener("pointerdown", (e) => {
    if (!list.hidden && !pick.contains(e.target)) openNightList(false);
  });
  pick.addEventListener("focusout", (e) => {
    if (!list.hidden && e.relatedTarget && !pick.contains(e.relatedTarget)) openNightList(false);
  });
  // 日付を左右にスワイプ：左へ払うと次の夜、右へ払うと前の夜
  let sx = null, sy = 0, swiped = false;
  cur.addEventListener("pointerdown", (e) => {
    sx = e.clientX;
    sy = e.clientY;
    swiped = false;
  });
  cur.addEventListener("pointerup", (e) => {
    if (sx == null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    sx = null;
    if (Math.abs(dx) >= 30 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swiped = true;
      openNightList(false);
      setNight(state.night + (dx < 0 ? 1 : -1));
      setTimeout(() => (swiped = false), 0);
    }
  });
  cur.addEventListener("pointercancel", () => (sx = null));
}

// 暗い時間のカードの月の詳細を開いているか（夜やスポットを替えても開いたまま）
let darkOpen = false;

// 暗い時間（天文薄明の外）。タップ／クリックで、その夜の月と太陽の詳細（月の形・月齢・輝面比・月の出入り・南中・日没・日の出・月のない暗夜）を開閉する
function darkKv(s, info) {
  const noon = state.nights[state.night];
  const m = info.moon;
  const { events, transit } = moonEvents(noon, s.lat, s.lng);
  const day0 = jstParts(noon).d;
  const tm = (t) => `${jstParts(t).d !== day0 ? `<small>翌</small>` : ""}${hm(t)}`;
  const LABEL = { rise: "月の出", set: "月の入" };
  // 月の出・月の入・南中を時刻順に並べる
  const ordered = [...events.map((e) => ({ t: e.t, h: `<tr><th>${LABEL[e.type]}</th><td>${tm(e.t)}</td></tr>` })),
    ...(transit ? [{ t: transit.t, h: `<tr><th>南中</th><td>${tm(transit.t)}<small>（高度 ${Math.round(transit.alt)}°）</small></td></tr>` }] : [])]
    .sort((a, b) => a.t - b.t).map((x) => x.h);
  if (!events.length) ordered.unshift(`<tr><th>月の出・入</th><td>${m.upAtDusk ? "なし（一日中地平線の上）" : "なし"}</td></tr>`);
  const dur = (min) => (min >= 60 ? `${Math.floor(min / 60)}時間${String(Math.round(min % 60)).padStart(2, "0")}分` : `${Math.round(min)}分`);
  const ranges = info.moonlessRanges.map((r) => `${hm(r.from)}〜${hm(r.to)}`).join("、");
  return `<div class="kv dark" id="sumDark" tabindex="0" role="button" aria-expanded="${darkOpen}" title="タップ（クリック）で月と太陽の詳細">
    <span>暗い時間（天文薄明の外）</span>
    <b>${hm(info.dusk)} 〜 ${hm(info.dawn)}</b>
    <table class="mp-tbl moon-detail"${darkOpen ? "" : " hidden"}>
      <tr><th>月</th><td>${moonSvg(m.phase, 15)} ${moonPhaseName(m.phase)}</td></tr>
      <tr><th>月齢</th><td>${m.age.toFixed(1)}</td></tr>
      <tr><th>輝面比</th><td>${Math.round(m.fraction * 100)}%</td></tr>
      ${ordered.join("")}
      <tr><th>日没</th><td>${hm(info.sunset)}</td></tr>
      <tr><th>日の出</th><td><small>翌</small>${hm(info.sunrise)}</td></tr>
      <tr><th>月のない暗夜</th><td>${info.moonlessMinutes > 0 ? `${dur(info.moonlessMinutes)}<small class="mp-rng">${ranges}</small>` : "なし"}</td></tr>
    </table>
  </div>`;
}

function onNightChange() {
  computeNightClouds();
  renderList();
  updateMapData();
  if (state.sel) renderDetail();
  writeHash();
}

// ---------- 地図 ----------
const GSI = (id, ext = "png") => `https://cyberjapandata.gsi.go.jp/xyz/${id}/{z}/{x}/{y}.${ext}`;
const GSI_ATTR = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>';

function initMap() {
  return new Promise((resolve) => {
    // 初期表示は日本国内のスポットに合わせる（海外のスポットは地図を動かせば見える）
    // スポットが無いとき・1か所だけのときは日本全体を表示する
    const bounds = new maplibregl.LngLatBounds([128.5, 30.5], [146, 45.6]);
    const inJapan = state.spots.filter((s) => s.lat > 20 && s.lat < 46 && s.lng > 122 && s.lng < 154);
    const pts = inJapan.length ? inJapan : state.spots;
    if (pts.length >= 2) {
      const b = new maplibregl.LngLatBounds();
      pts.forEach((s) => b.extend([s.lng, s.lat]));
      bounds.setSouthWest(b.getSouthWest()).setNorthEast(b.getNorthEast());
    }
    map = new maplibregl.Map({
      container: "map",
      style: {
        version: 8,
        sources: {
          pale: { type: "raster", tiles: [GSI("pale")], tileSize: 256, minzoom: 2, maxzoom: 18, attribution: GSI_ATTR },
          std: { type: "raster", tiles: [GSI("std")], tileSize: 256, maxzoom: 18, attribution: GSI_ATTR },
          photo: { type: "raster", tiles: [GSI("seamlessphoto", "jpg")], tileSize: 256, maxzoom: 18, attribution: GSI_ATTR },
        },
        layers: [
          { id: "bg", type: "background", paint: { "background-color": "#070a12" } },
          { id: "base-pale", type: "raster", source: "pale", paint: { "raster-brightness-max": 0.62, "raster-saturation": -0.5, "raster-contrast": 0.1 } },
          { id: "base-std", type: "raster", source: "std", paint: { "raster-brightness-max": 0.8 }, layout: { visibility: "none" } },
          { id: "base-photo", type: "raster", source: "photo", paint: { "raster-brightness-max": 0.85 }, layout: { visibility: "none" } },
        ],
      },
      bounds,
      fitBoundsOptions: { padding: 30 },
      maxZoom: 17,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    // パネルの開閉で地図の枠の大きさが変わったら描き直す
    // 地図をまだ動かしていなければ、広がった幅で日本全体に合わせ直す
    new ResizeObserver(() => {
      map.resize();
      if (!mapMoved) map.fitBounds(bounds, { padding: 30, animate: false });
    }).observe($("#map"));
    map.on("movestart", (e) => {
      if (e.originalEvent) mapMoved = true; // ユーザーが動かしたとき
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
    hoverPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: "hover-pop" });

    map.on("load", () => {
      applyBasemap();
      try {
        addLightPollution(map, { opacity: settings.lpOpacity, visible: settings.lpVisible, source: settings.lpSource });
      } catch (e) {
        console.warn(e);
        $("#lpToggle").disabled = true;
        $("#lpSource").disabled = true;
        toast("光害レイヤーを表示できませんでした");
      }
      map.addSource("spots", { type: "geojson", data: spotsGeoJSON(), promoteId: "i" });
      map.addLayer({
        id: "spots-sel",
        type: "circle",
        source: "spots",
        paint: {
          "circle-radius": ["case", ["boolean", ["feature-state", "sel"], false], 14, 0],
          "circle-color": "rgba(255,207,107,0.18)",
          "circle-stroke-color": "#ffcf6b",
          "circle-stroke-width": ["case", ["boolean", ["feature-state", "sel"], false], 2, 0],
        },
      });
      map.addLayer({
        id: "spots",
        type: "circle",
        source: "spots",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, ["get", "r"], 11, ["*", ["get", "r"], 1.7]],
          "circle-color": ["get", "fill"],
          "circle-stroke-color": "#070a12",
          "circle-stroke-width": 1.6,
        },
      });
      bindMapEvents();
      renderLegend();
      // 出典表示は最初から畳んでおく（ⓘで開ける）
      $(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      resolve();
    });
  });
}

function applyBasemap() {
  if (!map?.getLayer("base-pale")) return;
  for (const id of ["pale", "std", "photo"]) map.setLayoutProperty(`base-${id}`, "visibility", settings.basemap === id ? "visible" : "none");
}

function cloudStyle(c) {
  if (c == null) return { fill: "#c9d2e3", r: 3.5 }; // 予報なし・読み込み中は小さい点
  const l = cloudLevel(c);
  return { fill: l.pin, r: l.r };
}

function spotsGeoJSON() {
  return {
    type: "FeatureCollection",
    features: state.spots.map((s) => ({
      type: "Feature",
      id: s.i,
      properties: { i: s.i, src: s.src, ...cloudStyle(s.cloud) },
      geometry: { type: "Point", coordinates: [s.lng, s.lat] },
    })),
  };
}

function fitMapToSpots() {
  if (!map || mapMoved) return;
  const inJapan = state.spots.filter((s) => s.lat > 20 && s.lat < 46 && s.lng > 122 && s.lng < 154);
  const pts = inJapan.length ? inJapan : state.spots;
  if (pts.length < 2) return;
  const b = new maplibregl.LngLatBounds();
  pts.forEach((s) => b.extend([s.lng, s.lat]));
  map.fitBounds(b, { padding: 30, duration: 500 });
}

function updateMapData() {
  if (!map?.getSource("spots")) return;
  map.getSource("spots").setData(spotsGeoJSON());
  markSelectedOnMap();
}

let selFeature = null;
function markSelectedOnMap() {
  if (!map?.getSource("spots")) return;
  if (selFeature != null) map.setFeatureState({ source: "spots", id: selFeature }, { sel: false });
  selFeature = state.sel && !state.sel.custom ? state.sel.i : null;
  if (selFeature != null) map.setFeatureState({ source: "spots", id: selFeature }, { sel: true });
  if (state.sel?.custom) {
    if (!customMarker) {
      const el = document.createElement("div");
      el.className = "custom-pin";
      customMarker = new maplibregl.Marker({ element: el, anchor: "bottom" });
    }
    customMarker.setLngLat([state.sel.lng, state.sel.lat]).addTo(map);
  } else customMarker?.remove();
}

function bindMapEvents() {
  const canHover = matchMedia("(hover: hover)").matches;
  map.on("mouseenter", "spots", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "spots", () => {
    map.getCanvas().style.cursor = "";
    hoverPopup.remove();
  });
  if (canHover)
    map.on("mousemove", "spots", (e) => {
      const s = state.spots[e.features[0].properties.i];
      hoverPopup.setLngLat([s.lng, s.lat]).setHTML(spotPopupHtml(s)).addTo(map);
    });
  map.on("click", (e) => {
    const f = map.queryRenderedFeatures(e.point, { layers: ["spots"] })[0];
    if (f) {
      hoverPopup.remove();
      select(state.spots[f.properties.i], { fly: false });
      return;
    }
    openPointPopup(e.lngLat);
  });
}

function spotPopupHtml(s) {
  return `<b>${esc(s.name)}</b><div class="pop-row">${nsbChip(s.lp)}<span>${cloudText(s.cloud)}</span></div>`;
}

function openPointPopup(ll) {
  pointPopup?.remove();
  const lat = +ll.lat.toFixed(5), lng = +ll.lng.toFixed(5);
  const div = document.createElement("div");
  div.className = "point-pop";
  div.innerHTML = `<div class="muted">${lat.toFixed(4)}, ${lng.toFixed(4)}</div><div class="pop-row" data-nsb>空の暗さを読み取り中…</div>
    <div class="pop-btns"><button class="primary-btn small" data-p="look">この地点を調べる</button><button class="chip-btn small" data-p="add">＋ スポットに追加</button></div>`;
  div.addEventListener("click", (e) => {
    const b = e.target.closest("[data-p]");
    if (!b) return;
    pointPopup.remove();
    const pt = { custom: true, name: "地図上の地点", lat, lng, addr: "", pref: "" };
    if (b.dataset.p === "add") openAdd(pt);
    else select(pt, { fly: false });
  });
  pointPopup = new maplibregl.Popup({ offset: 6, className: "point-popup" }).setLngLat(ll).setDOMContent(div).addTo(map);
  sampleLP(lat, lng)
    .then((lp) => (div.querySelector("[data-nsb]").innerHTML = lpPopupHtml(lp)))
    .catch(() => (div.querySelector("[data-nsb]").textContent = "光害データを読み込めませんでした"));
}

function renderLegend() {
  const grad = NSB_STOPS.filter((s) => s[0] >= 17).map((s) => `rgb(${s[1].join(",")}) ${((s[0] - 17) / 5) * 100}%`);
  $("#legend").innerHTML = `
    <div class="lg-title">空の暗さ NSB <small>mag/arcsec²</small></div>
    <div class="lg-bar" style="background:linear-gradient(90deg,${grad.join(",")})"></div>
    <div class="lg-ticks"><span>明 17</span><span>19</span><span>21</span><span>22 暗</span></div>
    <div class="lg-title">ピン＝選んだ夜の雲量</div>
    <div class="lg-pins">${CLOUD_LEVELS.slice(0, 4).map((l, k, a) => `<span><i style="background:${l.pin};width:${l.r * 2 - 2}px;height:${l.r * 2 - 2}px"></i>${k < 3 ? `〜${l.max}%` : `${a[k - 1].max}%〜`}</span>`).join("")}</div>`;
}

// ---------- 光害値（各スポット） ----------
function loadNSB() {
  const todo = state.spots.filter((s) => s.lp === undefined);
  if (!todo.length) return;
  const total = todo.length;
  let done = 0, pending = false;
  const flush = () => {
    pending = false;
    if (done < total) listStatus(`光害データから空の暗さを読み取り中… ${done}/${total}`);
    else listStatus(state.ovError ? state.ovError : "");
    renderList();
  };
  sampleMany(todo, (p, v) => {
    p.lp = v;
    done++;
    if (!pending) {
      pending = true;
      setTimeout(flush, 250);
    }
  })
    .then(() => {
      done = total;
      flush();
      if (state.sel && !state.sel.custom) {
        renderDetailHeader();
        const el = $("#sumNsb");
        if (el) el.outerHTML = nsbKv(state.sel.lp); // 予報まとめが先に描かれていた場合も更新
      }
    })
    .catch((e) => {
      console.warn(e);
      listStatus("光害データを読み込めませんでした");
    });
}

// ---------- 雲量（一覧用） ----------
async function loadOverview() {
  try {
    state.ov = await fetchOverview(state.spots, state.ov);
    state.ovError = null;
  } catch (e) {
    console.warn(e);
    state.ovError = "雲量予報を取得できませんでした（時間をおいて再読み込み）";
    listStatus(state.ovError);
  }
  computeNightClouds();
  renderList();
  updateMapData();
}

function computeNightClouds() {
  const noon = state.nights[state.night];
  for (const s of state.spots) {
    if (!state.ov) {
      s.cloud = null;
      continue;
    }
    const { dusk, dawn } = darkWindow(noon, s.lat, s.lng);
    const v = overviewCloud(state.ov, s, dusk, dawn);
    s.cloud = v == null ? null : Math.round(v);
  }
}

// ---------- 一覧 ----------
// おすすめ順: 晴れ（雲量の少なさ）×暗さ（光害）×現在地からの近さ。各 0〜100 点を重み付けして合計
// 近さは 0 km で 100 点、50 km で約 72 点、100 km で約 51 点、200 km で約 26 点（なだらかに減る）
// 現在地が分からないときは近さを全スポット同じ点にする（晴れ×暗さだけで並ぶ）
const NEAR_KM = 150;
function score(s) {
  const clear = s.cloud == null ? 50 : 100 - s.cloud;
  const b = lpBest(s.lp);
  const dark = b == null ? 40 : clamp((b.v - 19) / (21.8 - 19), 0, 1) * 100;
  const near = s.dist == null ? 50 : Math.exp(-s.dist / NEAR_KM) * 100;
  return clear * 0.45 + dark * 0.3 + near * 0.25;
}
const bySpotScore = (a, b) => score(b) - score(a) || (a.dist ?? 1e9) - (b.dist ?? 1e9);

// 一覧の上にマウスがあるとき・一覧の中にフォーカスがあるとき・指でスクロールした直後は、
// 雲量予報や光害値が届いても並び順を変えない（押そうとした行が動かないように）。離れたら並べ直す
const listHold = { pointer: false, touchUntil: 0, order: null, dirty: false };
const listHeld = () => listHold.pointer || Date.now() < listHold.touchUntil || $("#spotList").contains(document.activeElement);
function flushList() {
  if (listHold.dirty && !listHeld()) renderList();
}

function renderList() {
  const q = state.q.toLowerCase();
  const rows = state.spots.filter((s) => !q || `${s.name} ${s.pref} ${s.addr} ${s.note}`.toLowerCase().includes(q));
  rows.sort(bySpotScore);
  listHold.dirty = false;
  if (listHold.order && listHeld()) {
    const pos = new Map(listHold.order.map((i, k) => [i, k]));
    const kept = [...rows].sort((a, b) => (pos.get(a.i) ?? 1e9) - (pos.get(b.i) ?? 1e9));
    listHold.dirty = kept.some((s, k) => s !== rows[k]);
    rows.splice(0, rows.length, ...kept);
  }
  listHold.order = rows.map((s) => s.i);
  const focusedI = document.activeElement?.closest?.("#spotList [data-i]")?.dataset.i;
  if (!state.spots.length) {
    listHold.order = null;
    $("#listCount").textContent = "0 か所";
    const clubBtn = state.clubMeta
      ? `<button class="primary-btn" data-empty="club">天文部共有リスト（${state.clubMeta.spots.length} か所）を取り込む</button>`
      : "";
    $("#spotList").innerHTML = `<li class="list-empty">
      <p><b>まだスポットが登録されていません</b></p>
      <p>${state.clubMeta ? "まずは天文部共有リストを取り込むと、すぐにおすすめ順で見比べられます。" : "観測地を登録すると、選んだ夜の晴れ・空の暗さ・近さでおすすめ順に並びます。"}</p>
      <div class="le-btns">${clubBtn}<button class="${state.clubMeta ? "chip-btn" : "primary-btn"}" data-empty="add">＋ スポットを追加</button><button class="chip-btn" data-empty="io">ファイル・URLから取り込む</button></div>
      <p class="muted">地図をタップ（クリック）して「＋ スポットに追加」からも登録できます。</p></li>`;
    return;
  }
  $("#listCount").textContent = rows.length === state.spots.length ? `${rows.length} か所` : `${rows.length} / ${state.spots.length} か所`;
  const selI = state.sel && !state.sel.custom ? state.sel.i : -1;
  $("#spotList").innerHTML = rows
    .map((s) => {
      const where = s.pref || (s.addr ? s.addr.replace(/^〒\S+\s*/, "").slice(0, 10) : "");
      const sub = [where, s.dist != null ? `${Math.round(s.dist)} km` : ""].filter(Boolean).join(" · ");
      return `<li data-i="${s.i}" class="spot${s.i === selI ? " selected" : ""}"${s.i === selI ? ' aria-current="true"' : ""} tabindex="0">
        ${nsbChip(s.lp)}
        <div class="s-main"><div class="s-name">${esc(s.name)}</div><div class="s-sub">${esc(sub) || "&nbsp;"}</div></div>
        ${cloudPill(s.cloud)}
      </li>`;
    })
    .join("");
  // 描き直してもキーボードの位置を失わないように
  if (focusedI != null) $(`#spotList [data-i="${focusedI}"]`)?.focus({ preventScroll: true });
}

// 空の暗さのチップ。lp = { rei, wa }。REI-NSB が無いところは WA2015 の値を点線の枠で出す
function nsbChip(lp) {
  const b = lpBest(lp);
  if (b === undefined) return `<span class="nsb loading" title="読み取り中">…</span>`;
  if (b == null) return `<span class="nsb none" title="光害データなし">—</span>`;
  const { v, src } = b;
  const title =
    src === "wa"
      ? `空の暗さ ${v.toFixed(2)} mag/arcsec²（${nsbLabel(v)}）— REI-NSB にデータが無いため World Atlas 2015（${lp.wa.toFixed(2)}）を REI-NSB 相当に換算して補完`
      : `空の暗さ ${v.toFixed(2)} mag/arcsec²（${nsbLabel(v)}）— REI-NSB 2024${lp.wa != null ? ` / WA2015 ${lp.wa.toFixed(2)}` : ""}`;
  return `<span class="nsb${src === "wa" ? " alt" : ""}" style="--c:${nsbCss(v)};--t:${inkOn(nsbRgb(v))}" title="${title}">${v.toFixed(1)}</span>`;
}
// 地図クリックのポップアップ: 2つのデータを並べる
function lpPopupHtml(lp) {
  const b = lpBest(lp);
  if (!b) return `<span class="muted">光害データなし</span>`;
  const rows = [];
  rows.push(`${nsbChip(lp)}<span>${nsbLabel(b.v)}</span>`);
  const d = lp.rei != null && lp.wa != null ? lp.wa - lp.rei : null;
  rows.push(
    `<span class="lp-cmp muted">REI ${lp.rei != null ? lp.rei.toFixed(2) : "—"} / WA2015 ${lp.wa != null ? lp.wa.toFixed(2) : "—"}${d != null ? `（差 ${d >= 0 ? "+" : ""}${d.toFixed(2)}）` : ""}</span>`,
  );
  return rows.join("");
}
function cloudPill(c) {
  if (c == null) return `<span class="cloud na" title="雲量予報なし">—</span>`;
  return `<span class="cloud" style="--c:${cloudColor(c)};--t:${inkOn(cloudRgb(c))}" title="選んだ夜の暗い時間の平均雲量">${c}%</span>`;
}
const cloudText = (c) => (c == null ? "雲量 —" : `雲量 ${c}%`);

function cloudRgb(v) {
  const a = [14, 30, 64], b = [214, 220, 232];
  const f = clamp(v / 100, 0, 1);
  return a.map((x, i) => Math.round(x + (b[i] - x) * f));
}
const cloudColor = (v) => `rgb(${cloudRgb(v).join(",")})`;

// 色の上に載せる数字の色。白と黒のうち、背景とのコントラスト比が高いほうを選ぶ
// （白か黒のどちらかは必ず 4.58:1 以上になるので、どの背景色でも WCAG AA の 4.5:1 を満たす）
function inkOn(rgb) {
  const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const l = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? "#fff" : "#000";
}

// ---------- 現在地 ----------
// quiet: 起動時の自動取得（案内や失敗の表示を出さない）
function locate({ quiet = false } = {}) {
  if (!navigator.geolocation) return quiet || toast("この端末では現在地を取得できません");
  if (!quiet) toast("現在地を取得中…");
  navigator.geolocation.getCurrentPosition(
    (p) => {
      state.here = { lat: p.coords.latitude, lng: p.coords.longitude };
      store.set("here", state.here);
      updateDistances();
      renderList();
      if (state.sel && state.tab === "summary") renderSummary(); // 車の所要時間を現在地に合わせて出し直す
      if (!quiet) toast("現在地からの近さを入れて並べ直しました");
    },
    () => quiet || toast("現在地を取得できませんでした"),
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 10 * 60e3 },
  );
}
function updateDistances() {
  if (!state.here) return;
  for (const s of state.spots) s.dist = haversine(state.here, s);
}
function haversine(a, b) {
  const R = 6371, d2r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * d2r, dLng = (b.lng - a.lng) * d2r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * d2r) * Math.cos(b.lat * d2r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ---------- 選択・詳細 ----------
function select(s, { fly } = {}) {
  state.sel = s;
  markSelectedOnMap();
  $$("#spotList .spot.selected").forEach((el) => {
    el.classList.remove("selected");
    el.removeAttribute("aria-current");
  });
  if (!s.custom) {
    const li = $(`#spotList [data-i="${s.i}"]`);
    li?.classList.add("selected");
    li?.setAttribute("aria-current", "true");
  }
  if (fly && map) {
    const b = map.getBounds();
    if (!b.contains([s.lng, s.lat]) || map.getZoom() < 7) {
      mapMoved = true;
      map.easeTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), 8), duration: 600 });
    }
  }
  renderDetail();
  writeHash();
  if (isMobile()) setView("detail");
  else if (!settings.showDetail) {
    // 詳細を隠して地図を広げているときは、スポットを選んだら詳細を自動で開く
    setSetting("showDetail", true);
    applyPanes();
  }
}

function renderDetail() {
  $("#detailEmpty").hidden = true;
  $("#detail").hidden = false;
  updateDetailToggleLabel();
  renderDetailHeader();
  renderSummary();
  const s = state.sel;
  // 別のスポットを選んだら、ストリートビューの位置をスポットに戻す
  if (!state.sv || state.sv.for !== skey(s)) resetSv();
  syncFrames();
}

// ---------- 現地の様子：地図で選んだ場所のストリートビュー ----------
let svMap = null, svSpotMarker = null, svPosMarker = null;
const SV_BASES = { photo: "航空写真", std: "地図" };
let svBase = "photo";

function resetSv() {
  const s = state.sel;
  state.sv = { for: skey(s), lat: s.lat, lng: s.lng, heading: 0 };
  updateSvView({ recenter: true });
}

function bearingDeg(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

// 地図で選んだ場所へ。スポットから離れた場所なら、スポットの方向を向いて表示する
function setSvPos(lat, lng) {
  const s = state.sel;
  const d = haversine({ lat, lng }, s) * 1000;
  state.sv = { for: skey(s), lat: +lat.toFixed(6), lng: +lng.toFixed(6), heading: d > 15 ? Math.round(bearingDeg({ lat, lng }, s)) : 0 };
  updateSvView();
  syncFrames();
}

function updateSvView({ recenter = false } = {}) {
  const s = state.sel, p = state.sv;
  if (!s || !p || !svMap) return;
  svSpotMarker.setLngLat([s.lng, s.lat]);
  svPosMarker.setLngLat([p.lng, p.lat]);
  svMap.getSource("sv-line")?.setData({
    type: "Feature",
    geometry: { type: "LineString", coordinates: [[p.lng, p.lat], [s.lng, s.lat]] },
  });
  if (recenter) svMap.jumpTo({ center: [s.lng, s.lat], zoom: Math.max(svMap.getZoom(), 15) });
}

function ensureSvMap() {
  if (svMap || !state.sel) return;
  const s = state.sel;
  svMap = new maplibregl.Map({
    container: "svMap",
    style: {
      version: 8,
      sources: {
        photo: { type: "raster", tiles: [GSI("seamlessphoto", "jpg")], tileSize: 256, maxzoom: 18, attribution: GSI_ATTR },
        std: { type: "raster", tiles: [GSI("std")], tileSize: 256, maxzoom: 18, attribution: GSI_ATTR },
      },
      layers: [
        { id: "bg", type: "background", paint: { "background-color": "#0a0f1b" } },
        { id: "base-photo", type: "raster", source: "photo" },
        { id: "base-std", type: "raster", source: "std", layout: { visibility: "none" }, paint: { "raster-brightness-max": 0.85 } },
      ],
    },
    center: [s.lng, s.lat],
    zoom: 16,
    maxZoom: 18,
    attributionControl: { compact: true },
    dragRotate: false,
    pitchWithRotate: false,
  });
  svMap.touchZoomRotate.disableRotation();
  svMap.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  svMap.getCanvas().style.cursor = "crosshair";
  new ResizeObserver(() => svMap.resize()).observe($("#svMap"));

  const spotEl = document.createElement("div");
  spotEl.className = "sv-spot";
  spotEl.title = "スポット";
  svSpotMarker = new maplibregl.Marker({ element: spotEl }).setLngLat([s.lng, s.lat]).addTo(svMap);
  const posEl = document.createElement("div");
  posEl.className = "sv-pos";
  posEl.title = "ストリートビューの位置（ドラッグで移動）";
  svPosMarker = new maplibregl.Marker({ element: posEl, draggable: true }).setLngLat([s.lng, s.lat]).addTo(svMap);
  svPosMarker.on("dragend", () => {
    const ll = svPosMarker.getLngLat();
    setSvPos(ll.lat, ll.lng);
  });

  svMap.on("load", () => {
    svMap.addSource("sv-line", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    svMap.addLayer({
      id: "sv-line",
      type: "line",
      source: "sv-line",
      paint: { "line-color": "#ffcf6b", "line-width": 2, "line-dasharray": [2, 2] },
    });
    $(".maplibregl-ctrl-attrib", $("#svMap"))?.classList.remove("maplibregl-compact-show");
    updateSvView();
  });
  svMap.on("click", (e) => setSvPos(e.lngLat.lat, e.lngLat.lng));

  $("#svBack").addEventListener("click", () => {
    resetSv();
    syncFrames();
  });
  $("#svBase").addEventListener("click", () => {
    svBase = svBase === "photo" ? "std" : "photo";
    svMap.setLayoutProperty("base-photo", "visibility", svBase === "photo" ? "visible" : "none");
    svMap.setLayoutProperty("base-std", "visibility", svBase === "std" ? "visible" : "none");
    $("#svBase").textContent = `${SV_BASES[svBase === "photo" ? "std" : "photo"]}に切替`;
  });
  updateSvView();
}

// 選んだ夜までの時間（暗くなるまで / 夜明けまで）
function nightLead() {
  const s = state.sel;
  const { dusk, dawn } = darkWindow(state.nights[state.night], s.lat, s.lng);
  return { toDusk: Math.max(0, (dusk - Date.now()) / HOUR), toDawn: Math.max(0, (dawn - Date.now()) / HOUR) };
}

function renderDetailHeader() {
  const s = state.sel;
  $("#dName").textContent = s.name;
  const where = s.custom ? "登録していない地点" : "";
  $("#dActions").innerHTML = s.custom
    ? `<button class="chip-btn accent" data-act="add">＋ スポットに追加</button>`
    : `<button class="chip-btn" data-act="edit">編集・削除</button>`;
  // 住所・座標は出さない（地点の種類とメモだけ）
  const sub = `${where ? `<span>${esc(where)}</span>` : ""}${s.note ? `<span class="note">${esc(s.note)}</span>` : ""}`;
  $("#dSub").innerHTML = sub;
  $("#dSub").hidden = !sub;
  $("#dRoute").href = L.gmapsPlace(s); // スポットそのもの（ルートではなく）を開く
}

// 選んだタブだけ Tab キーで止まり、ほかのタブへは左右の矢印キーで移る（WAI-ARIA のタブの決まり）
function markTabs(t) {
  $$("#tabs [role=tab]").forEach((b) => {
    const on = b.dataset.tab === t;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  });
}
function setTab(t) {
  state.tab = t;
  if (!FS_TABS[t]) setFullscreen(false);
  markTabs(t);
  $$(".tab-body .tab").forEach((el) => (el.hidden = el.dataset.tab !== t));
  // スマホでタブの列からはみ出しているときは、選んだタブが見えるように横にずらす
  $(`#tabs [data-tab="${t}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  syncFrames();
  writeHash();
}

function frameTargets() {
  const s = state.sel;
  if (!s) return [];
  switch (state.tab) {
    case "scene":
      ensureSvMap();
      return [["#svFrame", L.streetViewEmbed(state.sv || s)]];
    case "scw":
      return [["#scwFrame", L.scwUrl(s, currentScwModel())]];
    case "windy":
      return [["#windyFrame", L.windyEmbed(s)]];
    case "seeing":
      // iPhoneアプリでは埋め込み用の表示は使わず、通常ページをアプリの画面として重ねる（下の mbNative…）
      return mbNative ? [] : [["#mbFrame", L.seeingWidget(s)]];
    default:
      return [];
  }
}
function syncFrames() {
  updateFullBtn();
  mbNativeStart();
  for (const [sel, url] of frameTargets()) {
    const el = $(sel);
    if (el.dataset.src !== url) {
      el.dataset.src = url;
      el.src = url;
    }
  }
}

// SCW は、選んだ夜の夜明けまでを1つで見られるいちばん細かい予測モデルで開く（切り替えは埋め込みの中で）
function currentScwModel() {
  return L.scwRecommend(nightLead().toDawn);
}
function updateFullBtn() {
  $("#dFull").hidden = !(state.sel && FS_TABS[state.tab]);
}

// ---- 各タブの全画面表示 ----
// 埋め込みを読み込み直さないよう、要素は動かさずに CSS（html.fs-on）でタブの中身を画面いっぱいに広げる
// （全画面にできるタブの一覧 FS_TABS はファイルの先頭）
function setFullscreen(on) {
  on = !!(on && state.sel && FS_TABS[state.tab]);
  document.documentElement.classList.toggle("fs-on", on);
  if (on) $("#fsTitle").textContent = `${state.sel.name}・${FS_TABS[state.tab]}`;
}

// ---- iPhoneアプリ：meteoblue の通常ページを「meteoblue」タブの中に出す ----
// meteoblue は通常ページの埋め込み（iframe）を許可していないので、アプリではアプリ自身の画面（もう1つの WKWebView）を
// タブの位置に重ねて表示する。ここからはその位置と、出すかどうかだけをアプリに伝える。
// PC などのブラウザでは、これまでどおり埋め込み用の表示（気温・湿度・全雲量・arcsec）
function mbNativeState() {
  const s = state.sel;
  // ダイアログ（スポットの編集・ライトなど）を開いているときは、上に重ねている meteoblue が邪魔になるので隠す
  if (!s || state.tab !== "seeing" || document.querySelector("dialog[open]")) return { show: false };
  const r = $(".tab-body").getBoundingClientRect();
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  // 画面に見えている部分だけ（スマホで一覧・地図を表示中なら大きさ0になるので隠す）
  const x0 = Math.max(r.left, 0), y0 = Math.max(r.top, 0);
  const x1 = Math.min(r.right, vw), y1 = Math.min(r.bottom, vh);
  if (x1 - x0 < 40 || y1 - y0 < 40) return { show: false };
  return { show: true, url: L.seeingPage(s), x: x0 + scrollX, y: y0 + scrollY, w: x1 - x0, h: y1 - y0 };
}
// タブを開いている間は毎フレーム位置を確かめ、変わったときだけ送る（パネルの開閉・画面の回転などに追従する）
function mbNativeTick() {
  mbNativeRaf = 0;
  const m = mbNativeState();
  const key = JSON.stringify(m);
  if (key !== mbNativeLast) {
    mbNativeLast = key;
    mbNative.postMessage(m);
    document.documentElement.classList.toggle("mb-native-on", m.show);
  }
  if (state.sel && state.tab === "seeing") mbNativeRaf = requestAnimationFrame(mbNativeTick);
}
function mbNativeStart() {
  if (mbNative && !mbNativeRaf) mbNativeTick();
}

// ---- 予報まとめ ----
let summaryToken = 0;
async function renderSummary() {
  const s = state.sel;
  const token = ++summaryToken;
  const box = $("#tabSummary");
  const info = nightInfo(state.nights[state.night], s.lat, s.lng);
  // いちばん知りたい「晴れるか」の判定を先頭に置く。届くまでは同じ場所を空けておき、カードが下へずれないようにする
  box.innerHTML = `<div class="verdict loading">判定を計算中…</div>${astroHtml(s, info, null)}<div class="heat-wrap"><div class="loading-line">4モデルの雲量予報を取得中…</div></div>`;

  if (s.custom && s.lp === undefined) {
    sampleLP(s.lat, s.lng)
      .then((lp) => {
        s.lp = lp;
        if (state.sel === s && token === summaryToken) $("#sumNsb").outerHTML = nsbKv(lp);
      })
      .catch(() => {
        s.lp = null;
        if (state.sel === s && token === summaryToken) $("#sumNsb").outerHTML = nsbKv(null);
      });
  }

  if (state.here) {
    fetchDrive(state.here, s).then(() => {
      const el = $("#sumDrive");
      if (el && state.sel === s && token === summaryToken) el.outerHTML = driveKv(s);
    });
  }
  let d;
  if (JMA_ENABLED) {
    fetchJmaSnow(s.lat, s.lng).then(() => {
      const el = $("#sumRoad");
      if (el && state.sel === s && token === summaryToken && d) el.outerHTML = roadKv(s, info, d);
    });
  }
  try {
    d = await fetchDetail(s.lat, s.lng);
  } catch (e) {
    if (token !== summaryToken) return;
    $(".verdict.loading", box)?.remove();
    $(".heat-wrap", box).innerHTML = `<div class="loading-line err">雲量予報を取得できませんでした（${esc(e.message)}）</div>`;
    const road = $("#sumRoad");
    if (road) road.outerHTML = roadKv(s, info, false);
    return;
  }
  if (token !== summaryToken) return;
  box.innerHTML = verdictHtml(d, info) + astroHtml(s, info, d) + heatmapHtml(d, info, s) + sourcesHtml();
  $("#layersToggle", box)?.addEventListener("change", (e) => {
    setSetting("showLayers", e.target.checked);
    renderSummary();
  });
}

// 光害カードの詳細を開いているか（カードは予報が届くたびに描き直すので、ここに覚えておく）
let lpOpen = false;

// 空の暗さ: 値（チップ）と目安。タップ／クリックで、REI-NSB と WA2015 の値の比較を開閉する
function nsbKv(lp) {
  const b = lpBest(lp);
  const head = `<span>空の暗さ（光害）</span>`;
  if (b === undefined) return `<div class="kv" id="sumNsb">${head}<b>${nsbChip(lp)} <small>読み取り中…</small></b></div>`;
  if (b == null) return `<div class="kv" id="sumNsb">${head}<b>${nsbChip(lp)} <small>データなし</small></b></div>`;
  const src = b.src === "wa" ? "WA2015" : "REI-NSB";
  return `<div class="kv lp" id="sumNsb" tabindex="0" role="button" aria-expanded="${lpOpen}" title="タップ（クリック）で REI-NSB と WA2015 の値を比較">
    ${head}
    <b>${nsbChip(lp)} ${nsbLabel(b.v)} <small>mag/arcsec²（${src}）</small></b>
    ${lpCompareHtml(lp)}
  </div>`;
}
// 2つのデータの比較。値はどちらも換算しないそのままの NSB。
// REI-NSB が無いところは差の代わりに、カードの値（WA2015 を REI-NSB 相当に換算したもの）を出す
function lpCompareHtml(lp) {
  const val = (v, none = "データなし") =>
    v == null ? `<small>${none}</small>` : `<span class="nsb" style="--c:${nsbCss(v)};--t:${inkOn(nsbRgb(v))}">${v.toFixed(2)}</span>`;
  const row = (name, note, v) => `<tr><th>${name}<small>${note}</small></th><td>${v}</td></tr>`;
  let last = "";
  if (lp.rei != null && lp.wa != null) {
    const d = lp.wa - lp.rei;
    last = row("差", "WA2015 − REI-NSB", `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(2)}`);
  } else if (lp.wa != null) {
    last = row("換算値", "WA2015 を REI-NSB 相当に", val(waToRei(lp.wa)));
  }
  return `<table class="mp-tbl lp-detail"${lpOpen ? "" : " hidden"}>
      ${row("REI-NSB", "2024年・全天", val(lp.rei))}
      ${row("WA2015", "2014年・天頂", val(lp.wa, lp.err ? "読み込めませんでした" : undefined))}
      ${last}
    </table>`;
}

// 路面（雪・凍結）: d が null なら取得中、false なら予報を取れなかった
function roadKv(s, info, d) {
  const head = `<span>路面（雪・凍結）</span>`;
  if (d === false) return `<div class="kv" id="sumRoad">${head}<b><small>予報を取得できず</small></b></div>`;
  if (!d) return `<div class="kv" id="sumRoad">${head}<b><small>読み取り中…</small></b></div>`;
  const r = roadRisk(d, info, jmaSnowCached(s.lat, s.lng));
  return `<div class="kv road" id="sumRoad" title="${esc(roadTooltip(r))}" tabindex="0" role="button" aria-expanded="false">${head}<b>${r.label}</b><pre class="road-detail" hidden>${esc(roadTooltip(r))}</pre></div>`;
}

// 現在地から車で（OSRM の経路。渋滞・通行止めは考えない目安）
function driveKv(s) {
  const head = `<span>現在地から車で</span>`;
  const box = (b, title = "") => `<div class="kv" id="sumDrive"${title ? ` title="${esc(title)}"` : ""}>${head}<b>${b}</b></div>`;
  if (!state.here) return box(`<small>現在地が未取得</small>`);
  const r = driveCached(state.here, s);
  if (r === undefined) return box(`<small>計算中…</small>`);
  if (!r.ok) return box(`<small>${r.noRoute ? "車の経路なし" : "取得できず"}</small>`);
  return box(`約${fmtDuration(r.min)} <small>${Math.round(r.km).toLocaleString()} km</small>`,
    "OpenStreetMap の道路データによる経路検索（OSRM）の目安です。渋滞・冬の通行止めは考えていません。");
}

function astroHtml(s, info, d) {
  return `<div class="sum-grid">
    ${nsbKv(s.lp)}
    <div class="kv"><span>標高</span><b>${d?.elevation != null ? `${Math.round(d.elevation).toLocaleString()} m` : "—"}</b></div>
    ${darkKv(s, info)}
    ${roadKv(s, info, d)}
    ${driveKv(s)}
  </div>`;
}

function modelMeans(d, from, to) {
  return MODELS.map((m) => ({ ...m, v: meanBetween(d.times, d.series[m.id].cloud_cover, from, to) }));
}

function verdictHtml(d, info) {
  const ms = modelMeans(d, info.dusk, info.dawn);
  const vals = ms.filter((m) => m.v != null);
  if (!vals.length) return `<div class="verdict">この夜はまだ予報の範囲外です。</div>`;
  // 夜の途中までしか無いモデル（MSM など）の重みが偏らないよう、時間ごとに重み付き平均してから夜の平均を取る
  const avg = meanBetween(d.times, weightedCloud(d), info.dusk, info.dawn);
  const spread = Math.max(...vals.map((m) => m.v)) - Math.min(...vals.map((m) => m.v));
  const mood = cloudLevel(avg);
  // MSM が途中までしか無い夜は、平均を補正していることを書く（1時間も無い海外などは補正しない）
  const msm = d.series.jma_msm.cloud_cover;
  const filled = msm.some((v) => v != null) && d.times.some((t, i) => t >= info.dusk && t <= info.dawn && msm[i] == null);
  const agree = vals.length < 2 ? "" : spread >= 40 ? `<span class="warn">モデル間で予想が大きく割れています（差 ${Math.round(spread)}%）</span>` : spread >= 20 ? `<span>モデル間の差 ${Math.round(spread)}%</span>` : `<span>${vals.length}モデルがおおむね一致</span>`;
  return `<div class="verdict ${mood.cls}">
    <div class="v-main"><b>${mood.label}</b><span>暗い時間の平均雲量 <strong>${Math.round(avg)}%</strong></span>${mood.cls === "fair" ? "<span>外れることも多い</span>" : ""}${agree}</div>
    <div class="v-models">${ms.map((m) => `<span>${m.label} <b>${m.v == null ? "—" : Math.round(m.v) + "%"}</b></span>`).join("")}</div>${filled ? `\n    <div class="v-note">MSM が届かない時間があるので、平均は4モデルがそろう夜に合わせて低めに補正しています。</div>` : ""}
  </div>`;
}

function heatmapHtml(d, info) {
  const s = state.sel;
  const start = Math.floor(info.sunset.getTime() / HOUR) * HOUR;
  const end = Math.ceil(info.sunrise.getTime() / HOUR) * HOUR;
  const idx = [];
  d.times.forEach((t, i) => {
    if (t.getTime() >= start && t.getTime() <= end) idx.push(i);
  });
  if (!idx.length) return `<div class="loading-line">この夜の予報データがありません。</div>`;
  const T = idx.map((i) => d.times[i]);
  const hours = T.map((t) => jstParts(t).h);
  const colCls = (k) => (hours[k] === 0 ? ' class="midnight"' : "");

  const head = `<tr><th class="rl">${mdw(info.noon)}の夜</th>${T.map((t, k) => `<th${colCls(k)}>${hours[k]}</th>`).join("")}</tr>`;
  const sky = `<tr class="r-sky"><th class="rl">空</th>${T.map((t, k) => {
    const st = skyState(sunAlt(t, s.lat, s.lng));
    return `<td class="sky-${st}${hours[k] === 0 ? " midnight" : ""}" title="${SKY_LABEL[st]}"><span class="sr-only">${SKY_LABEL[st]}</span></td>`;
  }).join("")}</tr>`;
  const frac = info.moon.fraction;
  const moon = `<tr class="r-moon"><th class="rl">月 <small>${Math.round(frac * 100)}%</small></th>${T.map((t, k) => {
    const a = moonAlt(t, s.lat, s.lng);
    const mid = hours[k] === 0 ? " midnight" : "";
    return a > 0
      ? `<td class="moon-up${mid}" style="--a:${(0.18 + 0.75 * frac) * clamp(a / 30, 0.35, 1)}" title="月の高度 ${Math.round(a)}°">${Math.round(a)}°</td>`
      : `<td class="${mid.trim()}"></td>`;
  }).join("")}</tr>`;

  const cell = (v, k) => {
    const mid = hours[k] === 0 ? " midnight" : "";
    if (v == null) return `<td class="na${mid}">·</td>`;
    const r = Math.round(v);
    return `<td class="c${mid}" style="--c:${cloudColor(r)};--t:${inkOn(cloudRgb(r))}">${r}</td>`;
  };
  const rowsHtml = [];
  for (const m of MODELS) {
    const ser = d.series[m.id];
    rowsHtml.push(`<tr class="r-model"><th class="rl">${m.label}</th>${idx.map((i, k) => cell(ser.cloud_cover[i], k)).join("")}</tr>`);
    if (settings.showLayers) {
      for (const [v, lbl] of [["cloud_cover_high", "上層"], ["cloud_cover_mid", "中層"], ["cloud_cover_low", "下層"]])
        rowsHtml.push(`<tr class="r-sub"><th class="rl">${lbl}</th>${idx.map((i, k) => cell(ser[v][i], k)).join("")}</tr>`);
    }
  }
  const avg = weightedCloud(d);
  rowsHtml.push(`<tr class="r-avg"><th class="rl" title="MSM を重くした平均（MSM が無い時間は低めに補正）">加重平均</th>${idx.map((i, k) => cell(avg[i], k)).join("")}</tr>`);

  // 地上の気象（MSM、なければ ECMWF）
  const pick = (v, i) => d.series.jma_msm[v][i] ?? d.series.ecmwf_ifs025[v][i];
  const wx = (lbl, v, fmt, cls) =>
    `<tr class="r-wx"><th class="rl">${lbl}</th>${idx.map((i, k) => {
      const x = pick(v, i);
      const mid = hours[k] === 0 ? " midnight" : "";
      return `<td class="${(x != null && cls ? cls(x) : "") + mid}">${x == null ? "·" : fmt(x)}</td>`;
    }).join("")}</tr>`;
  rowsHtml.push(wx("気温 ℃", "temperature_2m", (x) => Math.round(x)));
  rowsHtml.push(wx("湿度 %", "relative_humidity_2m", (x) => Math.round(x), (x) => (x >= 90 ? "dew" : "")));
  rowsHtml.push(wx("風速 m/s", "wind_speed_10m", (x) => Math.round(x), (x) => (x >= 8 ? "windy" : "")));

  return `<div class="heat-wrap"><table class="heat">${head}${sky}${moon}${rowsHtml.join("")}</table></div>
    <div class="heat-foot">
      <label class="switch small"><input type="checkbox" id="layersToggle"${settings.showLayers ? " checked" : ""}><span>上層・中層・下層の雲も表示</span></label>
      <span class="hl"><i class="sw sky-dark"></i>暗夜</span><span class="hl"><i class="sw sky-astro"></i>天文薄明</span><span class="hl"><i class="sw sky-civil"></i>薄明</span>
      <span class="hl"><i class="sw" style="background:${cloudColor(0)}"></i>快晴</span><span class="hl"><i class="sw" style="background:${cloudColor(100)}"></i>曇り</span>
      <span class="hl"><i class="sw dewsw"></i>湿度90%以上（夜露）</span>
    </div>`;
}

function sourcesHtml() {
  const jmaSrc = JMA_ENABLED ? `路面の積雪の実況: <a href="https://www.jma.go.jp/bosai/snow/" target="_blank" rel="noopener">気象庁「今後の雪」</a>の解析積雪深（出典: 気象庁ホームページ）。` : "";
  return `<p class="sources">雲量・気温など: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>（ECMWF IFS 0.25° / NOAA GFS / DWD ICON / 気象庁 MSM、CC BY 4.0）。一覧・地図ピンの雲量は、予報まとめと同じ加重平均（MSM を重くした平均）。月・薄明は計算値。${jmaSrc}路面の判定はスポット地点だけの目安です。途中の峠・冬季閉鎖・チェーン規制は道路情報で確認してください。</p>`;
}

// ---------- URL ハッシュ（再読み込みしても同じ表示に戻る） ----------
let lastHash = "";
function writeHash() {
  const p = new URLSearchParams();
  if (state.sel) p.set("p", `${state.sel.lat.toFixed(5)},${state.sel.lng.toFixed(5)}`);
  if (state.night) p.set("n", state.night);
  if (state.tab !== "summary") p.set("t", state.tab);
  lastHash = "#" + p.toString();
  history.replaceState(null, "", lastHash === "#" ? location.pathname : lastHash);
}
function restoreFromHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const nRaw = p.get("n");
  const n = nRaw == null ? 0 : +nRaw;
  let nightChanged = false;
  if (Number.isInteger(n) && n >= 0 && n < state.nights.length && n !== state.night) {
    state.night = n;
    nightChanged = true;
    renderNights();
  }
  const t = p.get("t") || "summary";
  if ($(`#tabs [data-tab="${t}"]`)) {
    state.tab = t;
    markTabs(t);
    $$(".tab-body .tab").forEach((el) => (el.hidden = el.dataset.tab !== t));
  }
  const pos = p.get("p");
  if (pos) {
    const [lat, lng] = pos.split(",").map(Number);
    if (isFinite(lat) && isFinite(lng)) {
      const s = state.spots.find((x) => Math.abs(x.lat - lat) < 2e-5 && Math.abs(x.lng - lng) < 2e-5) || { custom: true, name: "地図上の地点", lat, lng, addr: "", pref: "" };
      state.sel = s;
      markSelectedOnMap();
      $$("#spotList .spot.selected").forEach((el) => el.classList.remove("selected"));
      if (!s.custom) $(`#spotList [data-i="${s.i}"]`)?.classList.add("selected");
      mapMoved = true;
      map?.jumpTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 7) });
      if (nightChanged) {
        computeNightClouds();
        renderList();
        updateMapData();
      }
      renderDetail();
      if (isMobile()) setView("detail");
      return;
    }
  }
  if (state.sel) clearDetail();
  if (nightChanged) onNightChange();
}

// ---------- 起動 ----------
init().catch((e) => {
  console.error(e);
  toast("読み込みに失敗しました: " + e.message);
});
