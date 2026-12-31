// Runs inside the page shown in the preview, after element.js, in an async function that gets `input`,
// as JSON: what to do with the drawing. The drawing stays in the page between one call and the next.
const { act, tool, color, size } = JSON.parse(input);
if (act !== "start") return window.__caisDraw?.act(act, tool) ?? null;

window.__caisPoint?.();
window.__caisHush?.();
window.__caisDraw?.act("end");
const host = topmost();
const SVG = "http://www.w3.org/2000/svg";
const sheet = document.createElementNS(SVG, "svg");
const glass = document.createElement("div");
sheet.style.cssText = "all: initial; position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; overflow: visible; z-index: 2147483645; pointer-events: none;";
glass.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483646; touch-action: none; user-select: none; -webkit-user-select: none;";
host.append(sheet, glass);

let using = tool;
let marks = [];
/** The one being made. */
let now = null;
let note = null;
let last = 0;
const ours = () => [glass, ...marks.filter((m) => m.note).map((m) => m.note), ...(note ? [note.note] : [])];
const hold = () => (glass.style.cursor = using === "text" ? "text" : "crosshair");
hold();

const round = (n) => Math.round(n * 10) / 10;
const shape = ({ kind, points }) => {
  const [a, b] = [points[0], points.at(-1)];
  if (kind === "box") return `M${a.x} ${a.y}H${b.x}V${b.y}H${a.x}Z`;
  if (kind === "arrow") {
    // Slightly bent, as a hand would do it, with the head following the bend
    const bend = { x: (a.x + b.x) / 2 - (b.y - a.y) * 0.1, y: (a.y + b.y) / 2 + (b.x - a.x) * 0.1 };
    const angle = Math.atan2(b.y - bend.y, b.x - bend.x);
    const long = Math.min(15 * size, Math.hypot(b.x - a.x, b.y - a.y) * 0.45);
    const tip = (turn) => `${round(b.x - long * Math.cos(angle + turn))} ${round(b.y - long * Math.sin(angle + turn))}`;
    return `M${a.x} ${a.y}Q${round(bend.x)} ${round(bend.y)} ${b.x} ${b.y}M${tip(0.5)}L${b.x} ${b.y}L${tip(-0.5)}`;
  }
  return points.reduce((d, p, i) => {
    const next = points[i + 1];
    return next ? `${d}Q${p.x} ${p.y} ${round((p.x + next.x) / 2)} ${round((p.y + next.y) / 2)}` : `${d}L${p.x} ${p.y}`;
  }, `M${a.x} ${a.y}`);
};
const draw = (mark) => {
  if (!mark.node) {
    mark.node = document.createElementNS(SVG, "g");
    // White around it, to be seen on a page of any color
    for (const [paint, width] of [["#fff", 7], [color, 3.5]]) {
      const path = document.createElementNS(SVG, "path");
      for (const [name, value] of Object.entries({ fill: "none", stroke: paint, "stroke-width": width * size, "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(name, value);
      mark.node.append(path);
    }
    sheet.append(mark.node);
  }
  for (const path of mark.node.children) path.setAttribute("d", shape(mark));
};
const boxOf = (points) => {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x: Math.round(x), y: Math.round(y), width: Math.round(Math.max(...xs) - x), height: Math.round(Math.max(...ys) - y) };
};
const drop = (mark) => (mark.node ?? mark.note)?.remove();
const add = (mark) => {
  marks.push(mark);
  last = Date.now();
};

/** The element a mark is about: the one in its middle, or what holds it when the mark is bigger. */
const about = ({ x, y, width, height }) => {
  let el = beneath(x + width / 2, y + height / 2, ours());
  while (el?.parentElement && el !== document.body) {
    const r = el.getBoundingClientRect();
    if (r.width * r.height >= width * height * 0.5) break;
    el = el.parentElement;
  }
  return el && describe(el);
};
const spot = (p) => about({ ...p, width: 0, height: 0 });

const settle = () => {
  if (!note) return;
  const done = note;
  note = null;
  done.text = done.note.innerText.trim();
  if (!done.text) return drop(done);
  done.note.contentEditable = "false";
  done.note.style.webkitUserModify = "read-only";
  done.note.style.pointerEvents = "none";
  done.note.blur();
  add(done);
};
const write = (p) => {
  const el = document.createElement("div");
  el.style.cssText = `all: initial; position: fixed; z-index: 2147483647; box-sizing: border-box; min-width: ${34 * size}px; max-width: ${Math.min(270 * size, innerWidth - 16)}px; padding: ${6 * size}px ${11 * size}px; border-radius: ${10 * size}px; color: #fff; caret-color: #fff; font: 600 ${15.5 * size}px/1.35 -apple-system, "Segoe UI", system-ui, sans-serif; white-space: pre-wrap; overflow-wrap: anywhere; box-shadow: 0 0 0 ${2 * size}px #fff, 0 ${4 * size}px ${14 * size}px rgb(0 0 0 / .3); cursor: text; user-select: text; -webkit-user-select: text; -webkit-user-modify: read-write-plaintext-only;`;
  el.style.background = color;
  el.contentEditable = "plaintext-only";
  el.setAttribute("role", "textbox");
  el.setAttribute("aria-label", "Recado no desenho");
  const place = () => {
    el.style.left = `${Math.max(8, Math.min(p.x, innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(p.y - 16 * size, innerHeight - el.offsetHeight - 8))}px`;
  };
  el.addEventListener("input", place);
  el.addEventListener("focusin", (e) => e.stopPropagation());
  host.append(el);
  note = { kind: "text", note: el, at: p };
  place();
  el.focus();
};

const at = (e) => ({ x: round(e.clientX), y: round(e.clientY) });
glass.addEventListener("pointerdown", (e) => {
  if (e.button || now) return;
  // A click elsewhere finishes the note, and does not start another
  glass.dataset.settled = note ? "1" : "";
  settle();
  if (using === "text") return;
  now = { kind: using, points: [at(e)] };
  glass.setPointerCapture(e.pointerId);
});
glass.addEventListener("pointermove", (e) => {
  if (!now) return;
  const p = at(e);
  const before = now.points.at(-1);
  if (now.kind !== "pen") now.points = [now.points[0], p];
  else if (Math.hypot(p.x - before.x, p.y - before.y) >= 2) now.points.push(p);
  if (now.points.length > 1) draw(now);
});
const finish = () => {
  if (!now) return;
  const mark = now;
  now = null;
  const { width, height } = boxOf(mark.points);
  // A click, not a mark
  if (Math.hypot(width, height) < 8) return drop(mark);
  add(mark);
};
glass.addEventListener("pointerup", finish);
glass.addEventListener("pointercancel", finish);
// On the click, because pressing the button still takes the keyboard from the note
glass.addEventListener("click", (e) => {
  if (using === "text" && !glass.dataset.settled && !note) write(at(e));
});
glass.addEventListener("wheel", (e) => {
  e.preventDefault();
  // The marks are about what is under them, so from the first one on the page stays still
  if (marks.length || now || note) return;
  const root = document.scrollingElement;
  for (let el = beneath(e.clientX, e.clientY, ours()); el; el = el.parentElement ?? el.getRootNode().host) {
    const room = el.scrollHeight - el.clientHeight;
    if (room <= 1 || (el !== root && !/auto|scroll/.test(getComputedStyle(el).overflowY))) continue;
    if (e.deltaY < 0 ? el.scrollTop <= 0 : el.scrollTop >= room - 1) continue;
    return el.scrollBy({ top: e.deltaY, left: e.deltaX, behavior: "instant" });
  }
}, { passive: false });

const undo = () => {
  if (note) {
    drop(note);
    note = null;
  } else if (marks.length) drop(marks.pop());
};
const keys = (e) => {
  if (note && e.composedPath().includes(note.note)) {
    // The page's own shortcuts are not for what is written here
    e.stopImmediatePropagation();
    if (e.type === "keydown" && !e.isComposing && (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey))) {
      e.preventDefault();
      settle();
    }
    return;
  }
  const back = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z";
  if (!back && e.key !== "Escape") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.type !== "keydown") return;
  if (back) undo();
  // With something drawn, Esc by accident would lose it
  else if (!marks.length) {
    end();
    window.__caisDraw = { act: () => JSON.stringify({ marks: 0, last: 0, gone: true }) };
  }
};
const KEYS = ["keydown", "keypress", "keyup"];
for (const kind of KEYS) addEventListener(kind, keys, true);

const end = () => {
  for (const kind of KEYS) removeEventListener(kind, keys, true);
  for (const mark of [...marks, ...(note ? [note] : [])]) drop(mark);
  marks = [];
  note = null;
  sheet.remove();
  glass.remove();
  delete window.__caisDraw;
};
const read = () => {
  settle();
  return JSON.stringify({
    url: cut(location.href, 300),
    window: `${innerWidth}×${innerHeight}`,
    marks: marks.map(({ kind, points, text, note: el, at: p }) => {
      if (kind === "text") {
        const r = el.getBoundingClientRect();
        return { kind, text: cut(text, 500), box: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }, on: spot(p) };
      }
      const box = boxOf(points);
      return kind === "arrow" ? { kind, box, from: spot(points[0]), to: spot(points.at(-1)) } : { kind, box, on: about(box) };
    }),
  });
};
window.__caisDraw = {
  busy: () => marks.length > 0 || !!now || !!note,
  act(what, tool) {
    if (what === "read") return read();
    if (what === "end") end();
    else if (what === "undo") undo();
    else if (what === "clear") while (note || marks.length) undo();
    else if (what === "tool") {
      settle();
      using = tool;
      hold();
    }
    // What is being written counts too: sending finishes it
    return JSON.stringify({ marks: marks.length + (note?.note.innerText.trim() ? 1 : 0), last });
  },
};
return window.__caisDraw.act("look");
