// What the preview's scripts need to know about the page's elements. Goes before each of them.
/** A modal dialog of the page is above everything, even above what comes last. */
const topmost = () => document.querySelector("dialog:modal") ?? document.documentElement;

/** What is at a point of the window, as if ours was not there. */
const beneath = (x, y, ours) => {
  const before = ours.map((el) => el.style.pointerEvents);
  for (const el of ours) el.style.pointerEvents = "none";
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  ours.forEach((el, i) => (el.style.pointerEvents = before[i]));
  return el;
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

/** Enough to find it in the code. */
const describe = (el) => {
  let found = { file: null, component: null };
  try {
    found = sourceOf(el);
  } catch {}
  return {
    tag: el.localName,
    selector: cut(selectorOf(el), 300),
    text: cut(el.innerText ?? el.textContent, 120),
    file: found.file && cut(found.file, 300),
    component: found.component && cut(found.component, 80),
  };
};
