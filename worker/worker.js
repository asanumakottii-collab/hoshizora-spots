// 星空スポット探索（共有版・GitHub Pages）用の中継 Cloudflare Worker
// 無料枠（1日10万リクエスト）で次の3機能を PC・スマホから利用可能にします:
//   - GET /api/status                  … 稼働確認
//   - GET /api/resolve-map-url?url=…   … Googleマップ短縮リンク（maps.app.goo.gl）の展開
//   - GET /api/gmaps-list?url=…        … Googleマップ「保存済み」共有リストの読み取り
//   - GET /api/jma?path=…              … 気象庁「今後の雪」解析積雪深の中継（エッジキャッシュ付き）
//
// デプロイ後、返ってきた URL（例: https://hoshizora-api.xxxx.workers.dev）を
// 共有版/index.html の <meta name="api-base" content="..."> に設定してください。

const DEFAULT_ORIGINS = [
  "https://asanumakottii-collab.github.io",
  "http://127.0.0.1:8780",
  "http://localhost:8780",
];

const UA = "Mozilla/5.0";
const SHORT_HOSTS = new Set(["maps.app.goo.gl", "goo.gl"]);
const MAP_HOSTS = new Set([
  "www.google.com", "google.com", "maps.google.com",
  "www.google.co.jp", "google.co.jp", "maps.google.co.jp",
]);
const LIST_API = "https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=ja&gl=jp&pb=!1m4!1s{id}!2e1!3m1!1e1!2e2!3e2!4i500!16b1";

const PREFS = (
  "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 " +
  "新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 " +
  "奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 " +
  "熊本県 大分県 宮崎県 鹿児島県 沖縄県"
).split(" ");

const JMA_BASE = "https://www.jma.go.jp/";
const JMA_ALLOWED = /^bosai\/jmatile\/data\/snow\/(?:targetTimes\.json|\d{14}\/none\/\d{14}\/surf\/snowd\/\d{1,2}\/\d{1,6}\/\d{1,6}\.png)$/;

function allowedOrigins(env) {
  const list = [...DEFAULT_ORIGINS];
  if (env?.ALLOWED_ORIGINS) {
    for (const s of String(env.ALLOWED_ORIGINS).split(",")) {
      const t = s.trim().replace(/\/+$/, "");
      if (t) list.push(t);
    }
  }
  return new Set(list);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return {};
  if (!allowedOrigins(env).has(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResp(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...cors,
    },
  });
}

function parseAllowedUrl(raw, allowShort = true) {
  let u;
  try {
    u = new URL((raw || "").trim());
  } catch {
    throw new Error("正しい URL ではありません");
  }
  if (u.protocol !== "https:") throw new Error("https:// の URL を指定してください");
  const host = u.hostname.toLowerCase();
  if (MAP_HOSTS.has(host) || (allowShort && SHORT_HOSTS.has(host))) return u;
  throw new Error("Googleマップの URL だけ受け付けます");
}

async function resolveMapUrl(rawUrl) {
  let cur = parseAllowedUrl(rawUrl, true);
  if (!SHORT_HOSTS.has(cur.hostname.toLowerCase())) return cur.href;
  for (let i = 0; i < 6; i++) {
    const res = await fetch(cur.href, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": UA },
    });
    const loc = res.headers.get("Location");
    if (res.status >= 300 && res.status < 400 && loc) {
      cur = parseAllowedUrl(new URL(loc, cur.href).href, true);
      if (!SHORT_HOSTS.has(cur.hostname.toLowerCase())) return cur.href;
      continue;
    }
    if (res.ok && res.url) {
      return parseAllowedUrl(res.url, true).href;
    }
    break;
  }
  return cur.href;
}

function extractListId(urlStr) {
  let m = urlStr.match(/\/maps\/placelists\/list\/([A-Za-z0-9_-]{8,})/);
  if (m) return m[1];
  m = urlStr.match(/!11m\d+!2s([A-Za-z0-9_-]{8,})/);
  if (m) return m[1];
  m = urlStr.match(/!2s([A-Za-z0-9_-]{8,})/);
  if (m) return m[1];
  try {
    const u = new URL(urlStr);
    const id = u.searchParams.get("list");
    if (id && /^[A-Za-z0-9_-]{8,}$/.test(id)) return id;
  } catch {
    /* ignore */
  }
  return null;
}

function u64String(raw) {
  try {
    return (BigInt(String(raw)) & 0xffffffffffffffffn).toString();
  } catch {
    return null;
  }
}

export function parseEntityListResponse(text, sourceUrl) {
  const nl = text.indexOf("\n");
  if (nl < 0) throw new Error("Googleマップのリスト形式を読み取れませんでした");
  // 64-bit CID 整数が IEEE-754 Number で丸められないよう事前に文字列化する
  const safeJson = text.slice(nl + 1).replace(/(\[\s*(?:null|-?\d+)\s*,\s*)(-?\d{16,20})(\s*\])/g, '$1"$2"$3');
  const data = JSON.parse(safeJson);
  const head = data?.[0];
  if (!Array.isArray(head) || !Array.isArray(head[8])) {
    throw new Error("リストの中身を読み取れませんでした（公開設定が「リンクを知っている全員」か確認してください）");
  }
  const title = String(head[4] || "Googleマップのリスト");
  const spots = [];
  for (const it of head[8]) {
    try {
      const loc = Array.isArray(it?.[1]) ? it[1] : [];
      const coords = loc[5];
      if (!Array.isArray(coords) || coords[2] == null || coords[3] == null) continue;
      const lat = Number(coords[2]);
      const lng = Number(coords[3]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      let addr = String(loc[4] || loc[2] || "");
      if (/^-?[\d.]+,\s*-?[\d.]+$/.test(addr)) addr = "";
      const name = String(it[2] || "");
      const note = String(it[3] || "");
      const isPin = !name || /^\d+°/.test(name);
      const ids = loc[6];
      const cid = Array.isArray(ids) && ids.length === 2 && ids[1] != null ? u64String(ids[1]) : null;
      const pref = PREFS.find((p) => addr.includes(p)) || "";
      spots.push({
        name: (isPin && note ? note : name) || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat: Math.round(lat * 1e6) / 1e6,
        lng: Math.round(lng * 1e6) / 1e6,
        addr,
        pref,
        note: isPin && note ? "" : note,
        ...(cid ? { cid } : {}),
      });
    } catch {
      continue;
    }
  }
  return { title, source: sourceUrl, spots };
}

async function fetchGmapsList(rawUrl) {
  let id = extractListId(rawUrl);
  let resolved = rawUrl;
  if (!id) {
    resolved = await resolveMapUrl(rawUrl);
    id = extractListId(resolved);
  }
  if (!id) {
    throw new Error("リストの共有リンクではないようです（Googleマップの「保存済み」でリストを開き、「共有」から取得したリンクを貼ってください）");
  }
  const res = await fetch(LIST_API.replace("{id}", encodeURIComponent(id)), {
    headers: { "User-Agent": UA },
  });
  if (!res.ok) throw new Error(`Googleマップからの取得に失敗しました（HTTP ${res.status}）`);
  return parseEntityListResponse(await res.text(), rawUrl);
}

async function handleJma(path, cors) {
  const clean = (path || "").replace(/^\/+/, "");
  if (!JMA_ALLOWED.test(clean)) {
    return jsonResp({ ok: false, error: "許可されていないパスです" }, 400, cors);
  }
  const isTimes = clean.endsWith("targetTimes.json");
  const ttl = isTimes ? 600 : 3600;
  const upstream = await fetch(JMA_BASE + clean, {
    headers: { "User-Agent": UA },
    cf: { cacheEverything: true, cacheTtl: ttl },
  });
  if (!upstream.ok) {
    return jsonResp({ ok: false, error: `気象庁から取得できませんでした（HTTP ${upstream.status}）` }, 502, cors);
  }
  const ctype = isTimes ? "application/json; charset=utf-8" : "image/png";
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": ctype,
      "Cache-Control": `public, max-age=${ttl}`,
      ...cors,
    },
  });
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (cors === null) {
      return new Response("Forbidden Origin", { status: 403 });
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "GET") {
      return jsonResp({ ok: false, error: "Method Not Allowed" }, 405, cors);
    }

    const u = new URL(request.url);
    try {
      if (u.pathname === "/api/status") {
        return jsonResp({ ok: true, app: "hoshizora-share", gmaps: true, jma: true, club_write: false }, 200, cors);
      }
      if (u.pathname === "/api/resolve-map-url") {
        const target = u.searchParams.get("url") || "";
        const resolved = await resolveMapUrl(target);
        return jsonResp({ ok: true, url: resolved }, 200, cors);
      }
      if (u.pathname === "/api/gmaps-list") {
        const target = u.searchParams.get("url") || "";
        const data = await fetchGmapsList(target);
        return jsonResp({ ok: true, ...data }, 200, cors);
      }
      if (u.pathname === "/api/jma") {
        return await handleJma(u.searchParams.get("path") || "", cors);
      }
      return jsonResp({ ok: false, error: "Not Found" }, 404, cors);
    } catch (e) {
      return jsonResp({ ok: false, error: e?.message || "処理に失敗しました" }, 400, cors);
    }
  },
};
