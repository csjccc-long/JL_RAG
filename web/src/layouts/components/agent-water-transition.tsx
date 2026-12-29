import { releaseRawWebGLContext } from '@/utils/three-dispose';
import { useEffect, useRef, useState } from 'react';

import './agent-water-transition.css';

/**
 * 智能体列表 → 具体智能体界面的「水位上升再下降」跨路由转场：
 * - 与智能体列表页保持完全一致的 WebGL2 琉璃青碧物理焦散水体 + 半淹没镜头切面质感；
 * - 阶段 1（上升 0~680ms）：透亮大浪从当前水位涌升至满屏完全淹没；
 * - 阶段 2（满水切页 680~840ms）：满屏水幕下无感执行路由跳转，新页面在水下就绪；
 * - 阶段 3（下降 840~1680ms）：水位带着大幅波浪、焦散光网与微气泡徐徐回落退尽，
 *   晶莹清澈地揭幕具体智能体工作台。
 */

export interface AgentWaterTransitionRequest {
  commit: () => void;
}

type TransitionListener = (req: AgentWaterTransitionRequest) => boolean;

let activeListener: TransitionListener | null = null;

export function requestAgentWaterTransition(
  req: AgentWaterTransitionRequest,
): boolean {
  if (!activeListener) return false;
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) return false;
  return activeListener(req);
}

const RISE_MS = 680;
const HOLD_MS = 170;
const DRAIN_MS = 860;
const TOTAL_MS = RISE_MS + HOLD_MS + DRAIN_MS;

const VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uPx;
uniform vec2 uResolution;
uniform float uTime;
uniform float uBaseWaterY;
uniform float uFillRatio;
uniform float uOpacityBoost;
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
  vec2 w = vec2(fbm(p * 0.35 + t * 0.08), fbm(p * 0.35 + 7.3 - t * 0.07)) * 1.4;
  float a = border(p + w, t * 0.72);
  float b = border(p * 1.31 + w.yx + 4.7, -t * 0.62 + 1.7);
  float la = exp(-a * a * 62.0), lb = exp(-b * b * 74.0);
  return la * 0.72 + lb * 0.52 + la * lb * 1.48;
}

float oceanHarmonic(float theta){
  return sin(theta) + 0.26 * sin(theta * 2.0 - 0.45) + 0.09 * sin(theta * 3.0 - 0.9);
}

float frontSwellPx(float u, float t, float H){
  float baseAmp = clamp(H * 0.056, 36.0, 62.0);
  float primary = oceanHarmonic(u * PI * 2.25 + t * 2.2) * baseAmp;
  float secondary = sin(u * PI * 4.1 - t * 2.7 + 1.1) * (baseAmp * 0.44);
  float tiltSlosh = sin(t * 1.55) * (u - 0.5) * (baseAmp * 0.75);
  return primary + secondary + tiltSlosh;
}

float bubbleField(vec2 px, float t){
  float acc = 0.0;
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 54.0 : 88.0;
    vec2 p = px / scale;
    p.y += t * (layer == 0 ? 0.85 : 0.55);
    p.x += sin(p.y * 2.1 + t * 1.8 + float(layer) * 3.1) * 0.22;
    vec2 id = floor(p);
    vec2 f = fract(p) - 0.5;
    vec2 rnd = hash2(id + float(layer) * 41.7);
    if (rnd.x > 0.46) {
      vec2 center = (rnd - 0.5) * 0.62;
      float r = mix(0.032, 0.082, fract(rnd.y * 13.7));
      float d = length(f - center);
      float rim = smoothstep(r, r * 0.62, d) * smoothstep(r * 0.25, r * 0.72, d);
      float spec = smoothstep(r * 0.45, 0.0, length(f - center + vec2(r * 0.3, r * 0.3)));
      acc += (rim * 0.45 + spec * 0.95) * (layer == 0 ? 0.58 : 0.4);
    }
  }
  return clamp(acc, 0.0, 1.0);
}

void main() {
  vec2 uv = vUv;
  vec2 px = vec2(uv.x, 1.0 - uv.y) * uPx;

  float fY = uBaseWaterY + frontSwellPx(uv.x, uTime, uPx.y);
  float dFront = px.y - fY;

  // 2 receding translucent above-water wave crests for half-submerged perspective
  vec3 finalCol = vec3(0.0);
  float finalAlpha = 0.0;

  float pDepth = clamp(uPx.y * 0.14, 48.0, 128.0);
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float lift = l == 0 ? 0.92 : 0.44;
    float amp = (l == 0 ? 22.0 : 34.0);
    float ly = uBaseWaterY - pDepth * lift
      + oceanHarmonic(uv.x * PI * (4.4 - fl * 1.3) + uTime * (l == 0 ? -1.8 : 2.2) + fl * 1.5) * amp;
    float dL = px.y - ly;
    float mask = smoothstep(-2.0, 2.2, dL);
    if (mask > 0.001) {
      float crest = exp(-max(dL, 0.0) / 22.0);
      vec3 cCol = mix(vec3(0.06, 0.54, 0.66), vec3(0.24, 0.92, 0.88), crest * 0.72);
      float ridge = exp(-abs(dL) * 0.5);
      cCol += vec3(0.86, 0.99, 1.0) * ridge * 0.4;
      cCol = vec3(1.0) - exp(-cCol * 1.65);
      float cA = mask * clamp((0.28 + fl * 0.14) + ridge * 0.25, 0.0, 0.82);
      float outA = cA + finalAlpha * (1.0 - cA);
      finalCol = (cCol * cA + finalCol * finalAlpha * (1.0 - cA)) / max(outA, 0.0001);
      finalAlpha = outA;
    }
  }

  // Main crystal turquoise water body below foreground lens meniscus
  float underMask = smoothstep(-1.6, 1.8, dFront);
  if (underMask > 0.001) {
    float unit = min(uPx.x, uPx.y);
    float tile = max(unit / 14.0, 16.0);
    float depthFrac = clamp(dFront / max(uPx.y, 120.0), 0.0, 1.0);

    vec2 wp = (px - uPx * 0.5) / (tile * 1.3) + vec2(sin(uTime * 0.8) * 0.35, -uTime * 0.35);
    vec2 disp = vec2(0.018, 0.011);
    vec3 wRGB = vec3(
      causticWeb(wp + disp, uTime * 1.15),
      causticWeb(wp, uTime * 1.15),
      causticWeb(wp - disp, uTime * 1.15)
    );

    vec3 baseBed = mix(vec3(0.84, 0.97, 0.98), vec3(0.72, 0.92, 0.96), depthFrac);
    vec3 col = baseBed * (0.42 + 0.52 + wRGB * 0.95);

    // Underwater god rays
    float rayCoord = (px.x + dFront * 0.34) / max(uPx.x * 0.13, 85.0);
    float godRays = pow(0.5 + 0.5 * sin(rayCoord * PI * 2.0 - uTime * 0.8), 2.4) * exp(-depthFrac * 1.2);
    col += vec3(0.45, 0.94, 0.96) * godRays * 0.38;

    // Beer-Lambert crystal water absorption
    float depth = mix(0.32, 0.96, depthFrac);
    col *= exp(-vec3(1.25, 0.34, 0.24) * max(depth, 0.05) * 1.06);
    col += vec3(0.0, 0.11, 0.14) * depth * 0.38;

    float bub = bubbleField(px, uTime) * smoothstep(4.0, 28.0, dFront);
    col += vec3(0.85, 0.99, 1.0) * bub * 0.48;

    col = vec3(1.0) - exp(-col * 1.85);
    col = pow(max(col, vec3(0.0)), vec3(0.85));
    col += (hash(uv * uResolution + fract(uTime)) - 0.5) * 0.016;

    // Slightly richer opacity near full-submersion so the route swap underneath is seamless
    float baseA = mix(0.58, 0.82, depthFrac);
    float underA = underMask * clamp(mix(baseA, 0.96, uOpacityBoost) + wRGB.g * 0.08 + bub * 0.12, 0.0, 0.98);
    float outA = underA + finalAlpha * (1.0 - underA);
    finalCol = (col * underA + finalCol * finalAlpha * (1.0 - underA)) / max(outA, 0.0001);
    finalAlpha = outA;
  }

  // Thick optical glass meniscus cutline
  float darkRim = exp(-pow((dFront - 4.8) / 3.4, 2.0));
  float glassThick = exp(-pow((dFront - 1.2) / 5.6, 2.0));
  float crispEdge = exp(-pow(dFront / 1.5, 2.0));
  float upperHair = exp(-pow((dFront + 2.8) / 0.9, 2.0));

  if (darkRim > 0.01) {
    float a = darkRim * 0.46;
    float outA = a + finalAlpha * (1.0 - a);
    finalCol = (vec3(0.015, 0.32, 0.40) * a + finalCol * finalAlpha * (1.0 - a)) / max(outA, 0.0001);
    finalAlpha = outA;
  }
  if (glassThick > 0.01) {
    float a = glassThick * 0.38;
    float outA = a + finalAlpha * (1.0 - a);
    finalCol = (vec3(0.56, 0.96, 0.95) * a + finalCol * finalAlpha * (1.0 - a)) / max(outA, 0.0001);
    finalAlpha = outA;
  }
  if (crispEdge > 0.01 || upperHair > 0.01) {
    float a = clamp(crispEdge * 0.94 + upperHair * 0.44, 0.0, 0.97);
    float outA = a + finalAlpha * (1.0 - a);
    finalCol = (vec3(0.94, 1.0, 1.0) * a + finalCol * finalAlpha * (1.0 - a)) / max(outA, 0.0001);
    finalAlpha = outA;
  }

  // Fade cleanly out right at the very end when water has fully receded below screen
  float tailFade = smoothstep(-0.22, -0.04, uFillRatio);
  finalAlpha = clamp(finalAlpha * tailFade, 0.0, 1.0);
  frag = vec4(clamp(finalCol, 0.0, 1.0) * finalAlpha, finalAlpha);
}`;

const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export function AgentWaterTransition() {
  const [active, setActive] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(false);
  const pendingCommitRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const listener: TransitionListener = (req) => {
      if (runningRef.current) return false;
      runningRef.current = true;
      pendingCommitRef.current = req.commit;
      setActive(true);
      return true;
    };
    activeListener = listener;
    return () => {
      if (activeListener === listener) activeListener = null;
      runningRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    const canvas = canvasRef.current;
    const commit = pendingCommitRef.current;
    if (!canvas || !commit) {
      setActive(false);
      runningRef.current = false;
      return undefined;
    }
    pendingCommitRef.current = null;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      premultipliedAlpha: true,
    });
    if (!gl) {
      commit();
      setActive(false);
      runningRef.current = false;
      return undefined;
    }

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        gl.deleteShader(s);
        return null;
      }
      return s;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    const program = vs && fs ? gl.createProgram() : null;
    if (!program || !vs || !fs) {
      commit();
      setActive(false);
      runningRef.current = false;
      return undefined;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      commit();
      setActive(false);
      runningRef.current = false;
      return undefined;
    }

    const vao = gl.createVertexArray();
    const uPx = gl.getUniformLocation(program, 'uPx');
    const uResolution = gl.getUniformLocation(program, 'uResolution');
    const uTime = gl.getUniformLocation(program, 'uTime');
    const uBaseWaterY = gl.getUniformLocation(program, 'uBaseWaterY');
    const uFillRatio = gl.getUniformLocation(program, 'uFillRatio');
    const uOpacityBoost = gl.getUniformLocation(program, 'uOpacityBoost');

    let W = Math.max(1, window.innerWidth);
    let H = Math.max(1, window.innerHeight);
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.max(1, window.innerWidth);
      H = Math.max(1, window.innerHeight);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    };
    resize();
    window.addEventListener('resize', resize);

    const startFill = 0.14;
    const peakFill = 1.24;
    const endFill = -0.22;
    const startMs = performance.now();
    let committed = false;
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startMs;
      const tSec = elapsed / 1000;

      let fillRatio = startFill;
      let opacityBoost = 0;

      if (elapsed < RISE_MS) {
        const u = easeInOutCubic(elapsed / RISE_MS);
        fillRatio = startFill + (peakFill - startFill) * u;
        opacityBoost = Math.pow(u, 2.0);
      } else if (elapsed < RISE_MS + HOLD_MS) {
        fillRatio = peakFill;
        opacityBoost = 1;
        if (!committed) {
          committed = true;
          commit();
        }
      } else {
        if (!committed) {
          committed = true;
          commit();
        }
        const u = Math.min(1, (elapsed - RISE_MS - HOLD_MS) / DRAIN_MS);
        const eased = easeInOutCubic(u);
        fillRatio = peakFill + (endFill - peakFill) * eased;
        opacityBoost = Math.pow(1 - eased, 1.8);
      }

      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
      gl.uniform2f(uPx, W, H);
      gl.uniform2f(uResolution, canvas.width, canvas.height);
      gl.uniform1f(uTime, tSec);
      gl.uniform1f(uBaseWaterY, H * (1 - fillRatio));
      gl.uniform1f(uFillRatio, fillRatio);
      gl.uniform1f(uOpacityBoost, opacityBoost);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (elapsed < TOTAL_MS) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setActive(false);
        runningRef.current = false;
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      releaseRawWebGLContext(gl);
    };
  }, [active]);

  if (!active) return null;

  return (
    <div
      className="agent-water-tx-overlay"
      data-testid="agent-water-transition"
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="agent-water-tx-canvas" />
    </div>
  );
}
