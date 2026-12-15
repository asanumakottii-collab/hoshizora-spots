// 「取り込み・書き出し」ダイアログ（Web公開版）
import { listSpots, mergeSpots, replaceAll, exportData, isExportData, samePlace } from "./spotstore.js";
import { parseImport, extractKmz } from "./importer.js";
import { hasApiBase, helperStatus, resolveMapUrl, fetchGmapsList } from "./helper.js";
import { parseLocation } from "./spotdialog.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const LISTS_KEY = "hsc:gmapsLists";
const CLUB_URL = "data/club_spots.json";

const savedLists = () => {
  try {
    return JSON.parse(localStorage.getItem(LISTS_KEY) || "[]");
  } catch {
    return [];
  }
};
const saveLists = (v) => {
  try {
    localStorage.setItem(LISTS_KEY, JSON.stringify(v.slice(0, 10)));
  } catch {
    /* ignore */
  }
};

let onChange = () => {};
let busy = false;
let undo = null; // 直前の取り込み・削除を取り消すための、操作前の一覧
let undoLabel = "取り込みを取り消しました";

export function initImportDialog({ onChanged }) {
  onChange = onChanged;
  const dlg = $("#ioDlg");
  $("#ioClose").addEventListener("click", () => dlg.close());
  $("#ioListGo")?.addEventListener("click", () => importList($("#ioListUrl").value));
  $("#ioListUrl")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      importList($("#ioListUrl").value);
    }
  });
  $("#ioLists")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-reimport]");
    if (b) importList(b.dataset.reimport);
    const d = e.target.closest("[data-forget]");
    if (d) {
      saveLists(savedLists().filter((x) => x.url !== d.dataset.forget));
      renderLists();
    }
  });
  $("#ioFile").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return result(`<span class="err">ファイルが大きすぎます（5MBまで）</span>`);
    if (/\.kmz$/i.test(f.name)) {
      return withBusy(async () => {
        const kml = await extractKmz(await f.arrayBuffer());
        await doImportText(kml, f.name.replace(/\.kmz$/i, ".kml"), `ファイル「${f.name}」`);
      });
    }
    const text = await f.text();
    if (text.startsWith("PK\u0003\u0004")) {
      return withBusy(async () => {
        const kml = await extractKmz(await f.arrayBuffer());
        await doImportText(kml, "doc.kml", `ファイル「${f.name}」`);
      });
    }
    importText(text, f.name, `ファイル「${f.name}」`);
  });
  $("#ioPasteGo").addEventListener("click", () => importText($("#ioPaste").value, "", "貼り付けた内容"));
  $("#ioClubGo").addEventListener("click", importClub);
  $("#ioClubMake").addEventListener("toggle", (e) => e.target.open && renderPicker());
  $("#ioPick").addEventListener("change", updatePickCount);
  $("#ioPickAll").addEventListener("click", () => setAllPicks(true));
  $("#ioPickNone").addEventListener("click", () => setAllPicks(false));
  $("#ioClubSave").addEventListener("click", saveClub);
  $("#ioSave").addEventListener("click", saveFile);
  $("#ioCopy").addEventListener("click", copyText);
  $("#ioShare").addEventListener("click", shareFile);
  $("#ioClear").addEventListener("click", clearAll);
  $("#ioResult").addEventListener("click", (e) => {
    if (e.target.closest("[data-undo]") && undo) {
      replaceAll(undo);
      undo = null;
      onChange();
      if ($("#ioClubMake").open) renderPicker();
      result(undoLabel);
    }
  });
}

export async function openImportDialog() {
  const dlg = $("#ioDlg");
  result("");
  renderLists();
  $("#ioShare").hidden = !canShareFiles();
  dlg.showModal();
  checkClub();
  const sec = $("#ioGmapsSec");
  if (sec) {
    if (!hasApiBase()) sec.hidden = true;
    else sec.hidden = !(await helperStatus());
  }
}

function renderLists() {
  const box = $("#ioLists");
  if (!box) return;
  const ls = savedLists();
  box.innerHTML = ls.length
    ? `<div class="io-sub">前に取り込んだリスト（もう一度取り込むと、新しく増えた場所だけ追加します）</div><ul class="io-lists">${ls
        .map(
          (x) => `<li><span class="io-lt">${esc(x.title)}</span><span class="muted">${x.count} か所・${new Date(x.at).toLocaleDateString("ja-JP")}</span>
          <button type="button" class="chip-btn small" data-reimport="${esc(x.url)}">もう一度取り込む</button>
          <button type="button" class="link-btn" data-forget="${esc(x.url)}" title="この一覧から外す（スポットは消えません）">外す</button></li>`,
        )
        .join("")}</ul>`
    : "";
}

function result(html) {
  const el = $("#ioResult");
  el.innerHTML = html;
  el.hidden = !html;
  if (html) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

// 取り込みの結果をまとめて表示
function report(label, r, extra = []) {
  const upd = r.updated?.length || 0;
  const parts = [];
  if (r.added.length) parts.push(`<b>${r.added.length} か所</b>を追加しました`);
  else if (upd) parts.push(`登録済み <b>${upd} か所</b>の地域・住所を補完しました`);
  else parts.push("追加できる新しい場所はありませんでした");
  if (r.dup.length) {
    parts.push(
      r.added.length && upd
        ? `登録済みと同じ場所 ${r.dup.length} か所は飛ばしました（うち ${upd} か所の地域・住所を補完）`
        : `登録済みと同じ場所 ${r.dup.length} か所は飛ばしました`,
    );
  }
  if (r.bad.length) parts.push(`座標や名前が正しくない ${r.bad.length} 件は飛ばしました`);
  const lines = [`<div>${esc(label)}：${parts.join("。")}。</div>`, ...extra];
  if (r.added.length || upd) {
    undo = r.before;
    undoLabel = "取り込みを取り消しました";
    lines.push(`<div><button type="button" class="link-btn" data-undo>この取り込みを取り消す</button></div>`);
  }
  result(lines.join(""));
  if (r.added.length || upd) {
    onChange();
    if ($("#ioClubMake").open) renderPicker();
  }
}

async function withBusy(fn) {
  if (busy) return;
  busy = true;
  document.body.classList.add("io-busy");
  try {
    await fn();
  } catch (e) {
    result(`<span class="err">${esc(e.message || String(e))}</span>`);
  } finally {
    busy = false;
    document.body.classList.remove("io-busy");
  }
}

// ---- Googleマップのリスト（Cloudflare Worker 中継） ----
function importList(raw) {
  const url = (raw || "").trim();
  return withBusy(async () => {
    if (!url) throw new Error("リストの共有リンクを貼り付けてください");
    if (!/^https?:\/\//i.test(url)) throw new Error("https:// で始まるリンクを貼り付けてください");
    result(`<span class="muted">Googleマップのリストを読み込み中…</span>`);
    const j = await fetchGmapsList(url);
    const r = mergeSpots(j.spots);
    saveLists([{ url, title: j.title, count: j.spots.length, at: Date.now() }, ...savedLists().filter((x) => x.url !== url)]);
    renderLists();
    $("#ioListUrl").value = "";
    report(`リスト「${j.title}」（${j.spots.length} か所）`, r);
  });
}

// ---- ファイル・貼り付け ----
function importText(text, filename, label) {
  return withBusy(() => doImportText(text, filename, label));
}
async function doImportText(text, filename, label) {
  const p = parseImport(text, filename);
  if (!p.items.length && !p.unresolved.length) {
    throw new Error(
      p.kind === "空"
        ? "取り込む内容がありません"
        : "場所を読み取れませんでした。1行に1か所ずつ、GoogleマップのURL・座標（35.12, 138.45）・「名前, 緯度, 経度」のどれかを書いてください。",
    );
  }
  const extra = [];
  if (p.unresolved.length) {
    if (await helperStatus()) {
      let n = 0;
      for (const u of p.unresolved) {
        result(`<span class="muted">共有リンクを展開中… ${++n}/${p.unresolved.length}</span>`);
        try {
          const loc = parseLocation(await resolveMapUrl(u.url));
          if (loc) p.items.push({ name: u.name || loc.name || `${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}`, lat: loc.lat, lng: loc.lng });
          else p.skipped.push(u.line);
        } catch {
          p.skipped.push(u.line);
        }
      }
    } else {
      extra.push(
        `<div class="warn">短い共有リンク（maps.app.goo.gl）${p.unresolved.length} 件はブラウザから直接読み取れませんでした。リンクを開いた先の長いURL（google.com/maps/…）か、Googleマップで場所を長押しして出る座標（35.12345, 138.12345）を貼るか、サイトで地名を検索して登録してください。</div>`,
      );
    }
  }
  if (p.skipped.length) {
    extra.push(
      `<details class="io-skipped"><summary>読み取れなかった行 ${p.skipped.length} 件</summary><ul>${p.skipped
        .slice(0, 30)
        .map((x) => `<li>${esc(typeof x === "string" ? x : JSON.stringify(x)).slice(0, 120)}</li>`)
        .join("")}</ul></details>`,
    );
  }
  const r = mergeSpots(p.items);
  report(`${label}（${p.kind}）`, r, extra);
  if (r.added.length && label === "貼り付けた内容") $("#ioPaste").value = "";
}

// ---- 天文部共有リスト（data/club_spots.json） ----
let club = null;
export async function peekClubList() {
  if (club === null) {
    try {
      const r = await fetch(CLUB_URL, { cache: "no-cache" });
      const j = r.ok ? await r.json() : null;
      club = isExportData(j) && j.spots.length ? j : false;
    } catch {
      club = false;
    }
  }
  return club || null;
}
export async function importClubQuick() {
  const c = await peekClubList();
  if (!c) return null;
  const r = mergeSpots(c.spots);
  if (r.added.length || r.updated?.length) onChange();
  return r;
}
async function checkClub() {
  await peekClubList();
  renderClub();
}
function renderClub() {
  $("#ioClubHave").hidden = !club;
  $("#ioClubNone").hidden = !!club;
  if (club) $("#ioClubInfo").textContent = `${club.spots.length} か所${club.exported ? `（${new Date(club.exported).toLocaleDateString("ja-JP")} 時点）` : ""}`;
  if ($("#ioClubMake").open) renderPicker();
}
function importClub() {
  return withBusy(async () => {
    if (!club) throw new Error("天文部共有リストがありません");
    report("天文部共有リスト", mergeSpots(club.spots));
  });
}

// 管理者向け：自分のスポットから選んで club_spots.json を書き出す
const inClub = (s) => !!club && club.spots.some((c) => samePlace(c, s));
function renderPicker() {
  const spots = listSpots();
  $("#ioPick").innerHTML = spots.length
    ? spots
        .map(
          (s) => `<li><label><input type="checkbox" data-id="${esc(s.id)}"${!club || inClub(s) ? " checked" : ""}>
          <span class="io-pn">${esc(s.name)}</span>${inClub(s) ? `<span class="io-tag">共有中</span>` : ""}</label></li>`,
        )
        .join("")
    : `<li class="io-pick-empty">登録したスポットがありません。先にスポットを追加・取り込みしてください。</li>`;
  const lost = club ? club.spots.filter((c) => !spots.some((s) => samePlace(c, s))).length : 0;
  $("#ioPickWarn").hidden = !lost;
  $("#ioPickWarn").textContent = lost
    ? `今の共有リストのうち ${lost} か所は、あなたのスポットに入っていないので、書き出すとリストから外れます。残すときは、先に上の「取り込む」を押してください。`
    : "";
  updatePickCount();
}
const pickedSpots = () => {
  const ids = new Set([...$("#ioPick").querySelectorAll("input:checked")].map((x) => x.dataset.id));
  return listSpots().filter((s) => ids.has(s.id));
};
function updatePickCount() {
  const n = pickedSpots().length, all = listSpots().length;
  $("#ioPickCount").textContent = all ? `${n} / ${all} か所を選択中` : "";
  $("#ioClubSave").textContent = n ? `選んだ ${n} か所を club_spots.json に書き出す` : "club_spots.json を書き出す";
  $("#ioClubSave").disabled = !n;
}
function setAllPicks(on) {
  $("#ioPick").querySelectorAll("input").forEach((x) => (x.checked = on));
  updatePickCount();
}
function saveClub() {
  return withBusy(async () => {
    const picked = pickedSpots();
    if (!picked.length) throw new Error("共有リストに入れるスポットを選んでください");
    const data = exportData(picked);
    download(new File([JSON.stringify(data, null, 1)], "club_spots.json", { type: "application/json" }));
    result(
      `<div><b>club_spots.json</b>（${picked.length} か所）をダウンロードしました。</div><div>GitHub リポジトリの <b>data/club_spots.json</b> をこのファイルで置き換えると、部員の画面の「天文部共有リスト」に反映されます。</div>`,
    );
  });
}

// ---- 書き出し ----
const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
};
const exportFile = () => {
  const text = JSON.stringify(exportData(), null, 1);
  return new File([text], `hoshizora-spots-${stamp()}.json`, { type: "application/json" });
};
function ensureSpots() {
  if (!listSpots().length) {
    result(`<span class="err">書き出すスポットがありません</span>`);
    return false;
  }
  return true;
}
function download(f) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(f), download: f.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10e3);
}
function saveFile() {
  if (!ensureSpots()) return;
  const f = exportFile();
  download(f);
  result(`「${esc(f.name)}」（${listSpots().length} か所）を保存しました。ほかの人は、このファイルを「ファイルを選ぶ」から取り込めます。`);
}
async function copyText() {
  if (!ensureSpots()) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(exportData()));
    result(`${listSpots().length} か所をコピーしました。LINE などに貼って送り、受け取った人は「貼り付けた内容を取り込む」で取り込めます。`);
  } catch {
    result(`<span class="err">コピーできませんでした。「ファイルに保存」を使ってください。</span>`);
  }
}
const canShareFiles = () => {
  try {
    return !!navigator.canShare?.({ files: [new File(["{}"], "x.json", { type: "application/json" })] });
  } catch {
    return false;
  }
};
async function shareFile() {
  if (!ensureSpots()) return;
  try {
    await navigator.share({ files: [exportFile()], title: "星空スポット" });
  } catch (e) {
    if (e.name !== "AbortError") result(`<span class="err">共有できませんでした（${esc(e.message)}）</span>`);
  }
}

function clearAll() {
  const n = listSpots().length;
  if (!n) return result("登録されているスポットはありません");
  if (!confirm(`登録した ${n} か所をすべて削除しますか？\n先に「ファイルに保存」でバックアップしておくと、あとで取り込み直せます。`)) return;
  undo = listSpots();
  undoLabel = "削除を取り消して元に戻しました";
  replaceAll([]);
  onChange();
  if ($("#ioClubMake").open) renderPicker();
  result(`${n} か所を削除しました。<button type="button" class="link-btn" data-undo>元に戻す</button>`);
}
