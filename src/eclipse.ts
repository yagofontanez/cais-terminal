import { pulse } from "./pulse";
import { between, seenFrom } from "./galaxy";
import { type Body, camera, type Disc, lamps, planets, ringed, viewOf } from "./stars";
import type { Corona, Theme } from "./theme";

const VERTEX = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }";
const FRAGMENT = `
precision highp float;
uniform vec2 center;
uniform float radius, time, flow, light, flare, energy, rest, burst, width, height, day, ready, scale;
uniform float beat, loud, turn, roll, real, rain, clouds, dusk;
uniform float saturn, jupiter, hole; // which body it is, each 0 to 1, so one can turn into another
uniform float alone, galaxy;         // drawn over the scene as one more planet, by how much; and how much of the milky way shows
uniform float tilt, lean, dawn;      // how the rings are seen, and how far the sun rose when the app opened
uniform vec2 look;
uniform vec4 lamp[4];                // who works on the rings: angle, lane, power
uniform vec3 lampColor[4];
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
vec2 spin(vec2 v, float a){ return vec2(v.x * cos(a) - v.y * sin(a), v.x * sin(a) + v.y * cos(a)); }
// The point of a gas planet under p, with its pole leaning towards the viewer
vec3 globe(vec2 p, float lift){
  vec3 n = vec3(p, sqrt(max(1. - dot(p, p), 0.)));
  return vec3(n.x, n.y * cos(lift) + n.z * sin(lift), n.z * cos(lift) - n.y * sin(lift));
}
// Bands of cloud, stretched along the wind
float bands(vec3 g, float wild){
  float a = turn * 5.;
  vec3 s = vec3(g.x * cos(a) + g.z * sin(a), g.y, g.z * cos(a) - g.x * sin(a));
  float swirl = noise(s * vec3(3.5, 15., 3.5) + 9.) - .5 + (noise(s * vec3(9., 34., 9.)) - .5) * .5;
  float v = g.y + swirl * .075 * wild;
  float wide = noise(vec3(v * 7.5 + 40., 2., 3.)), thin = noise(vec3(v * 26. + 11., 5., 1.));
  float c = smoothstep(.22, .78, wide) * .68 + thin * .32;
  // The great spot, with a pale collar
  vec2 at = vec2(atan(s.x, s.z), s.y + .36) / vec2(.30, .115);
  float spot = length(at + swirl * .22);
  return mix(c, mix(.98, .16, smoothstep(1., .72, spot)), smoothstep(1.35, 1.05, spot) * step(.5, wild));
}
// How much there is of each ring of Saturn, from the inside out: C, B, the Cassini division, A with its gap, and F
float grooves(float x, float blur){
  float fine = noise(vec3(x * 46., 1., 7.)) * .55 + mix(.5, noise(vec3(x * 130., 4., 2.)), smoothstep(.012, .003, blur)) * .3 + mix(.5, noise(vec3(x * 330., 8., 5.)), smoothstep(.005, .001, blur)) * .15;
  float w = max(blur, .003);
  #define SPAN(a, b) (smoothstep(a - w, a + w, x) * smoothstep(b + w, b - w, x))
  float c = SPAN(1.24, 1.525) * (.10 + .22 * smoothstep(1.24, 1.52, x)) * (.35 + 1.3 * fine);
  float b = SPAN(1.525, 1.95) * (.42 + .75 * fine) * (.72 + .28 * smoothstep(1.53, 1.68, x));
  float gap = SPAN(1.95, 2.025) * .07;
  float a = SPAN(2.025, 2.27) * (.36 + .42 * fine) * (1. - SPAN(2.208, 2.219) * .85);
  float f = exp(-pow((x - 2.33) / max(.006, blur), 2.)) * .22;
  return c + b + gap + a + f;
}
// Small round stars, in points, some brighter than others
float stars(vec2 at, float size, float few){
  vec2 cell = floor(at / size);
  float here = hash(vec3(cell, few * 40.));
  vec2 spot = .15 + .7 * vec2(hash(vec3(cell, 3.)), hash(vec3(cell, 5.)));
  float away = length((fract(at / size) - spot) * size);
  return step(few, here) * exp(-away * away * 2.6) * (.25 + .75 * hash(vec3(cell, 9.)));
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
  vec2 q = spin(p, -lean); // as the rings lie
  float discs = saturn + hole, plain = 1. - saturn - jupiter - hole;
  p = spin(vec2(q.x, q.y / (1. - saturn * .075)), lean); // Saturn is flatter at the poles
  float r = length(p);
  vec2 dir = p / max(r, 1e-4);
  float d = max(r - 1., 0.), lr = log(max(r, .5));
  // Sampling noise by direction only stretches it into rays
  float big = noise(vec3(dir * 1.7 + 5., flow * .035));
  // The finer ones are gone before the light is, and none is seen on the disc, so both are spared
  float close = 1. - smoothstep(.8, 1.4, d), rays = .5;
  if (r > .97) {
    rays = noise(vec3(dir * 8. + 20., lr * .8 - flow * .06)) * .5 + .25;
    rays += close > 0. ? (noise(vec3(dir * 22. + 40., lr * 1.3 - flow * .1)) * .32 + noise(vec3(dir * 60. + 90., lr * 1.6 - flow * .14)) * .18 - .25) * close : 0.;
  }
  // The sun comes out by the bead and its light runs around the edge
  float risen = smoothstep(1.15 - 2.6 * dawn, 1.75 - 2.6 * dawn, dot(dir, vec2(-.669, .743)));
  float reach = mix(.4, 1.7, big) * (1. - discs * .38) * (1. + energy * .45 + loud * .3 + beat * .8);
  float outside = smoothstep(-1.2, 1.2, (r - 1.) * radius);
  float body = exp(-d / (.33 * reach)) * (.5 + 1.15 * (rays - .42) * min(d * 4., 1.) * 1.7);
  // The music pushes the rays out, and each beat runs along them from the edge
  float glow = max(body, 0.) * (1. + beat * .38) + beat * exp(-pow((d - .1) / .12, 2.)) * rays * .45;
  glow *= risen;
  float bead = distance(p, vec2(-.669, .743)); // the diamond ring: last bead of sun at the edge
  float spark = (exp(-pow(bead / .05, 2.)) * 1.3 + exp(-bead / .15) * .45) * (.8 + flare * (1.5 + .8 * sin(time * 3.2))) * (1. - hole) * (dawn + 2.2 * sin(PI * dawn));
  // Working: a hot arc runs around the edge, with a tail behind it
  float behind = mod(atan(dir.y, dir.x) + time * .9, 2. * PI);
  float arc = energy * (1. - discs) * exp(-behind / .8) * smoothstep(0., .12, behind) * (exp(-d / .022) + exp(-d / .13) * .55);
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

  vec2 on = p / max(r, 1.);
  vec2 soil = vec2(0.);
  if (r < 1.02) {
    if (plain > .01) soil += plain * ground(on);
    if (jupiter > .01) {
      vec3 g = globe(on, .06);
      soil += jupiter * vec2(pow(bands(g, 1.), 1.5) * 1.5 - .08, max(dot(vec3(on, sqrt(max(1. - dot(on, on), 0.))), normalize(vec3(-.40, .46, .79))), 0.) * 1.1);
    }
    // Lit by its rings from below, since the sun is behind it
    if (saturn > .01) soil += saturn * vec2(bands(globe(spin(on, -lean), asin(clamp(tilt, 0., 1.))), .25) * .8, .60 - .22 * q.y);
  }
  float edge = pow(clamp(r, 0., 1.), 7.);
  // At night the ground is only hinted at, so text on it stays readable. A thin phase can shine more than a full one
  float shine = mix(.27 * soil.y * soil.y, mix(.62, .27, smoothstep(-.4, 1., sun.z)) * pow(soil.y, 1.3), real);
  vec3 dark = mix(vec3(.62), rim, .45) * (.22 + soil.x) * (.012 + shine) + (fire * .12 + halo * .14) * edge * risen;
  dark = mix(vec3(0.), dark, mix(1., ready, plain)) * (1. - hole);

  // What goes around: the rings, or the hot disk of a black hole
  vec3 lit = vec3(0.);
  float dense = 0., front = step(q.y, 0.);
  if (discs > .01) {
    float x = length(vec2(q.x, q.y / tilt));
    float blur = length(vec2(q.x, q.y / (tilt * tilt))) / max(x, .01) / radius;
    float angle = atan(-q.y / tilt, q.x);
    if (saturn > .01 && x > 1.2 && x < 2.4) {
      float much = grooves(x, blur);
      // The shadow of the planet, away from the sun behind it
      vec3 at = vec3(spin(q, lean), -q.y / tilt * sqrt(1. - tilt * tilt)), from = normalize(vec3(-.60, .52, -.61));
      float along = dot(at, from);
      float shade = smoothstep(-.05, .1, along) + (1. - smoothstep(-.05, .1, along)) * smoothstep(.95, 1.06, length(at - along * from));
      float near = exp(-length(at.xy - vec2(-.669, .743)) / 1.25);
      vec3 color = mix(mix(fire, rim, .22), mix(rim, vec3(1.), .15), smoothstep(1.3, 1.85, x) * .54);
      lit += saturn * color * much * (.045 + shade * (.34 + 1.25 * near)) * smoothstep(0., .8, dawn);
      dense += saturn * min(much * 1.05, .94);
    }
    if (hole > .01 && x > 1.1 && x < 3.) {
      vec2 way = spin(vec2(cos(angle), sin(angle)), -flow * .16) * x;
      float hot = noise(vec3(way * 2.1, x * 7.)) * .5 + noise(vec3(way * 4.5, x * 21.)) * .3 + noise(vec3(way * 2., x * 60.)) * .2;
      float much = smoothstep(1.32, 1.55, x) * smoothstep(2.75, 1.7, x) * smoothstep(.18, .75, hot);
      // The side that comes towards the viewer is brighter
      lit += hole * mix(fire, mix(rim, vec3(1.), .5), smoothstep(2.3, 1.45, x) * hot * 1.35) * much * (1. - .55 * cos(angle)) * 1.5 * smoothstep(0., .8, dawn);
      dense += hole * much * .85;
    }
    for (int i = 0; i < 4; i++) {
      if (lamp[i].z < .01) continue;
      float past = mod(lamp[i].x - angle, 2. * PI), ahead = min(past, 2. * PI - past);
      float trail = exp(-past / .6) * smoothstep(0., .09, past) + exp(-ahead * ahead / .010) * .95;
      float across = (x - lamp[i].y) / .16;
      lit += lampColor[i] * lamp[i].z * trail * exp(-across * across) * (.16 + dense * 1.25) * smoothstep(1.2, 1.3, x);
    }
    // The far half passes behind, and near a black hole it is the bent light that shows
    float shown = max(front, outside * mix(1., smoothstep(1., 1.3, r), hole));
    lit *= shown;
    dense *= shown;
  }
  // Light of the far side of the disk, bent over the black hole, and the thin ring at its edge
  if (hole > .01) {
    float bent = exp(-pow((r - 1.17) / .085, 2.)) * (.55 + .45 * dir.y) * (.55 + .9 * noise(vec3(spin(dir, -flow * .1) * 3., r * 22.)));
    lit += hole * (1. - dense * front) * smoothstep(0., .8, dawn) * (mix(fire, rim, .55) * bent * (1. - .4 * dir.x) * 1.25 + mix(rim, vec3(1.), .5) * exp(-abs(r - 1.025) / .012) * 1.1);
  }

  float over = step(.001, alone);
  vec3 night = sky * (1. - over) + (1. - outside) * dark + outside * (halo * exp(-d / 1.5) * .4 * dawn + fire * glow * .95 * (1. - hole * .6) + rim * exp(-d / .03) * (.85 + rest * .7) * risen * (1. - hole) + mix(rim, vec3(1.), .35) * arc * 1.7 + mix(fire, rim, .35) * wave * 1.1);
  night += spark * mix(vec3(1., .95, .88), rim, .4);
  vec2 far = gl_FragCoord.xy / scale;
  night += (stars(far + look * 3., 17., .955) * .5 + stars(far + look * 7. + 400., 46., .86) * .75) * mix(vec3(1.), rim, .5) * smoothstep(1.05, 1.9, r) * (1. - clouds * .85) * (1. - over);
  float milk = 0.;
  if (galaxy > .01) {
    vec2 at = (gl_FragCoord.xy - vec2(width * .5, height * .5)) / height;
    float along = at.x * .92 + at.y * .39, across = at.y * .92 - at.x * .39;
    float puff = noise(vec3(along * 2.6, across * 5., 2.)) * .6 + noise(vec3(along * 7., across * 13., 6.)) * .4;
    float dust = smoothstep(.42, .7, noise(vec3(along * 4., across * 16., 11.))) * exp(-across * across * 90.);
    milk = galaxy * exp(-across * across * 13.) * (.25 + puff) * (1. - dust * .7) * smoothstep(1., 1.6, r);
    night += milk * (mix(halo, vec3(.55, .56, .75), .55) * .17);
    night += galaxy * exp(-across * across * 9.) * stars(far + look * 2. + 900., 9., .80) * .34 * smoothstep(1.05, 1.9, r);
  }
  night = night * (1. - dense * .72) + lit * (1. + rest * .35);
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
  noon = mix(noon, fire, exp(-d / .02) * .7 * risen);
  noon = mix(noon, fire, clamp(arc * .9 + wave * .5 + rest * exp(-d / .04) * .35, 0., .9));
  vec3 shadow = mix(sky, mix(fire, halo, .35), .30) * .80;
  vec3 pale = mix(shadow, vec3(1.), clamp(.12 + soil.y * 1.08 + saturn * .28 + hole, 0., 1.)) * mix(mix(vec3(.74), fire, .16) * 1.06, vec3(1.04), soil.x);
  pale = mix(pale, mix(fire, vec3(1.), .55), edge * .35);
  noon = mix(mix(paper, mix(pale, paper, hole), mix(1., ready, plain)), noon, outside);
  noon = mix(noon, mix(fire, vec3(1.), .35), clamp(exp(-bead / .13) * (.35 + flare * .5), 0., 1.) * (1. - hole));
  noon = mix(noon, vec3(1.), clamp(exp(-pow(bead / .05, 2.)) * 1.2, 0., 1.) * (1. - hole));
  // Rings are ink here, darker where there is more of them
  float ink = 1. - exp(-dot(lit, vec3(.4)) * mix(1.5, .8, hole));
  noon = mix(noon, mix(mix(fire, sky, .55), mix(fire, halo, .22), ink), clamp(dense * .72 + ink * .45, 0., .92) * mix(1., .8, hole));

  noon = mix(noon, mix(vec3(1., .72, .5), fire, .25), low * .5 * outside);
  noon = mix(noon, mix(sky * .86, halo, .12), veil * .42 * mix(.3, 1., outside));
  noon = mix(noon, mix(halo, sky, .35), wet * .3);
  noon = mix(noon, mix(halo, sky, .45), milk * .22);

  if (over > 0.) {
    // Only itself and its light, over whatever is behind it
    float body = 1. - outside, off = length((gl_FragCoord.xy - center) / radius);
    // The light thins out long before its square ends, while the rings stay whole
    float fade = alone * mix(pow(smoothstep(3., .95, off), 1.4), 1. - smoothstep(2.7, 3., off), clamp(max(body, dense * 1.6), 0., 1.));
    vec4 dark = vec4(night, max(body, min(dense, 1.) * .72));
    vec4 pale = vec4(noon, 1.) * max(body, clamp(distance(noon, sky) * 9., 0., 1.));
    gl_FragColor = mix(dark, pale, day) * fade;
    return;
  }
  vec3 col = mix(canvas, mix(night, noon, day), light);
  col += (hash(vec3(gl_FragCoord.xy, 1.)) - .5) / 128.;  // hides banding
  gl_FragColor = vec4(col, 1.);
}`;

/** A project seen from far away. */
export type Far = { id: string; at: Disc; body: Body; corona: Corona } & Pick<Scene, "flare" | "energy" | "rest">;
export type Scene = {
  /** The project it is about. */
  id: string;
  /** Every project, that one too, while the galaxy is open. Then `x`, `y` and `radius` are its place there. */
  galaxy: Far[] | null;
  /** Where the disc sits, in CSS pixels from the top left. */
  x: number; y: number; radius: number;
  light: number;
  /** Waiting for the user, working, and finished but not seen yet; each 0 or 1. */
  flare: number; energy: number; rest: number;
  /** How many answers ended so far: a wave leaves the disc each time it goes up. */
  finished: number;
  body: Body;
  /** On the start screen. Going to a conversation or back, the camera flies past the rings. */
  home: boolean;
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
    // Each planet of the galaxy covers what is behind it by as much as it says
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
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
      ["center", "time", "flow", "burst", "width", "height", "alone", "galaxy", "radius", "light", "flare", "energy", "rest", "day", "ready", "scale", "beat", "loud", "turn", "saturn", "jupiter", "hole", "tilt", "lean", "dawn", "look", "lamp", "lampColor", "roll", "real", "sun", "rain", "clouds", "dusk", ...COLORS].map((n) => [n, gl.getUniformLocation(program, n)]),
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
  /** The same for the sunrise when the app opens, and for the flight between screens. */
  let dawn = calm.matches ? 1 : 0;
  let trip = 1;
  /** The planets of the galaxy, where they were last, and how much they show. */
  let sky: Far[] = [];
  const spots = new Map<string, Disc>();
  let near = 0;
  /** The flight in or out of the galaxy: where it began, and how far it went. */
  let flight = { from: { x: 0, y: 0, r: 1 }, at: 1 };
  /** Where the pointer is, from -1 to 1. Near things follow it more than far ones. */
  const pointer = { x: 0, y: 0 };
  window.addEventListener("pointermove", (e) => {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
  }, { passive: true });

  const goals = (s: Scene): Record<string, number[]> => ({
    ...Object.fromEntries(NUMBERS.map((k) => [k, [s[k]]])),
    day: [s.theme.light ? 1 : 0],
    ready: [image.naturalWidth ? 1 : 0],
    saturn: [s.body === "saturn" ? 1 : 0], jupiter: [s.body === "jupiter" ? 1 : 0], hole: [s.body === "hole" ? 1 : 0],
    tilt: [viewOf(s.body, s.home).tilt], lean: [viewOf(s.body, s.home).lean],
    ...moonLight(s.moon),
    fire: rgb(s.corona.fire), halo: rgb(s.corona.halo), rim: rgb(s.corona.rim),
    top: rgb(s.theme.sky[0]), bottom: rgb(s.theme.sky[1]), canvas: rgb(s.theme.canvas),
  });

  /** Which of its uniforms make a planet be that one. */
  const BODY = ["saturn", "jupiter", "hole", "tilt", "lean", "sun", "roll", "real", "fire", "halo", "rim"] as const;
  /** Every other project, each one drawn only around itself. */
  const drawOthers = (s: Scene, live: Disc, scale: number) => {
    planets.clear();
    const from = spots.get(s.id);
    if (!from || near < 0.01) return;
    planets.set(s.id, live);
    gl.enable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    gl.uniform1f(uniforms.alone, near);
    for (const k of ["rain", "clouds", "dusk", "galaxy"]) gl.uniform1f(uniforms[k], 0);
    gl.uniform1f(uniforms.light, 1);
    gl.uniform1f(uniforms.burst, 1);
    gl.uniform3fv(uniforms.lampColor, new Float32Array(12));
    for (const [i, p] of sky.entries()) {
      const spot = spots.get(p.id);
      if (p.id === s.id || !spot) continue;
      const { x, y, r } = seenFrom(spot, from, live);
      planets.set(p.id, { x, y, r });
      const half = r * 3.05;
      if (x + half < 0 || y + half < 0 || x - half > canvas.clientWidth || y - half > canvas.clientHeight) continue;
      gl.scissor((x - half) * scale, canvas.height - (y + half) * scale, half * 2 * scale, half * 2 * scale);
      const goal = goals({ ...s, ...p, moon: null });
      for (const k of BODY) (goal[k].length > 1 ? gl.uniform3fv(uniforms[k], goal[k]) : gl.uniform1f(uniforms[k], goal[k][0]));
      gl.uniform2f(uniforms.center, x * scale, canvas.height - y * scale);
      gl.uniform1f(uniforms.radius, r * scale);
      gl.uniform1f(uniforms.turn, turn + i * 1.7);
      for (const k of ["flare", "energy", "rest"] as const) gl.uniform1f(uniforms[k], p[k]);
      gl.uniform4fv(uniforms.lamp, [time * 0.45 + i, 1.8, p.energy, 0, ...Array(12).fill(0)]);
      gl.uniform3fv(uniforms.lampColor, [...rgb(p.corona.accent), ...Array(9).fill(0)]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
  };

  const draw = (t: number) => {
    frame = 0;
    if (!target) return;
    const goal = goals(target);
    const elapsed = Math.min(t - last, 100) / 1000;
    const { look } = camera;
    const [lookX, lookY] = target.home && !calm.matches ? [pointer.x, pointer.y] : [0, 0];
    let moving = burst < 1 || dawn < 1 || trip < 1 || flight.at < 1 || sky.some((p) => { const s = spots.get(p.id); return !!s && Math.abs(s.x - p.at.x) + Math.abs(s.y - p.at.y) + Math.abs(s.r - p.at.r) > 0.6; }) || Math.abs(lookX - look.x) + Math.abs(lookY - look.y) > 0.004;
    // Slow drift does not need 60 frames per second, and even less while nobody works or next to text; movement does.
    for (const key in goal)
      goal[key].forEach((g, i) => (moving ||= Math.abs(g - now[key][i]) > (Math.abs(g) + 1) * 0.0015));
    const music = !calm.matches && (pulse.beat > 0.01 || pulse.loud > 0.01 || felt.beat > 0.01 || felt.loud > 0.01);
    if (!moving && !music && t - last < (target.home && (now.energy[0] > 0.1 || now.rain[0] > 0.01) ? 38 : 58)) return void (frame = requestAnimationFrame(draw));
    last = t;
    if (!calm.matches) {
      time += elapsed;
      flow += elapsed * (1 + now.energy[0] * 1.8 + felt.loud * 1.2 + felt.beat * 2.5);
      felt.beat += (pulse.beat - felt.beat) * (1 - Math.exp(-elapsed * (pulse.beat > felt.beat ? 26 : 9)));
      felt.loud += (pulse.loud - felt.loud) * (1 - Math.exp(-elapsed * 5));
    }
    burst = Math.min(1, burst + elapsed / 2.4);
    dawn = Math.min(1, dawn + elapsed / 1.3);
    trip = Math.min(1, trip + elapsed / 1.25);
    const chase = calm.matches ? 1 : 1 - Math.exp(-elapsed * 4);
    look.x += (lookX - look.x) * chase;
    look.y += (lookY - look.y) * chase;
    flight.at = calm.matches ? 1 : Math.min(1, flight.at + elapsed / 1.15);
    near = target.galaxy ? Math.min(1, Math.max(0, flight.at * 1.7 - 0.5)) : Math.max(0, 1 - flight.at * 1.5);
    if (flight.at === 1) near = target.galaxy ? 1 : 0;
    const side = Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
    if (!target.moon) turn += calm.matches ? 0 : elapsed * 0.008;
    else turn = Math.abs(side - turn) < 0.002 || calm.matches ? side : turn + (side - turn) * (1 - Math.exp(-elapsed * 3));
    moving ||= !!target.moon && turn !== side;
    const ease = moving && !calm.matches ? 1 - Math.exp(-elapsed * (trip < 1 ? 3.6 : 5.5)) : 1;
    for (const key in goal) now[key] = now[key].map((v, i) => v + (goal[key][i] - v) * ease);
    for (const { id, at } of sky) {
      const spot = spots.get(id);
      spots.set(id, spot ? { x: spot.x + (at.x - spot.x) * ease, y: spot.y + (at.y - spot.y) * ease, r: spot.r + (at.r - spot.r) * ease } : at);
    }
    if (flight.at < 1) {
      const at = between(flight.from, { x: target.x, y: target.y, r: target.radius }, flight.at);
      [now.x, now.y, now.radius] = [[at.x], [at.y], [at.r]];
    }

    fit();
    const scale = canvas.width / canvas.clientWidth;
    gl.viewport(0, 0, canvas.width, canvas.height);
    // Halfway the camera is close to the rings and level with them
    const close = Math.sin(Math.PI * trip) ** 2;
    const open = ringed(target.body) ? 1 - close * 0.86 : 1;
    camera.x = now.x[0] - look.x * 9;
    camera.y = now.y[0] - look.y * 6;
    camera.r = now.radius[0] * (1 + close * (ringed(target.body) ? 0.95 : 0.2));
    camera.tilt = now.tilt[0] >= 0.99 ? 1 : now.tilt[0] * open + look.y * 0.022 * (1 - now.tilt[0]);
    camera.lean = now.lean[0] + look.x * 0.022 * (1 - now.tilt[0]);
    gl.uniform2f(uniforms.center, camera.x * scale, canvas.height - camera.y * scale);
    gl.uniform1f(uniforms.radius, camera.r * scale);
    gl.uniform1f(uniforms.tilt, Math.max(0.02, camera.tilt));
    gl.uniform1f(uniforms.lean, camera.lean);
    gl.uniform1f(uniforms.dawn, 1 - (1 - dawn) ** 2);
    gl.uniform2f(uniforms.look, look.x, -look.y);
    // Next to a conversation nobody is drawn on the rings, but work still runs along them
    const lit = target.home && !target.galaxy ? lamps.list.slice(0, 4) : [{ angle: time * 0.45, lane: 1.8, color: target.corona.accent, power: now.energy[0] }];
    gl.uniform4fv(uniforms.lamp, Array.from({ length: 4 }, (_, i) => (lit[i] ? [lit[i].angle, lit[i].lane, lit[i].power, 0] : [0, 0, 0, 0])).flat());
    gl.uniform3fv(uniforms.lampColor, Array.from({ length: 4 }, (_, i) => rgb(lit[i]?.color ?? "#000000")).flat());
    gl.uniform1f(uniforms.width, canvas.width);
    gl.uniform1f(uniforms.height, canvas.height);
    gl.uniform1f(uniforms.alone, 0);
    gl.uniform1f(uniforms.galaxy, near);
    gl.uniform1f(uniforms.time, time);
    gl.uniform1f(uniforms.flow, flow);
    gl.uniform1f(uniforms.burst, burst);
    gl.uniform1f(uniforms.scale, scale);
    gl.uniform1f(uniforms.beat, calm.matches ? 0 : felt.beat);
    gl.uniform1f(uniforms.loud, calm.matches ? 0 : felt.loud);
    gl.uniform1f(uniforms.turn, turn);
    gl.uniform3fv(uniforms.sun, now.sun);
    for (const k of ["light", "flare", "energy", "rest", "day", "ready", "saturn", "jupiter", "hole", "roll", "real", "rain", "clouds", "dusk"]) gl.uniform1f(uniforms[k], now[k][0]);
    for (const k of COLORS) gl.uniform3fv(uniforms[k], now[k]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    drawOthers(target, { x: camera.x, y: camera.y, r: camera.r }, scale);
    if (moving || (target.alive && !calm.matches)) frame = requestAnimationFrame(draw);
  };
  const wake = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };

  /** Every pixel of the screen on the start screen; next to text it is dim, and fewer save battery. */
  const fit = () => {
    const scale = Math.min(window.devicePixelRatio, target && !target.home && trip === 1 ? 1.5 : 2);
    const [w, h] = [Math.round(canvas.clientWidth * scale), Math.round(canvas.clientHeight * scale)];
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  };
  new ResizeObserver(() => (fit(), wake())).observe(canvas);
  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => (setup(), upload(), wake()));

  return (scene: Scene) => {
    // On resize the disc should stick to its place instead of chasing it
    if (!target) now = goals(scene);
    else if (!calm.matches) {
      if (scene.finished > target.finished) burst = 0;
      const [was, is] = [!!target.galaxy, !!scene.galaxy];
      if (was !== is || (was && scene.id !== target.id)) {
        // Leaving towards another project: from here on the camera looks at that one
        const [a, b] = [spots.get(target.id), spots.get(scene.id)];
        const other = target.galaxy?.find((p) => p.id === scene.id);
        if (a && b && other && scene.id !== target.id) {
          const at = seenFrom(b, a, { x: now.x[0], y: now.y[0], r: now.radius[0] });
          const { light } = now;
          now = { ...goals({ ...scene, ...other, moon: null }), x: [at.x], y: [at.y], radius: [at.r], light, rain: [0], clouds: [0], dusk: [0] };
        }
        flight = { from: { x: now.x[0], y: now.y[0], r: now.radius[0] }, at: 0 };
        trip = 1;
      } else if (scene.home !== target.home) trip = 0;
    }
    if (scene.galaxy) sky = scene.galaxy;
    target = scene;
    wake();
  };
}
