// 日没・薄明・月の計算（SunCalc を使用、時刻はすべて日本時間で扱う）
const SC = window.SunCalc;
const HOUR = 3600e3;
const RAD = 180 / Math.PI;
const SYNODIC = 29.530588853;

// JST の年月日・時 → Date
export const jst = (y, m, d, h = 0, min = 0) => new Date(Date.UTC(y, m - 1, d, h - 9, min));
// Date → JST の各要素
export function jstParts(date) {
  const t = new Date(date.getTime() + 9 * HOUR);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), min: t.getUTCMinutes(), dow: t.getUTCDay() };
}
const DOW = "日月火水木金土";
export const hm = (date) => {
  if (!date || isNaN(date)) return "--:--";
  const p = jstParts(date);
  return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
};
export const mdw = (date) => {
  const p = jstParts(date);
  return `${p.m}/${p.d}(${DOW[p.dow]})`;
};

// 観測する夜の一覧（夜明け前ならまだ「昨夜」を今夜とみなす）
export function nightList(n = 7, now = new Date()) {
  const p = jstParts(now);
  const base = jst(p.y, p.m, p.d, 12);
  if (p.h < 7) base.setTime(base.getTime() - 24 * HOUR);
  return Array.from({ length: n }, (_, i) => new Date(base.getTime() + i * 24 * HOUR)); // 各夜の正午(JST)
}

export const sunAlt = (date, lat, lng) => SC.getPosition(date, lat, lng).altitude * RAD;
export const moonAlt = (date, lat, lng) => SC.getMoonPosition(date, lat, lng).altitude * RAD;

// 太陽高度 → 空の状態
export function skyState(alt) {
  if (alt > -0.833) return "day";
  if (alt > -6) return "civil";
  if (alt > -12) return "nautical";
  if (alt > -18) return "astro";
  return "dark";
}
export const SKY_LABEL = { day: "昼", civil: "市民薄明", nautical: "航海薄明", astro: "天文薄明", dark: "暗夜" };

// 夜の情報（noon = その夜の正午 JST）
export function nightInfo(noon, lat, lng) {
  const next = new Date(noon.getTime() + 24 * HOUR);
  const t1 = SC.getTimes(noon, lat, lng);
  const t2 = SC.getTimes(next, lat, lng);
  const sunset = t1.sunset;
  const sunrise = t2.sunrise;
  const dusk = valid(t1.night) ? t1.night : valid(t1.nauticalDusk) ? t1.nauticalDusk : sunset; // 天文薄明終了
  const dawn = valid(t2.nightEnd) ? t2.nightEnd : valid(t2.nauticalDawn) ? t2.nauticalDawn : sunrise; // 天文薄明開始

  // 月：日没〜日の出を 5 分刻みで追う
  const step = 5 * 60e3;
  let rise = null, set = null, prev = null;
  let moonlessDark = 0, firstMoonless = null, lastMoonless = null;
  const moonlessRanges = [];
  let cur = null;
  const hasSun = valid(sunset) && valid(sunrise) && sunrise > sunset;
  const hasDark = valid(dusk) && valid(dawn) && dawn > dusk;
  if (hasSun) {
    for (let t = sunset.getTime(); t <= sunrise.getTime(); t += step) {
      const d = new Date(t);
      const a = moonAlt(d, lat, lng);
      if (prev !== null) {
        if (prev < 0 && a >= 0) rise = rise || d;
        if (prev >= 0 && a < 0) set = set || d;
      }
      prev = a;
      const darkSky = hasDark && t >= dusk.getTime() && t <= dawn.getTime();
      const moonless = darkSky && a < 0;
      if (moonless) {
        moonlessDark += step;
        firstMoonless ??= d;
        lastMoonless = d;
        if (!cur) cur = { from: d, to: d };
        cur.to = d;
      } else if (cur) {
        moonlessRanges.push(cur);
        cur = null;
      }
    }
    if (cur) moonlessRanges.push(cur);
  }
  const mid = hasSun ? new Date((sunset.getTime() + sunrise.getTime()) / 2) : new Date(noon.getTime() + 12 * HOUR);
  const ill = SC.getMoonIllumination(mid);
  const refTime = valid(dusk) ? dusk : mid;
  return {
    noon, sunset, sunrise, dusk, dawn,
    moon: {
      fraction: ill.fraction,
      phase: ill.phase,
      age: ill.phase * SYNODIC,
      rise, set,
      upAtDusk: moonAlt(refTime, lat, lng) >= 0,
    },
    darkMinutes: hasDark ? Math.max(0, (dawn - dusk) / 60e3) : 0,
    moonlessMinutes: moonlessDark / 60e3,
    moonlessRanges,
  };
}
const valid = (d) => d instanceof Date && !isNaN(d);

// 暗い時間帯（天文薄明終了〜開始）だけを軽く求める
export function darkWindow(noon, lat, lng) {
  const t1 = SC.getTimes(noon, lat, lng);
  const t2 = SC.getTimes(new Date(noon.getTime() + 24 * HOUR), lat, lng);
  return {
    dusk: valid(t1.night) ? t1.night : valid(t1.nauticalDusk) ? t1.nauticalDusk : t1.sunset,
    dawn: valid(t2.nightEnd) ? t2.nightEnd : valid(t2.nauticalDawn) ? t2.nauticalDawn : t2.sunrise,
  };
}

// 月の出・月の入・南中（その夜の正午〜翌日の正午、2分刻みで探して1分単位に補間）
export function moonEvents(noon, lat, lng) {
  const step = 2 * 60e3, end = noon.getTime() + 24 * HOUR;
  const ev = [];
  let pt = noon.getTime(), pa = moonAlt(noon, lat, lng), top = { t: noon, alt: pa };
  for (let t = pt + step; t <= end; t += step) {
    const a = moonAlt(new Date(t), lat, lng);
    if ((pa < 0) !== (a < 0)) {
      const at = new Date(Math.round((pt + (step * -pa) / (a - pa)) / 60e3) * 60e3);
      ev.push({ type: a >= 0 ? "rise" : "set", t: at });
    }
    if (a > top.alt) top = { t: new Date(t), alt: a };
    pt = t;
    pa = a;
  }
  // 端で最高（＝まだ昇っている途中か、沈みかけ）のときは南中とみなさない
  const transit = top.alt > 0 && top.t > noon && top.t.getTime() < end - step ? top : null;
  return { events: ev, transit };
}

// 月相の絵文字なしアイコン用：phase 0=新月, 0.5=満月
export function moonPhaseName(phase) {
  const p = phase;
  if (p < 0.03 || p > 0.97) return "新月";
  if (p < 0.22) return "三日月";
  if (p < 0.28) return "上弦";
  if (p < 0.47) return "十三夜";
  if (p < 0.53) return "満月";
  if (p < 0.72) return "寝待月";
  if (p < 0.78) return "下弦";
  return "有明月";
}

// 月の形を SVG パスで描く（phase 0〜1）
export function moonSvg(phase, size = 18) {
  const r = size / 2 - 1, c = size / 2;
  const k = Math.cos(2 * Math.PI * phase); // 1:新月, -1:満月
  const waxing = phase < 0.5;
  const rx = Math.abs(k) * r;
  // 明るい側の半円 + 楕円
  const sweepOuter = waxing ? 1 : 0;
  const sweepInner = (waxing ? k > 0 : k < 0) ? 0 : 1;
  const d = `M${c},${c - r} A${r},${r} 0 0 ${sweepOuter} ${c},${c + r} A${rx},${r} 0 0 ${sweepInner} ${c},${c - r}Z`;
  return `<svg class="moon-ico" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${r}" class="moon-dark"/><path d="${d}" class="moon-lit"/></svg>`;
}
