/** Arrow keys and clicks for a list of tabs. Each one says its panel in aria-controls. */
export function tabs(list: HTMLElement, chosen?: (id: string) => void) {
  const all = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const pick = (tab: HTMLButtonElement) => {
    for (const t of all) {
      const on = t === tab;
      t.ariaSelected = String(on);
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")!)!.hidden = !on;
    }
    chosen?.(tab.getAttribute("aria-controls")!);
  };
  all.forEach((tab, i) => {
    tab.addEventListener("click", () => pick(tab));
    tab.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = all[(i + step + all.length) % all.length];
      next.focus();
      pick(next);
    });
  });
}
