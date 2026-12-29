import { ChevronIcon } from "./icons";

export function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, string, string?][]; onChange: (value: string) => void }) {
  // "Fornecedor/Modelo": the list is grouped, and the button shows only the model
  const split = (name: string) => /^([^/]+)\/(.+)$/.exec(name);
  const chosen = options.find(([v]) => v === value)?.[1] ?? value;
  const current = split(chosen)?.[2] ?? chosen;
  const groups = [...new Set(options.map(([, name]) => split(name)?.[1] ?? ""))];
  const list = (group: string) =>
    options
      .filter(([, name]) => (split(name)?.[1] ?? "") === group)
      .map(([v, name, about]) => <option key={v} value={v}>{about ? `${name}: ${about}` : (split(name)?.[2] ?? name)}</option>);
  return (
    <label className="choice" title={label}>
      <span>{current}</span>
      <ChevronIcon />
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {!options.some(([v]) => v === value) && <option value={value}>{current}</option>}
        {groups.map((g) => (g ? <optgroup key={g} label={g}>{list(g)}</optgroup> : list(g)))}
      </select>
    </label>
  );
}
