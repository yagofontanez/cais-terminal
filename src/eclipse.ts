import { pulse } from "./pulse";
import type { Corona, Theme } from "./theme";

const VERTEX = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }";
const FRAGMENT = `
precision highp float;
uniform vec2 center;
uniform float radius, time, flow, light, flare, energy, rest, burst, height, day, ready, scale;
uniform float beat, loud, turn, roll, real, rain, clouds, dusk;
uniform vec3 sun; // where its light comes from, for who looks at the moon with north up
uniform sampler2D moon;
uniform vec3 fire, halo, rim, top, bottom, canvas;
const float PI = 3.14159265;

float hash(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
// How bright the ground is and how much light it catches, both 0 to 1
vec2 ground(vec2 p){
  p = vec2(p.x * cos(roll) + p.y * sin(roll), p.y * cos(roll) - p.x * sin(roll));
  vec3 n = vec3(p, sqrt(max(1. - dot(p, p), 0.)));
  float tilt = .12 * (1. - real);
  vec3 g = vec3(n.x, n.y * cos(tilt) - n.z * sin(tilt), n.y * sin(tilt) + n.z * cos(tilt));
  float lon = atan(g.x, g.z) + turn, lat = asin(clamp(g.y, -1., 1.));
  vec3 map = texture2D(moon, vec2(fract(lon / (2. * PI) + .5), lat / PI + .5)).rgb;
  vec3 east = normalize(vec3(g.z, 0., -g.x) + 1e-5), north = cross(g, east);
  vec2 slope = (map.gb - .5) * 1.9;
  vec3 bumped = normalize(g - east * slope.x - north * slope.y);
  bumped = vec3(bumped.x, bumped.y * cos(tilt) + bumped.z * sin(tilt), bumped.z * cos(tilt) - bumped.y * sin(tilt));
  return vec2(map.r, max(dot(bumped, normalize(sun)), 0.));
}
// Thin slanted drops, in points so they look the same on any screen
float drops(vec2 at, float size, float speed){
  at.x += at.y * .16;
  vec2 cell = vec2(at.x / size, at.y / (size * 9.) + time * speed);
  float column = hash(vec3(floor(cell.x), 4., size));
  cell.y += column * 17.;
  float here = hash(vec3(floor(cell), size));
  vec2 f = fract(cell);
  return step(1. - rain * .42, here) * smoothstep(.5, .38, abs(f.x - .5) * size * .75) * smoothstep(0., .5, f.y) * smoothstep(.62, .5, f.y) * (.4 + .6 * column);
}
void main(){
  vec2 p = (gl_FragCoord.xy - center) / radius;
  float r = length(p);
  vec2 dir = p / max(r, 1e-4);
  float d = max(r - 1., 0.), lr = log(max(r, .5));
  // Sampling noise by direction only stretches it into rays
  float big = noise(vec3(dir * 1.7 + 5., flow * .035));
  float rays = noise(vec3(dir * 8. + 20., lr * .8 - flow * .06)) * .5
             + noise(vec3(dir * 22. + 40., lr * 1.3 - flow * .1)) * .32
             + noise(vec3(dir * 60. + 90., lr * 1.6 - flow * .14)) * .18;
  float reach = mix(.4, 1.7, big) * (1. + energy * .45 + loud * .3 + beat * .8);
  float outside = smoothstep(-1.2, 1.2, (r - 1.) * radius);
  float body = exp(-d / (.33 * reach)) * (.5 + 1.15 * (rays - .42) * min(d * 4., 1.) * 1.7);
  // The music pushes the rays out, and each beat runs along them from the edge
  float glow = max(body, 0.) * (1. + beat * .38) + beat * exp(-pow((d - .1) / .12, 2.)) * rays * .45;
  float bead = distance(p, vec2(-.669, .743)); // the diamond ring: last bead of sun at the edge
  float spark = (exp(-pow(bead / .05, 2.)) * 1.3 + exp(-bead / .15) * .45) * (.8 + flare * (1.5 + .8 * sin(time * 3.2)));
  // Working: a hot arc runs around the edge, with a tail behind it
  float behind = mod(atan(dir.y, dir.x) + time * .9, 2. * PI);
  float arc = energy * exp(-behind / .8) * smoothstep(0., .12, behind) * (exp(-d / .022) + exp(-d / .13) * .55);
  // Finished: one ring of light leaves the disc
  float away = 1. - burst;
  float wave = away * away * (.25 + rays * 1.5) * smoothstep(0., .06, burst) * exp(-pow((r - 1. - burst * 1.5) / (.03 + burst * .22), 2.));
  float up = gl_FragCoord.y / height;
  vec3 sky = mix(bottom, top, up);
  float low = dusk * exp(-up * 3.4);
  float veil = 0.;
  if (clouds > .01) {
    vec2 q = gl_FragCoord.xy / scale / vec2(520., 230.) + vec2(time * .006, 0.);
    float puff = noise(vec3(q, time * .012)) * .55 + noise(vec3(q * 2.3 + 7., time * .02)) * .3 + noise(vec3(q * 5.1 + 3., 1.)) * .15;
    veil = clouds * smoothstep(.62 - clouds * .3, .95 - clouds * .18, puff);
  }
  float wet = rain > .01 ? drops(gl_FragCoord.xy / scale, 7., 1.5) * .7 + drops(gl_FragCoord.xy / scale + 90., 12., 1.15) : 0.;

  vec2 soil = r < 1.02 ? ground(p / max(r, 1.)) : vec2(0.);
  float edge = pow(clamp(r, 0., 1.), 7.);
  // At night the ground is only hinted at, so text on it stays readable. A thin phase can shine more than a full one
  float shine = mix(.27 * soil.y * soil.y, mix(.62, .27, smoothstep(-.4, 1., sun.z)) * pow(soil.y, 1.3), real);
  vec3 dark = mix(vec3(.62), rim, .45) * (.22 + soil.x) * (.012 + shine) + (fire * .12 + halo * .14) * edge;
  dark = mix(vec3(0.), dark, ready);

  vec3 night = sky + (1. - outside) * dark + outside * (halo * exp(-d / 1.5) * .4 + fire * glow * .95 + rim * exp(-d / .03) * (.85 + rest * .7) + mix(rim, vec3(1.), .35) * arc * 1.7 + mix(fire, rim, .35) * wave * 1.1);
  night += spark * mix(vec3(1., .95, .88), rim, .4);
  vec2 cell = floor(gl_FragCoord.xy / 2.);
  night += step(.9986, hash(vec3(cell, 7.))) * hash(vec3(cell, 3.)) * smoothstep(1.3, 2.2, r) * .4 * (1. - clouds * .85);
  night += outside * low * (vec3(1., .42, .2) * .42 + fire * .16);
  // Clouds pass in front of the corona, which lights them from behind
  float seen = veil * mix(.35, 1., outside);
  night = mix(night, night * .42 + mix(sky, halo, .5) * .5 + fire * exp(-d / .8) * .07 * outside, seen * .85);
  night += wet * (mix(rim, vec3(.75, .82, 1.), .55) * (.10 + .16 * exp(-d / .6)));
  night = 1. - exp(-night * 1.25);

  // By day light cannot be added to a white sky, so the corona stains it instead
  vec3 paper = mix(sky, vec3(1.), .7);
  vec3 noon = mix(sky, mix(fire, vec3(1.), .72), exp(-d / 1.1) * .6);
  noon = mix(noon, mix(fire, vec3(1.), .18), clamp(glow * .95, 0., .85));
  noon = mix(noon, fire, exp(-d / .02) * .7);
  noon = mix(noon, fire, clamp(arc * .9 + wave * .5 + rest * exp(-d / .04) * .35, 0., .9));
  vec3 shadow = mix(sky, mix(fire, halo, .35), .30) * .80;
  vec3 pale = mix(shadow, vec3(1.), clamp(.12 + soil.y * 1.08, 0., 1.)) * mix(mix(vec3(.74), fire, .16) * 1.06, vec3(1.04), soil.x);
  pale = mix(pale, mix(fire, vec3(1.), .55), edge * .35);
  noon = mix(mix(paper, pale, ready), noon, outside);
  noon = mix(noon, mix(fire, vec3(1.), .35), clamp(exp(-bead / .13) * (.35 + flare * .5), 0., 1.));
  noon = mix(noon, vec3(1.), clamp(exp(-pow(bead / .05, 2.)) * 1.2, 0., 1.));

  noon = mix(noon, mix(vec3(1., .72, .5), fire, .25), low * .5 * outside);
  noon = mix(noon, mix(sky * .86, halo, .12), veil * .42 * mix(.3, 1., outside));
  noon = mix(noon, mix(halo, sky, .35), wet * .3);

  vec3 col = mix(canvas, mix(night, noon, day), light);
  col += (hash(vec3(gl_FragCoord.xy, 1.)) - .5) / 128.;  // hides banding
  gl_FragColor = vec4(col, 1.);
}`;

export type Scene = {
  /** Where the disc sits, in CSS pixels from the top left. */
  x: number; y: number; radius: number;
  light: number;
  /** Waiting for the user, working, and finished but not seen yet; each 0 or 1. */
  flare: number; energy: number; rest: number;
  /** How many answers ended so far: a wave leaves the disc each time it goes up. */
  finished: number;
  /** The moon of today, `angle` degrees away from the sun; without it the moon only turns slowly. */
  moon: { angle: number; south: boolean } | null;
  /** Weather, each 0 to 1. */
  rain: number; clouds: number; dusk: number;
  corona: Corona;
  theme: Theme;
  /** Keep drifting; otherwise it draws only until it settles. */
  alive: boolean;
};

const NUMBERS = ["x", "y", "radius", "light", "flare", "energy", "rest", "rain", "clouds", "dusk"] as const;
const COLORS = ["fire", "halo", "rim", "top", "bottom", "canvas"] as const;
/** Light and position of the moon. Slightly leaned, as it is through most of the night. */
export function moonLight(moon: Scene["moon"]) {
  // From the side of the bead, a little in front
  if (!moon) return { sun: [-0.52, 0.58, 0.63], roll: [0], real: [0] };
  const angle = (moon.angle * Math.PI) / 180;
  return { sun: [Math.sin(angle), 0, -Math.cos(angle)], roll: [moon.south ? Math.PI - 0.35 : 0.35], real: [1] };
}
const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

export function createEclipse(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
  if (!gl) return null; // the CSS background stays

  let uniforms: Record<string, WebGLUniformLocation | null> = {};
  const setup = () => {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
    uniforms = Object.fromEntries(
      ["center", "time", "flow", "burst", "height", "radius", "light", "flare", "energy", "rest", "day", "ready", "scale", "beat", "loud", "turn", "roll", "real", "sun", "rain", "clouds", "dusk", ...COLORS].map((n) => [n, gl.getUniformLocation(program, n)]),
    );
  };
  setup();

  const image = new Image();
  const upload = () => {
    if (!image.naturalWidth) return;
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    // The slopes are data, not a picture to be color corrected
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); // mipmaps would show the map's seam
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    wake();
  };
  image.onload = upload;
  image.src = new URL("./moon.jpg", import.meta.url).href;

  let target: Scene | null = null;
  let now: Record<string, number[]> = {};
  let frame = 0;
  let last = 0;
  let time = 40;
  /** Time for the rays, which runs faster while an agent works. */
  let flow = 40;
  /** How much the moon turned. A real one always shows the same side. */
  let turn = 0;
  /** The sound as drawn: up at once, down softly. */
  const felt = { beat: 0, loud: 0 };
  /** How far the wave went, from 0 to 1. */
  let burst = 1;

  const goals = (s: Scene): Record<string, number[]> => ({
    ...Object.fromEntries(NUMBERS.map((k) => [k, [s[k]]])),
    day: [s.theme.light ? 1 : 0],
    ready: [image.naturalWidth ? 1 : 0],
    ...moonLight(s.moon),
    fire: rgb(s.corona.fire), halo: rgb(s.corona.halo), rim: rgb(s.corona.rim),
    top: rgb(s.theme.sky[0]), bottom: rgb(s.theme.sky[1]), canvas: rgb(s.theme.canvas),
  });

  const draw = (t: number) => {
    frame = 0;
    if (!target) return;
    const goal = goals(target);
    const elapsed = Math.min(t - last, 100) / 1000;
    let moving = burst < 1;
    // Slow drift does not need 60 frames per second; movement does.
    for (const key in goal)
      goal[key].forEach((g, i) => (moving ||= Math.abs(g - now[key][i]) > (Math.abs(g) + 1) * 0.0015));
    const music = !calm.matches && (pulse.beat > 0.01 || pulse.loud > 0.01 || felt.beat > 0.01 || felt.loud > 0.01);
    if (!moving && !music && t - last < 38) return void (frame = requestAnimationFrame(draw));
    last = t;
    if (!calm.matches) {
      time += elapsed;
      flow += elapsed * (1 + now.energy[0] * 1.8 + felt.loud * 1.2 + felt.beat * 2.5);
      felt.beat += (pulse.beat - felt.beat) * (1 - Math.exp(-elapsed * (pulse.beat > felt.beat ? 26 : 9)));
      felt.loud += (pulse.loud - felt.loud) * (1 - Math.exp(-elapsed * 5));
    }
    burst = Math.min(1, burst + elapsed / 2.4);
    const side = Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
    if (!target.moon) turn += calm.matches ? 0 : elapsed * 0.008;
    else turn = Math.abs(side - turn) < 0.002 || calm.matches ? side : turn + (side - turn) * (1 - Math.exp(-elapsed * 3));
    moving ||= !!target.moon && turn !== side;
    const ease = moving && !calm.matches ? 1 - Math.exp(-elapsed * 5.5) : 1;
    for (const key in goal) now[key] = now[key].map((v, i) => v + (goal[key][i] - v) * ease);

    const scale = canvas.width / canvas.clientWidth;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.center, now.x[0] * scale, canvas.height - now.y[0] * scale);
    gl.uniform1f(uniforms.radius, now.radius[0] * scale);
    gl.uniform1f(uniforms.height, canvas.height);
    gl.uniform1f(uniforms.time, time);
    gl.uniform1f(uniforms.flow, flow);
    gl.uniform1f(uniforms.burst, burst);
    gl.uniform1f(uniforms.scale, scale);
    gl.uniform1f(uniforms.beat, calm.matches ? 0 : felt.beat);
    gl.uniform1f(uniforms.loud, calm.matches ? 0 : felt.loud);
    gl.uniform1f(uniforms.turn, turn);
    gl.uniform3fv(uniforms.sun, now.sun);
    for (const k of ["light", "flare", "energy", "rest", "day", "ready", "roll", "real", "rain", "clouds", "dusk"]) gl.uniform1f(uniforms[k], now[k][0]);
    for (const k of COLORS) gl.uniform3fv(uniforms[k], now[k]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (moving || (target.alive && !calm.matches)) frame = requestAnimationFrame(draw);
  };
  const wake = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };

  const resize = () => {
    const scale = Math.min(window.devicePixelRatio, 1.5);
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(canvas.clientHeight * scale);
    wake();
  };
  new ResizeObserver(resize).observe(canvas);
  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => (setup(), upload(), wake()));

  return (scene: Scene) => {
    // On resize the disc should stick to its place instead of chasing it
    if (!target) now = goals(scene);
    else if (scene.finished > target.finished && !calm.matches) burst = 0;
    target = scene;
    wake();
  };
}
