// 地名・施設名の検索（APIキー不要）
//  - Photon (komoot / OpenStreetMap): 峠・展望台・駐車場・キャンプ場などの地物
//  - 国土地理院 地名検索・逆ジオコーダ: 住所・地名・都道府県補完
// JIS X 0401 順（01 北海道 〜 47 沖縄県）
export const PREFS = (
  "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 " +
  "新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 " +
  "奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 " +
  "熊本県 大分県 宮崎県 鹿児島県 沖縄県"
).split(" ");

// 住所文字列から都道府県名を抽出（郵便番号付き・逆順の住所にも対応）
export const prefOf = (addr) => (addr && PREFS.find((p) => addr.includes(p))) || "";

// 日本国内の座標から都道府県＋町字名を取得（地図クリック・URL追加時の地域名補完用）
export async function reversePref(lat, lng) {
  if (!(lat > 20 && lat < 46 && lng > 122 && lng < 154)) return "";
  try {
    const r = await fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}`);
    if (!r.ok) return "";
    const res = (await r.json())?.results;
    const code = parseInt(String(res?.muniCd || "").slice(0, 2), 10);
    const pref = code >= 1 && code <= 47 ? PREFS[code - 1] : "";
    if (!pref) return "";
    const lv = String(res?.lv01Nm || "").trim();
    return lv && lv !== "－" && lv !== "不明" ? `${pref}${lv}` : pref;
  } catch {
    return "";
  }
}

const TYPE = {
  mountain_pass: "峠", peak: "山頂", saddle: "鞍部", volcano: "火山", parking: "駐車場", viewpoint: "展望地",
  beach: "海岸", cape: "岬", camp_site: "キャンプ場", caravan_site: "オートキャンプ場", picnic_site: "ピクニック場",
  park: "公園", nature_reserve: "自然保護区", lake: "湖", reservoir: "貯水池", dam: "ダム", observatory: "天文台",
  attraction: "観光地", museum: "博物館", station: "駅", toilets: "トイレ", locality: "地名", village: "集落",
  hamlet: "集落", town: "町", city: "市", plateau: "高原", ski: "スキー場", winter_sports: "スキー場",
  hotel: "宿", guest_house: "宿", alpine_hut: "山小屋", wilderness_hut: "避難小屋", island: "島", bay: "湾",
  rest_area: "休憩所", services: "サービスエリア", bus_stop: "バス停", theme_park: "観光施設",
};

const norm = (s) => (s || "").replace(/[\s　・]/g, "").toLowerCase();
const dist = (a, b) => {
  const R = 6371e3, r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

async function photon(q, center) {
  const p = new URLSearchParams({ q, limit: "8" });
  if (center) {
    p.set("lat", center.lat.toFixed(3));
    p.set("lon", center.lng.toFixed(3));
  }
  const r = await fetch(`https://photon.komoot.io/api/?${p}`);
  if (!r.ok) throw new Error(`Photon ${r.status}`);
  const j = await r.json();
  const ROADS = new Set(["highway", "railway", "route", "boundary", "power"]);
  const KEEP_HW = new Set(["rest_area", "services", "bus_stop"]);
  return (j.features || [])
    .filter((f) => f.properties?.name)
    .filter((f) => !ROADS.has(f.properties.osm_key) || KEEP_HW.has(f.properties.osm_value))
    .map((f) => {
      const p = f.properties;
      const area = [p.state, p.county, p.city, p.district, p.locality].filter(Boolean);
      const uniq = area.filter((x, i) => area.indexOf(x) === i);
      return {
        name: p.name,
        lat: f.geometry.coordinates[1],
        lng: f.geometry.coordinates[0],
        type: TYPE[p.osm_value] || TYPE[p.osm_key] || "",
        area: uniq.join(" "),
        addr: uniq.join(""),
        src: "osm",
      };
    });
}

async function gsi(q) {
  const r = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`);
  if (!r.ok) throw new Error(`GSI ${r.status}`);
  const j = await r.json();
  return (j || []).map((x) => ({
    name: x.properties.title,
    lat: x.geometry.coordinates[1],
    lng: x.geometry.coordinates[0],
    type: "住所・地名",
    area: "",
    addr: /^(北海道|東京都|京都府|大阪府|\S{2,3}県)/.test(x.properties.title) ? x.properties.title : "",
    src: "gsi",
  }));
}

// 住所の最後の要素（「長野県南牧村野辺山」→「野辺山」）
const lastPart = (t) => t.split(/[都道府県市区町村郡]/).filter(Boolean).pop() || t;

export async function searchPlaces(query, center) {
  const q = query.trim();
  const nq = norm(q);
  const [a, b] = await Promise.allSettled([photon(q, center), gsi(q)]);
  if (a.status === "rejected" && b.status === "rejected") throw new Error("検索サービスに接続できませんでした");
  const osm = a.status === "fulfilled" ? a.value : [];
  const adr = b.status === "fulfilled" ? b.value : [];
  const hit = (r) => norm(r.name).includes(nq) || nq.includes(norm(r.name));
  const osmGood = osm.filter(hit), osmFuzzy = osm.filter((r) => !hit(r));
  // 国土地理院は部分一致で関係ない住所も返すので、名前か住所の末尾が検索語と重なるものだけ
  const adrGood = adr.filter((r) => hit(r) || nq.includes(norm(lastPart(r.name)))).slice(0, 6);
  const out = [];
  for (const r of [...osmGood, ...adrGood, ...osmFuzzy]) {
    if (out.some((x) => dist(x, r) < 200)) continue;
    out.push(r);
    if (out.length >= 10) break;
  }
  return out;
}
