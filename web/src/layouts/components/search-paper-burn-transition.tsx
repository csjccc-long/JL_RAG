import { releaseRawWebGLContext } from '@/utils/three-dispose';
import { useEffect, useRef, useState } from 'react';

import './search-paper-burn-transition.css';

/**
 * 搜索列表 → 具体搜索页的「整页纸张点燃」跨路由转场：
 * 1. 瞬间将当前整个搜索界面捕获为一张完整纸张纹理（覆盖全屏），第一帧即完成路由切换，
 *    让目标具体搜索界面在燃烧纸张的正下方实时就绪。
 * 2. 严格复刻 12 帧纸张点燃关键帧节奏：
 *    - 01~02：右下角点燃起火，纸角焦褐微卷；
 *    - 03~05：主火线沿右下向左上推进，同时前方完好纸面上陆续爆开多个独立有机燃烧孔洞；
 *    - 06~08：孔洞扩大与主火面融合吞噬，透过烧穿的洞口与破口逐渐露出下方具体搜索界面，
 *             焦黑卷曲炭边与灰烬碎屑四散；
 *    - 09~12：残纸燃尽、余烬微光熄灭、炭灰与星芒消散，新界面完整呈现。
 * 3. 火焰视觉精准复刻参考视频右下角（手绘撞色火焰 + キラキラ星芒）：
 *    - 硬边赛璐璐手绘火舌：外焰电光靛蓝/靛紫 (#3c28cc / #4f2ec9) + 主焰心荧光品红 (#e25295)
 *      + 跃动高光游丝薄荷青绿 (#92e8c0) 与奶油淡黄 (#f2e596)，焰尖拉丝断裂；
 *    - 沿火线与孔洞伴生闪烁手绘四角星芒、放射小星爆与飞舞炭灰。
 */

export interface SearchPaperBurnRequest {
  commit: () => void;
}

type TransitionListener = (req: SearchPaperBurnRequest) => boolean;

let activeListener: TransitionListener | null = null;

export function requestSearchPaperBurnTransition(
  req: SearchPaperBurnRequest,
): boolean {
  if (!activeListener) return false;
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) return false;
  return activeListener(req);
}

const TOTAL_DURATION_MS = 1850;
const HOLE_COUNT = 11;

/**
 * 11 个独立燃烧孔洞定义（与 GLSL 完全同步）：
 * [u, v, startProgress, maxRadius]
 * u, v 为屏幕归一化坐标（0..1，y 向下），集中在主火线前方形成关键帧 03~08 的多点穿孔效果。
 */
const BURN_HOLES: readonly [number, number, number, number][] = [
  [0.84, 0.72, 0.09, 0.14],
  [0.72, 0.84, 0.13, 0.16],
  [0.78, 0.54, 0.17, 0.17],
  [0.58, 0.74, 0.21, 0.19],
  [0.64, 0.42, 0.26, 0.18],
  [0.44, 0.62, 0.30, 0.21],
  [0.52, 0.28, 0.35, 0.19],
  [0.34, 0.44, 0.40, 0.22],
  [0.24, 0.72, 0.44, 0.20],
  [0.28, 0.22, 0.49, 0.23],
  [0.14, 0.34, 0.55, 0.24],
];

const VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = vec2(p.x, 1.0 - p.y); // y-down screen UV
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const PAPER_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uPageTex;
uniform vec2 uResolution;
uniform float uProgress;
uniform float uTime;
uniform vec4 uHoles[${HOLE_COUNT}]; // xy: uv, z: startP, w: maxR
in vec2 vUv;
out vec4 frag;

float hash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.05 + vec2(11.3, 23.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  float p = clamp(uProgress, 0.0, 1.0);

  // Subtle paper fiber & organic flame distortion noise
  float nMacro = fbm(vec2(uv.x * aspect, uv.y) * 4.2 + vec2(0.0, uTime * 0.12));
  float nDetail = fbm(vec2(uv.x * aspect, uv.y) * 14.5 - vec2(uTime * 0.25, -uTime * 0.3));
  float nPaper = vnoise(uv * vec2(aspect * 180.0, 180.0));

  // 1. Primary diagonal burn front starting at bottom-right corner (0.98, 0.96) -> top-left (0.0, 0.0)
  vec2 fromCorner = vec2((1.0 - uv.x) * aspect, 1.0 - uv.y);
  float diagDist = length(fromCorner * vec2(0.84, 1.0));
  float maxDiag = length(vec2(aspect * 0.84, 1.0)) + 0.34;
  // Ease progression: quick corner ignition (01-02), vigorous middle burn (04-08), smooth ash finish (09-12)
  float frontRadius = pow(p, 1.12) * maxDiag;
  float frontSigned = diagDist - frontRadius + (nMacro - 0.5) * 0.28 + (nDetail - 0.5) * 0.075;

  // 2. Independent burning holes ahead of the main front (signature frames 03-08)
  float burnSigned = frontSigned;
  for (int i = 0; i < ${HOLE_COUNT}; i++) {
    vec4 h = uHoles[i];
    float localP = clamp((p - h.z) / max(1.0 - h.z, 0.15), 0.0, 1.0);
    if (localP > 0.001) {
      float hr = pow(localP, 0.78) * h.w;
      vec2 dp = vec2((uv.x - h.x) * aspect, uv.y - h.y);
      float hd = length(dp) - hr + (nMacro - 0.5) * 0.065 + (nDetail - 0.5) * 0.032;
      // Smooth union so holes naturally merge into the advancing main burn front
      float k = 0.045;
      float mixH = clamp(0.5 + 0.5 * (hd - burnSigned) / k, 0.0, 1.0);
      burnSigned = mix(hd, burnSigned, mixH) - k * mixH * (1.0 - mixH);
    }
  }

  // Final ash fade-out in frames 11-12
  float endFade = 1.0 - smoothstep(0.90, 1.0, p);

  // Completely burned-through area -> transparent (reveals the target Search detail page underneath!)
  if (burnSigned < -0.004) {
    frag = vec4(0.0);
    return;
  }

  // Heat-curl UV warp right near the burning edge so paper visibly curls before turning to ash
  float curlZone = smoothstep(0.095, 0.0, burnSigned);
  vec2 curlOffset = vec2(
    (nMacro - 0.5) * 0.022,
    -curlZone * 0.014 + (nDetail - 0.5) * 0.015
  ) * curlZone;

  vec3 pageCol = texture(uPageTex, clamp(uv + curlOffset, 0.0, 1.0)).rgb;

  // Subtle tactile paper grain overlay so the whole screen reads as a real sheet of paper
  pageCol = mix(pageCol, pageCol * (0.96 + 0.06 * nPaper) + vec3(0.018, 0.014, 0.006), 0.24 * smoothstep(0.0, 0.12, p));

  // Layer A: Warm scorched brown/amber halo ahead of the charred edge (frames 02-07)
  float scorch = smoothstep(0.115, 0.022, burnSigned);
  vec3 scorchCol = mix(vec3(0.76, 0.55, 0.34), vec3(0.32, 0.18, 0.10), smoothstep(0.08, 0.024, burnSigned));
  vec3 col = mix(pageCol, pageCol * 0.32 + scorchCol * 0.68, scorch * 0.85);

  // Layer B: Dark curled charred paper carbon edge (frames 03-11)
  float charMask = smoothstep(0.036, 0.011, burnSigned);
  vec3 charCol = vec3(0.075, 0.065, 0.095) + vec3(0.08, 0.06, 0.09) * nDetail;
  col = mix(col, charCol, charMask);

  // Layer C: Glowing stylized ember rim echoing the reference video's indigo/magenta/mint fire palette
  float emberPulse = 0.72 + 0.28 * sin(uTime * 16.0 + nMacro * 14.0);
  float outerEmber = exp(-pow((burnSigned - 0.012) / 0.010, 2.0));
  float innerEmber = exp(-pow((burnSigned - 0.003) / 0.0055, 2.0));
  vec3 emberIndigo = vec3(0.26, 0.16, 0.82);   // electric indigo
  vec3 emberMagenta = vec3(0.92, 0.32, 0.60);  // vivid neon magenta
  vec3 emberMint = vec3(0.62, 0.94, 0.79);     // luminous mint highlight

  col = mix(col, emberIndigo, outerEmber * 0.65);
  col += emberMagenta * innerEmber * 1.15 * emberPulse;
  col += emberMint * pow(innerEmber, 2.2) * 0.85 * emberPulse;

  // Soft antialiased cut at burnSigned == 0
  float edgeAlpha = smoothstep(-0.004, 0.004, burnSigned) * endFade;
  frag = vec4(clamp(col, 0.0, 1.0) * edgeAlpha, edgeAlpha);
}`;

type FlameTongue = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  height: number;
  width: number;
  age: number;
  life: number;
  seed: number;
  flip: number;
};

type SparkleStar = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  age: number;
  life: number;
  color: string;
  kind: 'star4' | 'burst' | 'dot';
  rot: number;
  rotSpeed: number;
};

type AshFlake = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  rotSpeed: number;
  age: number;
  life: number;
  ember: boolean;
};

// Exact hand-drawn cel-shaded color palette extracted from the bottom-right flame of the reference video
const FLAME_INDIGO = '#3d28cc';
const FLAME_VIOLET = '#5f32d6';
const FLAME_MAGENTA = '#e25295';
const FLAME_MINT = '#90e8be';
const FLAME_CREAM = '#f4e69a';
const SPARKLE_COLORS = [FLAME_MINT, FLAME_MAGENTA, '#7440e8', FLAME_CREAM, '#b2f2d2'];

/** Draw a crisp hand-drawn cel-shaded flame tongue inspired by the reference video's bottom-right flame. */
function drawStylizedFlame(ctx: CanvasRenderingContext2D, f: FlameTongue, nowSec: number) {
  const t = f.age / f.life;
  if (t >= 1) return;
  const grow = t < 0.2 ? t / 0.2 : 1;
  const shrink = t > 0.55 ? 1 - (t - 0.55) / 0.45 : 1;
  const s = grow * shrink;
  if (s <= 0.04) return;

  const h = f.height * s;
  const w = f.width * s;
  const sway1 = Math.sin(nowSec * 14 + f.seed) * w * 0.42 * f.flip;
  const sway2 = Math.cos(nowSec * 19 + f.seed * 1.7) * w * 0.34;

  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.globalAlpha = Math.min(1, s * 1.25);

  // 1) Outer indigo flame silhouette with crisp cel-shaded curve
  ctx.fillStyle = FLAME_INDIGO;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.14);
  ctx.bezierCurveTo(-w * 0.92, -h * 0.12, -w * 0.72 + sway1 * 0.4, -h * 0.65, sway1, -h);
  ctx.bezierCurveTo(w * 0.48 + sway2 * 0.5, -h * 0.62, w * 0.94, -h * 0.14, 0, h * 0.14);
  ctx.closePath();
  ctx.fill();

  // 2) Mint-green flickering highlight ribbon hugging one flank (signature accent from video!)
  ctx.fillStyle = FLAME_MINT;
  ctx.beginPath();
  ctx.moveTo(-w * 0.14 * f.flip, -h * 0.12);
  ctx.bezierCurveTo(
    -w * 0.76 * f.flip,
    -h * 0.34,
    -w * 0.56 * f.flip + sway1 * 0.55,
    -h * 0.72,
    sway1 * 0.82 - w * 0.1 * f.flip,
    -h * 0.93,
  );
  ctx.bezierCurveTo(
    -w * 0.18 * f.flip + sway1 * 0.4,
    -h * 0.64,
    -w * 0.32 * f.flip,
    -h * 0.32,
    -w * 0.14 * f.flip,
    -h * 0.12,
  );
  ctx.closePath();
  ctx.fill();

  // 3) Inner vivid neon-magenta flame core
  ctx.fillStyle = FLAME_MAGENTA;
  ctx.beginPath();
  ctx.moveTo(w * 0.04 * f.flip, h * 0.08);
  ctx.bezierCurveTo(
    -w * 0.54,
    -h * 0.08,
    -w * 0.36 + sway2 * 0.4,
    -h * 0.48,
    sway1 * 0.52 + w * 0.06 * f.flip,
    -h * 0.76,
  );
  ctx.bezierCurveTo(
    w * 0.48 + sway2 * 0.35,
    -h * 0.44,
    w * 0.58,
    -h * 0.06,
    w * 0.04 * f.flip,
    h * 0.08,
  );
  ctx.closePath();
  ctx.fill();

  // 4) Small violet/cream inner organic cutout blotch for authentic hand-drawn animation feel
  ctx.fillStyle = f.seed > 3.1 ? FLAME_CREAM : FLAME_VIOLET;
  ctx.beginPath();
  ctx.ellipse(sway2 * 0.2, -h * 0.34, w * 0.18, h * 0.13, sway1 * 0.015, 0, Math.PI * 2);
  ctx.fill();

  // 5) Detached flickering tip droplet above the main flame tongue
  if (h > 22) {
    const tipX = sway1 * 1.15;
    const tipY = -h - 6 - (t * 14);
    ctx.fillStyle = FLAME_INDIGO;
    ctx.beginPath();
    ctx.ellipse(tipX, tipY, Math.max(2.2, w * 0.16), Math.max(4, h * 0.12), sway1 * 0.02, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = FLAME_MINT;
    ctx.beginPath();
    ctx.arc(tipX - w * 0.04, tipY + 1, Math.max(1.2, w * 0.07), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/** Draw a hand-drawn 4-point キラキラ sparkle star or radial burst from the reference video. */
function drawSparkle(ctx: CanvasRenderingContext2D, sp: SparkleStar) {
  const t = sp.age / sp.life;
  if (t >= 1) return;
  const pop = t < 0.25 ? t / 0.25 : 1 - (t - 0.25) / 0.75;
  const r = sp.size * pop;
  if (r <= 0.6) return;

  ctx.save();
  ctx.translate(sp.x, sp.y);
  ctx.rotate(sp.rot);
  ctx.globalAlpha = Math.min(1, pop * 1.3);

  if (sp.kind === 'star4') {
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    const inner = r * 0.24;
    for (let i = 0; i < 8; i += 1) {
      const ang = (i * Math.PI) / 4;
      const rad = i % 2 === 0 ? r : inner;
      const x = Math.cos(ang) * rad;
      const y = Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    // Crisp dark indigo/violet outline accent on larger sparkles
    if (r > 7) {
      ctx.strokeStyle = FLAME_INDIGO;
      ctx.lineWidth = 1.15;
      ctx.stroke();
    }
  } else if (sp.kind === 'burst') {
    ctx.strokeStyle = sp.color;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    const rays = 8;
    for (let i = 0; i < rays; i += 1) {
      const ang = (i / rays) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * r * 0.38, Math.sin(ang) * r * 0.38);
      ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.4, r * 0.36), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/** Fallback warm paper texture if html2canvas fails or times out. */
function createFallbackPaperCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d');
  if (ctx) {
    const isDark = document.documentElement.classList.contains('dark');
    const g = ctx.createLinearGradient(0, 0, c.width, c.height);
    if (isDark) {
      g.addColorStop(0, '#1e1f24');
      g.addColorStop(1, '#15161a');
    } else {
      g.addColorStop(0, '#f7f5f0');
      g.addColorStop(1, '#ece7dd');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return c;
}

async function captureCurrentScreen(w: number, h: number): Promise<HTMLCanvasElement> {
  const fallback = () => createFallbackPaperCanvas(w, h);
  try {
    const mod = await import('html2canvas');
    const html2canvas = mod.default;
    const capturePromise = html2canvas(document.body, {
      width: w,
      height: h,
      windowWidth: w,
      windowHeight: h,
      x: window.scrollX,
      y: window.scrollY,
      scale: 1,
      useCORS: true,
      logging: false,
      backgroundColor: document.documentElement.classList.contains('dark') ? '#141519' : '#f8f7f4',
      ignoreElements: (el) => el.classList?.contains('search-paper-burn-overlay'),
    });
    const timeoutPromise = new Promise<HTMLCanvasElement>((resolve) => {
      window.setTimeout(() => resolve(fallback()), 320);
    });
    return await Promise.race([capturePromise, timeoutPromise]);
  } catch {
    return fallback();
  }
}

export function SearchPaperBurnTransition() {
  const [active, setActive] = useState(false);
  const paperCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const runningRef = useRef(false);
  const pendingRef = useRef<{
    snapshot: HTMLCanvasElement;
    commit: () => void;
  } | null>(null);

  useEffect(() => {
    const listener: TransitionListener = (req) => {
      if (runningRef.current) return false;
      runningRef.current = true;

      const W = Math.max(1, window.innerWidth);
      const H = Math.max(1, window.innerHeight);

      captureCurrentScreen(W, H).then((snapshot) => {
        pendingRef.current = { snapshot, commit: req.commit };
        setActive(true);
      });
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
    const payload = pendingRef.current;
    const paperCanvas = paperCanvasRef.current;
    const fxCanvas = fxCanvasRef.current;
    if (!payload || !paperCanvas || !fxCanvas) {
      setActive(false);
      runningRef.current = false;
      return undefined;
    }
    pendingRef.current = null;

    const W = Math.max(1, window.innerWidth);
    const H = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    paperCanvas.width = Math.round(W * dpr);
    paperCanvas.height = Math.round(H * dpr);
    fxCanvas.width = Math.round(W * dpr);
    fxCanvas.height = Math.round(H * dpr);

    const fxCtx = fxCanvas.getContext('2d');
    const gl = paperCanvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      premultipliedAlpha: true,
    });

    if (!gl || !fxCtx) {
      payload.commit();
      setActive(false);
      runningRef.current = false;
      return undefined;
    }

    fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn('[SearchPaperBurn] shader error:', gl.getShaderInfoLog(s));
        gl.deleteShader(s);
        return null;
      }
      return s;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, PAPER_FRAG);
    const program = vs && fs ? gl.createProgram() : null;
    if (!program || !vs || !fs) {
      payload.commit();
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
      payload.commit();
      setActive(false);
      runningRef.current = false;
      return undefined;
    }

    const vao = gl.createVertexArray();
    const pageTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, pageTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, payload.snapshot);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const uPageTex = gl.getUniformLocation(program, 'uPageTex');
    const uResolution = gl.getUniformLocation(program, 'uResolution');
    const uProgress = gl.getUniformLocation(program, 'uProgress');
    const uTime = gl.getUniformLocation(program, 'uTime');
    const uHoles = gl.getUniformLocation(program, 'uHoles');

    const holeData = new Float32Array(HOLE_COUNT * 4);
    for (let i = 0; i < HOLE_COUNT; i += 1) {
      holeData[i * 4] = BURN_HOLES[i][0];
      holeData[i * 4 + 1] = BURN_HOLES[i][1];
      holeData[i * 4 + 2] = BURN_HOLES[i][2];
      holeData[i * 4 + 3] = BURN_HOLES[i][3];
    }

    const flames: FlameTongue[] = [];
    const sparkles: SparkleStar[] = [];
    const ashes: AshFlake[] = [];

    const spawnFlameAt = (x: number, y: number, scale = 1) => {
      if (flames.length > 96) return;
      flames.push({
        x: x + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.5) * 18,
        vx: (Math.random() - 0.5) * 34,
        vy: -(52 + Math.random() * 88) * scale,
        height: (46 + Math.random() * 76) * scale,
        width: (18 + Math.random() * 24) * scale,
        age: 0,
        life: 0.28 + Math.random() * 0.28,
        seed: Math.random() * Math.PI * 2,
        flip: Math.random() > 0.5 ? 1 : -1,
      });
    };

    const spawnSparkleAt = (x: number, y: number, spread = 42) => {
      if (sparkles.length > 110) return;
      const rKind = Math.random();
      const kind: SparkleStar['kind'] =
        rKind < 0.52 ? 'star4' : rKind < 0.78 ? 'burst' : 'dot';
      sparkles.push({
        x: x + (Math.random() - 0.5) * spread,
        y: y + (Math.random() - 0.5) * spread,
        vx: (Math.random() - 0.5) * 70,
        vy: -(35 + Math.random() * 95),
        size: kind === 'star4' ? 7 + Math.random() * 14 : 6 + Math.random() * 10,
        age: 0,
        life: 0.34 + Math.random() * 0.42,
        color: SPARKLE_COLORS[Math.floor(Math.random() * SPARKLE_COLORS.length)],
        kind,
        rot: Math.random() * Math.PI,
        rotSpeed: (Math.random() - 0.5) * 4.5,
      });
    };

    const spawnAshAt = (x: number, y: number) => {
      if (ashes.length > 120) return;
      ashes.push({
        x: x + (Math.random() - 0.5) * 30,
        y: y + (Math.random() - 0.5) * 24,
        vx: -24 - Math.random() * 68,
        vy: -36 + (Math.random() - 0.5) * 70,
        w: 3 + Math.random() * 8,
        h: 2 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 8,
        age: 0,
        life: 0.55 + Math.random() * 0.65,
        ember: Math.random() < 0.35,
      });
    };

    let committed = false;
    let rafId = 0;
    const startMs = performance.now();
    let lastMs = startMs;
    const aspect = W / Math.max(H, 1);
    const maxDiag = Math.hypot(aspect * 0.84, 1) + 0.34;

    const tick = (now: number) => {
      const dt = Math.min(0.04, Math.max(0.001, (now - lastMs) / 1000));
      lastMs = now;
      const elapsedMs = now - startMs;
      const p = Math.min(1, elapsedMs / TOTAL_DURATION_MS);
      const tSec = elapsedMs / 1000;

      // 1) Render burning paper layer with WebGL2 (first frame fully covers old screen)
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.viewport(0, 0, paperCanvas.width, paperCanvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, pageTex);
      gl.uniform1i(uPageTex, 0);
      gl.uniform2f(uResolution, W, H);
      gl.uniform1f(uProgress, p);
      gl.uniform1f(uTime, tSec);
      gl.uniform4fv(uHoles, holeData);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Immediately switch route right after the full-screen paper snapshot is painted
      if (!committed) {
        committed = true;
        payload.commit();
      }

      // 2) Spawn stylized hand-drawn flames & sparkles along the advancing main burn front
      if (p > 0.02 && p < 0.92) {
        const frontR = Math.pow(p, 1.12) * maxDiag;
        const frontSamples = p < 0.12 ? 2 : 5;
        for (let s = 0; s < frontSamples; s += 1) {
          const theta = Math.random() * (Math.PI * 0.5);
          const dxNorm = (Math.cos(theta) * frontR) / (aspect * 0.84);
          const dyNorm = Math.sin(theta) * frontR;
          const u = 1 - dxNorm;
          const v = 1 - dyNorm;
          if (u >= -0.02 && u <= 1.02 && v >= -0.02 && v <= 1.02) {
            const px = u * W;
            const py = v * H;
            spawnFlameAt(px, py, 0.85 + Math.random() * 0.65);
            if (Math.random() < 0.72) spawnSparkleAt(px, py - 24, 65);
            if (Math.random() < 0.55) spawnAshAt(px, py);
          }
        }

        // 3) Spawn flames & sparkles right around each active independent burning hole!
        for (let i = 0; i < HOLE_COUNT; i += 1) {
          const [hu, hv, startP, maxR] = BURN_HOLES[i];
          const localP = (p - startP) / Math.max(1 - startP, 0.15);
          if (localP > 0.02 && localP < 0.78) {
            const hr = Math.pow(localP, 0.78) * maxR;
            const ang = Math.random() * Math.PI * 2;
            const px = (hu + (Math.cos(ang) * hr) / aspect) * W;
            const py = (hv + Math.sin(ang) * hr) * H;
            if (Math.random() < 0.42) {
              spawnFlameAt(px, py, 0.58 + localP * 0.55);
            }
            if (Math.random() < 0.36) {
              spawnSparkleAt(px, py - 12, 34);
            }
            if (Math.random() < 0.22) {
              spawnAshAt(px, py);
            }
          }
        }
      }

      // 4) Update & draw 2D stylized flame tongues, キラキラ sparkles, and charred ash flakes
      fxCtx.clearRect(0, 0, W, H);

      // Update & draw ash flakes first (behind flames)
      for (let i = ashes.length - 1; i >= 0; i -= 1) {
        const a = ashes[i];
        a.age += dt;
        if (a.age >= a.life) {
          ashes.splice(i, 1);
          continue;
        }
        a.x += a.vx * dt;
        a.y += a.vy * dt;
        a.vy += 28 * dt;
        a.rot += a.rotSpeed * dt;
        const fade = 1 - a.age / a.life;
        fxCtx.save();
        fxCtx.translate(a.x, a.y);
        fxCtx.rotate(a.rot);
        fxCtx.globalAlpha = fade * 0.85;
        fxCtx.fillStyle = a.ember ? FLAME_MAGENTA : '#1c1822';
        fxCtx.fillRect(-a.w * 0.5, -a.h * 0.5, a.w, a.h);
        fxCtx.restore();
      }

      // Update & draw cel-shaded hand-drawn indigo/magenta/mint flame tongues
      for (let i = flames.length - 1; i >= 0; i -= 1) {
        const f = flames[i];
        f.age += dt;
        if (f.age >= f.life) {
          flames.splice(i, 1);
          continue;
        }
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        drawStylizedFlame(fxCtx, f, tSec);
      }

      // Update & draw キラキラ 4-point sparkles & radial bursts
      for (let i = sparkles.length - 1; i >= 0; i -= 1) {
        const sp = sparkles[i];
        sp.age += dt;
        if (sp.age >= sp.life) {
          sparkles.splice(i, 1);
          continue;
        }
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.rot += sp.rotSpeed * dt;
        drawSparkle(fxCtx, sp);
      }

      if (p < 1 || flames.length > 0 || sparkles.length > 0) {
        if (elapsedMs < TOTAL_DURATION_MS + 320) {
          rafId = window.requestAnimationFrame(tick);
          return;
        }
      }

      setActive(false);
      runningRef.current = false;
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      gl.deleteTexture(pageTex);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      releaseRawWebGLContext(gl);
    };
  }, [active]);

  if (!active) return null;

  return (
    <div
      className="search-paper-burn-overlay"
      data-testid="search-paper-burn-transition"
      aria-hidden="true"
    >
      <canvas
        ref={paperCanvasRef}
        className="search-paper-burn-canvas search-paper-burn-canvas--paper"
      />
      <canvas
        ref={fxCanvasRef}
        className="search-paper-burn-canvas search-paper-burn-canvas--fx"
      />
    </div>
  );
}
