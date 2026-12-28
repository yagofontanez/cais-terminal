// Runs inside the page shown in the preview, as the body of an async function that gets `color`.
// Answers with what was clicked, as JSON, or null when it was given up.
window.__caisPoint?.();
const host = document.querySelector("dialog:modal") ?? document.documentElement;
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
  glass.style.pointerEvents = "none";
  let el = document.elementFromPoint(e.clientX, e.clientY);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(e.clientX, e.clientY);
    if (!inner || inner === el) break;
    el = inner;
  }
  glass.style.pointerEvents = "auto";
  // Whoever clicks an icon means the button around it
  const icon = el?.closest("svg");
  return icon ? icon.closest("button, a, [role=button], label, summary") ?? icon.ownerSVGElement ?? icon : el;
};

const cut = (text, max) => {
  const clean = String(text ?? "").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
};

const selectorOf = (el) => {
  const parts = [];
  for (let at = el; at && at !== document.documentElement && parts.length < 5; at = at.parentElement) {
    if (at.id) {
      parts.unshift(`#${CSS.escape(at.id)}`);
      break;
    }
    const tag = at.localName;
    const alike = at.parentElement ? [...at.parentElement.children].filter((c) => c.localName === tag) : [];
    parts.unshift(alike.length > 1 ? `${tag}:nth-of-type(${alike.indexOf(at) + 1})` : tag);
  }
  return parts.join(" > ");
};

// Stack lines point to the file as the development server gives it
const fromStack = (stack) => {
  for (const line of String(stack ?? "").split("\n")) {
    const url = /((?:https?|file|webpack-internal|about):\/\/\S+?|\/[^\s):]+):\d+:\d+/.exec(line)?.[1];
    if (!url || /node_modules|\/@vite|\/@react|\/\.vite\/|_next\/static|react-stack|jsx-(dev-)?runtime/.test(url)) continue;
    const path = decodeURIComponent(url.replace(/[?#].*$/, "").replace(/^webpack-internal:\/\/\/(\([^)]*\)\/)?\.?\/?/, "").replace(/^\w+:\/\/[^/]*\//, "").replace(/^@fs\//, "/"));
    if (/\.(jsx?|tsx?|mjs|vue|svelte|astro|mdx)$/.test(path)) return path;
  }
  return null;
};

const sourceOf = (el) => {
  let component = null;
  for (let at = el, up = 0; at && up < 12; at = at.parentElement, up++) {
    const marked = at.getAttribute("data-astro-source-file") ?? at.getAttribute("data-inspector-relative-path") ?? at.getAttribute("data-v-inspector") ?? at.getAttribute("data-insp-path") ?? at.getAttribute("data-source-file");
    if (marked) return { file: marked, component };
    const svelte = at.__svelte_meta?.loc;
    if (svelte?.file) return { file: `${svelte.file}:${svelte.line}`, component };
    const vue = at.__vueParentComponent?.type;
    if (vue?.__file) return { file: vue.__file, component: vue.__name ?? vue.name ?? component };
    const key = Object.keys(at).find((k) => k.startsWith("__reactFiber$"));
    let file = null;
    for (let fiber = key && at[key], n = 0; fiber && n < 25; fiber = fiber.return, n++) {
      const name = typeof fiber.type === "function" ? fiber.type.displayName || fiber.type.name : null;
      component ??= name || null;
      if (!file && fiber._debugSource?.fileName) file = `${fiber._debugSource.fileName}:${fiber._debugSource.lineNumber}`;
      file ??= fromStack(fiber._debugStack?.stack);
      if (file && component) break;
    }
    if (key) return { file, component };
  }
  return { file: null, component };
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
    let found = { file: null, component: null };
    try {
      found = sourceOf(target);
    } catch {}
    resolve(JSON.stringify({
      tag: target.localName,
      selector: cut(selectorOf(target), 300),
      text: cut(target.innerText ?? target.textContent, 120),
      html: cut(target.outerHTML, 700),
      styles: cut(styles, 400),
      width: Math.round(width),
      height: Math.round(height),
      window: `${innerWidth}×${innerHeight}`,
      url: cut(location.href, 300),
      file: found.file && cut(found.file, 300),
      component: found.component && cut(found.component, 80),
    }));
  });
});
