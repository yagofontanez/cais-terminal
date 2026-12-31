// Runs inside the page shown in the preview, after element.js, in an async function that gets `input`,
// as JSON. It is the eyes of the difficult client, and what they say written on the page. It never
// clicks or types anything.
const order = JSON.parse(input);

if (order.act === "hush") return window.__caisHush?.(), null;

if (order.act === "about") {
  return JSON.stringify(order.at.map((i) => {
    const el = window.__caisSeen?.[i];
    return el?.isConnected ? describe(el) : null;
  }));
}

if (order.act === "say") {
  window.__caisHush?.();
  window.__caisLead?.();
  const { say, face, color, size, at, selector } = order;
  let el = at === null ? null : window.__caisSeen?.[at];
  if (!el?.isConnected) {
    try {
      // The page was drawn again since it was read
      el = selector ? document.querySelector(selector) : null;
    } catch {
      el = null;
    }
  }
  const seen = () => {
    const r = el?.isConnected ? el.getBoundingClientRect() : null;
    return r?.width && r.height ? r : null;
  };
  const first = seen();
  if (first && (first.top < 60 || first.bottom > innerHeight - 130 * size)) el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });

  const ring = document.createElement("div");
  ring.style.cssText = `all: initial; position: fixed; z-index: 2147483646; pointer-events: none; box-sizing: border-box; border-radius: ${8 * size}px; display: none; box-shadow: 0 0 0 ${2 * size}px #fff;`;
  ring.style.border = `${3 * size}px solid ${color}`;
  const balloon = document.createElement("div");
  balloon.style.cssText = `all: initial; position: fixed; z-index: 2147483647; pointer-events: none; box-sizing: border-box; display: flex; align-items: center; gap: ${10 * size}px; width: max-content; max-width: ${Math.min(330 * size, innerWidth - 20)}px; padding: ${10 * size}px ${15 * size}px ${10 * size}px ${10 * size}px; border-radius: ${17 * size}px; background: #fffdf6; color: #1f1c24; font: 500 ${15 * size}px/1.4 -apple-system, "Segoe UI", system-ui, sans-serif; box-shadow: 0 ${8 * size}px ${30 * size}px rgb(0 0 0 / .35);`;
  const picture = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({ viewBox: "0 0 32 32", width: 38 * size, height: 38 * size, fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" })) picture.setAttribute(name, value);
  picture.style.flex = "none";
  for (const d of face) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    picture.append(path);
  }
  balloon.append(picture, say);
  topmost().append(ring, balloon);

  let frame = 0;
  const follow = () => {
    frame = requestAnimationFrame(follow);
    const r = seen();
    const { offsetWidth: w, offsetHeight: h } = balloon;
    const gap = 14 * size;
    ring.style.display = r ? "block" : "none";
    if (r) Object.assign(ring.style, { left: `${r.left - 6 * size}px`, top: `${r.top - 6 * size}px`, width: `${r.width + 12 * size}px`, height: `${r.height + 12 * size}px` });
    // Under it, or above when there is no room, and always whole
    const under = r ? r.bottom + gap : innerHeight - h - gap;
    const top = r && under + h > innerHeight - 8 ? r.top - h - gap : under;
    balloon.style.left = `${Math.max(10, Math.min(r ? r.left : (innerWidth - w) / 2, innerWidth - w - 10))}px`;
    balloon.style.top = `${Math.max(10, Math.min(top, innerHeight - h - 10))}px`;
  };
  follow();
  window.__caisHush = () => {
    cancelAnimationFrame(frame);
    ring.remove();
    balloon.remove();
    delete window.__caisHush;
  };
  return null;
}

window.__caisHush?.();
const MOST = 220;
const seen = [];
const lines = [];
let more = false;

const canvas = document.createElement("canvas");
canvas.width = canvas.height = 1;
const paint = canvas.getContext("2d", { willReadFrequently: true });
const known = new Map();
/** Any way of writing a color, as red, green, blue and how solid it is. */
const rgba = (color) => {
  if (!known.has(color)) {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = "#000";
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    known.set(color, [r, g, b, a / 255]);
  }
  return known.get(color);
};
const over = (top, under) => top.slice(0, 3).map((c, i) => c * top[3] + under[i] * (1 - top[3]));
const light = (rgb) => {
  const [r, g, b] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How much the text stands out, from 1 to 21, or null when there is a picture behind it. */
const contrast = (el) => {
  const layers = [];
  let base = [255, 255, 255];
  for (let at = el; at; at = at.parentElement ?? at.getRootNode().host) {
    const style = getComputedStyle(at);
    if (style.backgroundImage !== "none" || style.backgroundClip === "text") return null;
    const color = rgba(style.backgroundColor);
    if (color[3] > 0.99) {
      base = color.slice(0, 3);
      break;
    }
    if (color[3]) layers.unshift(color);
  }
  const back = layers.reduce((under, layer) => over(layer, under), base);
  const [a, b] = [light(over(rgba(getComputedStyle(el).color), back)), light(back)];
  return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10;
};
/** How far down the page it is, whatever box scrolls. */
const down = (el, top) => {
  let y = top;
  for (let at = el.parentElement; at; at = at.parentElement) if (at === document.scrollingElement || /auto|scroll/.test(getComputedStyle(at).overflowY)) y += at.scrollTop;
  return Math.max(1, Math.floor(y / innerHeight) + 1);
};

const line = (text, max = 160) => cut(String(text ?? "").replace(/\s+/g, " "), max);
const add = (el, kind, text, extra = []) => {
  if (seen.length >= MOST) return void (more = true);
  const r = el.getBoundingClientRect();
  if (r.width <= 2 || r.height <= 2 || r.right <= 0 || r.left >= innerWidth) return;
  const written = !!text;
  const facts = [`tela ${down(el, r.top)}`];
  if (written) {
    facts.push(`letra ${Math.round(parseFloat(getComputedStyle(el).fontSize))}px`);
    const stands = contrast(el);
    if (stands !== null && stands < 4.5) facts.push(`contraste ${stands}`);
  }
  if (/botão|link|campo/.test(kind)) facts.push(`${Math.round(r.width)}×${Math.round(r.height)}`);
  lines.push(`${seen.length} | ${kind} | ${written ? JSON.stringify(line(text)) : "sem texto"} | ${[...facts, ...extra.filter(Boolean)].join(", ")}`);
  seen.push(el);
};

const CONTROL = "a[href], button, input, select, textarea, summary, [role=button], [role=link], [role=tab], [role=switch], [role=checkbox]";
const control = (el) => {
  const hidden = line(el.getAttribute("aria-label") ?? el.title, 60);
  if (el.matches("input, select, textarea")) {
    if (el.type === "hidden") return;
    if (/^(submit|button|reset)$/.test(el.type)) return add(el, "botão", el.value);
    // What was typed in it is nobody's business
    const label = line(el.labels?.[0]?.innerText, 80);
    return add(el, "campo", label || el.placeholder, [`tipo ${el.type}`, label ? el.placeholder && `exemplo ${JSON.stringify(line(el.placeholder, 60))}` : "sem nome escrito ao lado", el.required && "obrigatório"]);
  }
  const link = el.matches("a[href]") && !el.matches("[role=button]");
  const text = el.innerText?.trim();
  const picture = !text && el.querySelector("img[alt]")?.alt;
  add(el, link ? "link" : "botão", text, [
    !text && (picture ? `só uma imagem de ${JSON.stringify(line(picture, 60))}` : "só um ícone"),
    !text && hidden && `nome escondido ${JSON.stringify(hidden)}`,
    link && `leva a ${line(el.getAttribute("href"), 80)}`,
    (el.disabled || el.getAttribute("aria-disabled") === "true") && "desligado",
  ]);
};
const visit = (el, only) => {
  if (more || /^(script|style|noscript|template|svg|head)$/.test(el.localName)) return;
  const style = getComputedStyle(el);
  if (style.display === "none" || (style.visibility !== "visible" && !el.children.length)) return;
  if (el.matches(CONTROL)) return control(el);
  if (el.localName === "img") return only || add(el, "imagem", el.alt, [!el.alt && "sem descrição", el.complete && !el.naturalWidth && "quebrada, não carregou"]);
  if (el.localName === "iframe" || el.localName === "video") return add(el, el.localName === "video" ? "vídeo" : "outra página dentro desta", el.title);
  const written = !only && style.visibility === "visible" && [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
  // Its links and buttons are still listed apart, because they can be complained about
  if (written) add(el, /^h[1-6]$/.test(el.localName) ? "título" : "texto", el.innerText);
  for (const child of (el.shadowRoot ?? el).children) visit(child, only || written);
};
visit(document.body, false);
window.__caisSeen = seen;

const root = document.scrollingElement;
return JSON.stringify({
  title: line(document.title, 120),
  url: cut(location.href, 300),
  window: `${innerWidth}×${innerHeight}`,
  screens: Math.max(1, Math.ceil(Math.max(root.scrollHeight, document.body.scrollHeight) / innerHeight)),
  lines,
  more,
});
