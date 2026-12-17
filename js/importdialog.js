// 「取り込み・書き出し」ダイアログ（Web公開版）
import { listSpots, mergeSpots, replaceAll, exportData, isExportData, savedLists, saveLists, forgetList, undoSync, listSpotCounts, removeList } from "./spotstore.js";
import { syncListNow } from "./gmapssync.js";
import { parseImport, extractKmz } from "./importer.js";
import { hasApiBase, helperStatus, resolveMapUrl } from "./helper.js";
import { parseLocation } from "./spotdialog.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const CLUB_URL = "data/club_spots.json";

let onChange = () => {};
let busy = false;
let undo = null; // 直前の取り込み・削除を取り消す処理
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
      forgetList(d.dataset.forget);
      renderLists();
      onChange();
    }
    const x = e.target.closest("[data-drop]");
    if (x) dropList(x.dataset.drop);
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
  $("#ioSave").addEventListener("click", saveFile);
  $("#ioCopy").addEventListener("click", copyText);
  $("#ioShare").addEventListener("click", shareFile);
  $("#ioClear").addEventListener("click", clearAll);
  $("#ioResult").addEventListener("click", (e) => {
    if (e.target.closest("[data-undo]") && undo) {
      undo();
      undo = null;
      renderLists();
      onChange();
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

const when = (t) => {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
// 自動更新の結果が出たとき（画面を開いていれば一覧を書き直す）
export function refreshListsView() {
  if ($("#ioDlg").open) renderLists();
}
function renderLists() {
  const box = $("#ioLists");
  if (!box) return;
  const ls = savedLists();
  box.innerHTML = ls.length
    ? `<div class="io-sub">取り込んだリスト</div><ul class="io-lists">${ls
        .map(
          (x) => `<li><span class="io-lt">${esc(x.title)}</span><span class="muted">${x.count} か所・${when(x.at)} に更新</span>
          <button type="button" class="chip-btn small" data-reimport="${esc(x.url)}">今すぐ更新</button>
          <button type="button" class="link-btn" data-forget="${esc(x.url)}" title="自動更新をやめる（取り込んだスポットは残ります）">外す</button>
          <button type="button" class="link-btn danger" data-drop="${esc(x.url)}" title="このリストで追加したスポットを削除し、自動更新もやめる">削除</button>${
            x.err ? `<span class="io-lerr">${when(x.checked)} は読み込めませんでした（${esc(x.err)}）</span>` : ""
          }</li>`,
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
    undo = () => replaceAll(r.before);
    undoLabel = "取り込みを取り消しました";
    lines.push(`<div><button type="button" class="link-btn" data-undo>この取り込みを取り消す</button></div>`);
  }
  result(lines.join(""));
  if (r.added.length || upd) onChange();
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
    let r;
    try {
      r = await syncListNow(url);
    } finally {
      renderLists();
    }
    $("#ioListUrl").value = "";
    reportList(r);
  });
}

// リストを削除（このリストで追加したスポットだけを消し、自動更新もやめる）
function dropList(url) {
  if (busy) return;
  const meta = savedLists().find((l) => l.url === url);
  if (!meta) return;
  const c = listSpotCounts(url);
  const lines = c.only
    ? [`リスト「${meta.title}」で追加した ${c.only} か所を削除しますか？`]
    : [`リスト「${meta.title}」で追加したスポットは、もう残っていません。リストを一覧から削除しますか？`];
  if (c.edited) lines.push(`（うち ${c.edited} か所は、名前・場所・メモを変えてあります）`);
  if (c.shared) lines.push(`ほかのリストにも入っている ${c.shared} か所は残します。`);
  lines.push("このリストの自動更新もやめます。取り込む前から登録していたスポットは消えません。");
  if (!confirm(lines.join("\n"))) return;
  const r = removeList(url);
  undo = () => {
    replaceAll(r.before);
    saveLists(r.beforeLists);
  };
  undoLabel = `リスト「${meta.title}」の削除を取り消して元に戻しました`;
  renderLists();
  onChange();
  result(
    `<div>リスト「${esc(meta.title)}」を削除しました${r.removed.length ? `（スポット <b>${r.removed.length} か所</b>を削除）` : ""}。<button type="button" class="link-btn" data-undo>元に戻す</button></div>`,
  );
}

// Googleマップのリストの取り込み・更新の結果
function reportList(r) {
  const parts = [];
  if (r.added.length) parts.push(`<b>${r.added.length} か所</b>を追加しました`);
  if (r.removed.length) parts.push(`リストから消えた <b>${r.removed.length} か所</b>を削除しました`);
  if (r.kept.length) parts.push(`リストから消えた ${r.kept.length} か所は、手を加えてあるので残しました`);
  if (!parts.length) parts.push(r.updated.length ? `登録済み <b>${r.updated.length} か所</b>の地域・住所を補完しました` : "変わった場所はありませんでした");
  if (r.dup.length) parts.push(`登録済みの ${r.dup.length} か所はそのままです`);
  if (r.skipped.length) parts.push(`自分で消した ${r.skipped.length} か所は戻していません`);
  if (r.bad.length) parts.push(`座標や名前が正しくない ${r.bad.length} 件は飛ばしました`);
  const lines = [`<div>${esc(`リスト「${r.title}」（${r.added.length + r.dup.length + r.skipped.length + r.bad.length} か所）`)}：${parts.join("。")}。</div>`];
  if (r.changed) {
    undo = () => undoSync(r);
    undoLabel = "取り込みを取り消しました（取り消した場所は、次の自動更新でも戻しません）";
    lines.push(`<div><button type="button" class="link-btn" data-undo>この取り込みを取り消す</button></div>`);
    onChange();
  }
  result(lines.join(""));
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
}
function importClub() {
  return withBusy(async () => {
    if (!club) throw new Error("天文部共有リストがありません");
    report("天文部共有リスト", mergeSpots(club.spots));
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
  const ls = savedLists();
  const also = ls.length ? `\n取り込んだGoogleマップのリスト（${ls.length} 件）の自動更新もやめます。` : "";
  if (!confirm(`登録した ${n} か所をすべて削除しますか？${also}\n先に「ファイルに保存」でバックアップしておくと、あとで取り込み直せます。`)) return;
  const prev = listSpots();
  undo = () => {
    replaceAll(prev);
    saveLists(ls);
  };
  undoLabel = "削除を取り消して元に戻しました";
  replaceAll([]);
  saveLists([]);
  renderLists();
  onChange();
  result(`${n} か所を削除しました。<button type="button" class="link-btn" data-undo>元に戻す</button>`);
}
