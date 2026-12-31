/** The scene behind the page: the app's eclipse, taken from one section to the next. */
import { createEclipse, type Far, type Scene } from "../../../src/eclipse";
import { placePlanets } from "../../../src/galaxy";
import { planets } from "../../../src/stars";
import { corona } from "../../../src/theme";
import { look, onLook, setLook } from "./look";
import { PROJECTS, SKIES } from "./skies";

const canvas = document.querySelector<HTMLCanvasElement>("#sky")!;
const names = [...document.querySelectorAll<HTMLElement>("#planets > *")];
const sections = [...document.querySelectorAll<HTMLElement>("section[id]")].filter((s) => s.id in SKIES);
const eclipse = createEclipse(canvas);
let current = "";
let following = 0;

/** Every planet beside the text, or below it where there is no room. */
function galaxy(w: number, h: number): Far[] {
  const narrow = w < 820;
  const [left, top] = narrow ? [0, h * 0.4] : [w * 0.36, h * 0.06];
  const places = placePlanets(PROJECTS.map((p) => p.size), w - left, h - top);
  return PROJECTS.map((p, i) => ({
    id: p.id, body: p.body, corona: corona(p.corona),
    at: { x: places[i].x + left, y: places[i].y + top, r: places[i].r },
    flare: Number(p.is === "flare"), energy: Number(p.is === "energy"), rest: Number(p.is === "rest"),
  }));
}

/** The names go along with the planets while they are in sight. */
function follow() {
  following = 0;
  if (!SKIES[current]?.galaxy) return;
  for (const el of names) {
    const at = planets.get(el.dataset.of!);
    if (at) el.style.transform = `translate(${at.x}px, ${at.y + at.r * 1.25 + 10}px) translateX(-50%)`;
  }
  following = requestAnimationFrame(follow);
}

function paint() {
  const sky = SKIES[current];
  if (!sky) return;
  const [w, h] = [canvas.clientWidth, canvas.clientHeight];
  const far = sky.galaxy ? galaxy(w, h) : null;
  const at = far ? far[0].at : sky.at(w, h);
  const scene: Scene = {
    id: PROJECTS[0].id, galaxy: far,
    x: at.x, y: at.y, radius: at.r,
    light: sky.light, flare: 0, energy: Number(!!sky.working || !!far), rest: 0, finished: 0,
    body: sky.body, home: !!sky.home, moon: null,
    rain: 0, clouds: 0, dusk: 0,
    corona: corona(look.corona), theme: look.theme, alive: true,
  };
  eclipse?.(scene);
  document.documentElement.toggleAttribute("data-galaxy", !!far && !!eclipse);
  if (far && !following) follow();
}

/** The section that has the middle of the window. */
function arrive() {
  const middle = window.innerHeight * 0.55;
  const next = sections.findLast((s) => s.getBoundingClientRect().top <= middle)?.id ?? sections[0].id;
  if (next === current) return;
  current = next;
  const wanted = SKIES[current].corona;
  setLook({ corona: wanted === "own" ? look.own : wanted });
}

onLook(paint);
arrive();
window.addEventListener("scroll", arrive, { passive: true });
window.addEventListener("resize", () => (arrive(), paint()));
