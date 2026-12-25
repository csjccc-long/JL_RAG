import { useEffect, useRef, useState } from 'react';

import './agent-water-intro.css';

/* WebGL2 Half-Submerged Crystal Pool/Ocean Water Entrance for the Agents page:
   - GPU 2D Wave Equation on RGBA16F ping-pong textures (with diffusing foam channel .b)
     inspired by LazyFloatPool, further enhanced with:
     1. Measured refracted-ray Jacobian determinant caustics + dual-layer Voronoi caustic web
        with subtle chromatic dispersion (prism shimmer).
     2. Beer-Lambert optical depth absorption (`exp(-vec3(1.25, 0.34, 0.24) * depth)`) tuned
        for crystal-clear translucent premultiplied-alpha overlay over the Agents UI.
     3. Dual-sun high-exponent specular glints, Fresnel sky reflection, underwater angled
        god rays (light shafts), floating crystal micro-bubbles, and churned wave foam.
     4. Half-submerged ("over-under" / split-shot) camera perspective: 3 receding above-water
        perspective wave planes + pixel-sharp optical glass meniscus cutline + large-amplitude
        rolling ocean swells.
   - Preserves `window.__agentWaterBridge` for the 3D dragonfly (wake ripples & tail-dip rings)
     and pointer / card-emergence fluid disturbances. */

export type AgentWaterBridge = {
  fillRatio: number;
  phase: 'rising' | 'peak_hold' | 'draining' | 'resting';
  peakReached: boolean;
  getSurfaceY: (screenX: number) => number;
  /** Called each frame by AgentDragonfly to create realistic downwash wake ripples & tail-dip ("蜻蜓点水") rings. */
  disturbFromDragonfly: (
    screenX: number,
    screenY: number,
    vx: number,
    vy: number,
    downwash?: number,
    tailDip?: boolean,
  ) => void;
};

declare global {
  interface Window {
    __agentWaterBridge?: AgentWaterBridge;
  }
}

type Obstacle = {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

type CardFluidState = {
  wasSubmergedTop: boolean;
  wasSubmergedBottom: boolean;
  emergeTriggered: boolean;
  bottomTriggered: boolean;
};

const GRID = 512;
const MAX_DROPS = 16;
const MAX_FOAM = 10;

const START_FILL = 0.62;
const PEAK_FILL = 0.88;
const REST_FILL = 0.14;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function brushStrength(distance: number) {
  return Math.min(0.015 + distance * 0.95, 0.11);
}

/** Shared harmonic wave profile — exact match between JS bridge and GLSL fragment shader. */
function oceanHarmonic(theta: number): number {
  return Math.sin(theta) + 0.26 * Math.sin(theta * 2 - 0.45) + 0.09 * Math.sin(theta * 3 - 0.9);
}

function computeFrontSwellPx(u: number, t: number, H: number, swellScale: number): number {
  const baseAmp = clamp(H * 0.044, 28, 48) * swellScale;
  const primary = oceanHarmonic(u * Math.PI * 2.15 + t * 1.35) * baseAmp;
  const secondary = Math.sin(u * Math.PI * 3.85 - t * 1.78 + 1.1) * (baseAmp * 0.42);
  const tiltSlosh = Math.sin(t * 0.92) * (u - 0.5) * (baseAmp * 0.85);
  const chop = Math.cos(u * Math.PI * 7.2 + t * 2.55) * (baseAmp * 0.12);
  return primary + secondary + tiltSlosh + chop;
}

const VERT = `#version 300 es
out vec2 vUv;
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** One step of the 2D shallow-water wave equation on RGBA16F; foam rides in .b. */
const UPDATE = `#version 300 es
precision highp float;
uniform sampler2D uState;
uniform vec2 uTexel;
uniform float uAspect;
uniform int uDropCount;
uniform vec4 uDrops[${MAX_DROPS}];
uniform int uFoamCount;
uniform vec4 uFoam[${MAX_FOAM}];
in vec2 vUv;
out vec4 o;
void main(){
  vec2 uv = vUv;
  vec4 s = texture(uState, uv);
  vec4 l = texture(uState, uv - vec2(uTexel.x, 0.0));
  vec4 r = texture(uState, uv + vec2(uTexel.x, 0.0));
  vec4 u = texture(uState, uv + vec2(0.0, uTexel.y));
  vec4 d = texture(uState, uv - vec2(0.0, uTexel.y));
  float nv = (2.0 * s.r - s.g) + (l.r + r.r + u.r + d.r - 4.0 * s.r) * 0.245;
  nv *= 0.9952;
  for (int i = 0; i < ${MAX_DROPS}; i++) {
    if (i >= uDropCount) break;
    vec2 dp = uv - uDrops[i].xy;
    dp.x *= uAspect;
    float rr = uDrops[i].w;
    nv += uDrops[i].z * exp(-dot(dp, dp) / (rr * rr));
  }
  float f = mix(s.b, (l.b + r.b + u.b + d.b) * 0.25, 0.22) * 0.978;
  for (int i = 0; i < ${MAX_FOAM}; i++) {
    if (i >= uFoamCount) break;
    vec2 dp = uv - uFoam[i].xy;
    dp.x *= uAspect;
    float rr = uFoam[i].w;
    f += uFoam[i].z * exp(-dot(dp, dp) / (rr * rr));
  }
  vec2 e = min(uv, 1.0 - uv);
  nv *= mix(0.9, 1.0, smoothstep(0.0, 0.03, min(e.x, e.y)));
  o = vec4(clamp(nv, -1.6, 1.6), s.r, clamp(f, 0.0, 1.4), 1.0);
}`;

/** Half-submerged crystal water renderer:
    - Measured Jacobian caustics + Voronoi caustic web with prism chromatic dispersion
    - Beer-Lambert water absorption + dual-sun specular glints + Fresnel sky reflection
    - 3 receding above-water perspective wave layers + glass meniscus cutline + underwater god rays */
const RENDER = `#version 300 es
precision highp float;
uniform sampler2D uState;
uniform vec2 uTexel;
uniform vec2 uPx;
uniform vec2 uResolution;
uniform float uTime;
uniform float uBaseWaterY;
uniform float uSwellScale;
uniform float uFillRatio;
uniform float uIsDark;
in vec2 vUv;
out vec4 frag;

const float PI = 3.14159265359;

float hash(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec2 hash2(vec2 p){ return vec2(hash(p), hash(p + 17.31)); }

float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i), b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

// Sharp Voronoi cell-border caustic web from LazyFloatPool
float border(vec2 p, float t){
  vec2 i = floor(p), f = fract(p);
  float d1 = 9.0, d2 = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = 0.5 + 0.38 * sin(t + 6.2831 * hash2(i + g));
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return sqrt(d2) - sqrt(d1);
}

float causticWeb(vec2 p, float t){
  vec2 w = vec2(fbm(p * 0.35 + t * 0.05), fbm(p * 0.35 + 7.3 - t * 0.04)) * 1.4;
  float a = border(p + w, t * 0.55);
  float b = border(p * 1.31 + w.yx + 4.7, -t * 0.47 + 1.7);
  float la = exp(-a * a * 62.0), lb = exp(-b * b * 74.0);
  return la * 0.72 + lb * 0.52 + la * lb * 1.48;
}

float oceanHarmonic(float theta){
  return sin(theta) + 0.26 * sin(theta * 2.0 - 0.45) + 0.09 * sin(theta * 3.0 - 0.9);
}

float frontSwellPx(float u, float t, float H, float scale){
  float baseAmp = clamp(H * 0.044, 28.0, 48.0) * scale;
  float primary = oceanHarmonic(u * PI * 2.15 + t * 1.35) * baseAmp;
  float secondary = sin(u * PI * 3.85 - t * 1.78 + 1.1) * (baseAmp * 0.42);
  float tiltSlosh = sin(t * 0.92) * (u - 0.5) * (baseAmp * 0.85);
  float chop = cos(u * PI * 7.2 + t * 2.55) * (baseAmp * 0.12);
  return primary + secondary + tiltSlosh + chop;
}

float perspLayerY(int idx, float u, float t, float baseY, float pDepth, float pAmp, float waveH){
  float fi = float(idx);
  float lift = idx == 0 ? 1.0 : (idx == 1 ? 0.64 : 0.30);
  float ampScale = idx == 0 ? 0.38 : (idx == 1 ? 0.66 : 0.94);
  float freq1 = idx == 0 ? 5.8 : (idx == 1 ? 4.1 : 2.85);
  float freq2 = idx == 0 ? 10.4 : (idx == 1 ? 7.3 : 5.2);
  float spd1 = idx == 0 ? -0.95 : (idx == 1 ? 1.24 : -1.52);
  float spd2 = idx == 0 ? 1.42 : (idx == 1 ? -1.72 : 1.98);
  float couple = idx == 0 ? 10.0 : (idx == 1 ? 18.0 : 28.0);
  float amp = pAmp * ampScale;
  float sw = oceanHarmonic(u * PI * freq1 + t * spd1 + fi * 1.6) * amp
           + sin(u * PI * freq2 + t * spd2 - fi * 1.1) * (amp * 0.36);
  return baseY - pDepth * lift + sw + waveH * couple;
}

// Procedural underwater floating micro-bubbles
float bubbleField(vec2 px, float t){
  float acc = 0.0;
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 58.0 : 94.0;
    vec2 p = px / scale;
    p.y += t * (layer == 0 ? 0.42 : 0.28);
    p.x += sin(p.y * 2.2 + t * 1.4 + float(layer) * 3.1) * 0.18;
    vec2 id = floor(p);
    vec2 f = fract(p) - 0.5;
    vec2 rnd = hash2(id + float(layer) * 41.7);
    if (rnd.x > 0.48) {
      vec2 center = (rnd - 0.5) * 0.62;
      float r = mix(0.032, 0.082, fract(rnd.y * 13.7));
      float d = length(f - center);
      float rim = smoothstep(r, r * 0.62, d) * smoothstep(r * 0.25, r * 0.72, d);
      float spec = smoothstep(r * 0.45, 0.0, length(f - center + vec2(r * 0.3, r * 0.3)));
      acc += (rim * 0.45 + spec * 0.95) * (layer == 0 ? 0.55 : 0.38);
    }
  }
  return clamp(acc, 0.0, 1.0);
}

void main(){
  if (uFillRatio <= 0.003) {
    frag = vec4(0.0);
    return;
  }

  vec2 uv = vUv;
  vec2 t = uTexel;
  vec2 px = vec2(uv.x, 1.0 - uv.y) * uPx; // CSS px, y down

  // Sample GPU wave equation height & finite differences
  vec4 S = texture(uState, uv);
  float hc = S.r;
  float hl = texture(uState, uv - vec2(t.x, 0.0)).r;
  float hr = texture(uState, uv + vec2(t.x, 0.0)).r;
  float hu = texture(uState, uv + vec2(0.0, t.y)).r;
  float hd = texture(uState, uv - vec2(0.0, t.y)).r;
  float hpp = texture(uState, uv + t).r;
  float hmm = texture(uState, uv - t).r;
  float hpm = texture(uState, uv + vec2(t.x, -t.y)).r;
  float hmp = texture(uState, uv + vec2(-t.x, t.y)).r;

  float hx = (hr - hl) * 0.5;
  float hy = (hu - hd) * 0.5;
  float hxx = hr - 2.0 * hc + hl;
  float hyy = hu - 2.0 * hc + hd;
  float hxy = (hpp - hpm - hmp + hmm) * 0.25;

  // Measured caustic: area compression of the refracted-ray Jacobian determinant
  float A = 11.5;
  float jxx = 1.0 - A * hxx, jyy = 1.0 - A * hyy, jxy = -A * hxy;
  float det = jxx * jyy - jxy * jxy;
  float ca = clamp(1.0 / max(abs(det), 0.06), 0.0, 6.0);
  ca = clamp(pow(ca, 1.35), 0.0, 9.0);

  // Foreground half-submerged lens cutline Y (synced with JS bridge + GPU wave displacement)
  float fY = uBaseWaterY + frontSwellPx(uv.x, uTime, uPx.y, uSwellScale) + hc * 34.0;
  float dFront = px.y - fY; // > 0 underwater, < 0 above lens waterline

  // Perspective depth above the foreground lens cutline
  float availAbove = max(0.0, uBaseWaterY);
  float pDepth = clamp(min(uPx.y * 0.19, availAbove * 0.54), 38.0, max(42.0, uPx.y * 0.20));
  float pAmp = clamp(uPx.y * 0.034, 20.0, 38.0) * (uSwellScale > 1.05 ? 1.18 : 1.0);

  // Shared surface normal & dual-sun specular / Fresnel sky reflection from LazyFloatPool
  // Add gentle organic wave slope on top of GPU ripples so highlights sparkle across swells
  vec2 swellSlope = vec2(
    cos(uv.x * PI * 4.2 + uTime * 1.5) * 0.022 + sin(uv.x * PI * 9.0 - uTime * 2.1) * 0.012,
    sin(uv.y * PI * 5.0 - uTime * 1.3) * 0.018
  );
  vec3 N = normalize(vec3(-(hx * 9.5 + swellSlope.x), -(hy * 9.5 + swellSlope.y), 1.0));
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 s1 = normalize(vec3(-0.32, 0.42, 0.85));
  vec3 s2 = normalize(vec3(0.50, -0.10, 0.80));
  float spec = pow(max(dot(N, normalize(s1 + V)), 0.0), 165.0)
             + pow(max(dot(N, normalize(s2 + V)), 0.0), 75.0) * 0.38;
  float fresnel = pow(1.0 - clamp(N.z, 0.0, 1.0), 3.0);

  // Churned foam from GPU .b channel
  float fo = S.b;
  float foamMask = 0.0;
  if (fo > 0.01) {
    vec2 fp = px / 7.5 + vec2(uTime * 0.6, -uTime * 0.4);
    float bub = smoothstep(0.24, 0.76, vnoise(fp) * 0.6 + vnoise(fp * 2.3 + 3.1) * 0.4);
    foamMask = smoothstep(0.16, 0.72, fo * (0.58 + 0.92 * bub));
  }

  vec3 finalCol = vec3(0.0);
  float finalAlpha = 0.0;

  // ==================== 1. ABOVE-WATER RECEDING PERSPECTIVE WAVES ====================
  float y0 = perspLayerY(0, uv.x, uTime, uBaseWaterY, pDepth, pAmp, hc);
  float y1 = perspLayerY(1, uv.x, uTime, uBaseWaterY, pDepth, pAmp, hc);
  float y2 = perspLayerY(2, uv.x, uTime, uBaseWaterY, pDepth, pAmp, hc);

  // Soft sunlit ocean mist right above furthest swell
  float mistFade = smoothstep(y0 - pDepth * 0.36, y0 + 18.0, px.y) * (1.0 - smoothstep(0.0, 8.0, dFront));
  if (mistFade > 0.001) {
    vec3 mistCol = mix(vec3(0.54, 0.90, 0.96), vec3(0.32, 0.78, 0.88), uIsDark);
    finalCol = mistCol;
    finalAlpha = mistFade * (uIsDark > 0.5 ? 0.08 : 0.11);
  }

  // Composite 3 receding above-water ocean planes back-to-front
  float ys[3] = float[3](y0, y1, y2);
  float baseAlphas[3] = float[3](0.24, 0.34, 0.44);
  for (int l = 0; l < 3; l++) {
    float dL = px.y - ys[l];
    float mask = smoothstep(-2.0, 2.2, dL);
    if (mask > 0.001) {
      float fl = float(l);
      // Perspective-compressed caustic shimmer & sunlit wave surface
      vec2 surfP = vec2(px.x / (96.0 - fl * 12.0), (px.y - ys[l]) / (24.0 + fl * 10.0));
      float surfWeb = causticWeb(surfP + vec2(hx, -hy) * 5.0, uTime * 0.85 + fl);

      // Luminous turquoise-emerald water surface with subsurface scattering near crests
      float crestZone = exp(-max(dL, 0.0) / (18.0 + fl * 10.0));
      vec3 deepSurface = vec3(0.06, 0.54, 0.66);
      vec3 sssCrest = vec3(0.24, 0.90, 0.86);
      vec3 layerCol = mix(deepSurface, sssCrest, crestZone * (0.65 + 0.12 * fl));
      layerCol += vec3(0.55, 0.96, 1.0) * surfWeb * (0.14 + 0.05 * fl);

      // Dual-sun sparkling glints & Fresnel sky sheen on wave slopes
      float sunBias = smoothstep(0.15, 0.95, uv.x) * 0.55 + 0.45;
      layerCol += spec * vec3(1.0, 0.99, 0.94) * (0.85 + 0.25 * fl) * sunBias;
      layerCol = mix(layerCol, vec3(0.68, 0.92, 0.97), fresnel * 0.45);

      // Crisp backlit wave ridge rim + natural crest foam on tall peaks
      float ridge = exp(-abs(dL) * 0.55);
      layerCol += vec3(0.86, 0.99, 1.0) * ridge * (0.34 + 0.1 * fl);

      float meanL = uBaseWaterY - pDepth * (l == 0 ? 1.0 : (l == 1 ? 0.64 : 0.30));
      float peakLift = clamp((meanL - ys[l]) / max(pAmp * 0.55, 8.0), 0.0, 1.0);
      float crestFoam = smoothstep(0.45, 0.92, peakLift) * exp(-max(dL, 0.0) / 8.0)
                      * smoothstep(0.25, 0.72, vnoise(px / 8.0 + vec2(uTime * 0.9, -uTime * 0.3)));
      layerCol = mix(layerCol, vec3(0.95, 0.995, 1.0), clamp(crestFoam * 0.75 + foamMask * 0.55, 0.0, 0.92));

      // Tone mapping matching LazyFloatPool vibrancy
      layerCol = vec3(1.0) - exp(-layerCol * 1.65);
      layerCol = pow(max(layerCol, vec3(0.0)), vec3(0.88));

      float layerA = mask * clamp(baseAlphas[l] + ridge * 0.22 + spec * 0.38 + crestFoam * 0.34 + foamMask * 0.28, 0.0, 0.86);
      // Standard SrcOver blend in straight alpha
      float outA = layerA + finalAlpha * (1.0 - layerA);
      finalCol = (layerCol * layerA + finalCol * finalAlpha * (1.0 - layerA)) / max(outA, 0.0001);
      finalAlpha = outA;
    }
  }

  // ==================== 2. UNDERWATER CRYSTAL VOLUME (LAZYFLOATPOOL OPTICS) ====================
  float underMask = smoothstep(-1.6, 1.8, dFront);
  if (underMask > 0.001) {
    float unit = min(uPx.x, uPx.y);
    float tile = max(unit / 14.5, 16.0);
    vec2 c = uPx * 0.5;

    // Refracted coordinates bent by the real-time GPU wave slopes (from LazyFloatPool)
    vec2 bed = px + vec2(hx, -hy) * 2.6 * uPx.y;
    float depthFrac = clamp(dFront / max(uPx.y - fY, 60.0), 0.0, 1.0);

    // Chromatically dispersed dual-layer Voronoi caustic web (enhanced LazyFloatPool signature!)
    vec2 wp = (bed - c + vec2(hx, -hy) * 9.0 * uPx.y) / (tile * 1.32);
    vec2 disp = vec2(0.018, 0.011) * (0.45 + 0.55 * depthFrac);
    float wR = causticWeb(wp + disp, uTime * 0.9);
    float wG = causticWeb(wp, uTime * 0.9);
    float wB = causticWeb(wp - disp, uTime * 0.9);
    vec3 wRGB = vec3(wR, wG, wB);

    // Luminous crystal pool/sea bed base (clean aqua-white, no opaque tiles blocking UI)
    vec3 baseBed = mix(vec3(0.84, 0.97, 0.98), vec3(0.76, 0.94, 0.96), depthFrac);
    float measuredTerm = (ca - 1.0) * 0.36;
    vec3 causticLight = 0.48 + (wRGB * 0.98 + vec3(measuredTerm)) * mix(0.68, 1.08, depthFrac);
    causticLight = max(causticLight, vec3(0.24));

    vec3 col = baseBed * (0.34 + causticLight);
    // Sharp turquoise-white caustic sparkle peaks from Jacobian compression
    col += vec3(0.56, 0.96, 1.0) * max(ca - 1.35, 0.0) * 0.085;

    // Underwater angled God Rays (sunlight shafts streaming down from wave crests)
    float rayCoord = (px.x + dFront * 0.34) / max(uPx.x * 0.13, 85.0);
    float rayWave = 0.5 + 0.5 * sin(rayCoord * PI * 2.0 + sin(uTime * 0.65 + rayCoord) * 0.9 - uTime * 0.35);
    float rayWave2 = 0.5 + 0.5 * sin(rayCoord * PI * 3.4 - uTime * 0.48 + 1.7);
    float godRays = pow(rayWave * 0.65 + rayWave2 * 0.35, 2.4) * exp(-depthFrac * 1.45);
    col += vec3(0.45, 0.94, 0.96) * godRays * 0.42;

    // Beer-Lambert depth absorption from LazyFloatPool: red absorbs fast, crystal cyan-teal glows
    float depth = mix(0.32, 0.96, depthFrac) * 0.98 - hc * 0.78;
    col *= exp(-vec3(1.25, 0.34, 0.24) * max(depth, 0.05) * 1.08);
    col += vec3(0.0, 0.11, 0.14) * depth * 0.36;

    // Luminous subsurface transmission glow right underneath the foreground meniscus
    float subGlow = exp(-max(dFront, 0.0) / 56.0);
    col += vec3(0.18, 0.52, 0.50) * subGlow * 0.38;

    // Surface dual-sun glints & Fresnel sky reflection
    col += spec * vec3(1.0, 0.98, 0.92) * 0.92;
    col = mix(col, vec3(0.62, 0.88, 0.94), fresnel * 0.38);

    // Floating crystal underwater micro-bubbles
    float bub = bubbleField(px, uTime) * smoothstep(4.0, 26.0, dFront);
    col += vec3(0.85, 0.99, 1.0) * bub * 0.45;

    // LazyFloatPool filmic tone mapping & gamma polish
    col = vec3(1.0) - exp(-col * 1.85);
    col = pow(max(col, vec3(0.0)), vec3(0.85));

    // Churned foam overlay
    if (foamMask > 0.001) {
      col = mix(col, vec3(0.94, 0.995, 1.0), foamMask * 0.92);
    }

    // Subtle film dither to eliminate gradient banding
    col += (hash(uv * uResolution + fract(uTime)) - 0.5) * 0.016;

    // Crystal translucent alpha: lucid & airy so Agents cards show cleanly through refracting water
    float baseWaterA = mix(uIsDark > 0.5 ? 0.34 : 0.32, uIsDark > 0.5 ? 0.62 : 0.56, depthFrac);
    float causticBoost = clamp((wG * 0.14) + max(ca - 1.25, 0.0) * 0.06, 0.0, 0.22);
    float underA = underMask * clamp(baseWaterA + causticBoost + spec * 0.36 + foamMask * 0.42 + bub * 0.16, 0.0, 0.90);

    // Blend underwater layer cleanly over any receding waves behind the lens cutline
    float outA = underA + finalAlpha * (1.0 - underA);
    finalCol = (col * underA + finalCol * finalAlpha * (1.0 - underA)) / max(outA, 0.0001);
    finalAlpha = outA;
  }

  // ==================== 3. HALF-SUBMERGED LENS GLASS MENISCUS CUTLINE ====================
  // Signature optical refraction boundary where water meets the camera glass
  float darkRim = exp(-pow((dFront - 4.6) / 3.2, 2.0));
  float glassThick = exp(-pow((dFront - 1.2) / 5.2, 2.0));
  float crispEdge = exp(-pow(dFront / 1.45, 2.0));
  float upperHair = exp(-pow((dFront + 2.8) / 0.9, 2.0));

  // Deep teal total-internal-reflection rim beneath glass edge
  if (darkRim > 0.01) {
    float a = darkRim * 0.44;
    vec3 rimCol = vec3(0.015, 0.32, 0.40);
    float outA = a + finalAlpha * (1.0 - a);
    finalCol = (rimCol * a + finalCol * finalAlpha * (1.0 - a)) / max(outA, 0.0001);
    finalAlpha = outA;
  }
  // Translucent thick liquid-glass refraction band
  if (glassThick > 0.01) {
    float a = glassThick * 0.36;
    vec3 thickCol = vec3(0.56, 0.96, 0.95);
    float outA = a + finalAlpha * (1.0 - a);
    finalCol = (thickCol * a + finalCol * finalAlpha * (1.0 - a)) / max(outA, 0.0001);
    finalAlpha = outA;
  }
  // Crisp glowing ice-white optical meniscus highlight
  if (crispEdge > 0.01 || upperHair > 0.01) {
    float a = clamp(crispEdge * 0.92 + upperHair * 0.42, 0.0, 0.96);
    vec3 hiCol = vec3(0.94, 1.0, 1.0);
    float outA = a + finalAlpha * (1.0 - a);
    finalCol = (hiCol * a + finalCol * finalAlpha * (1.0 - a)) / max(outA, 0.0001);
    finalAlpha = outA;
  }

  finalCol = clamp(finalCol, 0.0, 1.0);
  finalAlpha = clamp(finalAlpha, 0.0, 1.0);
  // Premultiplied alpha output for clean compositing over page UI
  frag = vec4(finalCol * finalAlpha, finalAlpha);
}`;

export function AgentWaterIntro() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: true,
      depth: false,
      premultipliedAlpha: true,
    });
    if (!gl) {
      setFailed(true);
      return undefined;
    }

    const floatExt = gl.getExtension('EXT_color_buffer_float');
    const halfExt = gl.getExtension('EXT_color_buffer_half_float');
    if (!floatExt && !halfExt) {
      setFailed(true);
      return undefined;
    }
    gl.getExtension('OES_texture_half_float_linear');

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.error('agent-water-intro shader error:', gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    };

    const link = (vs: string, fs: string) => {
      const v = compile(gl.VERTEX_SHADER, vs);
      const f = compile(gl.FRAGMENT_SHADER, fs);
      const p = v && f ? gl.createProgram() : null;
      if (!p || !v || !f) return null;
      gl.attachShader(p, v);
      gl.attachShader(p, f);
      gl.linkProgram(p);
      gl.deleteShader(v);
      gl.deleteShader(f);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        console.error('agent-water-intro program error:', gl.getProgramInfoLog(p));
        return null;
      }
      return p;
    };

    const stepProgram = link(VERT, UPDATE);
    const drawProgram = link(VERT, RENDER);
    if (!stepProgram || !drawProgram) {
      setFailed(true);
      return undefined;
    }

    const where = (p: WebGLProgram, names: string[]) => {
      const out: Record<string, WebGLUniformLocation | null> = {};
      for (const n of names) out[n] = gl.getUniformLocation(p, n);
      return out;
    };

    const stepU = where(stepProgram, [
      'uState',
      'uTexel',
      'uAspect',
      'uDropCount',
      'uDrops',
      'uFoamCount',
      'uFoam',
    ]);
    const drawU = where(drawProgram, [
      'uState',
      'uTexel',
      'uPx',
      'uResolution',
      'uTime',
      'uBaseWaterY',
      'uSwellScale',
      'uFillRatio',
      'uIsDark',
    ]);

    const makeTarget = (w: number, h: number) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fbo };
    };

    const targets = [makeTarget(GRID, GRID), makeTarget(GRID, GRID)];
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      setFailed(true);
      return undefined;
    }
    for (const t of targets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.viewport(0, 0, GRID, GRID);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let read = 0;
    const vao = gl.createVertexArray();

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let isDark = document.documentElement.classList.contains('dark');
    const themeObserver = new MutationObserver(() => {
      isDark = document.documentElement.classList.contains('dark');
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    let W = Math.max(1, window.innerWidth);
    let H = Math.max(1, window.innerHeight);
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.max(1, window.innerWidth);
      H = Math.max(1, window.innerHeight);
      const cw = Math.floor(W * dpr);
      const ch = Math.floor(H * dpr);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
    };
    resize();
    window.addEventListener('resize', resize);

    // GPU wave drop & foam queues
    const dropData = new Float32Array(MAX_DROPS * 4);
    const foamData = new Float32Array(MAX_FOAM * 4);
    let drops: number[][] = [];
    let foams: number[][] = [];

    const addDrop = (x: number, y: number, strength: number, radiusPx: number) => {
      if (drops.length < MAX_DROPS) {
        drops.push([x / W, 1 - y / H, strength, radiusPx / H]);
      }
    };
    const addFoam = (x: number, y: number, amount: number, radiusPx: number) => {
      if (foams.length < MAX_FOAM) {
        foams.push([x / W, 1 - y / H, amount, radiusPx / H]);
      }
    };

    let phase: 'rising' | 'peak_hold' | 'draining' | 'resting' = reduced ? 'resting' : 'rising';
    let fillRatio = reduced ? REST_FILL : START_FILL;
    let peakReached = reduced;
    let phaseTime = 0;
    let simT = 3.2;

    const getSwellScale = () => {
      if (reduced) return 0;
      if (phase === 'rising') return 1.38;
      if (phase === 'peak_hold') return 1.28;
      if (phase === 'draining') return 1.22;
      return 1.0;
    };

    const getSurfaceYAt = (px: number, baseWaterY: number) => {
      const u = clamp(px / Math.max(1, W), 0, 1);
      return baseWaterY + computeFrontSwellPx(u, simT, H, getSwellScale());
    };

    // Bridge for AgentDragonfly: feeds downwash wakes & tail-dip ("蜻蜓点水") directly into GPU wave equation
    let lastFlyWakeTime = -1;
    let lastTailDipTime = -10;
    const bridge: AgentWaterBridge = {
      fillRatio,
      phase,
      peakReached,
      getSurfaceY: (screenX: number) => getSurfaceYAt(screenX, H * (1 - fillRatio)),
      disturbFromDragonfly: (
        screenX: number,
        screenY: number,
        vx: number,
        vy: number,
        downwash = 0.6,
        tailDip = false,
      ) => {
        if (fillRatio <= 0.04) return;
        const baseWaterY = H * (1 - fillRatio);
        const surfY = getSurfaceYAt(screenX, baseWaterY);
        const speed = Math.hypot(vx, vy);
        const altitude = surfY - screenY;

        if (tailDip && simT - lastTailDipTime >= 0.55 && altitude < 120 && altitude > -45) {
          lastTailDipTime = simT;
          const hitY = clamp(surfY + 12, baseWaterY, H - 12);
          addDrop(screenX, hitY, 0.19, H * 0.036);
          addFoam(screenX, hitY, 0.72, H * 0.032);
          return;
        }

        if (altitude > 180 || altitude < -45) return;
        const proximity = clamp(1 - Math.max(0, altitude) / 180, 0, 1);
        const effectiveWash = clamp(downwash, 0, 1) * proximity;
        if (effectiveWash < 0.08) return;

        if (simT - lastFlyWakeTime >= 0.06) {
          lastFlyWakeTime = simT;
          const speedGain = clamp(speed / 440, 0.3, 1.3);
          const hitY = clamp(surfY + 16, baseWaterY, H - 10);
          addDrop(screenX, hitY, (0.028 + 0.045 * speedGain) * effectiveWash, H * 0.026);
          if (altitude < 55 && speed > 170) {
            addFoam(screenX, hitY, 0.22 * effectiveWash, H * 0.024);
          }
        }
      },
    };
    window.__agentWaterBridge = bridge;

    // Global pointer stirring (canvas is pointer-events: none so UI remains fully clickable)
    let pointerX = 0;
    let pointerY = 0;
    let pointerSeen = false;
    const onPointerMove = (e: PointerEvent) => {
      const baseWaterY = H * (1 - fillRatio);
      const surfY = getSurfaceYAt(e.clientX, baseWaterY);
      if (e.clientY >= surfY - H * 0.18) {
        if (pointerSeen) {
          const dist = Math.hypot((e.clientX - pointerX) / H, (e.clientY - pointerY) / H);
          if (dist > 0.002) {
            addDrop(e.clientX, e.clientY, brushStrength(dist), H * 0.034);
            if (dist > 0.028) {
              addFoam(e.clientX, e.clientY, Math.min(0.42, dist * 8.5), H * 0.026);
            }
          }
        }
      }
      pointerX = e.clientX;
      pointerY = e.clientY;
      pointerSeen = true;
    };
    const onPointerDown = (e: PointerEvent) => {
      const baseWaterY = H * (1 - fillRatio);
      const surfY = getSurfaceYAt(e.clientX, baseWaterY);
      if (e.clientY >= surfY - H * 0.14) {
        addDrop(e.clientX, e.clientY, 0.22, H * 0.048);
        addFoam(e.clientX, e.clientY, 0.55, H * 0.036);
      }
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });

    // Card emergence detector so receding water creates authentic card-edge wakes & foam
    const cardStates = new Map<string, CardFluidState>();
    let cachedObstacles: Obstacle[] = [];
    let lastObstacleScan = -1;
    const scanObstacles = (nowSec: number) => {
      if (nowSec - lastObstacleScan < 0.16 && cachedObstacles.length > 0) {
        return cachedObstacles;
      }
      lastObstacleScan = nowSec;
      const list: Obstacle[] = [];
      const cards = document.querySelectorAll<HTMLElement>('.liquid-agent');
      cards.forEach((el, idx) => {
        const r = el.getBoundingClientRect();
        if (r.width > 40 && r.height > 30 && r.bottom > 0 && r.top < H) {
          list.push({
            id: `card-${idx}-${Math.round(r.left)}-${Math.round(r.top)}`,
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          });
        }
      });
      cachedObstacles = list;
      return list;
    };

    let nextAmbientDrop = 0.15;
    let nextSwellPulse = 0.25;

    const stepOnce = (step: number) => {
      simT += step;
      phaseTime += step;

      // Advance fill phase: rise -> peak hold -> drain -> resting half-submerged ocean
      if (phase === 'rising') {
        const riseSpeed = 0.42 + 0.14 * Math.sin(phaseTime * 2.6);
        fillRatio = Math.min(PEAK_FILL, fillRatio + riseSpeed * step);
        if (Math.random() < 0.35) {
          const rx = Math.random() * W;
          const ry = clamp(getSurfaceYAt(rx, H * (1 - fillRatio)) + Math.random() * 60, 0, H);
          addDrop(rx, ry, (Math.random() - 0.25) * 0.09, H * 0.042);
          addFoam(rx, ry, 0.26, H * 0.032);
        }
        if (fillRatio >= PEAK_FILL) {
          phase = 'peak_hold';
          peakReached = true;
          phaseTime = 0;
        }
      } else if (phase === 'peak_hold') {
        if (phaseTime >= 0.75) {
          phase = 'draining';
          phaseTime = 0;
        }
      } else if (phase === 'draining') {
        const remaining = fillRatio - REST_FILL;
        const drainRate = clamp(0.15 + remaining * 0.38, 0.13, 0.4);
        fillRatio = Math.max(REST_FILL, fillRatio - drainRate * step);

        const baseWaterY = H * (1 - fillRatio);
        const obstacles = scanObstacles(simT);
        for (const obs of obstacles) {
          let cs = cardStates.get(obs.id);
          if (!cs) {
            cs = {
              wasSubmergedTop: false,
              wasSubmergedBottom: false,
              emergeTriggered: false,
              bottomTriggered: false,
            };
            cardStates.set(obs.id, cs);
          }
          const midX = obs.left + obs.width * 0.5;
          const surfY = getSurfaceYAt(midX, baseWaterY);
          if (surfY < obs.top + 8) cs.wasSubmergedTop = true;
          if (surfY < obs.bottom - 10) cs.wasSubmergedBottom = true;

          if (cs.wasSubmergedTop && !cs.emergeTriggered && surfY >= obs.top - 4) {
            cs.emergeTriggered = true;
            addDrop(obs.left, obs.top + 8, 0.08, H * 0.032);
            addDrop(obs.right, obs.top + 8, 0.08, H * 0.032);
            addFoam(midX, obs.top + 10, 0.36, H * 0.04);
          }
          if (cs.wasSubmergedBottom && !cs.bottomTriggered && surfY > obs.bottom + 4) {
            cs.bottomTriggered = true;
            addDrop(midX, obs.bottom + 10, 0.09, H * 0.038);
            addFoam(midX, obs.bottom + 10, 0.32, H * 0.034);
          }
        }

        if (fillRatio <= REST_FILL + 0.001) {
          fillRatio = REST_FILL;
          phase = 'resting';
          phaseTime = 0;
        }
      }

      bridge.fillRatio = fillRatio;
      bridge.phase = phase;
      bridge.peakReached = peakReached;

      // Living ambient wave pulses & sparkling micro-drops inside the water body
      if (!reduced) {
        const baseWaterY = H * (1 - fillRatio);
        nextAmbientDrop -= step;
        if (nextAmbientDrop <= 0) {
          nextAmbientDrop = 0.26 + Math.random() * 0.34;
          const rx = (0.06 + Math.random() * 0.88) * W;
          const surfY = getSurfaceYAt(rx, baseWaterY);
          const ry = clamp(surfY + Math.random() * Math.max(24, H - surfY), 0, H);
          addDrop(rx, ry, 0.028 + Math.random() * 0.026, H * (0.018 + Math.random() * 0.016));
        }

        nextSwellPulse -= step;
        if (nextSwellPulse <= 0) {
          nextSwellPulse = 0.48 + Math.random() * 0.4;
          const sx = (0.5 + 0.42 * Math.sin(simT * 0.72)) * W;
          const sy = clamp(getSurfaceYAt(sx, baseWaterY) + 18, 0, H);
          addDrop(sx, sy, Math.sin(simT * 1.9) * 0.065, H * 0.052);
          addFoam(sx, sy, 0.16, H * 0.036);
        }
      }

      const n = Math.min(drops.length, MAX_DROPS);
      for (let i = 0; i < n; i++) dropData.set(drops[i], i * 4);
      const m = Math.min(foams.length, MAX_FOAM);
      for (let i = 0; i < m; i++) foamData.set(foams[i], i * 4);
      drops = [];
      foams = [];

      const src = targets[read];
      const dst = targets[read ^ 1];
      gl.useProgram(stepProgram);
      gl.bindVertexArray(vao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, GRID, GRID);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(stepU.uState, 0);
      gl.uniform2f(stepU.uTexel, 1 / GRID, 1 / GRID);
      gl.uniform1f(stepU.uAspect, W / H);
      gl.uniform1i(stepU.uDropCount, n);
      gl.uniform4fv(stepU.uDrops, dropData);
      gl.uniform1i(stepU.uFoamCount, m);
      gl.uniform4fv(stepU.uFoam, foamData);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      read ^= 1;
    };

    const paint = () => {
      gl.useProgram(drawProgram);
      gl.bindVertexArray(vao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, targets[read].tex);
      gl.uniform1i(drawU.uState, 0);
      gl.uniform2f(drawU.uTexel, 1 / GRID, 1 / GRID);
      gl.uniform2f(drawU.uPx, W, H);
      gl.uniform2f(drawU.uResolution, canvas.width, canvas.height);
      gl.uniform1f(drawU.uTime, simT);
      gl.uniform1f(drawU.uBaseWaterY, H * (1 - fillRatio));
      gl.uniform1f(drawU.uSwellScale, getSwellScale());
      gl.uniform1f(drawU.uFillRatio, fillRatio);
      gl.uniform1f(drawU.uIsDark, isDark ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    // Warm up the GPU wave texture before first paint so caustics are immediately alive
    const STEP = 1 / 60;
    for (let i = 0; i < 8; i++) {
      addDrop(
        W * (0.12 + 0.76 * Math.random()),
        H * (0.45 + 0.5 * Math.random()),
        0.045 + 0.04 * Math.random(),
        H * 0.036,
      );
      if (i % 2 === 1) stepOnce(STEP * 0.2);
    }
    // Reset intro phase cleanly after warm-up ripples
    phase = reduced ? 'resting' : 'rising';
    fillRatio = reduced ? REST_FILL : START_FILL;
    peakReached = reduced;
    phaseTime = 0;

    let raf = 0;
    let disposed = false;
    let last = performance.now();
    let accumulated = 0;

    const frame = (now: number) => {
      raf = 0;
      let dt = (now - last) / 1000;
      if (dt > 0.25) dt = 0.25;
      last = now;
      accumulated += dt;
      let taken = 0;
      while (accumulated >= STEP && taken < 4) {
        stepOnce(STEP);
        accumulated -= STEP;
        taken++;
      }
      if (taken === 0 && accumulated > 0) {
        stepOnce(accumulated);
        accumulated = 0;
      }
      paint();
      raf = requestAnimationFrame(frame);
    };

    const run = () => {
      const want = !document.hidden && !disposed;
      if (want && !raf) {
        last = performance.now();
        accumulated = 0;
        raf = requestAnimationFrame(frame);
      } else if (!want && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const onVisibility = () => run();
    const onLost = (e: Event) => {
      e.preventDefault();
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const onRestored = () => setGeneration((g) => g + 1);

    document.addEventListener('visibilitychange', onVisibility);
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    paint();
    run();

    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      themeObserver.disconnect();
      if (window.__agentWaterBridge === bridge) {
        delete window.__agentWaterBridge;
      }
      for (const t of targets) {
        gl.deleteFramebuffer(t.fbo);
        gl.deleteTexture(t.tex);
      }
      gl.deleteVertexArray(vao);
      gl.deleteProgram(stepProgram);
      gl.deleteProgram(drawProgram);
    };
  }, [generation]);

  return (
    <div className="agent-water-intro" aria-hidden="true">
      {failed ? (
        <div
          className="agent-water-intro__canvas"
          style={{
            background:
              'linear-gradient(180deg, transparent 74%, rgba(76, 224, 226, 0.32) 78%, rgba(16, 166, 184, 0.52) 100%)',
          }}
        />
      ) : (
        <canvas className="agent-water-intro__canvas" ref={canvasRef} />
      )}
    </div>
  );
}
