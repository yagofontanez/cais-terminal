// Runs in every page of the preview. With the site open on several screens, the one being used takes
// the lead, and the others scroll with it and go where it goes.
(() => {
  if (window !== top) return;
  const LEAD = "cais-lead";
  let channel;
  let leading = false;
  try {
    channel = new BroadcastChannel("cais-screens");
    leading = sessionStorage.getItem(LEAD) === "1";
  } catch {
    // A page without an origin has nobody to follow
    return;
  }
  const mark = (value) => {
    leading = value;
    try {
      sessionStorage.setItem(LEAD, value ? "1" : "0");
    } catch {}
  };
  const lead = () => leading || mark(true) || channel.postMessage({ lead: true });
  window.__caisLead = lead;
  for (const kind of ["wheel", "pointerdown", "pointermove", "touchstart", "keydown"]) {
    addEventListener(kind, (e) => e.isTrusted && lead(), { capture: true, passive: true });
  }

  let told = null;
  // Coming back from a login, the address works only once: the others wait for the next one
  const once = /[?&#](code|token|token_hash|access_token)=/;
  const tell = () => {
    if (!leading || told === location.href || once.test(location.href)) return;
    told = location.href;
    channel.postMessage({ url: told });
  };
  tell();
  setInterval(tell, 250);
  addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    leading = sessionStorage.getItem(LEAD) === "1";
    told = null;
    tell();
  });

  const room = (el) => ({ x: el.scrollWidth - el.clientWidth, y: el.scrollHeight - el.clientHeight });
  let biggest = null;
  /** What scrolls the page: the document, or in many apps a box inside it. */
  const main = () => {
    const root = document.scrollingElement;
    if (root && room(root).y > 1) return root;
    if (biggest?.isConnected && room(biggest).y > 1) return biggest;
    let most = 0;
    biggest = null;
    for (const el of document.querySelectorAll("body *")) {
      if (room(el).y <= 1 || el.clientWidth * el.clientHeight <= most || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
      most = el.clientWidth * el.clientHeight;
      biggest = el;
    }
    return biggest;
  };
  const pathOf = (el) => {
    const path = [];
    for (let at = el; at.parentElement; at = at.parentElement) path.unshift([...at.parentElement.children].indexOf(at));
    return path;
  };
  const at = (path) => path.reduce((el, i) => el?.children[i], document.documentElement);

  const moved = new Set();
  const send = () => {
    for (const el of moved) {
      const { x, y } = room(el);
      channel.postMessage({ main: el === main(), path: pathOf(el), x: x > 0 ? el.scrollLeft / x : 0, y: y > 0 ? el.scrollTop / y : 0 });
    }
    moved.clear();
  };
  addEventListener("scroll", (e) => {
    const el = e.target === document ? document.scrollingElement : e.target;
    if (!leading || !(el instanceof Element)) return;
    if (!moved.size) requestAnimationFrame(send);
    moved.add(el);
  }, { capture: true, passive: true });

  // Who arrives later asks where the others are
  addEventListener("load", () => leading || channel.postMessage({ late: true }));

  channel.onmessage = ({ data }) => {
    if (data?.late) {
      const el = leading && main();
      if (el) moved.add(el), send();
      return;
    }
    mark(false);
    if (typeof data?.url === "string") {
      if (/^https?:/.test(data.url) && data.url !== location.href) location.assign(data.url);
    } else if (Array.isArray(data?.path)) {
      // What is drawn here is about what is under it
      if (window.__caisDraw?.busy?.()) return;
      // The same box can be elsewhere, or not exist, on another size of screen
      const el = data.main ? main() : at(data.path);
      if (!el) return;
      const { x, y } = room(el);
      el.scrollTo({ left: data.x * x, top: data.y * y, behavior: "instant" });
    }
  };
})();
