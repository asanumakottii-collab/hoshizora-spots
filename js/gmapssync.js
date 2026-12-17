// 取り込んだ Googleマップのリストの自動更新
// 自分用と同じく、ページを開いたとき・10分以上ぶりに戻ったとき・開いている間30分ごとに読み直す。
// 増えた場所は追加し、Googleマップで消した場所は「手を加えていなければ」こちらからも消す（spotstore.js の syncList）。
import { savedLists, syncList, markListChecked } from "./spotstore.js";
import { helperStatus, fetchGmapsList } from "./helper.js";

const EVERY = 30 * 60e3; // 開いている間の間隔
const ON_RETURN = 10 * 60e3; // 戻ってきたときに読み直すまでの間
const MIN_GAP = 10 * 60e3; // 同じリストをこれより短い間隔では読み直さない（再読み込みを繰り返したときなど）

let running = null;
let lastTry = 0;

// 1つのリストを今すぐ読み直す（「取り込む」「今すぐ更新」から）
export function syncListNow(url) {
  return exclusive(() => syncOne(url));
}

// auto: 自動更新から。読み込んでいる間にリストが外されたり削除されたりしたら、何もしない
async function syncOne(url, auto = false) {
  try {
    const j = await fetchGmapsList(url);
    if (auto && !savedLists().some((l) => l.url === url)) return null;
    return syncList(url, j.title, j.spots);
  } catch (e) {
    markListChecked(url, e.message || String(e));
    throw e;
  }
}

// 取り込んだリストをまとめて確かめる。変わったリストの結果だけを返す
async function syncAll() {
  const due = savedLists().filter((l) => !(Date.now() - (l.checked || 0) < MIN_GAP));
  if (!due.length || !(await helperStatus())) return [];
  const out = [];
  for (const l of due) {
    try {
      const r = await syncOne(l.url, true);
      if (r && (r.added.length || r.removed.length || r.kept.length)) out.push(r);
    } catch {
      /* 読めなかったときは次の機会に。理由は取り込み画面の一覧に出す */
    }
  }
  return out;
}

// 手動の取り込みと自動更新が重ならないようにする
async function exclusive(fn) {
  while (running) await running.catch(() => {});
  running = fn();
  try {
    return await running;
  } finally {
    running = null;
  }
}

export function startListSync({ onSynced }) {
  const run = async () => {
    lastTry = Date.now();
    if (running || !savedLists().length) return;
    const rs = await exclusive(syncAll).catch(() => []);
    if (rs.length) onSynced(rs);
  };
  run();
  setInterval(() => {
    if (document.visibilityState === "visible") run();
  }, EVERY);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastTry > ON_RETURN) run();
  });
}

// 自動更新の結果を1行にまとめる
export function describeSync(rs) {
  const sum = (k) => rs.reduce((n, r) => n + r[k].length, 0);
  const a = sum("added"), d = sum("removed"), k = sum("kept");
  const who = rs.length === 1 ? `リスト「${rs[0].title}」` : `Googleマップのリスト ${rs.length} 件`;
  const parts = [];
  if (a) parts.push(`${a} か所を追加`);
  if (d) parts.push(`${d} か所を削除`);
  if (k) parts.push(`${k} か所はリストから消えましたが、手を加えてあるので残しました`);
  return `${who}を更新：${parts.join("・")}`;
}
