// 一覧・地図・詳細の幅をドラッグで変える（PC幅のみ）。
// 一覧の右端と詳細の左端に「つまみ」を置き、地図は残りの幅を使う。
// ダブルクリックで初期の幅に戻す。矢印キーでも動かせる（つまみにフォーカスしたとき）。

const MIN = { list: 200, detail: 360, map: 260 }; // map は CSS の --mw が読めないときの予備
const MAX_LIST = 560;
const STEP = 24;

export function initPaneResize({ layout, get, set, onChange }) {
  const panes = {
    list: layout.querySelector(".list-pane"),
    detail: layout.querySelector(".detail-pane"),
  };
  const want = { list: get("listWidth"), detail: get("detailWidth") };

  const visible = (k) => panes[k] && getComputedStyle(panes[k]).display !== "none";
  const width = (k) => (visible(k) ? panes[k].getBoundingClientRect().width : 0);

  // 画面の幅に収まるよう、望みの幅を詰めた値を返す
  function fit(k, w) {
    const other = k === "list" ? "detail" : "list";
    // 列が画面からはみ出すと layout 自体が広がって見えるので、画面の幅でも抑える
    const total = Math.min(layout.getBoundingClientRect().width, document.documentElement.clientWidth);
    const mapMin = parseFloat(getComputedStyle(layout).getPropertyValue("--mw")) || MIN.map;
    let max = total - mapMin - width(other);
    if (k === "list") max = Math.min(max, MAX_LIST);
    return Math.round(Math.max(MIN[k], Math.min(max, w)));
  }

  function apply() {
    if (matchMedia("(max-width: 899px)").matches) return;
    for (const k of ["list", "detail"]) {
      const v = k === "list" ? "--lw" : "--dw";
      if (want[k] == null) layout.style.removeProperty(v);
      else layout.style.setProperty(v, fit(k, want[k]) + "px");
    }
    for (const h of handles) {
      const w = Math.round(width(h.dataset.pane));
      h.setAttribute("aria-valuenow", String(w));
      h.setAttribute("aria-valuetext", `${w}ピクセル`);
    }
    onChange?.();
  }

  function setWant(k, w, save = true) {
    want[k] = w == null ? null : fit(k, w);
    if (save) set(k === "list" ? "listWidth" : "detailWidth", want[k]);
    apply();
  }

  const handles = ["list", "detail"].map((k) => {
    const h = document.createElement("div");
    h.className = "pane-resizer " + (k === "list" ? "at-right" : "at-left");
    h.dataset.pane = k;
    h.tabIndex = 0;
    h.setAttribute("role", "separator");
    h.setAttribute("aria-orientation", "vertical");
    h.setAttribute("aria-label", k === "list" ? "一覧の幅" : "詳細の幅");
    h.title = "ドラッグで幅を変更（ダブルクリックで元に戻す）";
    panes[k].append(h);

    h.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX;
      const startW = width(k);
      h.setPointerCapture(e.pointerId);
      document.documentElement.classList.add("pane-resizing");
      const move = (ev) => {
        const dx = ev.clientX - startX;
        setWant(k, startW + (k === "list" ? dx : -dx), false);
      };
      const up = () => {
        h.removeEventListener("pointermove", move);
        h.removeEventListener("pointerup", up);
        h.removeEventListener("pointercancel", up);
        document.documentElement.classList.remove("pane-resizing");
        setWant(k, want[k] ?? width(k));
      };
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up);
      h.addEventListener("pointercancel", up);
    });
    h.addEventListener("dblclick", () => setWant(k, null));
    h.addEventListener("keydown", (e) => {
      // 一覧のつまみは右へ動かすと広がり、詳細のつまみは左へ動かすと広がる
      const grow = k === "list" ? "ArrowRight" : "ArrowLeft";
      const shrink = k === "list" ? "ArrowLeft" : "ArrowRight";
      if (e.key === grow || e.key === shrink) {
        e.preventDefault();
        setWant(k, width(k) + (e.key === grow ? STEP : -STEP));
      } else if (e.key === "Home" || e.key === "Escape") {
        if (want[k] == null) return;
        e.preventDefault();
        setWant(k, null);
      }
    });
    return h;
  });

  let raf = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(apply);
  });
  apply();
  return { apply };
}
