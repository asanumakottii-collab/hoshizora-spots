// 路面（雪・凍結）の判定。4モデルの予報と気象庁の解析積雪深（実況）から、その夜の路面の危険度を出す。
// 画面には触らない純粋な関数だけ（確かめやすいように）。
//
// 見る時間帯 W: 日没の2時間前〜日の出の1時間後（行き・滞在・帰りの運転を含める）
// モデルごとの段階:
//   3 雪道          W の降雪 ≥ 0.5cm / 積雪 ≥ 1cm / W の前72時間の降雪 ≥ 1cm
//   2 凍結しやすい  最低気温 ≤ 0℃ かつ 路面が濡れている（W の前24時間〜W の降水 ≥ 0.5mm）
//   1 局所凍結に注意 最低気温 ≤ 3℃（乾いていても橋の上・日陰・沢沿いは凍る）
//   0 兆候なし      どれにも当たらない（「安全」とは言わない）
// まとめ方: 票（モデルの重み。forecast.js の MODELS）が2票以上届いている段階のうち一番上。
// MSM は1つで2票になるので、MSM の段階より下にはならない。ほかのモデルは2つそろえば MSM より上に引き上げる
// （MSM には積雪の深さが無く、前からの積雪を見落とすので、MSM で下げることはしない）。
// 判定できるモデルが1つならその段階。
// 気象庁の実況で積雪があれば、72時間以内の夜は雪道、それより先の夜は少なくとも凍結しやすい。
import { MODELS } from "./forecast.js";

const HOUR = 3600e3;
const VOTES = 2; // この票数以上が届いている段階を採用する

export const ROAD_RULE = {
  before: 2 * HOUR, // 日没の何時間前から
  after: 1 * HOUR, // 日の出の何時間後まで
  snowBack: 72 * HOUR, // 降雪をさかのぼる長さ
  rainBack: 24 * HOUR, // 降水をさかのぼる長さ
  snowNight: 0.5, // W の降雪 cm
  snowDepth: 1, // 積雪 cm
  snowRecent: 1, // 前72時間の降雪 cm
  wet: 0.5, // 路面が濡れているとみなす降水 mm
  freeze: 0, // ℃
  chill: 3, // ℃
  coverage: 0.9, // この割合以上の時間にデータがあるモデルだけ使う
  jmaFresh: 72 * HOUR, // 気象庁の実況を「雪道」とみなす、解析時刻から W の始まりまでの長さ
};

export const ROAD_LEVELS = [
  { cls: "good", label: "雪・凍結の兆候なし", short: "兆候なし" },
  { cls: "mid", label: "局所凍結に注意", short: "局所凍結" },
  { cls: "poor", label: "凍結しやすい", short: "凍結しやすい" },
  { cls: "bad", label: "雪道", short: "雪道" },
];
const UNKNOWN = { cls: "na", label: "判定できず", short: "判定できず" };

// 代表として理由を出すモデルの順（日本の地形に細かい MSM を先に）
const PREFER = ["jma_msm", "ecmwf_ifs025", "icon_seamless", "gfs_seamless"];

const r1 = (v) => (Math.round(v * 10) / 10).toString();
const deg = (v) => `${Math.round(v) === 0 ? 0 : Math.round(v)}℃`.replace("-", "−");

// times の中で [from, to]（sum=true なら (from, to]）に入る時間の値をまとめる。
// 1時間ごとの予報なので、その範囲にあるはずの時間数に対してデータのある割合（cov）も出す。
function collect(times, vals, from, to, sum = false) {
  const lo = sum ? Math.floor(from / HOUR) + 1 : Math.ceil(from / HOUR);
  const hi = Math.floor(to / HOUR);
  const want = Math.max(0, hi - lo + 1);
  let have = 0, total = 0, min = Infinity, max = -Infinity;
  for (let i = 0; i < times.length; i++) {
    const h = +times[i] / HOUR;
    if (h < lo || h > hi) continue;
    const v = vals?.[i];
    if (v == null) continue;
    have++;
    total += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { cov: want ? have / want : 0, sum: total, min: have ? min : null, max: have ? max : null, have };
}

export function roadWindow(info) {
  return { from: +info.sunset - ROAD_RULE.before, to: +info.sunrise + ROAD_RULE.after };
}

// 1モデルの判定。必要なデータが足りなければ null（判定に使わない）
export function judgeModel(d, id, w) {
  const R = ROAD_RULE;
  const s = d.series[id];
  if (!s) return null;
  const T = collect(d.times, s.temperature_2m, w.from, w.to);
  const snowW = collect(d.times, s.snowfall, w.from, w.to, true);
  const snowB = collect(d.times, s.snowfall, w.from - R.snowBack, w.from, true);
  const wet = collect(d.times, s.precipitation, w.from - R.rainBack, w.to, true);
  const wetW = collect(d.times, s.precipitation, w.from, w.to, true);
  const depth = collect(d.times, s.snow_depth, w.from, w.to); // MSM には無い（あるモデルだけ兆候として使う）
  // 夜の気温・降雪・降水と、さかのぼりの降雪・降水がそろっていないモデルは使わない（緑を出さないため）
  if ([T, snowW, snowB, wet].some((x) => x.cov < R.coverage)) return null;

  const tmin = T.min;
  const depthCm = depth.max != null ? depth.max * 100 : null;
  let level, reasons;
  if (snowW.sum >= R.snowNight) [level, reasons] = [3, [`夜に降雪 ${r1(snowW.sum)}cm`]];
  else if (depthCm != null && depthCm >= R.snowDepth) [level, reasons] = [3, [`積雪 ${Math.round(depthCm)}cm`]];
  else if (snowB.sum >= R.snowRecent) [level, reasons] = [3, [`直前3日に降雪 ${r1(snowB.sum)}cm`]];
  else if (tmin <= R.freeze && wet.sum >= R.wet)
    [level, reasons] = [2, [`${wetW.sum >= R.wet ? "夜に降水" : "前日に降水"} ${r1(wet.sum)}mm`]];
  else if (tmin <= R.chill) [level, reasons] = [1, []];
  else [level, reasons] = [0, []];
  return { id, level, tmin, reasons, snowNight: snowW.sum, snowBefore: snowB.sum, wet: wet.sum, depth: depthCm };
}

// jma: undefined=取得中, null=範囲外（日本の外など）, {ok:false}=取得できず, {ok:true, cls, label, at}
export function roadRisk(d, info, jma) {
  const w = roadWindow(info);
  const label = (id) => MODELS.find((m) => m.id === id)?.label || id;
  const results = MODELS.map((m) => judgeModel(d, m.id, w)).filter(Boolean);

  let level = -1, rep = null, minority = null;
  if (results.length) {
    const sorted = [...results].sort((a, b) => b.level - a.level);
    let votes = 0;
    const hit = sorted.find((r) => (votes += MODELS.find((m) => m.id === r.id).weight) >= VOTES);
    level = (hit || sorted[sorted.length - 1]).level;
    const at = results.filter((r) => r.level === level);
    rep = PREFER.map((id) => at.find((r) => r.id === id)).find(Boolean) || at[0];
    if (sorted[0].level > level) minority = `${label(sorted[0].id)}は${ROAD_LEVELS[sorted[0].level].short}`;
  }

  const reasons = rep ? [...rep.reasons] : [];
  if (results.length) {
    const lo = Math.min(...results.map((r) => r.tmin)), hi = Math.max(...results.map((r) => r.tmin));
    reasons.push(Math.round(lo) === Math.round(hi) ? `最低 ${deg(lo)}` : `最低 ${deg(lo)}〜${deg(hi)}`);
  }

  // 気象庁の実況（積雪があるときだけ上書き）
  let jmaNote = null;
  if (jma && jma.ok && jma.cls > 0) {
    const fresh = w.from - +jma.at <= ROAD_RULE.jmaFresh;
    if (fresh) {
      level = Math.max(level, 3);
      reasons.unshift(`積雪 ${jma.label}（実況）`);
    } else {
      level = Math.max(level, 2);
      reasons.unshift(`現在 積雪 ${jma.label}・融け残りに注意`);
    }
  } else if (jma && !jma.ok) jmaNote = "気象庁の積雪: 取得できず";
  if (level < 0 && !reasons.length) reasons.push("予報の範囲外");

  const lv = level >= 0 ? ROAD_LEVELS[level] : UNKNOWN;
  return {
    level,
    cls: lv.cls,
    label: lv.label,
    reasons,
    minority,
    jmaNote,
    jma: jma ?? null,
    models: MODELS.map((m) => {
      const r = results.find((x) => x.id === m.id);
      return { id: m.id, label: m.label, level: r ? r.level : -1, short: r ? ROAD_LEVELS[r.level].short : "データなし", tmin: r?.tmin ?? null, reasons: r?.reasons || [] };
    }),
  };
}

// 「12/12 6時」（JST）
function jstShort(date) {
  const t = new Date(+date + 9 * HOUR);
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${t.getUTCHours()}時`;
}

// ツールチップ用: モデルごとの判定を1行ずつ
export function roadTooltip(r) {
  const lines = r.models.map((m) =>
    m.level < 0 ? `${m.label}: データなし` : `${m.label}: ${m.short}（${[...m.reasons, `最低 ${deg(m.tmin)}`].join("・")}）`
  );
  if (r.jma?.ok) lines.push(`気象庁 解析積雪深: ${r.jma.label}（${jstShort(r.jma.at)}の実況）`);
  else if (r.jma) lines.push("気象庁 解析積雪深: 取得できず");
  return lines.join("\n");
}
