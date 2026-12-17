// ---------- ライト（右上の月のボタン） ----------
// 画面全体を赤か白の一色に光らせて、手元を照らすライトの代わりにする。
// 赤は緑・青をまったく含まない rgb(R,0,0)。画面が出せるいちばん波長の長い赤（スマホの赤の画素はおよそ 620〜630nm）で、
// 暗いところで働く桿体細胞は 620nm より長い光にほとんど反応しないので、暗順応を保ちやすい。ただし明るいと赤でも暗順応は落ちるので、
// できるだけ暗くして使う（画面の明るさの上限は端末の明るさの設定で決まる。ここで変えられるのは画素の値だけ）。
// <dialog> で出すので、アプリで meteoblue を重ねて表示しているときも自動で隠れる（app.js の mbNativeState）。

const MODES = { red: "赤", white: "白" };
const DEFAULT_LEVEL = { red: 25, white: 60 }; // 1〜100
const HIDE_AFTER = 4000; // 操作が無ければ、この時間で操作パネルを隠して画面全体をライトにする

// 1〜100 → 画素の値 1〜255。暗い側を細かく変えられるよう、べき乗で割り振る（25 → 33、50 → 91、100 → 255）
const pixel = (p) => Math.round(1 + 254 * Math.pow(p / 100, 1.5));

export function initLight({ store, button }) {
  const dlg = document.createElement("dialog");
  dlg.className = "light-dlg";
  dlg.setAttribute("aria-label", "ライト");
  dlg.innerHTML = `
    <div class="light-ui" role="group" aria-label="ライトの設定">
      <div class="light-modes" role="group" aria-label="色">
        ${Object.entries(MODES).map(([k, v]) => `<button type="button" data-mode="${k}" aria-pressed="false">${v}</button>`).join("")}
      </div>
      <label class="light-level">
        <span>明るさ</span>
        <input type="range" min="1" max="100" step="1" aria-label="明るさ">
        <output></output>
      </label>
      <button type="button" class="light-close">閉じる</button>
      <p class="light-hint">画面をタップすると操作が消え、もう一度タップで出ます。端末の画面の明るさも下げると、より暗くできます。</p>
    </div>`;
  document.body.append(dlg);
  const ui = dlg.querySelector(".light-ui");
  const range = dlg.querySelector("input[type=range]");
  const out = dlg.querySelector("output");

  let mode = MODES[store.get("lightMode")] ? store.get("lightMode") : "red";
  const level = {
    red: store.get("lightRed", DEFAULT_LEVEL.red),
    white: store.get("lightWhite", DEFAULT_LEVEL.white),
  };

  function paint() {
    const p = level[mode];
    const v = pixel(p);
    // 操作パネルは黒っぽい下地。赤のときは文字も赤だけ（緑・青を出さない）で、ライトより少し明るくして読めるようにする
    const ink = mode === "red" ? `rgb(${Math.min(255, Math.max(70, v * 3))},0,0)` : "rgb(230,230,230)";
    dlg.style.setProperty("--light", mode === "red" ? `rgb(${v},0,0)` : `rgb(${v},${v},${v})`);
    dlg.style.setProperty("--light-ink", ink);
    dlg.dataset.mode = mode;
    range.value = p;
    out.textContent = `${p}%`;
    dlg.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  }

  // ---- 操作パネルの表示・自動で隠す ----
  let hideTimer = 0;
  function showUi() {
    dlg.classList.remove("ui-off");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => dlg.classList.add("ui-off"), HIDE_AFTER);
  }
  dlg.addEventListener("click", (e) => {
    if (ui.contains(e.target)) return showUi();
    if (dlg.classList.contains("ui-off")) showUi();
    else {
      clearTimeout(hideTimer);
      dlg.classList.add("ui-off");
    }
  });
  ui.addEventListener("pointerdown", showUi);
  ui.addEventListener("keydown", showUi);
  ui.addEventListener("focusin", showUi);

  // ---- 色・明るさ ----
  dlg.querySelectorAll("[data-mode]").forEach((b) =>
    b.addEventListener("click", () => {
      mode = b.dataset.mode;
      store.set("lightMode", mode);
      paint();
    })
  );
  range.addEventListener("input", () => {
    level[mode] = Number(range.value);
    store.set(mode === "red" ? "lightRed" : "lightWhite", level[mode]);
    paint();
    showUi();
  });
  dlg.querySelector(".light-close").addEventListener("click", () => dlg.close());

  // ---- 開いている間は画面を消さない（対応している環境だけ） ----
  let wake = null;
  async function keepAwake() {
    if (!dlg.open || wake || !navigator.wakeLock) return;
    try {
      wake = await navigator.wakeLock.request("screen");
      wake.addEventListener("release", () => (wake = null));
    } catch {
      wake = null; // 省電力モードなどで断られたときは何もしない
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") keepAwake();
  });

  function open() {
    if (dlg.open) return;
    paint();
    dlg.showModal();
    // 最初は「閉じる」ではなく色のボタンに合わせる（Enter で閉じてしまわないように）
    dlg.querySelector(`[data-mode="${mode}"]`).focus();
    showUi();
    keepAwake();
  }
  dlg.addEventListener("close", () => {
    clearTimeout(hideTimer);
    wake?.release().catch(() => {});
    wake = null;
    button?.focus();
  });

  button?.addEventListener("click", open);
  return { open };
}
