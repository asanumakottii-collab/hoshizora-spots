// 中継 API（Cloudflare Worker）の呼び出し（共有版 Web 用）
// index.html の <meta name="api-base" content="https://hoshizora-api.xxxx.workers.dev"> が
// 設定されているときに Googleマップのリスト取り込み・短縮リンク展開を有効化する。
const API_BASE = (document.querySelector('meta[name="api-base"]')?.content || "").trim().replace(/\/+$/, "");

export const hasApiBase = () => !!API_BASE;

let statusPromise = null;
export function helperInfo() {
  if (!API_BASE) return Promise.resolve(null);
  statusPromise ??= fetch(`${API_BASE}/api/status`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j && j.ok ? j : null))
    .catch(() => null);
  return statusPromise;
}

export const helperStatus = () => helperInfo().then((j) => !!j?.gmaps);

export const NO_HELPER_MSG =
  "短い共有リンクや Googleマップのリスト取り込みは、中継 API が未設定のため使えません。";

async function getJson(path) {
  if (!API_BASE) throw new Error(NO_HELPER_MSG);
  const r = await fetch(`${API_BASE}/${path}`, { cache: "no-store" });
  const j = await r.json().catch(() => ({ ok: false, error: `応答を読み取れませんでした（HTTP ${r.status}）` }));
  if (!r.ok || !j.ok) throw new Error(j.error || "取得に失敗しました");
  return j;
}

export async function resolveMapUrl(url) {
  if (!(await helperStatus())) throw new Error(NO_HELPER_MSG);
  return (await getJson(`api/resolve-map-url?url=${encodeURIComponent(url)}`)).url;
}

export async function fetchGmapsList(url) {
  if (!(await helperStatus())) throw new Error(NO_HELPER_MSG);
  return getJson(`api/gmaps-list?url=${encodeURIComponent(url)}`);
}
