// 現在地からスポットまでの車の所要時間（OSRM の経路検索、OpenStreetMap の道路データ）。
// 渋滞・冬の通行止めは考えない目安。現在地は約1km単位に丸めてから送る。
// フェリーを使う経路（神津島などの島）は「車で行けない」とみなす。
const API = "https://router.project-osrm.org/route/v1/driving/";

const round = (v, n) => Number(v).toFixed(n);
const key = (a, b) => `${round(a.lat, 2)},${round(a.lng, 2)}>${round(b.lat, 4)},${round(b.lng, 4)}`;
const cache = new Map(); // key → { at, value }
const pending = new Map();
const TTL_OK = 24 * 3600e3;
const TTL_ERR = 60e3;

// 同期で読む（まだ無ければ undefined）
export function driveCached(here, s) {
  const hit = cache.get(key(here, s));
  if (!hit) return undefined;
  return Date.now() - hit.at < (hit.value.ok ? TTL_OK : TTL_ERR) ? hit.value : undefined;
}

// → { ok: true, min, km } / { ok: false, noRoute?, error }
export async function fetchDrive(here, s) {
  const k = key(here, s);
  const hit = driveCached(here, s);
  if (hit !== undefined) return hit;
  if (pending.has(k)) return pending.get(k);
  const p = (async () => {
    let value;
    try {
      const url = `${API}${round(here.lng, 2)},${round(here.lat, 2)};${round(s.lng, 5)},${round(s.lat, 5)}?overview=false&steps=true`; // steps でフェリー区間の有無を見る
      const r = await fetch(url);
      const j = await r.json().catch(() => ({}));
      if (j.code === "NoRoute") value = { ok: false, noRoute: true, error: "経路なし" };
      else if (!r.ok || j.code !== "Ok" || !j.routes?.length) throw new Error(j.message || `OSRM ${r.status}`);
      else if (j.routes[0].legs.some((l) => l.steps.some((st) => st.mode === "ferry"))) value = { ok: false, noRoute: true, error: "フェリーが必要" };
      else value = { ok: true, min: j.routes[0].duration / 60, km: j.routes[0].distance / 1000 };
    } catch (e) {
      value = { ok: false, error: e.message };
    }
    cache.set(k, { at: Date.now(), value });
    pending.delete(k);
    return value;
  })();
  pending.set(k, p);
  return p;
}

// 「3時間15分」「45分」
export function fmtDuration(min) {
  const m = Math.max(1, Math.round(min / 5) * 5); // 目安なので5分単位
  const h = Math.floor(m / 60);
  return h ? `${h}時間${m % 60 ? `${m % 60}分` : ""}` : `${m}分`;
}
