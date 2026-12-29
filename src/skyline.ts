/** Draws the city of town.ts. Frames are only drawn while something moves. */
import { type Building, CENTER, eyeOf, LENS, type Plan, type Size, type View } from "./town";
import type { Corona, Theme } from "./theme";

const VERTEX = `#version 300 es
in vec3 at; in vec3 face; in vec2 wall; in vec4 about; in vec2 live;
uniform vec3 eye, right, up, ahead; uniform vec4 frame; uniform float rise;
out vec3 spot; out vec3 side; out vec2 on; out vec4 what; out vec2 glow;
void main() {
  vec3 p = at;
  // about: seed (or less than 0 for what is not a building), height, ground, whether it rises now
  float grown = about.w > 0.5 ? smoothstep(0.0, 1.0, clamp(rise * 1.7 - fract(about.x * 7.13) * 0.7, 0.0, 1.0)) : 1.0;
  if (about.x >= 0.0) p.y = about.z + (p.y - about.z) * grown;
  spot = p; side = face; on = wall; what = about; glow = live;
  vec3 to = p - eye;
  float far = dot(to, ahead);
  gl_Position = vec4(dot(to, right) * frame.x + frame.z * far, dot(to, up) * frame.y + frame.w * far, far - 0.2, far);
}`;

/** The ground far away takes the color of the air in front of it, eclipse included, so no line is seen where it meets the sky. */
const AIR = `
uniform vec3 fire, halo, rim, canvas, tint, top; uniform float day, turn;
float dice(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
vec3 earth() { return mix(mix(canvas, halo, 0.18), mix(canvas, tint, 0.1), day); }
const float SIZE = 0.1;
float sunward(vec3 way) {
  // Always ahead of where the camera first looks from
  vec3 there = normalize(vec3(-sin(turn - 0.2), 0.068, -cos(turn - 0.2)));
  return acos(clamp(dot(way, there), -1.0, 1.0));
}
vec3 air(vec3 way) {
  float high = way.y, from = sunward(way) - SIZE, away = max(from, 0.0);
  vec3 c = mix(earth(), top, smoothstep(0.0, 0.5, high)) + fire * mix(0.13, 0.03, day) * exp(-abs(high) * 8.0);
  float crown = exp(-away * 9.0) * 0.42 * (high < 0.0 ? exp(high * 9.0) : 1.0);
  float edge = exp(-away * 90.0);
  c = mix(c + fire * crown + mix(fire, rim, edge * 0.7) * edge * 0.85, mix(c, fire, crown * 0.55 + edge * 0.4), day);
  return mix(c, mix(canvas * 0.55, canvas, day), 1.0 - smoothstep(-0.002, 0.001, from));
}
// Dark gradients show their steps without it
float grain() { return (dice(gl_FragCoord.xy * 0.013) - 0.5) / 128.0; }`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 spot; in vec3 side; in vec2 on; in vec4 what; in vec2 glow;
uniform vec3 eye, middle, accent, raise;
uniform float reach, time, hover, asked;
out vec4 color;
${AIR}
void main() {
  vec3 c;
  float shade = side.y > 0.5 ? 1.0 : abs(side.x) > 0.5 ? 0.72 : 0.5;
  if (what.x < -50.0) {
    c = earth();
  } else if (what.x < 0.0) {
    float depth = -what.x - 1.0;
    vec2 e = min(on, what.yz - on);
    float line = side.y > 0.5 ? 1.0 - smoothstep(0.0, 0.05 + fwidth(on.x), min(e.x, e.y)) : 1.0;
    c = mix(mix(canvas, halo, 0.3 + depth * 0.09), mix(raise, mix(tint, accent, 0.5), 0.07 + depth * 0.04), day);
    c = mix(c, accent, line * mix(0.42, 0.34, day) / (1.0 + depth * 0.7));
  } else {
    float power = glow.x, height = spot.y - what.z;
    float chosen = abs(hover - what.x) < 0.0001 ? 1.0 : 0.0;
    float out_ = asked * (1.0 - glow.y);
    vec3 night = mix(mix(canvas, halo, 0.62), rim, 0.05 + 0.05 * dice(vec2(what.x, 3.0))) * shade * 1.7 + accent * 0.05 * shade + fire * 0.15 * exp(-height * 1.5);
    vec3 noon = mix(raise, mix(tint, accent, 0.55), side.y > 0.5 ? 0.02 : mix(0.34, 0.1, (shade - 0.5) / 0.22)) - (vec3(1.0) - accent) * 0.07 * exp(-height * 1.6);
    c = mix(night, noon, day);
    if (side.y < 0.5) {
      vec2 grid = on * vec2(6.0, 5.0);
      vec2 cell = floor(grid), in_ = abs(fract(grid) - 0.5);
      vec2 soft = fwidth(grid);
      float blur = clamp(max(soft.x, soft.y) * 1.4 - 0.35, 0.0, 1.0);
      float pane = (1.0 - smoothstep(0.3 - soft.x, 0.3 + soft.x, in_.x)) * (1.0 - smoothstep(0.27 - soft.y, 0.27 + soft.y, in_.y));
      float roll = dice(cell + what.x * 91.7 + side.xz * 17.0);
      float blink = 0.8 + 0.2 * sin(time * (1.5 + roll * 4.0) + roll * 40.0);
      float open = mix(step(0.8, roll) * 0.5, step(0.12, roll) * blink, clamp(power, 0.0, 1.0));
      // From afar single windows turn into noise, so they become their average
      float lit = mix(pane * open, mix(0.1, 0.42, power), blur);
      float glass = mix(pane, 0.35, blur);
      vec3 lamp = mix(mix(accent, rim, 0.45), mix(fire, rim, 0.45), power);
      c = mix(mix(c, canvas * 0.7, glass * 0.5) + lamp * lit * mix(0.75, 1.35, power), mix(mix(c, tint, glass * 0.2), accent, lit * mix(0.35, 0.9, power)), day);
    }
    vec2 e = side.y > 0.5 ? min(on, vec2(what.y) - on) : vec2(1.0);
    float edge = side.y > 0.5 ? 1.0 - smoothstep(0.0, 0.05 + fwidth(on.x) * 0.8, min(e.x, e.y)) : 0.0;
    c = mix(c, accent, max(edge * mix(0.22, 1.0, max(power, chosen)), side.y > 0.5 ? power * 0.55 : power * mix(0.1, 0.24, day)));
    c = mix(c, mix(rim, accent, day), chosen * 0.3);
    c = mix(c, accent, asked * glow.y * 0.5);
    c = mix(c, earth(), out_ * 0.72);
  }
  float away = length(spot.xz - middle.xz);
  c = mix(c, air(normalize(spot - eye)), smoothstep(reach * 0.75, reach * 3.2, away));
  color = vec4(c + grain(), 1.0);
}`;

const SKY_VERTEX = `#version 300 es
in vec2 at; out vec2 on;
void main() { on = at; gl_Position = vec4(at, 0.9999, 1.0); }`;

/** The horizon burns behind the city, and the eclipse of the start screen is there. */
const SKY_FRAGMENT = `#version 300 es
precision highp float;
in vec2 on; uniform vec3 right, up, ahead; uniform vec4 frame;
out vec4 color;
${AIR}
void main() {
  vec3 way = normalize(ahead + right * (on.x - frame.z) / frame.x + up * (on.y - frame.w) / frame.y);
  float high = way.y;
  vec3 c = air(way);
  vec2 cell = vec2(atan(way.x, way.z) * 60.0, high * 60.0), id = floor(cell);
  float star = step(0.968, dice(id)) * (1.0 - smoothstep(0.02, 0.1, length(fract(cell) - 0.5)));
  c += rim * star * 0.7 * (1.0 - day) * smoothstep(0.03, 0.25, high) * step(SIZE, sunward(way));
  color = vec4(c + grain(), 1.0);
}`;

const BEAM_FRAGMENT = `#version 300 es
precision highp float;
in vec2 on; in vec4 what; in vec2 glow; uniform vec3 accent; uniform float day;
out vec4 color;
void main() {
  float a = glow.x * pow(1.0 - clamp(on.y / what.y, 0.0, 1.0), 2.2) * mix(0.34, 0.3, day);
  color = vec4(accent * a, a * day);
}`;

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
/** Numbers in a vertex that never change: at, face, wall, about. */
const FIXED = 12;
const VERTICES = 30;

type Lamp = { power: number; goal: number };
export type Skyline = NonNullable<ReturnType<typeof createSkyline>>;

/** `drawn` runs after each frame, for what is written over the city to follow it. */
export function createSkyline(canvas: HTMLCanvasElement, drawn: (view: View) => void) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "low-power" });
  if (!gl) return null;

  type Program = { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null };
  const link = (vertex: string, fragment: string): Program => {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    ["at", "face", "wall", "about", "live"].forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    const places = new Map<string, WebGLUniformLocation | null>();
    return { program, at: (name) => (places.has(name) ? places.get(name)! : (places.set(name, gl.getUniformLocation(program, name)), places.get(name)!)) };
  };
  type Mesh = { array: WebGLVertexArrayObject; fixed: WebGLBuffer; live: WebGLBuffer };
  const mesh = (): Mesh => {
    const made = { array: gl.createVertexArray(), fixed: gl.createBuffer(), live: gl.createBuffer() };
    gl.bindVertexArray(made.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, made.fixed);
    let from = 0;
    [3, 3, 2, 4].forEach((size, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, FIXED * 4, from * 4);
      from += size;
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, made.live);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 0, 0);
    return made;
  };
  let parts: { city: Program; sky: Program; beam: Program; town: Mesh; beams: Mesh; far: WebGLVertexArrayObject };
  const setup = () => {
    parts = { city: link(VERTEX, FRAGMENT), sky: link(SKY_VERTEX, SKY_FRAGMENT), beam: link(VERTEX, BEAM_FRAGMENT), town: mesh(), beams: mesh(), far: gl.createVertexArray() };
    gl.bindVertexArray(parts.far);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.depthFunc(gl.LEQUAL);
  };
  setup();

  let plan: Plan = { buildings: [], districts: [], w: 1, d: 1 };
  let known = new Map<string, number>();
  let rising: boolean[] = [];
  let live = new Float32Array(0);
  let count = 0;
  let paint: { theme: Theme; corona: Corona; accent: string } | null = null;
  let stage = { x: 0, y: 0, w: 1, h: 1 };
  let view: View | null = null;
  let goal: View | null = null;
  let first = 0;
  let rise = 1;
  let time = 0;
  let hovered = -1;
  let asked = 0;
  let asking = false;
  const lamps = new Map<string, Lamp>();
  let frame = 0;
  let last = 0;
  let gone = false;

  /** The seed is what tells a building from the others in the shader too. */
  const seedOf = (index: number) => (index + 1) / 4096;
  /** Four walls and a roof; nobody sees the bottom. */
  const box = (out: Float32Array, start: number, b: { x: number; y: number; z: number; w: number; h: number; d: number }, about: number[]) => {
    const [x, y, z, X, Y, Z] = [b.x, b.y, b.z, b.x + b.w, b.y + b.h, b.z + b.d];
    const faces: [number[], number[][], number[][]][] = [
      [[0, 1, 0], [[x, Y, z], [x, Y, Z], [X, Y, Z], [X, Y, z]], [[0, 0], [0, b.d], [b.w, b.d], [b.w, 0]]],
      [[1, 0, 0], [[X, y, z], [X, Y, z], [X, Y, Z], [X, y, Z]], [[0, 0], [0, b.h], [b.d, b.h], [b.d, 0]]],
      [[-1, 0, 0], [[x, y, z], [x, Y, z], [x, Y, Z], [x, y, Z]], [[0, 0], [0, b.h], [b.d, b.h], [b.d, 0]]],
      [[0, 0, 1], [[x, y, Z], [x, Y, Z], [X, Y, Z], [X, y, Z]], [[0, 0], [0, b.h], [b.w, b.h], [b.w, 0]]],
      [[0, 0, -1], [[x, y, z], [x, Y, z], [X, Y, z], [X, y, z]], [[0, 0], [0, b.h], [b.w, b.h], [b.w, 0]]],
    ];
    let at = start * FIXED;
    for (const [normal, corners, walls] of faces)
      for (const i of [0, 1, 2, 0, 2, 3]) {
        out.set(corners[i], at);
        out.set(normal, at + 3);
        out.set(walls[i], at + 6);
        out.set(about, at + 8);
        at += FIXED;
      }
  };

  const upload = () => {
    const boxes = plan.buildings.length + plan.districts.length + 1;
    count = boxes * VERTICES;
    const fixed = new Float32Array(count * FIXED);
    live = new Float32Array(count * 2);
    plan.buildings.forEach((b, i) => box(fixed, i * VERTICES, b, [seedOf(i), b.w, b.y, Number(rising[i])]));
    plan.districts.forEach((d, i) => box(fixed, (plan.buildings.length + i) * VERTICES, d, [-1 - d.depth, d.w, d.d, 0]));
    const wide = Math.max(plan.w, plan.d) * 400;
    box(fixed, (boxes - 1) * VERTICES, { x: plan.w / 2 - wide, y: -1, z: plan.d / 2 - wide, w: wide * 2, h: 1, d: wide * 2 }, [-100, 0, 0, 0]);
    gl.bindBuffer(gl.ARRAY_BUFFER, parts.town.fixed);
    gl.bufferData(gl.ARRAY_BUFFER, fixed, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, parts.town.live);
    gl.bufferData(gl.ARRAY_BUFFER, live, gl.DYNAMIC_DRAW);
  };
  const setLive = (index: number, slot: 0 | 1, value: number) => {
    for (let v = index * VERTICES; v < (index + 1) * VERTICES; v++) live[v * 2 + slot] = value;
  };
  const sendLive = (index?: number) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, parts.town.live);
    if (index === undefined) gl.bufferSubData(gl.ARRAY_BUFFER, 0, live);
    else gl.bufferSubData(gl.ARRAY_BUFFER, index * VERTICES * 8, live, index * VERTICES * 2, VERTICES * 2);
  };

  /** Light goes up from where an agent is, so it is found from anywhere. */
  const drawBeams = () => {
    const lit = [...lamps].flatMap(([path, { power }]) => {
      const b = plan.buildings[known.get(path) ?? -1];
      return b && power > 0.5 ? [{ b, power: (power - 0.5) * 2 }] : [];
    });
    if (!lit.length) return;
    const tall = Math.max(5, Math.hypot(plan.w, plan.d) * 0.34);
    const fixed = new Float32Array(lit.length * VERTICES * FIXED);
    const power = new Float32Array(lit.length * VERTICES * 2);
    lit.forEach((l, i) => {
      box(fixed, i * VERTICES, { ...l.b, y: l.b.y + l.b.h, h: tall }, [-1, tall, 0, 0]);
      // Without a lid
      for (let v = i * VERTICES + 6; v < (i + 1) * VERTICES; v++) power[v * 2] = l.power;
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, parts.beams.fixed);
    gl.bufferData(gl.ARRAY_BUFFER, fixed, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, parts.beams.live);
    gl.bufferData(gl.ARRAY_BUFFER, power, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(parts.beams.array);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, lit.length * VERTICES);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  };

  const draw = (t: number) => {
    frame = 0;
    if (gone || !view || !goal || !paint || gl.isContextLost()) return;
    const working = !calm.matches && [...lamps.values()].some((l) => l.goal === 1);
    let moving = rise < 1 || asked !== Number(asking);
    for (const key of ["x", "z", "far", "turn", "rise"] as const) moving ||= Math.abs(goal[key] - view[key]) > (key === "turn" || key === "rise" ? 0.0008 : view.far * 0.0008);
    for (const l of lamps.values()) moving ||= l.power !== l.goal;
    // Lights that blink do not need every frame of the screen
    if (!moving && working && t - last < 40) return void (frame = requestAnimationFrame(draw));
    const elapsed = Math.min(t - last, 60) / 1000;
    last = t;
    time += elapsed;
    const near = (speed: number) => (calm.matches ? 1 : 1 - Math.exp(-elapsed * speed));
    for (const key of ["x", "z", "far", "turn", "rise"] as const) view[key] = moving ? view[key] + (goal[key] - view[key]) * near(first > 0 ? 2.6 : 8) : goal[key];
    first = Math.max(0, first - elapsed);
    rise = calm.matches ? 1 : Math.min(1, rise + elapsed / 1.7);
    asked = Math.abs(Number(asking) - asked) < 0.01 ? Number(asking) : asked + (Number(asking) - asked) * near(10);
    for (const [path, l] of lamps) {
      const index = known.get(path);
      if (l.power !== l.goal) {
        l.power = Math.abs(l.goal - l.power) < 0.01 ? l.goal : l.power + (l.goal - l.power) * near(l.goal > l.power ? 6 : 1.4);
        if (index !== undefined) setLive(index, 0, l.power), sendLive(index);
      }
      if (!l.goal && !l.power) lamps.delete(path);
    }

    const scale = Math.min(window.devicePixelRatio, 2);
    const [W, H] = [canvas.clientWidth, canvas.clientHeight];
    const [w, h] = [Math.round(W * scale), Math.round(H * scale)];
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0, 0, w, h);
    const { eye, right, up, ahead } = eyeOf(view);
    const { theme, corona, accent } = paint;
    const reach = Math.hypot(plan.w, plan.d) / 2 + 3;
    // The city is centered in the stage, and drawn behind everything else too
    const lens = [stage.h / W / LENS, stage.h / H / LENS, ((stage.x + stage.w / 2) / W) * 2 - 1, 1 - ((stage.y + stage.h * CENTER) / H) * 2];
    const colors = { fire: corona.fire, halo: corona.halo, rim: corona.rim, accent, canvas: theme.canvas, raise: theme.raise, tint: theme.tint, top: theme.sky[0] };
    const use = ({ program, at }: Program) => {
      gl.useProgram(program);
      for (const [name, hex] of Object.entries(colors)) gl.uniform3fv(at(name), rgb(hex));
      for (const [name, vector] of Object.entries({ eye, right, up, ahead, middle: [plan.w / 2, 0, plan.d / 2] })) gl.uniform3fv(at(name), vector);
      gl.uniform4fv(at("frame"), lens);
      for (const [name, value] of Object.entries({ day: Number(!!theme.light), reach, time, rise, hover: hovered < 0 ? -9 : seedOf(hovered), asked, turn: 0.62 })) gl.uniform1f(at(name), value);
    };
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    use(parts.sky);
    gl.bindVertexArray(parts.far);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    use(parts.city);
    gl.bindVertexArray(parts.town.array);
    // The ground goes to the horizon, too large for its depth to be exact, so it is drawn under everything
    gl.drawArrays(gl.TRIANGLES, count - VERTICES, VERTICES);
    gl.enable(gl.DEPTH_TEST);
    gl.drawArrays(gl.TRIANGLES, 0, count - VERTICES);
    use(parts.beam);
    drawBeams();
    drawn(view);
    if (moving || working) frame = requestAnimationFrame(draw);
  };
  const wake = () => {
    if (!frame && !gone) {
      // It slept since the last frame
      if (performance.now() - last > 100) last = performance.now() - 16;
      frame = requestAnimationFrame(draw);
    }
  };
  const lost = (e: Event) => e.preventDefault();
  const restored = () => (setup(), upload(), relight(), wake());
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);
  const relight = () => {
    for (const [path, l] of lamps) if (known.has(path)) setLive(known.get(path)!, 0, l.power);
    sendLive();
  };

  return {
    /** What was already standing stays; the rest rises. */
    build(next: Plan) {
      const before = known;
      plan = next;
      rising = plan.buildings.map((b) => !before.has(b.path));
      known = new Map(plan.buildings.map((b, i) => [b.path, i]));
      rise = rising.some(Boolean) ? 0 : 1;
      hovered = -1;
      upload();
      relight();
      wake();
    },
    paint(theme: Theme, corona: Corona, accent: string) {
      paint = { theme, corona, accent };
      wake();
    },
    place(next: typeof stage) {
      stage = next;
      wake();
    },
    /** Goes there; the first time it comes down from the sky. */
    look(next: View) {
      if (!view) (view = { ...next, far: next.far * 2.6, rise: 1.25, turn: next.turn - 0.7 }), (first = 2.2);
      goal = next;
      wake();
    },
    get goal() { return goal; },
    get view() { return view; },
    get size(): Size { return stage; },
    get plan() { return plan; },
    /** From 0 to 1 for each file; 1 is where someone is now. */
    light(powers: Map<string, number>) {
      for (const path of lamps.keys()) if (!powers.has(path)) lamps.get(path)!.goal = 0;
      for (const [path, power] of powers) lamps.set(path, { power: lamps.get(path)?.power ?? 0, goal: power });
      wake();
    },
    hover(building: Building | null) {
      const index = building ? known.get(building.path) ?? -1 : -1;
      if (index === hovered) return;
      hovered = index;
      wake();
    },
    /** Leaves in sight only some buildings; null brings all back. */
    mark(paths: Set<string> | null) {
      asking = !!paths;
      if (paths) {
        plan.buildings.forEach((b, i) => setLive(i, 1, Number(paths.has(b.path))));
        sendLive();
      }
      wake();
    },
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
