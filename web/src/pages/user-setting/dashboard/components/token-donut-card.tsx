import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsDarkTheme } from '@/components/theme-provider';
import { IDataset } from '@/interfaces/database/dataset';

import { formatCompactNumber, getTokenSlices } from '../utils';
import { RollingNumber } from './rolling-number';

type DonutCat = {
  id: string;
  name: string;
  amount: number;
  hue: string;
  hatchStep: number;
  isHatched: boolean;
};

const MAX_SLICES = 5;

/** 纯正项目主题色 --accent-primary (#00BEB4 极光青) 的深浅同色阶 */
const LIGHT_THEME_HUES = [
  '#007d77', // 深青
  '#00a39b', // 中深青
  '#00beb4', // 主题正青 (--accent-primary)
  '#56d8d0', // 亮浅青
  '#8ee8e2', // 浅冰青（几何排线块）
];

const DARK_THEME_HUES = [
  '#00beb4', // 主题正青
  '#26d6cd', // 亮青
  '#64e6df', // 浅冰青
  '#008c85', // 深青
  '#9cf0eb', // 淡雾青（几何排线块）
];

const HATCH_STEPS = [5.2, 5.6, 5.4, 6.0, 6.4];
const MONO = [100, 76, 56, 38, 24];

const DEMO_DONUT_CATS = (hues: string[], isZh: boolean): DonutCat[] => [
  {
    id: 'demo-1',
    name: isZh ? '产品手册库' : 'Product Docs',
    amount: 144000,
    hue: hues[0],
    hatchStep: HATCH_STEPS[0],
    isHatched: false,
  },
  {
    id: 'demo-2',
    name: isZh ? '研发架构库' : 'Engineering',
    amount: 93000,
    hue: hues[1],
    hatchStep: HATCH_STEPS[1],
    isHatched: false,
  },
  {
    id: 'demo-3',
    name: isZh ? '法务合规库' : 'Compliance',
    amount: 61000,
    hue: hues[2],
    hatchStep: HATCH_STEPS[2],
    isHatched: false,
  },
  {
    id: 'demo-4',
    name: isZh ? '客户案例库' : 'Case Studies',
    amount: 32000,
    hue: hues[3],
    hatchStep: HATCH_STEPS[3],
    isHatched: false,
  },
  {
    id: 'demo-5',
    name: isZh ? '其他知识库' : 'Others',
    amount: 29000,
    hue: hues[4],
    hatchStep: HATCH_STEPS[4],
    isHatched: true,
  },
];

const PLOT = 310;
const VIEWS = ['3D', 'Flat'] as const;
type View = (typeof VIEWS)[number];
const H = 196;
const CX = PLOT / 2;
const CY = H / 2;
const BIG = [88, 124] as const;
const TILT = [1, 0.58] as const;
const ROUND = [7, 9] as const;
const GAP = 5;
const SWELL = 7;
const LIFT_OUT = 15;
const LIFT_UP = 11;
const DROP = 42;

const mix = (p: readonly [number, number], t: number) =>
  p[0] + (p[1] - p[0]) * t;

const clampNum = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

const rad = (a: number) => ((a - 90) * Math.PI) / 180;
type Pt = [number, number];

function outline(
  a0: number,
  a1: number,
  ri: number,
  ro: number,
  cRaw: number,
): Pt[] {
  const spanDeg = Math.max(4, a1 - a0);
  const c = Math.min(cRaw, (ro - ri) * 0.32, (spanDeg * Math.PI * ri) / 540);
  const off = Math.min(GAP / 2 + c, (ri + c) * 0.85, (ro - c) * 0.85);
  const out: Pt[] = [];
  const bend = (
    x: number,
    y: number,
    rr: number,
    from: number,
    to: number,
    n: number,
  ) => {
    const steps = Math.max(2, n);
    for (let k = 0; k <= steps; k++) {
      const t = from + ((to - from) * k) / steps;
      out.push([x + rr * Math.cos(t), y + rr * Math.sin(t)]);
    }
  };
  const A = rad(a0);
  const B = rad(a0 + spanDeg);
  const Q = Math.PI / 2;
  const maxHalfAngle = (B - A) * 0.44;
  const go = Math.min(
    maxHalfAngle,
    Math.asin(clampNum(off / Math.max(1, ro - c), -0.96, 0.96)),
  );
  const gi = Math.min(
    maxHalfAngle,
    Math.asin(clampNum(off / Math.max(1, ri + c), -0.96, 0.96)),
  );
  const at = (t: number, rr: number): Pt => [
    rr * Math.cos(t),
    rr * Math.sin(t),
  ];
  const [x1, y1] = at(A + go, ro - c);
  const [x2, y2] = at(B - go, ro - c);
  const [x3, y3] = at(B - gi, ri + c);
  const [x4, y4] = at(A + gi, ri + c);

  bend(x1, y1, c, A - Q, A + go, 6);
  bend(0, 0, ro, A + go, B - go, Math.max(4, Math.ceil(spanDeg / 3)));
  bend(x2, y2, c, B - go, B + Q, 6);
  bend(x3, y3, c, B + Q, B - gi + Math.PI, 6);
  bend(0, 0, ri, B - gi, A + gi, Math.max(4, Math.ceil(spanDeg / 3)));
  bend(x4, y4, c, A + gi - Math.PI, A - Q, 6);

  return out.filter((p, k) => {
    const q = out[(k + 1) % out.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4;
  });
}

function facing(pts: Pt[]): Pt[][] {
  const n = pts.length;
  const runs: Pt[][] = [];
  const near = pts.map((p, k) => pts[(k + 1) % n][0] < p[0] - 1e-6);
  const start = near.findIndex((v, k) => v && !near[(k + n - 1) % n]);
  for (let k = 0; k < n && start >= 0; k++) {
    const j = (start + k) % n;
    if (!near[j]) continue;
    if (!near[(j + n - 1) % n]) runs.push([pts[j]]);
    runs[runs.length - 1].push(pts[(j + 1) % n]);
  }
  return runs;
}

const line = (pts: Pt[]) =>
  pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join(' L ');

/**
 * 真实几何排线裁剪：在局部 2D 多边形上按给定方向角与间距生成平行排线段，
 * 再统一经由 3D 投影函数 `project` 映射至 3D 顶面，完全随模型旋转、倾倒与浮起。
 */
function buildTopHatchPath(
  pts: Pt[],
  angleRad: number,
  spacing: number,
  project: (p: Pt) => Pt,
): string {
  const n = pts.length;
  if (n < 3) return '';
  const ux = Math.cos(angleRad);
  const uy = Math.sin(angleRad);
  const nx = -uy;
  const ny = ux;

  // 预投影到 (u, v) 局部正交基
  const us = new Float64Array(n);
  const vs = new Float64Array(n);
  let vMin = Infinity;
  let vMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const [x, y] = pts[i];
    const u = x * ux + y * uy;
    const v = x * nx + y * ny;
    us[i] = u;
    vs[i] = v;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }

  const segs: string[] = [];
  const hits: number[] = [];

  for (let v = vMin + spacing * 0.5; v < vMax; v += spacing) {
    hits.length = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const v0 = vs[i];
      const v1 = vs[j];
      if ((v0 <= v && v1 > v) || (v1 <= v && v0 > v)) {
        const f = (v - v0) / (v1 - v0);
        hits.push(us[i] + f * (us[j] - us[i]));
      }
    }
    if (hits.length < 2) continue;
    hits.sort((a, b) => a - b);
    for (let k = 0; k + 1 < hits.length; k += 2) {
      const u0 = hits[k];
      const u1 = hits[k + 1];
      if (u1 - u0 < 1.2) continue;
      const p0 = project([u0 * ux + v * nx, u0 * uy + v * ny]);
      const p1 = project([u1 * ux + v * nx, u1 * uy + v * ny]);
      segs.push(
        `M ${p0[0].toFixed(1)} ${p0[1].toFixed(1)} L ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`,
      );
    }
  }

  return segs.join(' ');
}

/**
 * 3D 侧壁几何排线：沿面向观察者的侧壁轮廓按弧长等距采样，
 * 生成从顶沿垂落至底沿的立体竖向排线束 + 中腰等高结构线。
 */
function buildWallHatchPath(
  run: Pt[],
  tall: number,
  at: (z: number) => (p: Pt) => Pt,
  spacing: number,
): string {
  if (run.length < 2 || tall < 1.2) return '';
  const segs: string[] = [];
  const topFn = at(tall);
  const botFn = at(0);

  let carry = spacing * 0.5;
  for (let i = 0; i + 1 < run.length; i++) {
    const p0 = run[i];
    const p1 = run[i + 1];
    const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    if (segLen < 1e-4) continue;
    let dist = carry;
    while (dist <= segLen) {
      const f = dist / segLen;
      const sample: Pt = [
        p0[0] + (p1[0] - p0[0]) * f,
        p0[1] + (p1[1] - p0[1]) * f,
      ];
      const ptTop = topFn(sample);
      const ptBot = botFn(sample);
      segs.push(
        `M ${ptTop[0].toFixed(1)} ${ptTop[1].toFixed(1)} L ${ptBot[0].toFixed(1)} ${ptBot[1].toFixed(1)}`,
      );
      dist += spacing;
    }
    carry = dist - segLen;
  }

  // 增加一条侧壁中腰等高弧线，强化 3D 立体网格感
  if (tall > 8) {
    const midPts = run.map(at(tall * 0.5));
    segs.push(`M ${line(midPts)}`);
  }

  return segs.join(' ');
}

type Spring = { x: number; v: number; to: number };
const settle = (s: Spring) =>
  Math.abs(s.x - s.to) < 0.001 && Math.abs(s.v) < 0.001;

function Figure({ v, up }: { v: string; up: boolean }) {
  return (
    <span className="bdg-roll" aria-hidden="true">
      {v.split('').map((c, i) => (
        <span key={`${v.length - i}`} className="bdg-wheel">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={c}
              className="bdg-digit"
              initial={{
                y: up ? '0.3em' : '-0.3em',
                opacity: 0,
                filter: 'blur(3px)',
              }}
              animate={{ y: '0em', opacity: 1, filter: 'blur(0px)' }}
              exit={{
                opacity: 0,
                filter: 'blur(3px)',
                transition: { duration: 0.14 },
              }}
              transition={{
                duration: 0.45,
                ease: [0.34, 1.45, 0.64, 1],
                delay: i * 0.03,
              }}
            >
              {c}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
}

type TokenDonutCardProps = {
  knowledgeBases: IDataset[];
  tone?: 'Colour' | 'Mono';
  depth?: number;
  hole?: number;
};

export function TokenDonutCard({
  knowledgeBases,
  tone = 'Colour',
  depth = 24,
  hole = 66,
}: TokenDonutCardProps) {
  const { t, i18n } = useTranslation();
  const isDark = useIsDarkTheme();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');
  const root = useRef<HTMLDivElement | null>(null);
  const uid = useId();

  const hues = isDark ? DARK_THEME_HUES : LIGHT_THEME_HUES;

  const { cats, isDemo } = useMemo<{ cats: DonutCat[]; isDemo: boolean }>(() => {
    const tokenSlices = getTokenSlices(knowledgeBases, 4);
    if (tokenSlices.length > 0) {
      return {
        isDemo: false,
        cats: tokenSlices.map((s, idx) => ({
          id: s.id,
          name:
            s.id === 'rest'
              ? t('setting.dashboard.tokenMeter.rest')
              : s.name,
          amount: s.tokens,
          hue: hues[idx % hues.length],
          hatchStep: HATCH_STEPS[idx % HATCH_STEPS.length],
          // 仅最后一块（通常为“其他知识库”）采用全 3D 几何排线建模，其余保持实色立体块
          isHatched: idx === tokenSlices.length - 1,
        })),
      };
    }

    const docSlices = knowledgeBases
      .map((kb) => ({
        id: kb.id,
        name: kb.name,
        amount: Math.max(1, kb.document_count || 0),
      }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, MAX_SLICES);

    if (docSlices.length > 0) {
      return {
        isDemo: false,
        cats: docSlices.map((s, idx) => ({
          ...s,
          hue: hues[idx % hues.length],
          hatchStep: HATCH_STEPS[idx % HATCH_STEPS.length],
          isHatched: idx === docSlices.length - 1,
        })),
      };
    }

    return {
      isDemo: true,
      cats: DEMO_DONUT_CATS(hues, isZh),
    };
  }, [knowledgeBases, hues, isZh, t]);

  const total = useMemo(
    () => cats.reduce((s, c) => s + c.amount, 0),
    [cats],
  );

  const spans = useMemo(() => {
    if (cats.length === 0 || total <= 0) return [];
    const rawAngles = cats.map((c) => (c.amount / total) * 360);
    const minDeg = cats.length > 1 ? 14 : 359;
    const adjusted = rawAngles.map((deg) => Math.max(minDeg, deg));
    const sumAdj = adjusted.reduce((a, b) => a + b, 0);
    const scale = 360 / sumAdj;

    let a = 0;
    return adjusted.map((deg) => {
      const s = a;
      a += deg * scale;
      return [s, a] as const;
    });
  }, [cats, total]);

  const [sel, setSel] = useState<number | null>(null);
  const [hot, setHot] = useState<number | null>(null);
  const [, setFrame] = useState(0);
  const [view, setView] = useState<View>('3D');
  const solid = view === '3D';

  const top = useRef<number | null>(null);
  const lift = useRef<Spring[]>(
    Array.from({ length: MAX_SLICES }, () => ({ x: 0, v: 0, to: 0 })),
  );
  const hov = useRef<Spring[]>(
    Array.from({ length: MAX_SLICES }, () => ({ x: 0, v: 0, to: 0 })),
  );
  const drop = useRef<Spring[]>(
    Array.from({ length: MAX_SLICES }, () => ({ x: 1, v: 0, to: 1 })),
  );
  const tip = useRef<Spring>({
    x: solid ? 1 : 0,
    v: 0,
    to: solid ? 1 : 0,
  });
  const rise = useRef<Spring[]>(
    Array.from({ length: MAX_SLICES }, () => ({
      x: solid ? 1 : 0,
      v: 0,
      to: solid ? 1 : 0,
    })),
  );
  const raf = useRef(0);
  const seen = useRef(false);
  const prevSel = useRef<number | null>(null);

  const kick = () => {
    if (raf.current) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(1 / 30, (now - last) / 1000);
      last = now;
      let moving = false;
      const run = (s: Spring, k: number, c: number) => {
        for (let n = 0; n < 2; n++) {
          const a = -k * (s.x - s.to) - c * s.v;
          s.v += a * (dt / 2);
          s.x += s.v * (dt / 2);
        }
        if (settle(s)) {
          s.x = s.to;
          s.v = 0;
        } else {
          moving = true;
        }
      };
      lift.current.forEach((s) => run(s, 320, 22));
      hov.current.forEach((s) => run(s, 500, 40));
      drop.current.forEach((s) => run(s, 260, 20));
      run(tip.current, 40, 12.6);
      rise.current.forEach((s) => run(s, 190, 17));
      setFrame((f) => f + 1);
      raf.current = moving ? requestAnimationFrame(step) : 0;
    };
    raf.current = requestAnimationFrame(step);
  };

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  useEffect(() => {
    setSel(null);
    top.current = null;
    lift.current.forEach((s) => {
      s.to = 0;
    });
    if (cats.length === 0) return;

    const el = root.current;
    if (!el) return;
    const timers: number[] = [];

    const triggerDrop = () => {
      seen.current = true;
      cats.forEach((_, i) => {
        timers.push(
          window.setTimeout(() => {
            drop.current[i].to = 0;
            kick();
          }, 90 + i * 85),
        );
      });
    };

    if (seen.current) {
      triggerDrop();
      return () => timers.forEach(clearTimeout);
    }

    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting) || seen.current) return;
      triggerDrop();
    });
    io.observe(el);
    return () => {
      io.disconnect();
      timers.forEach(clearTimeout);
    };
  }, [cats.length]);

  const was = useRef(solid);
  useEffect(() => {
    if (was.current === solid) return;
    was.current = solid;
    const to = solid ? 1 : 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      [tip.current, ...rise.current].forEach((s) => {
        s.x = s.to = to;
        s.v = 0;
      });
      kick();
      return;
    }
    const timers = Array.from({ length: Math.max(1, cats.length) }, (_, i) =>
      window.setTimeout(
        () => {
          rise.current[i].to = to;
          kick();
        },
        solid ? 340 + i * 80 : i * 30,
      ),
    );
    timers.push(
      window.setTimeout(
        () => {
          tip.current.to = to;
          kick();
        },
        solid ? 0 : 120,
      ),
    );
    return () => timers.forEach(clearTimeout);
  }, [solid, cats.length]);

  const pick = (i: number | null) => {
    const next = i === sel ? null : i;
    lift.current.forEach((s, k) => {
      s.to = k === next ? 1 : 0;
    });
    if (next !== null) {
      top.current = next;
    }
    prevSel.current = sel;
    setSel(next);
    kick();
  };

  const point = (i: number | null) => {
    if (i === hot) return;
    hov.current.forEach((s, k) => {
      s.to = k === i ? 1 : 0;
    });
    setHot(i);
    kick();
  };

  const tVal = tip.current.x;
  const tilt = mix(TILT, tVal);
  const big = mix(BIG, tVal);
  const table = CY + (depth / 2) * tVal;

  const slice = (i: number) => {
    const [s0, s1] = spans[i];
    const turn = 360 * tVal;
    const m = rad((s0 + s1) / 2 + turn);
    const L = lift.current[i].x;
    const upVal = hov.current[i].x * (1 - clampNum(L, 0, 1));
    const d = drop.current[i].x;
    const ro = big + (L * SWELL + upVal * 2 - d * 14) * (1 - tVal);
    const ri = Math.max(18, (big * hole) / 100 - d * 14 * (1 - tVal));
    const pts = outline(s0 + turn, s1 + turn, ri, ro, mix(ROUND, tVal));
    const tall = Math.max(0, depth * rise.current[i].x);
    const ox = CX + Math.cos(m) * L * LIFT_OUT * tVal;
    const oy =
      table +
      Math.sin(m) * L * LIFT_OUT * tVal * tilt -
      (L * LIFT_UP * (1 - Math.max(0, Math.sin(m))) + upVal * 3 + d * DROP) *
        tVal;
    const at =
      (z: number) =>
      ([x, y]: Pt): Pt => [ox + x, oy + y * tilt - z];

    const isHatched = cats[i].isHatched;
    // 仅排线切片实时生成 3D 顶面与侧壁几何排线，其余保持实色 3D 块
    const hatchAngle = -Math.PI / 4 + (turn * Math.PI) / 180;
    const hatchStep = cats[i].hatchStep;
    const topHatch = isHatched
      ? buildTopHatchPath(pts, hatchAngle, hatchStep, at(tall))
      : '';

    return {
      isHatched,
      top: `M ${line(pts.map(at(tall)))} Z`,
      topHatch,
      walls:
        tall < 0.3
          ? []
          : facing(pts).map((run) => ({
              d: `M ${line(run.map(at(tall + 0.5)))} L ${line([...run].reverse().map(at(0)))} Z`,
              hatch: isHatched
                ? buildWallHatchPath(run, tall, at, hatchStep * 0.92)
                : '',
              y: run.reduce((sum, p) => sum + p[1], 0) / run.length,
            })),
    };
  };

  const colour = (i: number) =>
    tone === 'Mono'
      ? `color-mix(in srgb, var(--on) ${MONO[i % MONO.length]}%, var(--sl))`
      : cats[i].hue;

  const all = cats.map((_, i) => slice(i));
  const last =
    top.current !== null &&
    top.current < cats.length &&
    lift.current[top.current].x > 0.08
      ? top.current
      : null;
  const rest = cats.map((_, i) => i).filter((i) => i !== last);
  const walls = rest
    .flatMap((i) => all[i].walls.map((w, k) => ({ ...w, i, k })))
    .sort((a, b) => a.y - b.y);

  const sliceGroupProps = (i: number) => ({
    className: 'bdg-slice-group',
    style: {
      ['--c' as string]: colour(i),
      opacity: clampNum(1 - drop.current[i].x, 0, 1) ** 2,
    },
    'data-dim': (sel !== null && sel !== i) || undefined,
    onPointerEnter: () => point(i),
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      pick(i);
    },
  });

  const shown = sel !== null && cats[sel] ? cats[sel].amount : total;
  const shownLabel =
    sel !== null && cats[sel]
      ? cats[sel].name
      : isZh
        ? '总计 Token'
        : 'Total Tokens';
  const up = sel === null ? prevSel.current !== null : true;
  const pct = (n: number) =>
    total > 0 ? Math.round((n / total) * 100) : 0;

  return (
    <article className="dash-glass-card col-span-12 flex flex-col lg:col-span-4">
      <div
        className="bdg"
        ref={root}
        data-tone={tone === 'Mono' ? 'mono' : 'colour'}
      >
        <div className="bdg-head">
          <div className="bdg-title-wrap">
            <h3 className="bdg-title">
              {t('setting.dashboard.tokenMeter.title')}
            </h3>
            <span className="bdg-sub">
              {isDemo
                ? isZh
                  ? '演示预览 · 连接后端后自动同步'
                  : 'Preview · Syncs when connected'
                : isZh
                  ? '知识库算力占比分布'
                  : 'Distribution by knowledge base'}
            </span>
          </div>

          <div className="bdg-seg" role="radiogroup" aria-label="View">
            {VIEWS.map((x) => (
              <button
                key={x}
                type="button"
                role="radio"
                aria-checked={view === x}
                className="bdg-seg-opt"
                onClick={() => setView(x)}
              >
                {view === x && (
                  <motion.span
                    layoutId={`${uid}-thumb`}
                    className="bdg-seg-thumb"
                    transition={{ type: 'spring', stiffness: 380, damping: 39 }}
                  />
                )}
                <span className="bdg-seg-text">{x}</span>
              </button>
            ))}
          </div>
        </div>

        <div
          className="bdg-plot"
          style={{ height: H }}
          onPointerLeave={() => point(null)}
          onClick={() => sel !== null && pick(null)}
        >
          <svg
            width={PLOT}
            height={H}
            viewBox={`0 0 ${PLOT} ${H}`}
            aria-hidden="true"
          >
            {/* 远到近的 3D 侧壁：实色切片用立体实体，排线切片用全几何竖向排线 */}
            {walls.map(({ i, k, d, hatch }) => (
              <g key={`w${i}${k}`} {...sliceGroupProps(i)}>
                <path
                  className={all[i].isHatched ? 'bdg-wall-shell' : 'bdg-wall'}
                  d={d}
                />
                {hatch && <path className="bdg-wall-hatch" d={hatch} />}
              </g>
            ))}

            {/* 顶面：实色切片用实体，排线切片用 3D 投影几何排线 */}
            {rest.map((i) => (
              <g key={`t${i}`} {...sliceGroupProps(i)}>
                <path
                  className={all[i].isHatched ? 'bdg-top-shell' : 'bdg-top'}
                  d={all[i].top}
                />
                {all[i].topHatch && (
                  <path className="bdg-top-hatch" d={all[i].topHatch} />
                )}
              </g>
            ))}

            {/* 当前抬升的切片永远在最上层绘制 */}
            {last !== null && (
              <g {...sliceGroupProps(last)}>
                {all[last].walls.map((w, k) => (
                  <g key={k}>
                    <path
                      className={
                        all[last].isHatched ? 'bdg-wall-shell' : 'bdg-wall'
                      }
                      d={w.d}
                    />
                    {w.hatch && <path className="bdg-wall-hatch" d={w.hatch} />}
                  </g>
                ))}
                <path
                  className={all[last].isHatched ? 'bdg-top-shell' : 'bdg-top'}
                  d={all[last].top}
                />
                {all[last].topHatch && (
                  <path className="bdg-top-hatch" d={all[last].topHatch} />
                )}
              </g>
            )}
          </svg>

          <div className="bdg-mid" style={{ top: CY }}>
            <span
              className="bdg-fig"
              role="img"
              aria-label={`${shownLabel} ${formatCompactNumber(shown)}`}
            >
              {sel === null && prevSel.current === null ? (
                <RollingNumber value={formatCompactNumber(shown)} delay={0.14} />
              ) : (
                <Figure v={formatCompactNumber(shown)} up={up} />
              )}
            </span>
            <span className="bdg-mid-label" title={shownLabel}>
              {shownLabel}
            </span>
          </div>
        </div>

        <div className="bdg-keys" role="radiogroup" aria-label="Category">
          {cats.map((c, i) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={sel === i}
              className="bdg-key"
              data-dim={(sel !== null && sel !== i) || undefined}
              style={{ ['--c' as string]: colour(i) }}
              onClick={() => pick(i)}
              onPointerEnter={() => point(i)}
              onPointerLeave={() => point(null)}
            >
              <span className="bdg-dot" />
              <span className="bdg-key-name">{c.name}</span>
              <span className="bdg-key-pct">
                <RollingNumber value={`${pct(c.amount)}%`} delay={0.2 + i * 0.05} />
              </span>
            </button>
          ))}
        </div>
      </div>
    </article>
  );
}

export default TokenDonutCard;
