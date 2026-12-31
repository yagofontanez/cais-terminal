// Runs inside the page shown in the preview, after element.js, in an async function that gets the
// color as `input`. Answers with what was clicked, as JSON, or null when it was given up.
const color = input;
window.__caisPoint?.();
const host = topmost();
const box = document.createElement("div");
const glass = document.createElement("div");
box.style.cssText = "all: initial; position: fixed; z-index: 2147483646; pointer-events: none; box-sizing: border-box; border-radius: 5px; display: none; box-shadow: 0 0 0 200vmax rgb(0 0 0 / .22);";
box.style.border = `2px solid ${color}`;
// Takes the clicks, so the page does not react to them, not even a disabled button gets in the way
glass.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair;";
host.append(box, glass);

let target = null;
let frame = 0;
const follow = () => {
  frame = requestAnimationFrame(follow);
  if (!target?.isConnected) return void (box.style.display = "none");
  const r = target.getBoundingClientRect();
  Object.assign(box.style, { display: "block", left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
};
follow();

const under = (e) => {
  const el = beneath(e.clientX, e.clientY, [glass]);
  // Whoever clicks an icon means the button around it
  const icon = el?.closest("svg");
  return icon ? icon.closest("button, a, [role=button], label, summary") ?? icon.ownerSVGElement ?? icon : el;
};

return new Promise((resolve) => {
  const clear = () => {
    cancelAnimationFrame(frame);
    box.remove();
    glass.remove();
    removeEventListener("keydown", keys, true);
    delete window.__caisPoint;
    resolve(null);
  };
  const keys = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    clear();
  };
  window.__caisPoint = clear;
  addEventListener("keydown", keys, true);
  glass.addEventListener("pointermove", (e) => (target = under(e)));
  glass.addEventListener("click", (e) => {
    target = under(e) ?? target;
    if (!target) return;
    // The mark stays, to show in the picture which one it is
    glass.remove();
    removeEventListener("keydown", keys, true);
    const { width, height } = target.getBoundingClientRect();
    const style = getComputedStyle(target);
    const styles = ["font-size", "font-weight", "color", "background-color", "padding", "margin", "display"].map((p) => `${p}: ${style.getPropertyValue(p)}`).join("; ");
    resolve(JSON.stringify({
      ...describe(target),
      html: cut(target.outerHTML, 700),
      styles: cut(styles, 400),
      width: Math.round(width),
      height: Math.round(height),
      window: `${innerWidth}×${innerHeight}`,
      url: cut(location.href, 300),
    }));
  });
});
