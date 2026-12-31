// Runs in every page of the preview, before its own scripts, and keeps what breaks in them.
(() => {
  if (window !== top) return;
  const kept = [];
  const keep = (error, message) => {
    const text = String(error?.message ? `${error.name ?? "Error"}: ${error.message}` : message ?? error).trim();
    // The first is about boxes being measured, and breaks nothing. The other is all a page gets to know of another site's scripts.
    if (!text || /ResizeObserver loop|^Script error/.test(text) || error?.name === "AbortError") return;
    if (kept.some((k) => k.text === text)) return;
    kept.push({ text: text.slice(0, 400), stack: String(error?.stack ?? "").split("\n").slice(0, 8).join("\n").slice(0, 1200), url: location.href.slice(0, 300) });
    if (kept.length > 5) kept.shift();
  };
  addEventListener("error", (e) => e.message && keep(e.error, e.message));
  addEventListener("unhandledrejection", (e) => keep(e.reason, "Promessa rejeitada"));
  window.__caisErrors = kept;
})();
