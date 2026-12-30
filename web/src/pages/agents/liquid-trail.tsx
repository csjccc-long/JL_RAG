import { useLayoutEffect, useRef } from 'react';

import { AgentMossManager, type MossRevealBlob } from './agent-moss-renderer';
import { liquidAudio } from './liquid-audio';
import './liquid-trail.css';

/**
 * 统一的跨卡片 + 单卡内部纯色液态墨水引擎（复刻参考视频：文字扭曲、液体波动流动、飞溅与粘连）：
 *
 * - 全局纯色单墨（亮色模式 `#0b0b0e` 纯黑墨液，暗色模式 `#f4f4f5` 纯白墨液），无彩色渐变。
 * - 全局仅占用 1 个 WebGL2 上下文；仅在 `queueMicrotask` 确认画布真正离开 DOM 时释放，
 *   避免 React StrictMode / HMR 复用画布造成丢失态白屏。
 * - 液体的波动与流动：沿指针流动方向驱动的 FBM 流体平流与行波扰动，叠加微弱重力下垂与
 *   弹性回缩；跨卡 9 节弹簧液丝带中段重力下垂、沿丝传播的波动振颤与邻近卡片磁吸伸舌。
 * - 飞溅效果：36 枚速度拉伸水滴形（`sdRoundCone`）纯色墨滴，在卡内快划、拉离边缘、
 *   甩动液丝及撞击邻卡时爆发飞溅并随重力下坠收缩。
 * - 文字扭曲：每张卡片内置轻量 SVG `<filter>`（`feTurbulence` + `feDisplacementMap`），
 *   由指针划动速度与跨卡落液冲击实时驱动波浪频率与位移幅度，停驻后平滑回弹至锐利文字。
 */

const MAX_CARDS = 16;
const MAX_DROPS = 18;
const MAX_BRUSH = 34;
const MAX_SPLASH = 36;

const SMOOTH = 24;
const DROP_RATIO = 0.145;
const LINKS = 9;
const TRAIL_GAP = 26;
const ROOT_RADIUS = 11.5;
const THIN_NEAR = 28;
const THIN_FAR = 265;
const THIN_FLOOR = 0.36;
const EMERGE_TIME = 0.12;
const SEAL_RADIUS = 24;
const SPLASH_GRAVITY = 760;
const ABSORB_TIME = 0.28;
const ZETA = 0.66;
const KISS_DISTANCE = 96;

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const FRAGMENT = `#version 300 es
precision highp float;

#define MAX_CARDS 16
#define MAX_DROPS 18
#define MAX_BRUSH 34
#define MAX_SPLASH 36

uniform vec2 uSize;
uniform float uRatio;
uniform float uTime;
uniform float uMaskCards;
uniform vec3 uInk;
// 全局流动方向与波动强度：xy 归一化方向，z 速度强度 (0..1)
uniform vec3 uFlow;

uniform vec4 uCards[MAX_CARDS];
uniform int uCardCount;

// 跨卡液丝：xy 位置、z 半径、w 备用
uniform vec4 uDrops[MAX_DROPS];
uniform vec4 uRoots[MAX_DROPS];
uniform int uDropCount;

// 卡内墨液笔触：xy 位置、z 半径、w 备用
uniform vec4 uBrush[MAX_BRUSH];
uniform vec4 uBrushPrev[MAX_BRUSH];
uniform int uBrushCount;

// 飞溅墨滴：xy 位置、z 头部半径、w 备用；vel: xy 尾端偏移、z 尾部半径
uniform vec4 uSplash[MAX_SPLASH];
uniform vec4 uSplashTail[MAX_SPLASH];
uniform int uSplashCount;

// 源/目标弯月面鼓包 & 邻近磁吸液舌
uniform vec4 uSource;
uniform vec4 uEntry;
uniform vec4 uKiss;
uniform vec4 uKissAnchor;
uniform vec4 uSeal;
uniform vec4 uEntrySeal;
uniform float uSmooth;

out vec4 outColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.04 + vec2(13.7, 29.3);
    a *= 0.48;
  }
  return v;
}

float sdCard(vec2 p, vec4 card) {
  vec2 q = abs(p - card.xy) - card.zw + 18.0;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 18.0;
}

float smoothMin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float sdRoundCone(vec2 p, vec2 a, vec2 b, float r1, float r2) {
  vec2 ba = b - a;
  float l2 = max(dot(ba, ba), 1e-4);
  float rr = r1 - r2;
  float a2 = l2 - rr * rr;
  float il2 = 1.0 / l2;
  vec2 pa = p - a;
  float y = dot(pa, ba);
  float z = y - l2;
  vec2 qv = pa * l2 - ba * y;
  float x2 = dot(qv, qv);
  float y2 = y * y * l2;
  float z2 = z * z * l2;
  float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(max(0.0, x2 * a2 * il2)) + y * rr) * il2 - r1;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y * uRatio - gl_FragCoord.y) / uRatio;

  float d = 1e5;

  // 1. 跨卡粘连液丝（带波动振颤）
  for (int i = 0; i < MAX_DROPS; i++) {
    if (i >= uDropCount) break;
    vec4 drop = uDrops[i];
    if (drop.z <= 0.35) continue;
    float shape = length(p - drop.xy) - drop.z;
    vec4 root = uRoots[i];
    if (root.w > 0.5) {
      shape = min(shape, sdRoundCone(p, drop.xy, root.xy, drop.z, max(root.z, 0.7)));
    }
    d = smoothMin(d, shape, uSmooth);
  }

  // 2. 卡内流动笔触与呼吸液池（仅在 Pass 1 卡片内部裁切使用，避免在 Pass 2 溢出卡外形成突兀黑/白凸块！）
  if (uMaskCards < 0.5) {
    for (int i = 0; i < MAX_BRUSH; i++) {
      if (i >= uBrushCount) break;
      vec4 b = uBrush[i];
      if (b.z <= 0.4) continue;
      float shape = length(p - b.xy) - b.z;
      vec4 bp = uBrushPrev[i];
      if (bp.w > 0.5) {
        shape = min(shape, sdRoundCone(p, b.xy, bp.xy, b.z, max(bp.z, 0.7)));
      }
      d = smoothMin(d, shape, uSmooth * 0.96);
    }
  }

  // 3. 源/目标弯月面鼓包
  if (uSource.z > 0.35) {
    d = smoothMin(d, length(p - uSource.xy) - uSource.z, uSmooth * 1.2);
  }
  if (uEntry.z > 0.35) {
    d = smoothMin(d, length(p - uEntry.xy) - uEntry.z, uSmooth * 1.25);
  }

  // 4. 邻近卡片磁吸伸舌
  if (uKiss.z > 0.35) {
    float s = length(p - uKiss.xy) - uKiss.z;
    if (uKissAnchor.w > 0.5) {
      s = min(s, sdRoundCone(p, uKiss.xy, uKissAnchor.xy, uKiss.z, max(uKissAnchor.z, 0.9)));
    }
    d = smoothMin(d, s, uSmooth * 1.15);
  }

  // 5. 速度拉伸水滴形飞溅墨滴
  for (int i = 0; i < MAX_SPLASH; i++) {
    if (i >= uSplashCount) break;
    vec4 sp = uSplash[i];
    if (sp.z <= 0.3) continue;
    vec4 tail = uSplashTail[i];
    float s;
    if (tail.w > 0.5) {
      s = sdRoundCone(p, sp.xy, tail.xy, sp.z, max(tail.z, 0.25));
    } else {
      s = length(p - sp.xy) - sp.z;
    }
    d = smoothMin(d, s, uSmooth * 0.42);
  }

  if (d > 16.0) discard;

  // 液体的波动与流动：沿 uFlow 平流的多频 FBM + 方向行波
  vec2 flowShift = uFlow.xy * (uTime * 1.85);
  float nMacro = fbm(p * 0.026 - flowShift + vec2(0.0, -uTime * 0.42));
  float nFine = vnoise(p * 0.072 - flowShift * 1.9 + vec2(uTime * 0.55, -uTime * 0.36));
  float along = dot(p, uFlow.xy);
  float across = dot(p, vec2(-uFlow.y, uFlow.x));
  float ripple = sin(along * 0.095 - uTime * 7.8 + nMacro * 3.2) * (0.85 + uFlow.z * 1.95);
  float crossWave = cos(across * 0.075 + uTime * 5.2 + nFine * 2.4) * 1.15;

  float waveAmp = mix(3.4, 7.2, uFlow.z);
  float organic = (nMacro - 0.5) * waveAmp * 1.35 + (nFine - 0.5) * waveAmp * 0.45;
  float dWave = d + organic + ripple + crossWave;

  if (dWave > 1.8) discard;

  // Pass 2 严格仅绘卡片外部，避免纯色弯月面封口圆越界盖住卡内风景图形成黑点
  float mask = 1.0;
  if (uMaskCards > 0.5) {
    float cardD = 1e5;
    for (int i = 0; i < MAX_CARDS; i++) {
      if (i >= uCardCount) break;
      cardD = min(cardD, sdCard(p, uCards[i]));
    }
    mask = smoothstep(-0.2, 0.9, cardD);
    if (mask < 0.004) discard;
  }

  // 纯色锐利抗锯齿墨液（无彩色渐变、无杂色）
  float aa = max(fwidth(dWave), 0.72);
  float alpha = clamp(0.5 - dWave / aa, 0.0, 1.0) * mask;
  outColor = vec4(uInk * alpha, alpha);
}
`;

const compileShader = (
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
) => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    if (!gl.isContextLost()) {
      console.warn('[LiquidTrail] shader compile error:', gl.getShaderInfoLog(shader));
    }
    gl.deleteShader(shader);
    return null;
  }
  return shader;
};

type Point = { x: number; y: number };

type CardBox = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  el: HTMLElement;
};

type Node = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  weight: number;
  r: number;
  root: Point;
  offset: Point;
  rootR: number;
  emerged: number;
  absorbed: number;
  delay: number;
};

type BrushBlob = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r0: number;
  r: number;
  age: number;
  life: number;
  strokeId: number;
  prevX: number;
  prevY: number;
  prevR: number;
  hasPrev: boolean;
  cardEl: HTMLElement;
};

type Splash = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r0: number;
  r: number;
  life: number;
  age: number;
  insideCard: boolean;
};

type WarpState = {
  energy: number;
  dirX: number;
  dirY: number;
  phase: number;
  active: boolean;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const insideBox = (box: CardBox, x: number, y: number) =>
  x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

const edgeMouth = (box: CardBox, from: Point, toward: Point): Point => {
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  let hit = length;
  if (ux > 1e-4) hit = Math.min(hit, (box.right - from.x) / ux);
  else if (ux < -1e-4) hit = Math.min(hit, (box.left - from.x) / ux);
  if (uy > 1e-4) hit = Math.min(hit, (box.bottom - from.y) / uy);
  else if (uy < -1e-4) hit = Math.min(hit, (box.top - from.y) / uy);
  return { x: from.x + ux * hit, y: from.y + uy * hit };
};

const nearestPointOnBox = (box: CardBox, p: Point): Point => ({
  x: clamp(p.x, box.left, box.right),
  y: clamp(p.y, box.top, box.bottom),
});

const intoCard = (mouth: Point, toward: Point, distance: number): Point => {
  const dx = toward.x - mouth.x;
  const dy = toward.y - mouth.y;
  const length = Math.hypot(dx, dy) || 1;
  return {
    x: mouth.x + (dx / length) * distance,
    y: mouth.y + (dy / length) * distance,
  };
};

export function LiquidTrail({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
    });
    if (!gl || gl.isContextLost()) {
      canvas.style.display = 'none';
      return;
    }
    canvas.style.display = '';

    const program = gl.createProgram();
    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    if (!program || !vertex || !fragment) {
      canvas.style.display = 'none';
      return;
    }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, 'aPosition');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) {
        console.warn('[LiquidTrail] program link error:', gl.getProgramInfoLog(program));
      }
      canvas.style.display = 'none';
      return;
    }
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const loc = {
      size: uniform('uSize'),
      ratio: uniform('uRatio'),
      time: uniform('uTime'),
      maskCards: uniform('uMaskCards'),
      ink: uniform('uInk'),
      flow: uniform('uFlow'),
      cards: uniform('uCards'),
      cardCount: uniform('uCardCount'),
      drops: uniform('uDrops'),
      roots: uniform('uRoots'),
      dropCount: uniform('uDropCount'),
      brush: uniform('uBrush'),
      brushPrev: uniform('uBrushPrev'),
      brushCount: uniform('uBrushCount'),
      splash: uniform('uSplash'),
      splashTail: uniform('uSplashTail'),
      splashCount: uniform('uSplashCount'),
      smooth: uniform('uSmooth'),
      source: uniform('uSource'),
      entry: uniform('uEntry'),
      kiss: uniform('uKiss'),
      kissAnchor: uniform('uKissAnchor'),
      seal: uniform('uSeal'),
      entrySeal: uniform('uEntrySeal'),
    };

    const nodeData = new Float32Array(MAX_DROPS * 4);
    const rootData = new Float32Array(MAX_DROPS * 4);
    const brushData = new Float32Array(MAX_BRUSH * 4);
    const brushPrevData = new Float32Array(MAX_BRUSH * 4);
    const cardData = new Float32Array(MAX_CARDS * 4);
    const splashData = new Float32Array(MAX_SPLASH * 4);
    const splashTailData = new Float32Array(MAX_SPLASH * 4);

    // 每张卡片的 2D 裁切画布 + 高清真实风景图缓存 + SVG 液态扭曲滤镜节点缓存
    const cardCtxCache = new WeakMap<
      HTMLElement,
      { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }
    >();
    const cardWarpDomCache = new WeakMap<
      HTMLElement,
      {
        turb: Element | null;
        disp: Element | null;
        warpEl: HTMLElement | null;
        inkCanvas: HTMLCanvasElement | null;
        filterId: string;
      }
    >();
    const warpStates = new Map<HTMLElement, WarpState>();
    const dirtyCardsPrev = new Set<HTMLElement>();

    // 3D 密集双色毛茸茸青苔渲染与延迟风场管理器（取代旧静态风景摄影图）
    const mossManager = new AgentMossManager();

    const getCardCanvas = (el: HTMLElement) => {
      const cached = cardCtxCache.get(el);
      if (cached && cached.canvas.isConnected) return cached;
      const sub = el.querySelector<HTMLCanvasElement>('.liquid-agent__ink-canvas');
      if (!sub) return null;
      const ctx = sub.getContext('2d');
      if (!ctx) return null;
      const bundle = { canvas: sub, ctx };
      cardCtxCache.set(el, bundle);
      return bundle;
    };

    const getWarpDom = (el: HTMLElement) => {
      const cached = cardWarpDomCache.get(el);
      if (cached && cached.warpEl?.isConnected && cached.inkCanvas?.isConnected) return cached;
      const filterId = el.getAttribute('data-warp-id') || '';
      const turb = filterId
        ? el.querySelector(`#${filterId} feTurbulence`)
        : null;
      const disp = filterId
        ? el.querySelector(`#${filterId} feDisplacementMap`)
        : null;
      const warpEl = el.querySelector<HTMLElement>('.liquid-agent__text-warp');
      const inkCanvas = el.querySelector<HTMLCanvasElement>('.liquid-agent__ink-canvas');
      const bundle = { turb, disp, warpEl, inkCanvas, filterId };
      cardWarpDomCache.set(el, bundle);
      return bundle;
    };

    const triggerWarp = (
      el: HTMLElement,
      amount: number,
      dirX = 1,
      dirY = 0,
    ) => {
      const len = Math.hypot(dirX, dirY) || 1;
      let st = warpStates.get(el);
      if (!st) {
        st = { energy: 0, dirX: dirX / len, dirY: dirY / len, phase: 0, active: false };
        warpStates.set(el, st);
      }
      st.energy = clamp(Math.max(st.energy, amount), 0, 1.35);
      st.dirX = st.dirX * 0.4 + (dirX / len) * 0.6;
      st.dirY = st.dirY * 0.4 + (dirY / len) * 0.6;
    };

    const resetAllWarps = () => {
      warpStates.forEach((_st, el) => {
        const dom = getWarpDom(el);
        if (dom.disp) dom.disp.setAttribute('scale', '0');
        if (dom.warpEl) {
          dom.warpEl.style.filter = '';
          dom.warpEl.style.transform = '';
        }
        if (dom.inkCanvas) {
          dom.inkCanvas.style.filter = '';
          dom.inkCanvas.style.transform = '';
        }
      });
      warpStates.clear();
    };

    let seed = 19;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };

    const getInkRgb = () =>
      document.documentElement.classList.contains('dark')
        ? [244 / 255, 244 / 255, 245 / 255]
        : [11 / 255, 11 / 255, 14 / 255];

    let ink = getInkRgb();
    let liquids: CardBox[] = [];
    let blockers: CardBox[] = [];
    let cardsAt = 0;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    const view = { width: 1, height: 1 };

    let nodes: Node[] = [];
    let brushes: BrushBlob[] = [];
    let splash: Splash[] = [];
    let strokeSeq = 1;
    let activeStrokeId = 0;
    let lastBrushPos: Point | null = null;
    let lastBrushCard: HTMLElement | null = null;
    let hoveredCard: CardBox | null = null;
    let hoverPuddleR = 0;
    let hoverPuddlePos: Point = { x: 0, y: 0 };

    let mouth: Point | null = null;
    let pointer: Point = { x: 0, y: 0 };
    let source: CardBox | null = null;
    let lastInside: { point: Point; card: CardBox } | null = null;
    let sink: CardBox | null = null;

    let entry: Point | null = null;
    let entryAge = 0;
    let entryR = 0;

    let sourceAt: Point | null = null;
    let sourceAge = 0;
    let sourceR = 0;

    let kissPos: Point = { x: 0, y: 0 };
    let kissAnchor: Point = { x: 0, y: 0 };
    let kissR = 0;
    let kissActive = false;

    let flowX = 1;
    let flowY = 0;
    let flowSpeed = 0;
    let pointerSpeed = 0;
    let lastMoveAt = 0;
    let dripCooldown = 0;
    let swipeSplashCooldown = 0;
    let clock = 0;
    let raf = 0;
    let last = 0;
    let painted: { x0: number; y0: number; x1: number; y1: number } | null = null;

    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      view.width = Math.max(1, rect.width);
      view.height = Math.max(1, rect.height);
      const width = Math.max(1, Math.round(view.width * ratio));
      const height = Math.max(1, Math.round(view.height * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      painted = null;
    };

    const readCards = () => {
      const grid = canvas.parentElement?.firstElementChild;
      const nodesInGrid = grid ? Array.from(grid.children) : [];
      const rect = canvas.getBoundingClientRect();
      liquids = [];
      blockers = [];
      nodesInGrid.forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        const box = node.getBoundingClientRect();
        if (box.width < 2 || box.height < 2) return;
        const item: CardBox = {
          left: box.left - rect.left,
          top: box.top - rect.top,
          right: box.right - rect.left,
          bottom: box.bottom - rect.top,
          el: node,
        };
        blockers.push(item);
        if (node.classList.contains('liquid-agent')) liquids.push(item);
      });
      cardsAt = performance.now();
    };

    const clearAllCardCanvases = () => {
      dirtyCardsPrev.forEach((el) => {
        const bundle = getCardCanvas(el);
        if (bundle) {
          bundle.ctx.clearRect(0, 0, bundle.canvas.width, bundle.canvas.height);
        }
        el.removeAttribute('data-ink-active');
      });
      dirtyCardsPrev.clear();
    };

    const clearAll = () => {
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      painted = null;
      clearAllCardCanvases();
      resetAllWarps();
    };

    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      nodes = [];
      brushes = [];
      splash = [];
      mouth = null;
      entry = null;
      entryAge = 0;
      entryR = 0;
      sourceAt = null;
      sourceAge = 0;
      sourceR = 0;
      kissR = 0;
      kissActive = false;
      hoverPuddleR = 0;
      hoveredCard = null;
      lastBrushPos = null;
      lastBrushCard = null;
      pointerSpeed = 0;
      flowSpeed = 0;
      source = null;
      lastInside = null;
      sink = null;
      clearAll();
      mossManager.clearAllWind();
      liquidAudio.flow(0);
    };

    const cardHeight = () => {
      const card = liquids[0];
      return card ? card.bottom - card.top : 118;
    };

    const pushBrushBlob = (
      at: Point,
      cardEl: HTMLElement,
      r0: number,
      life: number,
      vx = 0,
      vy = 0,
    ) => {
      const canLink =
        lastBrushCard === cardEl &&
        lastBrushPos !== null &&
        Math.hypot(at.x - lastBrushPos.x, at.y - lastBrushPos.y) < 130;
      const prev = canLink ? lastBrushPos : null;
      const prevBlob =
        canLink &&
        brushes.length > 0 &&
        brushes[brushes.length - 1].strokeId === activeStrokeId
          ? brushes[brushes.length - 1]
          : null;

      brushes.push({
        x: at.x,
        y: at.y,
        vx,
        vy,
        r0,
        r: r0 * 0.55,
        age: 0,
        life,
        strokeId: activeStrokeId,
        prevX: prev ? prev.x : at.x,
        prevY: prev ? prev.y : at.y,
        prevR: prevBlob ? prevBlob.r0 * 0.88 : r0 * 0.72,
        hasPrev: Boolean(prev),
        cardEl,
      });
      if (brushes.length > MAX_BRUSH - 1) {
        brushes.shift();
      }
      lastBrushPos = { x: at.x, y: at.y };
      lastBrushCard = cardEl;
    };

    const spawnSplash = (
      at: Point,
      dirX: number,
      dirY: number,
      count: number,
      options?: {
        speedMin?: number;
        speedRange?: number;
        spread?: number;
        rMin?: number;
        rRange?: number;
        insideCard?: boolean;
      },
    ) => {
      const {
        speedMin = 110,
        speedRange = 230,
        spread = 1.65,
        rMin = 2.0,
        rRange = 5.4,
        insideCard = false,
      } = options ?? {};
      const len = Math.hypot(dirX, dirY) || 1;
      const base = Math.atan2(dirY / len, dirX / len);
      for (let i = 0; i < count; i += 1) {
        const angle = base + (rand() - 0.5) * spread;
        const speed = speedMin + rand() * speedRange;
        // 大小混排：少量较大墨滴 + 多数细小飞沫
        const big = rand() > 0.78 ? 1.55 : 1.0;
        const r0 = (rMin + rand() * rRange) * big;
        splash.push({
          x: at.x + (dirX / len) * 2 + (rand() - 0.5) * 10,
          y: at.y + (dirY / len) * 2 + (rand() - 0.5) * 10,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          r0,
          r: r0,
          life: 0.38 + rand() * 0.38,
          age: 0,
          insideCard,
        });
      }
      if (splash.length > MAX_SPLASH) {
        splash.splice(0, splash.length - MAX_SPLASH);
      }
    };

    const render = () => {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;

      const expand = (px: number, py: number, pr: number) => {
        x0 = Math.min(x0, px - pr);
        y0 = Math.min(y0, py - pr);
        x1 = Math.max(x1, px + pr);
        y1 = Math.max(y1, py + pr);
      };

      // 1. 跨卡液丝
      let dropCount = 0;
      for (const node of nodes) {
        if (node.delay > 0 || node.r <= 0.35 || dropCount >= MAX_DROPS) continue;
        nodeData[dropCount * 4] = node.x;
        nodeData[dropCount * 4 + 1] = node.y;
        nodeData[dropCount * 4 + 2] = node.r;
        nodeData[dropCount * 4 + 3] = 0;
        rootData[dropCount * 4] = node.root.x;
        rootData[dropCount * 4 + 1] = node.root.y;
        rootData[dropCount * 4 + 2] = Math.max(0.7, node.rootR);
        rootData[dropCount * 4 + 3] = 1;
        expand(node.x, node.y, node.r);
        expand(node.root.x, node.root.y, Math.max(node.r, node.rootR));
        dropCount += 1;
      }
      nodeData.fill(0, dropCount * 4);
      rootData.fill(0, dropCount * 4);

      // 2. 卡内流动笔触 + 悬停呼吸液池
      let brushCount = 0;
      for (const b of brushes) {
        if (b.r <= 0.4 || brushCount >= MAX_BRUSH - 1) continue;
        brushData[brushCount * 4] = b.x;
        brushData[brushCount * 4 + 1] = b.y;
        brushData[brushCount * 4 + 2] = b.r;
        brushData[brushCount * 4 + 3] = 0;
        brushPrevData[brushCount * 4] = b.prevX;
        brushPrevData[brushCount * 4 + 1] = b.prevY;
        brushPrevData[brushCount * 4 + 2] = b.prevR;
        brushPrevData[brushCount * 4 + 3] = b.hasPrev ? 1 : 0;
        expand(b.x, b.y, b.r);
        if (b.hasPrev) expand(b.prevX, b.prevY, b.prevR);
        brushCount += 1;
      }
      if (hoveredCard && hoverPuddleR > 0.6 && brushCount < MAX_BRUSH) {
        brushData[brushCount * 4] = hoverPuddlePos.x;
        brushData[brushCount * 4 + 1] = hoverPuddlePos.y;
        brushData[brushCount * 4 + 2] = hoverPuddleR;
        brushData[brushCount * 4 + 3] = 0;
        brushPrevData[brushCount * 4 + 3] = 0;
        expand(hoverPuddlePos.x, hoverPuddlePos.y, hoverPuddleR);
        brushCount += 1;
      }
      brushData.fill(0, brushCount * 4);
      brushPrevData.fill(0, brushCount * 4);

      // 3. 速度拉伸水滴形飞溅墨滴
      let splashCount = 0;
      for (const drop of splash) {
        if (drop.r <= 0.3 || splashCount >= MAX_SPLASH) continue;
        const spd = Math.hypot(drop.vx, drop.vy);
        const stretch = clamp(spd * 0.032, 0, drop.r * 3.8);
        const hasTail = stretch > 1.2;
        const tx = hasTail ? drop.x - (drop.vx / (spd || 1)) * stretch : drop.x;
        const ty = hasTail ? drop.y - (drop.vy / (spd || 1)) * stretch : drop.y;
        const tr = drop.r * 0.24;

        splashData[splashCount * 4] = drop.x;
        splashData[splashCount * 4 + 1] = drop.y;
        splashData[splashCount * 4 + 2] = drop.r;
        splashData[splashCount * 4 + 3] = 0;
        splashTailData[splashCount * 4] = tx;
        splashTailData[splashCount * 4 + 1] = ty;
        splashTailData[splashCount * 4 + 2] = tr;
        splashTailData[splashCount * 4 + 3] = hasTail ? 1 : 0;

        expand(drop.x, drop.y, drop.r);
        if (hasTail) expand(tx, ty, tr + 1);
        splashCount += 1;
      }
      splashData.fill(0, splashCount * 4);
      splashTailData.fill(0, splashCount * 4);

      if (mouth) expand(mouth.x, mouth.y, SEAL_RADIUS);
      if (sourceAt && sourceR > 0.35) expand(sourceAt.x, sourceAt.y, sourceR);
      if (entry && entryR > 0.35) expand(entry.x, entry.y, entryR + SEAL_RADIUS * 0.5);
      if (kissActive && kissR > 0.35) {
        expand(kissPos.x, kissPos.y, kissR);
        expand(kissAnchor.x, kissAnchor.y, kissR * 0.9);
      }

      const hasWork =
        dropCount > 0 ||
        brushCount > 0 ||
        splashCount > 0 ||
        entryR > 0.35 ||
        sourceR > 0.35 ||
        (kissActive && kissR > 0.35);

      if (!hasWork) {
        if (painted || dirtyCardsPrev.size > 0) {
          gl.disable(gl.SCISSOR_TEST);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          painted = null;
          clearAllCardCanvases();
        }
        return;
      }

      const cardCount = Math.min(blockers.length, MAX_CARDS);
      for (let i = 0; i < cardCount; i += 1) {
        const card = blockers[i];
        cardData[i * 4] = (card.left + card.right) / 2;
        cardData[i * 4 + 1] = (card.top + card.bottom) / 2;
        cardData[i * 4 + 2] = (card.right - card.left) / 2;
        cardData[i * 4 + 3] = (card.bottom - card.top) / 2;
      }
      cardData.fill(0, cardCount * 4);

      gl.uniform2f(loc.size, view.width, view.height);
      gl.uniform1f(loc.ratio, ratio);
      gl.uniform1f(loc.time, clock);
      gl.uniform3fv(loc.ink, ink);
      gl.uniform3f(loc.flow, flowX, flowY, clamp(flowSpeed, 0, 1));
      gl.uniform4fv(loc.cards, cardData);
      gl.uniform1i(loc.cardCount, cardCount);
      gl.uniform4fv(loc.drops, nodeData);
      gl.uniform4fv(loc.roots, rootData);
      gl.uniform1i(loc.dropCount, dropCount);
      gl.uniform4fv(loc.brush, brushData);
      gl.uniform4fv(loc.brushPrev, brushPrevData);
      gl.uniform1i(loc.brushCount, brushCount);
      gl.uniform4fv(loc.splash, splashData);
      gl.uniform4fv(loc.splashTail, splashTailData);
      gl.uniform1i(loc.splashCount, splashCount);
      gl.uniform1f(loc.smooth, SMOOTH);
      gl.uniform4f(loc.source, sourceAt ? sourceAt.x : 0, sourceAt ? sourceAt.y : 0, sourceR, 0);
      gl.uniform4f(loc.entry, entry ? entry.x : 0, entry ? entry.y : 0, entryR, 0);
      gl.uniform4f(loc.kiss, kissPos.x, kissPos.y, kissActive ? kissR : 0, 0);
      gl.uniform4f(
        loc.kissAnchor,
        kissAnchor.x,
        kissAnchor.y,
        kissActive ? kissR * 0.78 : 0,
        kissActive ? 1 : 0,
      );
      gl.uniform4f(loc.seal, mouth ? mouth.x : 0, mouth ? mouth.y : 0, mouth ? SEAL_RADIUS : 0, 0);
      gl.uniform4f(
        loc.entrySeal,
        entry ? entry.x : 0,
        entry ? entry.y : 0,
        entry && entryR > 0.5 ? SEAL_RADIUS : 0,
        0,
      );

      const pad = SMOOTH + 18;
      const curBox = {
        x0: clamp(x0 - pad, 0, view.width),
        y0: clamp(y0 - pad, 0, view.height),
        x1: clamp(x1 + pad, 0, view.width),
        y1: clamp(y1 + pad, 0, view.height),
      };
      const union = {
        x0: Math.floor(Math.min(curBox.x0, painted ? painted.x0 : curBox.x0) * ratio),
        y0: Math.floor(Math.min(curBox.y0, painted ? painted.y0 : curBox.y0) * ratio),
        x1: Math.ceil(Math.max(curBox.x1, painted ? painted.x1 : curBox.x1) * ratio),
        y1: Math.ceil(Math.max(curBox.y1, painted ? painted.y1 : curBox.y1) * ratio),
      };
      const sw = Math.max(1, union.x1 - union.x0);
      const sh = Math.max(1, union.y1 - union.y0);

      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(union.x0, canvas.height - union.y1, sw, sh);

      const dirtyCardsNow = new Set<HTMLElement>();
      const overlapping: Array<{ card: CardBox; touched: boolean }> = [];
      for (const card of liquids) {
        if (
          card.right >= curBox.x0 &&
          card.left <= curBox.x1 &&
          card.bottom >= curBox.y0 &&
          card.top <= curBox.y1
        ) {
          const touched =
            (hoveredCard !== null && hoveredCard.el === card.el) ||
            (sink !== null && sink.el === card.el) ||
            (source !== null && source.el === card.el) ||
            brushes.some((b) => b.cardEl === card.el && b.r > 0.6) ||
            splash.some((s) => s.insideCard && insideBox(card, s.x, s.y));
          overlapping.push({ card, touched });
          dirtyCardsNow.add(card.el);
        }
      }

      // Pass 1：仅在活跃卡片的 Hover / 划过局部区域单独生长 3D 双色交织毛绒青苔（无整卡满铺硬切圆洞！）
      if (overlapping.length > 0) {
        for (const { card, touched } of overlapping) {
          const bundle = getCardCanvas(card.el);
          if (!bundle) continue;
          const logicalW = Math.max(1, card.right - card.left);
          const logicalH = Math.max(1, card.bottom - card.top);
          const cw = Math.max(1, Math.round(logicalW * ratio));
          const ch = Math.max(1, Math.round(logicalH * ratio));
          if (bundle.canvas.width !== cw || bundle.canvas.height !== ch) {
            bundle.canvas.width = cw;
            bundle.canvas.height = ch;
          }

          if (touched) {
            // 收集当前卡片内属于鼠标 hover 与划过轨迹的局部活跃团块
            const localBlobs: MossRevealBlob[] = [];
            if (hoveredCard && hoveredCard.el === card.el && hoverPuddleR > 1.2) {
              localBlobs.push({
                x: hoverPuddlePos.x - card.left,
                y: hoverPuddlePos.y - card.top,
                r: hoverPuddleR + 4,
                weight: clamp(hoverPuddleR / 26, 0.25, 1),
              });
            }
            for (let bi = 0; bi < brushes.length; bi += 1) {
              const b = brushes[bi];
              if (b.cardEl !== card.el || b.r <= 1.0) continue;
              const lx = b.x - card.left;
              const ly = b.y - card.top;
              const w = clamp(b.r / Math.max(10, b.r0), 0.15, 1);
              localBlobs.push({ x: lx, y: ly, r: b.r + 3, weight: w });
              if (b.hasPrev) {
                const px = b.prevX - card.left;
                const py = b.prevY - card.top;
                if (Math.hypot(lx - px, ly - py) > 10) {
                  localBlobs.push({
                    x: (lx + px) * 0.5,
                    y: (ly + py) * 0.5,
                    r: (b.r + b.prevR) * 0.5 + 2,
                    weight: w * 0.92,
                  });
                }
              }
            }
            for (let si = 0; si < splash.length; si += 1) {
              const s = splash[si];
              if (s.insideCard && s.r > 1.4 && insideBox(card, s.x, s.y)) {
                localBlobs.push({
                  x: s.x - card.left,
                  y: s.y - card.top,
                  r: s.r * 2.8 + 4,
                  weight: clamp(s.r / Math.max(1, s.r0), 0.25, 1),
                });
              }
            }

            if (localBlobs.length > 0) {
              mossManager.renderLocalMoss(
                bundle.ctx,
                card.el,
                localBlobs,
                logicalW,
                logicalH,
                cw,
                ch,
                clock,
              );
              if (!card.el.hasAttribute('data-ink-active')) {
                card.el.setAttribute('data-ink-active', 'true');
              }
            } else {
              bundle.ctx.setTransform(1, 0, 0, 1, 0, 0);
              bundle.ctx.clearRect(0, 0, cw, ch);
              card.el.removeAttribute('data-ink-active');
            }
          } else {
            bundle.ctx.setTransform(1, 0, 0, 1, 0, 0);
            bundle.ctx.clearRect(0, 0, cw, ch);
            card.el.removeAttribute('data-ink-active');
          }
        }
      }

      dirtyCardsPrev.forEach((el) => {
        if (!dirtyCardsNow.has(el)) {
          const bundle = getCardCanvas(el);
          if (bundle) {
            bundle.ctx.clearRect(0, 0, bundle.canvas.width, bundle.canvas.height);
          }
          el.removeAttribute('data-ink-active');
        }
      });
      dirtyCardsPrev.clear();
      dirtyCardsNow.forEach((el) => dirtyCardsPrev.add(el));

      // Pass 2：可见顶层画布仅保留卡片外部的跨卡液桥与弯月面
      gl.uniform1f(loc.maskCards, 1.0);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      painted = curBox;
    };

    const emit = (at: Point) => {
      const radius = cardHeight() * DROP_RATIO;
      mouth = at;
      nodes = [];
      for (let i = 0; i < LINKS; i += 1) {
        const t = i / (LINKS - 1);
        const weight = 0.42 + 0.58 * Math.pow(t, 0.72);
        nodes.push({
          x: at.x,
          y: at.y,
          vx: 0,
          vy: 0,
          weight,
          r: radius * weight,
          root: { x: at.x, y: at.y },
          offset: { x: 0, y: 0 },
          rootR: ROOT_RADIUS,
          emerged: 0,
          absorbed: 0,
          delay: (LINKS - 1 - i) * 0.014,
        });
      }
    };

    const receive = (box: CardBox, at: Point) => {
      const el = box.el;
      el.classList.remove('liquid-agent--receive');
      el.style.setProperty('--liquid-receive-x', (at.x - box.left).toFixed(1) + 'px');
      el.style.setProperty('--liquid-receive-y', (at.y - box.top).toFixed(1) + 'px');
      void el.getBoundingClientRect();
      el.classList.add('liquid-agent--receive');
      window.setTimeout(() => {
        el.classList.remove('liquid-agent--receive');
      }, 780);

      // 落液冲击：在目标卡内绽放纯色墨液浪花 + 触发强烈文字扭曲冲击波
      strokeSeq += 1;
      activeStrokeId = strokeSeq;
      lastBrushPos = null;
      lastBrushCard = null;
      const cx = (box.left + box.right) / 2;
      const cy = (box.top + box.bottom) / 2;
      const dx = cx - at.x;
      const dy = cy - at.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      pushBrushBlob(
        { x: at.x + ux * 16, y: at.y + uy * 16 },
        el,
        32,
        1.15,
        ux * 54,
        uy * 54 + 12,
      );
      pushBrushBlob(
        { x: at.x + ux * 36, y: at.y + uy * 36 },
        el,
        24,
        1.0,
        ux * 84,
        uy * 84 + 14,
      );
      // 跨卡落液入卡时也向青苔绒毯吹出一阵入卡方向的微风
      mossManager.blow(
        el,
        box.right - box.left,
        box.bottom - box.top,
        at.x - box.left,
        at.y - box.top,
        ux * 680,
        uy * 680,
      );
      spawnSplash(at, ux, uy, 8, {
        speedMin: 110,
        speedRange: 210,
        spread: 1.9,
        rMin: 2.2,
        rRange: 4.6,
        insideCard: true,
      });
      triggerWarp(el, 1.25, ux, uy);
    };

    const advance = (now: number) => {
      if (!last) last = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      clock += dt;
      if (now - cardsAt > 450) readCards();

      const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
      const h = dt / steps;
      const radius = cardHeight() * DROP_RATIO;

      // 1. 更新卡内流动笔触
      for (const b of brushes) {
        b.age += dt;
        const p = b.age / b.life;
        if (p >= 1) {
          b.r = 0;
          continue;
        }
        b.vy += 28 * dt;
        b.vx *= Math.exp(-dt * 4.2);
        b.vy *= Math.exp(-dt * 3.6);
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        const grow = p < 0.14 ? 0.52 + 0.56 * (p / 0.14) : 1.08;
        const shrink = p > 0.32 ? 1 - Math.pow((p - 0.32) / 0.68, 1.45) : 1;
        b.r = Math.max(0, b.r0 * grow * shrink);
        b.prevR = Math.max(0, b.prevR * Math.exp(-dt * 1.15));
      }
      brushes = brushes.filter((b) => b.r > 0.4);

      // 局部精巧 Hover 青苔视窗：仅在指针周围局部单独呈现（而非铺满整张卡片容器）
      const puddleTarget = hoveredCard ? 26 + Math.sin(clock * 3.2) * 3.5 : 0;
      hoverPuddleR += (puddleTarget - hoverPuddleR) * (1 - Math.exp(-dt * 11));
      hoverPuddlePos.x += (pointer.x - hoverPuddlePos.x) * (1 - Math.exp(-dt * 17));
      hoverPuddlePos.y += (pointer.y - hoverPuddlePos.y) * (1 - Math.exp(-dt * 17));

      // 推进各活跃智能体卡片的 3D 青苔风场平流与延迟缓慢消散
      const anyMossWind = mossManager.stepAll(dt);

      // 2. 更新跨卡 9 节弹簧液丝（含沿丝行波振颤 + 重力下垂）
      let headNode: Node | null = null;
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        if (node.delay > 0) {
          node.delay = Math.max(0, node.delay - dt);
          if (!sink) {
            node.x = node.root.x;
            node.y = node.root.y;
            continue;
          }
        }
        node.emerged = Math.min(1, node.emerged + dt / EMERGE_TIME);

        if (i > 0) {
          const prev = nodes[i - 1];
          node.root = { x: prev.x, y: prev.y };
        } else if (mouth) {
          node.root = { x: mouth.x, y: mouth.y };
        }

        if (sink) {
          if (node.delay <= 0) {
            node.absorbed = Math.min(1, node.absorbed + dt / ABSORB_TIME);
          }
          const eat = 1 - Math.pow(1 - node.absorbed, 2.1);
          const center = mouth ?? node.root;
          node.x = center.x + node.offset.x * (1 - eat);
          node.y = center.y + node.offset.y * (1 - eat);
          node.vx = 0;
          node.vy = 0;
          node.r = radius * node.weight * Math.pow(1 - node.absorbed, 0.55);
          node.rootR =
            i === 0
              ? Math.max(1.2, ROOT_RADIUS * (1 - node.absorbed))
              : Math.max(1.2, nodes[i - 1].r * 0.88);
          continue;
        }

        const back = (LINKS - 1 - i) * TRAIL_GAP;
        const dx = pointer.x - node.x;
        const dy = pointer.y - node.y;
        const far = Math.hypot(dx, dy) || 1;
        const frac = i / Math.max(1, LINKS - 1);
        const midFactor = Math.sin(frac * Math.PI);
        const sag = midFactor * clamp(far * 0.13, 0, 26);
        // 沿液丝传播的横向波动（像拨动的粘稠液绳）
        const nx = -dy / far;
        const ny = dx / far;
        const whip =
          midFactor *
          Math.sin(clock * 11.5 - i * 1.15) *
          (2.8 + clamp(flowSpeed, 0, 1) * 9.5);

        const tx = pointer.x - (dx / far) * back + nx * whip;
        const ty = pointer.y - (dy / far) * back + sag + ny * whip;
        const omega = 14 + 28 * frac;
        for (let n = 0; n < steps; n += 1) {
          node.vx += (omega * omega * (tx - node.x) - 2 * ZETA * omega * node.vx) * h;
          node.vy += (omega * omega * (ty - node.y) - 2 * ZETA * omega * node.vy) * h;
          node.x += node.vx * h;
          node.y += node.vy * h;
        }

        const stretched = Math.hypot(node.x - node.root.x, node.y - node.root.y);
        const thin = clamp(
          1 - (stretched - THIN_NEAR) / (THIN_FAR - THIN_NEAR),
          THIN_FLOOR,
          1,
        );
        const soften = i === nodes.length - 1 ? 0.88 + 0.12 * thin : thin;
        const rootFlare = i <= 1 ? 1.28 - i * 0.14 : 1.0;
        node.r = radius * node.weight * node.emerged * soften * rootFlare;
        node.rootR =
          i === 0
            ? Math.max(3.6, ROOT_RADIUS * (0.65 + 0.35 * thin))
            : Math.max(2.2, nodes[i - 1].r * 0.88);
        headNode = node;
      }

      if (headNode && !sink) {
        dripCooldown -= dt;
        if (pointerSpeed > 620 && dripCooldown <= 0) {
          dripCooldown = 0.055;
          spawnSplash(
            { x: headNode.x, y: headNode.y },
            -headNode.vx,
            -headNode.vy + 160,
            3,
            { speedMin: 70, speedRange: 170, spread: 1.5, rMin: 1.8, rRange: 4.0 },
          );
        }
      }

      // 3. 邻近卡片磁吸伸舌
      kissActive = false;
      if (headNode && !sink) {
        let bestDist = KISS_DISTANCE;
        let bestCard: CardBox | null = null;
        let bestEdge: Point | null = null;
        for (const card of liquids) {
          if (source && card.el === source.el) continue;
          const np = nearestPointOnBox(card, headNode);
          const dist = Math.hypot(headNode.x - np.x, headNode.y - np.y);
          if (dist < bestDist) {
            bestDist = dist;
            bestCard = card;
            bestEdge = np;
          }
        }
        if (bestCard && bestEdge) {
          const pull = clamp(1 - bestDist / KISS_DISTANCE, 0, 1);
          const reach = Math.pow(pull, 0.76) * 0.66;
          kissAnchor = intoCard(
            bestEdge,
            {
              x: (bestCard.left + bestCard.right) / 2,
              y: (bestCard.top + bestCard.bottom) / 2,
            },
            6,
          );
          kissPos = {
            x: bestEdge.x + (headNode.x - bestEdge.x) * reach,
            y: bestEdge.y + (headNode.y - bestEdge.y) * reach,
          };
          kissR = 6 + pull * 16;
          kissActive = true;
          // 液舌接近时给邻卡文字一点轻微拉扯波纹
          triggerWarp(
            bestCard.el,
            pull * 0.35,
            headNode.x - bestEdge.x,
            headNode.y - bestEdge.y,
          );
        }
      }

      // 4. 飞溅墨滴更新
      if (splash.length) {
        for (const drop of splash) {
          drop.age += dt;
          const left = 1 - drop.age / drop.life;
          if (left <= 0) {
            drop.r = 0;
            continue;
          }
          drop.vy += SPLASH_GRAVITY * dt;
          drop.vx *= 1 - 1.8 * dt;
          drop.vy *= 1 - 0.65 * dt;
          drop.x += drop.vx * dt;
          drop.y += drop.vy * dt;
          drop.r = drop.r0 * Math.pow(left, 0.55);
          if (!drop.insideCard && blockers.some((box) => insideBox(box, drop.x, drop.y))) {
            drop.r = 0;
            drop.age = drop.life;
          }
        }
        splash = splash.filter((drop) => drop.r > 0.3);
      }

      // 5. 弯月面弹性鼓包
      if (entry) {
        entryAge += dt;
        const decay = Math.exp(-entryAge * 4.0);
        entryR = Math.max(0, 32 * decay * Math.cos(entryAge * 18));
        if (entryAge > 0.98) entryR = 0;
      }
      if (sourceAt) {
        sourceAge += dt;
        const decay = Math.exp(-sourceAge * 4.6);
        sourceR = Math.max(0, 28 * decay * Math.cos(sourceAge * 20));
        if (sourceAge > 0.85) sourceR = 0;
      }

      // 6. 驱动各卡片 SVG 液态扭曲滤镜：仅在快速划动或跨卡冲击时轻盈涟漪，停稳后迅速还原 100% 锐利可读文字
      let anyWarp = false;
      warpStates.forEach((st, el) => {
        st.energy *= Math.exp(-dt * 7.2);
        st.phase += dt * (9.5 + st.energy * 12);
        const dom = getWarpDom(el);
        if (st.energy > 0.03) {
          anyWarp = true;
          const scale = st.energy * 11.5;
          // 沿流动方向拉长噪波频率，形成柔和液态波动
          const absY = Math.abs(st.dirY);
          const bx = 0.016 + absY * 0.055 + Math.sin(st.phase) * 0.004;
          const by = 0.088 - absY * 0.045 + Math.cos(st.phase * 1.3) * 0.009;
          if (dom.turb) {
            dom.turb.setAttribute('baseFrequency', `${bx.toFixed(4)} ${by.toFixed(4)}`);
          }
          if (dom.disp) {
            dom.disp.setAttribute('scale', scale.toFixed(1));
          }
          const skew = clamp(st.dirX * st.energy * 4.5, -6, 6);
          const shiftY = Math.sin(st.phase * 0.8) * st.energy * 1.4;
          const tf = `skewX(${skew.toFixed(2)}deg) translateY(${shiftY.toFixed(1)}px)`;
          if (dom.warpEl) {
            if (!st.active && dom.filterId) {
              dom.warpEl.style.filter = `url(#${dom.filterId})`;
            }
            dom.warpEl.style.transform = tf;
          }
          // 保持 3D 密集毛茸茸青苔画布 100% 锐利微距质感，不叠加粗糙 SVG 噪波位移滤镜
          if (dom.inkCanvas) {
            if (dom.inkCanvas.style.filter) dom.inkCanvas.style.filter = '';
            if (dom.inkCanvas.style.transform) dom.inkCanvas.style.transform = '';
          }
          if (!st.active && dom.filterId) {
            st.active = true;
          }
        } else {
          if (dom.disp) dom.disp.setAttribute('scale', '0');
          if (dom.warpEl) {
            dom.warpEl.style.filter = '';
            dom.warpEl.style.transform = '';
          }
          if (dom.inkCanvas) {
            dom.inkCanvas.style.filter = '';
            dom.inkCanvas.style.transform = '';
          }
          warpStates.delete(el);
        }
      });

      pointerSpeed *= Math.exp(-dt * 5);
      flowSpeed += (clamp(pointerSpeed / 1200, 0, 1) - flowSpeed) * (1 - Math.exp(-dt * 10));
      if (!sink && nodes.length) {
        liquidAudio.flow(clamp(pointerSpeed / 1500, 0.14, 1));
      } else if (sink) {
        liquidAudio.flow(0);
      }

      render();

      const bridgeDone =
        nodes.length === 0 || nodes.every((node) => node.absorbed >= 1);
      if (sink && bridgeDone) {
        nodes = [];
        sink = null;
        mouth = null;
        source = null;
      }

      const idle =
        bridgeDone &&
        brushes.length === 0 &&
        hoverPuddleR < 0.6 &&
        !hoveredCard &&
        (!entry || entryR < 0.5) &&
        (!sourceAt || sourceR < 0.5) &&
        !kissActive &&
        splash.length === 0 &&
        !anyWarp &&
        !anyMossWind;

      if (idle) {
        stop();
      } else {
        raf = requestAnimationFrame(frame);
      }
    };

    function frame(now: number) {
      raf = 0;
      try {
        advance(now);
      } catch {
        stop();
      }
    }

    const wake = () => {
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };

    const beginDrag = (from: Point, card: CardBox, toward: Point) => {
      readCards();
      source = card;
      sink = null;
      const edge = edgeMouth(card, from, toward);
      const at = intoCard(edge, from, 10);
      emit(at);
      sourceAt = edge;
      sourceAge = 0;
      sourceR = 0;
      spawnSplash(edge, toward.x - edge.x, toward.y - edge.y, 10 + Math.floor(rand() * 3), {
        speedMin: 130,
        speedRange: 250,
        spread: 1.55,
        rMin: 2.0,
        rRange: 4.8,
      });
      triggerWarp(card.el, 0.72, toward.x - edge.x, toward.y - edge.y);
      liquidAudio.pull(1);
      wake();
    };

    const land = (card: CardBox, from: Point, toward: Point) => {
      if (!nodes.length) return;
      const edge = edgeMouth(card, from, toward);
      const at = intoCard(edge, from, 10);
      mouth = at;
      sink = card;
      entry = edge;
      entryAge = 0;
      entryR = 0;
      for (let i = 0; i < nodes.length; i += 1) {
        nodes[i].delay = (LINKS - 1 - i) * 0.032;
        nodes[i].offset = { x: nodes[i].x - at.x, y: nodes[i].y - at.y };
      }
      if (source && card.el !== source.el && liquids.some((c) => c.el === card.el)) {
        receive(card, at);
        const cx = (card.left + card.right) / 2;
        const cy = (card.top + card.bottom) / 2;
        spawnSplash(edge, edge.x - cx, edge.y - cy, 12 + Math.floor(rand() * 4), {
          speedMin: 105,
          speedRange: 220,
          spread: 2.2,
          rMin: 2.0,
          rRange: 5.2,
        });
        liquidAudio.splash(1);
      }
      wake();
    };

    const handleMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX;
      const y = event.clientY;
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
        hoveredCard = null;
        if (nodes.length || brushes.length || hoverPuddleR > 0.6 || warpStates.size > 0) {
          wake();
        }
        return;
      }
      const now = performance.now();
      if (now - cardsAt > 450) readCards();
      const local: Point = { x: x - rect.left, y: y - rect.top };

      let vx = 0;
      let vy = 0;
      if (lastMoveAt && now > lastMoveAt) {
        const gap = Math.max(0.008, (now - lastMoveAt) / 1000);
        const dx = local.x - pointer.x;
        const dy = local.y - pointer.y;
        vx = dx / gap;
        vy = dy / gap;
        const spd = Math.hypot(vx, vy);
        if (spd > 20) {
          flowX = flowX * 0.65 + (vx / spd) * 0.35;
          flowY = flowY * 0.65 + (vy / spd) * 0.35;
          const fl = Math.hypot(flowX, flowY) || 1;
          flowX /= fl;
          flowY /= fl;
        }
        pointerSpeed += (spd - pointerSpeed) * 0.45;
      }
      lastMoveAt = now;
      pointer = local;

      const overCard = blockers.find((card) => insideBox(card, local.x, local.y));
      if (overCard) {
        const isLiquid = liquids.some((c) => c.el === overCard.el);

        if (nodes.length && !sink) {
          land(overCard, local, local);
        }

        if (isLiquid) {
          const isNewEnter = !hoveredCard || hoveredCard.el !== overCard.el;
          const speedBoost = clamp(pointerSpeed / 1100, 0, 1);

          // 鼠标滑过卡片时实时向 3D 青苔绒毯注入「指向鼠标移动方向」的风力（附带延迟逐渐消散）
          const cardW = overCard.right - overCard.left;
          const cardH = overCard.bottom - overCard.top;
          const cardLocalX = local.x - overCard.left;
          const cardLocalY = local.y - overCard.top;
          if (Math.hypot(vx, vy) > 12) {
            mossManager.blow(
              overCard.el,
              cardW,
              cardH,
              cardLocalX,
              cardLocalY,
              vx,
              vy,
            );
          }

          if (isNewEnter) {
            strokeSeq += 1;
            activeStrokeId = strokeSeq;
            lastBrushPos = null;
            lastBrushCard = null;
            hoverPuddlePos = { x: local.x, y: local.y };
            pushBrushBlob(local, overCard.el, 24, 1.18, vx * 0.04, vy * 0.04);
            triggerWarp(overCard.el, 0.32 + speedBoost * 0.4, vx, vy);
          } else {
            const distFromLast = lastBrushPos
              ? Math.hypot(local.x - lastBrushPos.x, local.y - lastBrushPos.y)
              : 999;
            if (distFromLast >= 13) {
              // 精致局部划痕宽度（19~32px）：只在鼠标划过的局部区域单独呈现立体青苔，留白清晰通透！
              const r0 = 19 + speedBoost * 13 + (rand() - 0.5) * 4;
              pushBrushBlob(
                local,
                overCard.el,
                r0,
                1.12 + speedBoost * 0.36,
                vx * 0.048,
                vy * 0.048,
              );
              triggerWarp(overCard.el, 0.2 + speedBoost * 0.62, vx, vy);

              // 卡内快划甩出纯色飞溅墨滴
              if (pointerSpeed > 520 && now - swipeSplashCooldown > 48) {
                swipeSplashCooldown = now;
                spawnSplash(local, vx, vy, 2 + Math.floor(speedBoost * 3), {
                  speedMin: 120,
                  speedRange: 200,
                  spread: 1.4,
                  rMin: 1.8,
                  rRange: 3.8,
                  insideCard: true,
                });
              }
            }
          }
          hoveredCard = overCard;
          lastInside = { point: local, card: overCard };
          wake();
        } else {
          hoveredCard = null;
        }
        return;
      }

      hoveredCard = null;
      lastBrushPos = null;
      lastBrushCard = null;

      if (sink) return;
      if (!lastInside) return;
      if (!nodes.length) {
        if (Math.hypot(local.x - lastInside.point.x, local.y - lastInside.point.y) > 135) {
          return;
        }
        beginDrag(lastInside.point, lastInside.card, local);
      }
    };

    const handleOut = (event: PointerEvent) => {
      if (!event.relatedTarget) {
        hoveredCard = null;
        if (nodes.length || brushes.length || hoverPuddleR > 0.6 || warpStates.size > 0) {
          wake();
        }
      }
    };

    const handleScroll = () => {
      readCards();
      if (nodes.length || brushes.length) stop();
    };

    const handleTheme = () => {
      ink = getInkRgb();
      painted = null;
      if (nodes.length || brushes.length || hoverPuddleR > 0.6) wake();
    };

    const observer = new ResizeObserver(() => {
      measure();
      if (!nodes.length && !brushes.length) clearAll();
    });
    observer.observe(canvas);
    const themeObserver = new MutationObserver(handleTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    const unlockAudio = () => liquidAudio.unlock();
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('pointermove', unlockAudio, { passive: true });
    window.addEventListener('pointermove', handleMove, { passive: true });
    window.addEventListener('pointerout', handleOut);
    window.addEventListener('pointercancel', handleOut);
    const scrollHost = canvas.parentElement?.firstElementChild ?? canvas.parentElement;
    scrollHost?.addEventListener('scroll', handleScroll, { passive: true });

    measure();
    readCards();

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      themeObserver.disconnect();
      liquidAudio.suspend();
      clearAllCardCanvases();
      resetAllWarps();
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('pointermove', unlockAudio);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerout', handleOut);
      window.removeEventListener('pointercancel', handleOut);
      scrollHost?.removeEventListener('scroll', handleScroll);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      const loseExt = gl.getExtension('WEBGL_lose_context');
      queueMicrotask(() => {
        if (!canvas.isConnected && !gl.isContextLost()) {
          loseExt?.loseContext();
        }
      });
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={`liquid-trail ${className}`.trim()}
      aria-hidden
    />
  );
}
