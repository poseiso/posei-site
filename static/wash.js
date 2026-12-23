// The watercolor wash, drawn with WebGL.
//
// Each transition first paints a map of when water reaches every point of the
// screen: blooms open where the page was touched and then in a few dry places,
// with broad lobes and soft, scalloped outlines. Every frame then reads
// that map to say how much of the new page has soaked through (translucent at
// first, building up unevenly like layered glazes) and where fresh pigment sits.
// Canvas masks blend the live page and a copy of the old one with multiply and
// plus-lighter, so the real page stays clickable underneath.

const WASH_VERTEX = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * .5 + .5;
  gl_Position = vec4(aPosition, 0., 1.);
}`;

const WASH_NOISE = `
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), u.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), u.x), u.y);
}
float fbm(vec2 p) {
  float sum = 0.;
  float amplitude = .5;
  for (int i = 0; i < 5; i++) {
    sum += amplitude * noise(p);
    p = p * 2.03 + 17.17;
    amplitude *= .5;
  }
  return sum / .97;
}`;

// Arrival time (0 to 1), packed into two bytes, plus cloudy mottling and hue.
const WASH_FIELD = `
precision highp float;
varying vec2 vUv;
uniform vec2 uSize;
uniform vec4 uSeeds[4];
uniform vec4 uRandom;
uniform vec2 uStroke;
uniform float uScale;
${WASH_NOISE}
void main() {
  vec2 p = vec2(vUv.x, 1. - vUv.y) * uSize;
  vec2 warp = vec2(fbm(p * .003 + uRandom.xy), fbm(p * .003 + uRandom.zw)) - .5;
  vec2 q = p + warp * 180.;
  float arrival = 9.;
  for (int i = 0; i < 4; i++) {
    vec4 seed = uSeeds[i];
    if (seed.w > 0.) {
      vec2 v = q - seed.xy;
      float r = length(v);
      vec2 direction = v / max(r, 1.);
      // Broad lobes and soft scallops, like the cauliflower edge of a bloom; no sharp fingers.
      float lobes = fbm(direction * 1.1 + seed.xy * .013) - .5;
      float scallops = noise(direction * 7. + vec2(r * .002, seed.y * .01));
      float reach = r * (1. + .7 * lobes) * (1. - .1 * scallops);
      arrival = min(arrival, seed.z + reach * seed.w);
    }
  }
  arrival *= uScale;
  vec2 s = vec2(dot(p, uStroke), dot(p, vec2(-uStroke.y, uStroke.x)));
  arrival += .04 * (fbm(vec2(s.x * .003, s.y * .012) + uRandom.yz) - .5);
  arrival += .02 * (fbm(p * .02 + uRandom.xw) - .5) + .012 * (fbm(p * .06 + uRandom.zx) - .5);
  arrival = clamp(arrival, 0., .9999);
  float high = floor(arrival * 255.) / 255.;
  gl_FragColor = vec4(high, fract(arrival * 255.), fbm(p * .0055 + uRandom.wx + 3.), fbm(p * .0021 + uRandom.zy + 9.));
}`;

const WASH_FRAME = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uField;
uniform vec2 uFieldSize;
uniform float uTime;
uniform float uMode;
uniform float uDark;
uniform float uPigment;
uniform vec3 uInkA;
uniform vec3 uInkB;
uniform vec3 uInkC;
uniform vec3 uInkEdge;
${WASH_NOISE}
vec4 texel(vec2 at) {
  vec4 f = texture2D(uField, (at + .5) / uFieldSize);
  return vec4(f.r + f.g / 255., f.b, f.a, 0.);
}
void main() {
  // Bilinear by hand: the packed arrival time cannot be filtered by the GPU.
  vec2 t = vUv * uFieldSize - .5;
  vec2 i = floor(t);
  vec2 f = fract(t);
  vec4 field = mix(mix(texel(i), texel(i + vec2(1., 0.)), f.x), mix(texel(i + vec2(0., 1.)), texel(i + 1.), f.x), f.y);
  float arrival = field.x;
  float mottle = field.y;
  float hue = field.z;

  const float build = .34;
  // Water floods out quickly, then slows as it soaks in.
  float age = (1. + 1.7 * build) * (1. - pow(1. - uTime, 1.2)) - arrival;
  // A feathered wet edge: the new page fades in over a band, never along a hard line.
  float wet = smoothstep(-.004, .026, age);
  float body = smoothstep(0., 1., age / build + (mottle - .5) * 1.2);
  float ending = smoothstep(.9, 1., uTime);
  float reveal = mix(wet * mix(.3, 1., body), 1., ending);

  // Color runs a little ahead of the page into the wet paper, then dries back.
  float bleed = smoothstep(-.03, .025, age);
  float fresh = bleed * (1. - smoothstep(0., .85, age / build + (mottle - .5) * .7));
  float rim = smoothstep(-.015, .02, age) * (1. - smoothstep(.02, .1, age));
  // Granulation: soft clumps several pixels wide.
  float grain = noise(gl_FragCoord.xy * .1) * .6 + noise(gl_FragCoord.xy * .3) * .4;
  float paint = (fresh * (.82 + .36 * grain) * .5 + rim * .16) * uPigment * (1. - ending);
  vec3 ink = mix(mix(uInkA, uInkB, smoothstep(.35, .65, hue)), uInkC, .7 * smoothstep(.55, .8, mottle));
  ink = mix(ink, uInkEdge, .5 * rim);

  // Daylight pigment multiplies like a glaze; moonlit pigment adds a little light (a screen blend).
  vec3 glow = paint * ink * uDark * .7;
  vec3 keep = mix(1. - paint * (1. - ink), 1. - glow, uDark);
  vec3 color = uMode < .5 ? reveal * keep : uMode < 1.5 ? (1. - reveal) * keep : glow;
  gl_FragColor = vec4(color, 1.);
}`;

function createWashRenderer() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
  if (!gl) return null;

  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
  };
  const program = (fragment) => {
    const vertexShader = compile(gl.VERTEX_SHADER, WASH_VERTEX);
    const fragmentShader = compile(gl.FRAGMENT_SHADER, fragment);
    if (!vertexShader || !fragmentShader) return null;
    const linked = gl.createProgram();
    gl.attachShader(linked, vertexShader);
    gl.attachShader(linked, fragmentShader);
    gl.linkProgram(linked);
    if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) return null;
    const uniforms = {};
    return { linked, position: gl.getAttribLocation(linked, "aPosition"), at: (name) => (uniforms[name] ??= gl.getUniformLocation(linked, name)) };
  };
  const fieldProgram = program(WASH_FIELD);
  const frameProgram = program(WASH_FRAME);
  if (!fieldProgram || !frameProgram) return null;

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const field = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, field);
  for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
    gl.texParameteri(gl.TEXTURE_2D, key, value);
  }
  const framebuffer = gl.createFramebuffer();
  let fieldSize = [1, 1];

  const draw = (target) => {
    gl.useProgram(target.linked);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(target.position);
    gl.vertexAttribPointer(target.position, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  return {
    canvas,
    // Paint the arrival map for one transition. Sizes are CSS pixels; the map is half resolution.
    prepare({ width, height, scale, seeds, random, stroke, spread = 1 }) {
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      fieldSize = [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))];
      gl.bindTexture(gl.TEXTURE_2D, field);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fieldSize[0], fieldSize[1], 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, field, 0);
      gl.viewport(0, 0, fieldSize[0], fieldSize[1]);
      gl.useProgram(fieldProgram.linked);
      gl.uniform2f(fieldProgram.at("uSize"), width, height);
      gl.uniform4fv(fieldProgram.at("uSeeds"), seeds);
      gl.uniform4fv(fieldProgram.at("uRandom"), random);
      gl.uniform2f(fieldProgram.at("uStroke"), Math.cos(stroke), Math.sin(stroke));
      gl.uniform1f(fieldProgram.at("uScale"), spread);
      draw(fieldProgram);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    // mode 0: what the live (new) page keeps; 1: what the old copy keeps; 2: moonlit pigment to add.
    draw({ mode, time, dark, pigment, inks }) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(frameProgram.linked);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, field);
      gl.uniform1i(frameProgram.at("uField"), 0);
      gl.uniform2f(frameProgram.at("uFieldSize"), fieldSize[0], fieldSize[1]);
      gl.uniform1f(frameProgram.at("uTime"), time);
      gl.uniform1f(frameProgram.at("uMode"), mode);
      gl.uniform1f(frameProgram.at("uDark"), dark ? 1 : 0);
      gl.uniform1f(frameProgram.at("uPigment"), pigment);
      for (const [name, color] of Object.entries(inks)) gl.uniform3fv(frameProgram.at(name), color);
      draw(frameProgram);
    },
  };
}
