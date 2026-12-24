import type { Corona, Theme } from "./theme";

const VERTEX = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }";
const FRAGMENT = `
precision highp float;
uniform vec2 center;
uniform float radius, time, light, flare, energy, height, day;
uniform vec3 fire, halo, rim, top, bottom, canvas;

float hash(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main(){
  vec2 p = (gl_FragCoord.xy - center) / radius;
  float r = length(p);
  vec2 dir = p / max(r, 1e-4);
  float d = max(r - 1., 0.), lr = log(max(r, .5));
  // Sampling noise by direction only stretches it into rays
  float big = noise(vec3(dir * 1.7 + 5., time * .035));
  float rays = noise(vec3(dir * 8. + 20., lr * .8 - time * .06)) * .5
             + noise(vec3(dir * 22. + 40., lr * 1.3 - time * .1)) * .32
             + noise(vec3(dir * 60. + 90., lr * 1.6 - time * .14)) * .18;
  float reach = mix(.4, 1.7, big) * (1. + energy * .3);
  float outside = smoothstep(-1.2, 1.2, (r - 1.) * radius);
  float body = exp(-d / (.33 * reach)) * (.5 + 1.15 * (rays - .42) * min(d * 4., 1.) * 1.7);
  float glow = max(body, 0.);
  float bead = distance(p, vec2(-.669, .743)); // the diamond ring: last bead of sun at the edge
  float spark = (exp(-pow(bead / .05, 2.)) * 1.3 + exp(-bead / .15) * .45) * (.8 + flare * 1.6);
  vec3 sky = mix(bottom, top, gl_FragCoord.y / height);

  vec3 night = sky + outside * (halo * exp(-d / 1.5) * .4 + fire * glow * .95 + rim * exp(-d / .03) * .85);
  night += spark * mix(vec3(1., .95, .88), rim, .4);
  vec2 cell = floor(gl_FragCoord.xy / 2.);
  night += step(.9986, hash(vec3(cell, 7.))) * hash(vec3(cell, 3.)) * smoothstep(1.3, 2.2, r) * .4;
  night = 1. - exp(-night * 1.25);

  // By day light cannot be added to a white sky, so the corona stains it instead
  vec3 paper = mix(sky, vec3(1.), .7);
  vec3 noon = mix(sky, mix(fire, vec3(1.), .72), exp(-d / 1.1) * .6);
  noon = mix(noon, mix(fire, vec3(1.), .18), clamp(glow * .95, 0., .85));
  noon = mix(noon, fire, exp(-d / .02) * .7);
  noon = mix(paper - .05 * smoothstep(.8, 1., r), noon, outside);
  noon = mix(noon, mix(fire, vec3(1.), .35), clamp(exp(-bead / .13) * (.35 + flare * .5), 0., 1.));
  noon = mix(noon, vec3(1.), clamp(exp(-pow(bead / .05, 2.)) * 1.2, 0., 1.));

  vec3 col = mix(canvas, mix(night, noon, day), light);
  col += (hash(vec3(gl_FragCoord.xy, 1.)) - .5) / 128.;  // hides banding
  gl_FragColor = vec4(col, 1.);
}`;

export type Scene = {
  /** Where the disc sits, in CSS pixels from the top left. */
  x: number; y: number; radius: number;
  light: number; flare: number; energy: number;
  corona: Corona;
  theme: Theme;
  /** Keep drifting; otherwise it draws only until it settles. */
  alive: boolean;
};

const NUMBERS = ["x", "y", "radius", "light", "flare", "energy"] as const;
const COLORS = ["fire", "halo", "rim", "top", "bottom", "canvas"] as const;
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
      ["center", "time", "height", "radius", "light", "flare", "energy", "day", ...COLORS].map((n) => [n, gl.getUniformLocation(program, n)]),
    );
  };
  setup();

  let target: Scene | null = null;
  let now: Record<string, number[]> = {};
  let frame = 0;
  let last = 0;
  let time = 40;

  const goals = (s: Scene): Record<string, number[]> => ({
    ...Object.fromEntries(NUMBERS.map((k) => [k, [s[k]]])),
    day: [s.theme.light ? 1 : 0],
    fire: rgb(s.corona.fire), halo: rgb(s.corona.halo), rim: rgb(s.corona.rim),
    top: rgb(s.theme.sky[0]), bottom: rgb(s.theme.sky[1]), canvas: rgb(s.theme.canvas),
  });

  const draw = (t: number) => {
    frame = 0;
    if (!target) return;
    const goal = goals(target);
    const elapsed = Math.min(t - last, 100) / 1000;
    let moving = false;
    // Slow drift does not need 60 frames per second; movement does.
    for (const key in goal)
      goal[key].forEach((g, i) => (moving ||= Math.abs(g - now[key][i]) > (Math.abs(g) + 1) * 0.0015));
    if (!moving && t - last < 38) return void (frame = requestAnimationFrame(draw));
    last = t;
    if (!calm.matches) time += elapsed;
    const ease = moving && !calm.matches ? 1 - Math.exp(-elapsed * 5.5) : 1;
    for (const key in goal) now[key] = now[key].map((v, i) => v + (goal[key][i] - v) * ease);

    const scale = canvas.width / canvas.clientWidth;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.center, now.x[0] * scale, canvas.height - now.y[0] * scale);
    gl.uniform1f(uniforms.radius, now.radius[0] * scale);
    gl.uniform1f(uniforms.height, canvas.height);
    gl.uniform1f(uniforms.time, time);
    for (const k of ["light", "flare", "energy", "day"]) gl.uniform1f(uniforms[k], now[k][0]);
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
  canvas.addEventListener("webglcontextrestored", () => (setup(), wake()));

  return (scene: Scene) => {
    // On resize the disc should stick to its place instead of chasing it
    if (!target) now = goals(scene);
    target = scene;
    wake();
  };
}
