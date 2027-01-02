import { Dayjs } from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsDarkTheme } from '@/components/theme-provider';
import { IDataset } from '@/interfaces/database/dataset';

import { useDashboardChartColors } from '../use-dashboard-chart-colors';
import { buildActivityHeatmap } from '../utils';
import {
  barHeight,
  easeInOutCubic,
  lerp,
  riseAt,
  SkylineCamera,
  skylineCamera,
  smoothstep,
} from './activity-skyline-math';
import './activity-heatmap.css';

type ActivityHeatmapProps = {
  knowledgeBases: IDataset[];
};

type GridCell = {
  date: Dayjs;
  count: number;
  level: number;
  week: number;
  day: number;
};

type MonthTag = {
  week: number;
  label: string;
};

const DARK_LEVELS: [number, number, number][] = [
  [44, 46, 58],
  [13, 66, 64],
  [15, 118, 112],
  [0, 190, 180],
  [126, 243, 234],
];

const LIGHT_LEVELS: [number, number, number][] = [
  [230, 234, 240],
  [172, 240, 234],
  [84, 218, 208],
  [0, 190, 180],
  [0, 144, 136],
];

const MORPH_DURATION_MS = 1200;

export function ActivityHeatmap({ knowledgeBases }: ActivityHeatmapProps) {
  const { t, i18n } = useTranslation();
  const isDark = useIsDarkTheme();
  const chartColors = useDashboardChartColors();

  const [view, setView] = useState<'3d' | '2d'>('3d');
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);

  const columns = useMemo(
    () => buildActivityHeatmap(knowledgeBases),
    [knowledgeBases],
  );

  const grid = useMemo(() => {
    const cells: GridCell[] = [];
    let maxCount = 0;
    columns.forEach((col, weekIdx) => {
      col.cells.forEach((cell, dayIdx) => {
        if (cell.isFuture) return;
        if (cell.count > maxCount) maxCount = cell.count;
        cells.push({
          date: cell.date,
          count: cell.count,
          level: cell.level,
          week: weekIdx,
          day: dayIdx,
        });
      });
    });

    const months: MonthTag[] = [];
    const minLabelGap = 3;
    let lastLabelledIndex = -minLabelGap;
    columns.forEach((col, index) => {
      const month = col.cells[0].date.month();
      const prevMonth =
        index > 0 ? columns[index - 1].cells[0].date.month() : -1;
      if (prevMonth === month) return;
      if (index - lastLabelledIndex < minLabelGap) return;
      lastLabelledIndex = index;
      months.push({
        week: index,
        label: t('setting.dashboard.axis.month', { month: month + 1 }),
      });
    });

    return {
      cells,
      weeks: columns.length,
      max: maxCount,
      months,
    };
  }, [columns, t]);

  const activeCell =
    activeIndex >= 0 && activeIndex < grid.cells.length
      ? grid.cells[activeIndex]
      : null;

  // Keep reactive refs so the Canvas2D RAF engine never tears down on theme or view switches
  const viewRef = useRef(view);
  viewRef.current = view;
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const gridRef = useRef(grid);
  gridRef.current = grid;
  const localeRef = useRef(i18n.language || 'zh-CN');
  localeRef.current = i18n.language || 'zh-CN';

  const engineRef = useRef<{
    load: () => void;
    retheme: () => void;
    kick: () => void;
    syncTipWidth: (w: number) => void;
  } | null>(null);

  useEffect(() => {
    engineRef.current?.load();
  }, [grid]);

  useEffect(() => {
    engineRef.current?.retheme();
    engineRef.current?.kick();
  }, [isDark, chartColors]);

  useEffect(() => {
    engineRef.current?.kick();
  }, [view]);

  useEffect(() => {
    const w = tipRef.current ? tipRef.current.offsetWidth : 0;
    engineRef.current?.syncTipWidth(w);
  }, [activeIndex, activeCell]);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    const tip = tipRef.current;
    if (!stage || !canvas || !tip) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = reduceMq.matches;

    let tMorph = 0;
    let target = viewRef.current === '3d' ? 1 : 0;
    let entered = false;
    let yaw = 0;
    let elev = 0;
    let yawGoal = 0;
    let elevGoal = 0;

    let W = 0;
    let H2 = 0;
    let H3 = 0;
    let Hmax = 0;
    let lastH = -1;
    let dpr = 1;
    let font = '10px sans-serif';

    const col = new Float32Array(15);
    const colGoal = new Float32Array(15);
    let colReady = false;

    let n = 0;
    let weeks = 0;
    let wk = new Float32Array(0);
    let dy = new Float32Array(0);
    let lv = new Uint8Array(0);
    let hgt = new Float32Array(0);
    let hgtGoal = new Float32Array(0);
    let zs = new Float32Array(0);
    let hover = new Float32Array(0);
    let polys = new Float32Array(0);
    let faces = new Uint8Array(0);
    let cxs = new Float32Array(0);
    let cys = new Float32Array(0);
    let bxs = new Float32Array(0);
    let bys = new Float32Array(0);
    let snapS = 1;
    let order: number[] = [];
    let months: MonthTag[] = [];

    let hovered = -1;
    let pinned = -1;
    let activeIdx = -1;
    let tipW = 0;
    let raf = 0;
    let last = 0;

    const extent = (cam: SkylineCamera, e: number, full: boolean) => {
      const w = lerp(0.78, 0.9, e);
      const off = (1 - w) / 2;
      let minx = Infinity;
      let maxx = -Infinity;
      let miny = Infinity;
      let maxy = -Infinity;
      const add = (x: number, y: number, z: number) => {
        const px = x * cam.cs - y * cam.sn;
        const py = (x * cam.sn + y * cam.cs) * cam.se - z * cam.ce;
        if (px < minx) minx = px;
        if (px > maxx) maxx = px;
        if (py < miny) miny = py;
        if (py > maxy) maxy = py;
      };
      for (let i = 0; i < n; i += 1) {
        const x0 = wk[i] + off;
        const y0 = dy[i] + off;
        const z = full ? hgt[i] * e : zs[i];
        add(x0, y0, z);
        add(x0 + w, y0, z);
        add(x0, y0 + w, z);
        add(x0 + w, y0 + w, 0);
        add(x0, y0 + w, 0);
        add(x0 + w, y0, 0);
      }
      add(0, 7 + 2.4 * e, 0);
      add(weeks, 7 + 2.4 * e, 0);
      return { minx, maxx, miny, maxy };
    };

    const quadPath = (o: number, r: number) => {
      const p = polys;
      if (r < 0.3) {
        ctx.moveTo(p[o], p[o + 1]);
        ctx.lineTo(p[o + 2], p[o + 3]);
        ctx.lineTo(p[o + 4], p[o + 5]);
        ctx.lineTo(p[o + 6], p[o + 7]);
        ctx.closePath();
        return;
      }
      ctx.moveTo((p[o + 6] + p[o]) / 2, (p[o + 7] + p[o + 1]) / 2);
      for (let k = 0; k < 4; k += 1) {
        const b = (k + 1) % 4;
        ctx.arcTo(
          p[o + k * 2],
          p[o + k * 2 + 1],
          p[o + b * 2],
          p[o + b * 2 + 1],
          r,
        );
      }
      ctx.closePath();
    };

    const draw = () => {
      if (!W || !n) return;
      const dark = isDarkRef.current;
      const e = easeInOutCubic(tMorph);
      const cam = skylineCamera(e, yaw, elev);
      const Hc = lerp(H2, H3, e);
      if (Math.abs(Hc - lastH) > 0.2) {
        stage.style.height = Hc.toFixed(1) + 'px';
        lastH = Hc;
      }
      for (let i = 0; i < n; i += 1) {
        zs[i] = riseAt(tMorph, wk[i], weeks, dy[i]) * hgt[i];
      }
      const b = extent(cam, e, false);
      const padX = lerp(4, 14, e);
      const padTop = lerp(22, 14, e);
      const padBottom = lerp(8, 22, e);
      const left = padX;
      const top = padTop;
      const aw = W - left - padX;
      const ah = Math.max(24, Hc - top - padBottom);
      const bw = Math.max(1e-6, b.maxx - b.minx);
      const bh = Math.max(1e-6, b.maxy - b.miny);
      const s = Math.min(aw / bw, ah / bh);
      snapS = s;
      const ox = left + (aw - bw * s) / 2 - b.minx * s;
      const oy = top + (ah - bh * s) / 2 - b.miny * s;
      const { cs, sn, se, ce } = cam;
      const px = (x: number, y: number) => ox + (x * cs - y * sn) * s;
      const py = (x: number, y: number, z: number) =>
        oy + ((x * sn + y * cs) * se - z * ce) * s;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, Hmax);

      order.sort(
        (a, c) =>
          (wk[a] + 0.5) * sn +
          (dy[a] + 0.5) * cs -
          ((wk[c] + 0.5) * sn + (dy[c] + 0.5) * cs),
      );

      const w = lerp(0.78, 0.9, e);
      const off = (1 - w) / 2;
      const radius = lerp(0.17, 0.03, e) * s;
      const lift = 0.72 * e;
      const hlRgb = dark ? [244, 244, 245] : [15, 23, 42];
      const frontShade = dark ? 0.8 : 0.84;
      const sideShade = dark ? 0.62 : 0.7;

      for (let k = 0; k < n; k += 1) {
        const i = order[k];
        const x0 = wk[i] + off;
        const y0 = dy[i] + off;
        const x1 = x0 + w;
        const y1 = y0 + w;
        const z = zs[i] + hover[i] * lift;
        const o = i * 24;

        polys[o] = px(x0, y0);
        polys[o + 1] = py(x0, y0, z);
        polys[o + 2] = px(x1, y0);
        polys[o + 3] = py(x1, y0, z);
        polys[o + 4] = px(x1, y1);
        polys[o + 5] = py(x1, y1, z);
        polys[o + 6] = px(x0, y1);
        polys[o + 7] = py(x0, y1, z);

        const cxp = px(wk[i] + 0.5, dy[i] + 0.5);
        cxs[i] = cxp;
        cys[i] = py(wk[i] + 0.5, dy[i] + 0.5, z);
        bxs[i] = cxp;
        bys[i] = py(wk[i] + 0.5, dy[i] + 0.5, 0);

        polys[o + 8] = px(x0, y1);
        polys[o + 9] = py(x0, y1, 0);
        polys[o + 10] = px(x1, y1);
        polys[o + 11] = py(x1, y1, 0);
        polys[o + 12] = polys[o + 4];
        polys[o + 13] = polys[o + 5];
        polys[o + 14] = polys[o + 6];
        polys[o + 15] = polys[o + 7];

        polys[o + 16] = px(x1, y0);
        polys[o + 17] = py(x1, y0, 0);
        polys[o + 18] = polys[o + 10];
        polys[o + 19] = polys[o + 11];
        polys[o + 20] = polys[o + 4];
        polys[o + 21] = polys[o + 5];
        polys[o + 22] = polys[o + 2];
        polys[o + 23] = polys[o + 3];

        const tall = z * ce * s;
        let f = 0;
        if (tall > 0.35 && w * cs * s > 0.35) f |= 1;
        if (tall > 0.35 && w * sn * s > 0.35) f |= 2;
        faces[i] = f;

        const L = lv[i] * 3;
        let r = col[L];
        let g = col[L + 1];
        let bl = col[L + 2];

        const hv = hover[i];
        if (hv > 0.002) {
          const m = (dark ? 0.18 : 0.12) * hv;
          r += (hlRgb[0] - r) * m;
          g += (hlRgb[1] - g) * m;
          bl += (hlRgb[2] - bl) * m;
        }

        if (f & 1) {
          ctx.beginPath();
          quadPath(o + 8, 0);
          ctx.fillStyle = `rgb(${Math.round(r * frontShade)},${Math.round(g * frontShade)},${Math.round(bl * frontShade)})`;
          ctx.fill();
        }
        if (f & 2) {
          ctx.beginPath();
          quadPath(o + 16, 0);
          ctx.fillStyle = `rgb(${Math.round(r * sideShade)},${Math.round(g * sideShade)},${Math.round(bl * sideShade)})`;
          ctx.fill();
        }
        ctx.beginPath();
        quadPath(o, radius);
        ctx.fillStyle = `rgb(${Math.round(r)},${Math.round(g)},${Math.round(bl)})`;
        ctx.fill();

        if (hv > 0.02) {
          ctx.strokeStyle = dark
            ? `rgba(244,244,245,${(0.85 * hv).toFixed(3)})`
            : `rgba(0,168,158,${(0.92 * hv).toFixed(3)})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }

      // Month labels: top edge in 2D, front edge in 3D
      ctx.font = font;
      const a2 = 1 - smoothstep(0, 0.4, e);
      const a3 = smoothstep(0.62, 1, e);
      const mutedBase = dark ? 'rgba(244,244,245,' : 'rgba(71,85,105,';
      const mutedAlpha = dark ? 0.62 : 0.82;

      if (a2 > 0.004) {
        ctx.fillStyle = mutedBase + (mutedAlpha * a2).toFixed(3) + ')';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        let edge = -Infinity;
        for (const m of months) {
          const x = px(m.week + off, -0.3);
          const tw = ctx.measureText(m.label).width;
          if (x < edge || x + tw > W - 2) continue;
          const ly = Math.max(12, py(m.week + off, -0.3, 0) - 4);
          ctx.fillText(m.label, x, ly);
          edge = x + tw + 6;
        }
      }
      if (a3 > 0.004) {
        ctx.fillStyle = mutedBase + (mutedAlpha * a3).toFixed(3) + ')';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        let edge = -Infinity;
        for (const m of months) {
          const x = px(m.week + 0.5, 7.3);
          const tw = ctx.measureText(m.label).width;
          if (x < Math.max(2, edge) || x + tw > W - 2) continue;
          const ly = Math.min(Hc - 13, py(m.week + 0.5, 7.3, 0) + 4);
          ctx.fillText(m.label, x, ly);
          edge = x + tw + 10;
        }
      }

      // Floating tooltip follows active 3D pillar top
      if (activeIdx >= 0 && activeIdx < n) {
        const i = activeIdx;
        const z = zs[i] + hover[i] * lift;
        const tx = px(wk[i] + 0.5, dy[i] + 0.5);
        const ty = Math.min(
          py(wk[i] + off, dy[i] + off, z),
          py(wk[i] + off + w, dy[i] + off, z),
          py(wk[i] + off, dy[i] + off + w, z),
        );
        const half = tipW / 2;
        const cx = Math.min(W - half - 2, Math.max(half + 2, tx));
        tip.style.transform = `translate(${(cx - half).toFixed(1)}px,${(ty - 8).toFixed(1)}px) translateY(-100%)`;
        tip.style.setProperty('--arrow', `${(tx - cx + half).toFixed(1)}px`);
      }
    };

    const relayout = () => {
      const w = Math.round(stage.clientWidth);
      if (!w || !n) return;
      W = w;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const b2 = extent(skylineCamera(0), 0, true);
      H2 =
        24 +
        8 +
        ((b2.maxy - b2.miny) / Math.max(1e-6, b2.maxx - b2.minx)) * (W - 8);
      const b3 = extent(skylineCamera(1), 1, true);
      const natural =
        ((b3.maxy - b3.miny) / Math.max(1e-6, b3.maxx - b3.minx)) * (W - 24) +
        40;
      H3 = Math.max(Math.min(natural, W * 0.62, 336), Math.min(natural, 190));
      Hmax = Math.ceil(Math.max(H2, H3));
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(Hmax * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${Hmax}px`;
      lastH = -1;
      draw();
    };

    const retheme = () => {
      const levels = isDarkRef.current ? DARK_LEVELS : LIGHT_LEVELS;
      for (let k = 0; k < 5; k += 1) {
        const c = levels[k];
        colGoal[k * 3] = c[0];
        colGoal[k * 3 + 1] = c[1];
        colGoal[k * 3 + 2] = c[2];
      }
      if (!colReady || reduced) {
        col.set(colGoal);
        colReady = true;
      }
      font = '400 10px ' + (getComputedStyle(stage).fontFamily || 'sans-serif');
    };

    const tick = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      let moving = false;

      if (tMorph !== target) {
        const step = reduced ? 1 : (dt * 1000) / MORPH_DURATION_MS;
        tMorph =
          target > tMorph
            ? Math.min(target, tMorph + step)
            : Math.max(target, tMorph - step);
        moving = true;
      }

      const ko = reduced ? 1 : 1 - Math.exp(-dt * 12);
      yaw += (yawGoal - yaw) * ko;
      elev += (elevGoal - elev) * ko;
      if (Math.abs(yawGoal - yaw) > 1e-4 || Math.abs(elevGoal - elev) > 1e-4) {
        moving = true;
      } else {
        yaw = yawGoal;
        elev = elevGoal;
      }

      const kc = reduced ? 1 : 1 - Math.exp(-dt * 7);
      for (let k = 0; k < 15; k += 1) {
        const d = colGoal[k] - col[k];
        if (Math.abs(d) > 0.4) {
          col[k] += d * kc;
          moving = true;
        } else {
          col[k] = colGoal[k];
        }
      }

      const kh = reduced ? 1 : 1 - Math.exp(-dt * 16);
      const kg = reduced ? 1 : 1 - Math.exp(-dt * 7);
      for (let i = 0; i < n; i += 1) {
        const hg = i === activeIdx ? 1 : 0;
        const h = hover[i];
        const gh = hgtGoal[i] - hgt[i];
        if (Math.abs(gh) > 0.004) {
          hgt[i] += gh * kg;
          moving = true;
        } else {
          hgt[i] = hgtGoal[i];
        }
        if (h !== hg) {
          hover[i] = Math.abs(hg - h) < 0.003 ? hg : h + (hg - h) * kh;
          moving = true;
        }
      }

      draw();
      if (moving) raf = requestAnimationFrame(tick);
    };

    const kick = () => {
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };

    const load = () => {
      const m = gridRef.current;
      n = m.cells.length;
      weeks = m.weeks;
      const scale = Math.max(1, m.max);
      if (wk.length !== n) {
        wk = new Float32Array(n);
        dy = new Float32Array(n);
        lv = new Uint8Array(n);
        hgt = new Float32Array(n);
        hgtGoal = new Float32Array(n);
        zs = new Float32Array(n);
        hover = new Float32Array(n);
        polys = new Float32Array(n * 24);
        faces = new Uint8Array(n);
        cxs = new Float32Array(n);
        cys = new Float32Array(n);
        bxs = new Float32Array(n);
        bys = new Float32Array(n);
        order = Array.from({ length: n }, (_, i) => i);
      }
      for (let i = 0; i < n; i += 1) {
        const c = m.cells[i];
        wk[i] = c.week;
        dy[i] = c.day;
        lv[i] = c.level;
        hgtGoal[i] = barHeight(c.count, scale, 1);
      }
      if (reduced) hgt.set(hgtGoal);
      months = m.months;
      if (hovered >= n) hovered = -1;
      if (pinned >= n) pinned = -1;
      relayout();
      kick();
    };

    const refreshActive = () => {
      const next = hovered >= 0 ? hovered : pinned;
      if (next === activeIdx) return;
      activeIdx = next;
      setActiveIndex(next);
      kick();
    };

    const pointInQuad = (o: number, x: number, y: number) => {
      let sign = 0;
      const p = polys;
      for (let k = 0; k < 4; k += 1) {
        const ax = p[o + k * 2];
        const ay = p[o + k * 2 + 1];
        const bx = p[o + ((k + 1) % 4) * 2];
        const by = p[o + ((k + 1) % 4) * 2 + 1];
        const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
        if (Math.abs(cross) < 1e-9) continue;
        const s = cross > 0 ? 1 : -1;
        if (sign === 0) sign = s;
        else if (s !== sign) return false;
      }
      return sign !== 0;
    };

    const hit = (x: number, y: number) => {
      for (let k = n - 1; k >= 0; k -= 1) {
        const i = order[k];
        const o = i * 24;
        if (pointInQuad(o, x, y)) return i;
        if (faces[i] & 1 && pointInQuad(o + 8, x, y)) return i;
        if (faces[i] & 2 && pointInQuad(o + 16, x, y)) return i;
      }
      const r = snapS * (tMorph < 0.35 ? 1.45 : 1);
      let best = -1;
      let bestD = r * r;
      for (let i = 0; i < n; i += 1) {
        const ax = bxs[i];
        const ay = bys[i];
        const bx = cxs[i];
        const by = cys[i];
        const vx = bx - ax;
        const vy = by - ay;
        const len = vx * vx + vy * vy;
        let t2 = len > 1e-6 ? ((x - ax) * vx + (y - ay) * vy) / len : 0;
        t2 = t2 < 0 ? 0 : t2 > 1 ? 1 : t2;
        const dx = ax + vx * t2 - x;
        const dy2 = ay + vy * t2 - y;
        const d = dx * dx + dy2 * dy2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    };

    const localCoords = (ev: PointerEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [ev.clientX - r.left, ev.clientY - r.top];
    };

    let drag: {
      id: number;
      x: number;
      y: number;
      yaw: number;
      elev: number;
      moved: boolean;
      orbit: boolean;
      mouse: boolean;
    } | null = null;

    const onDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const can = target === 1;
      drag = {
        id: ev.pointerId,
        x: ev.clientX,
        y: ev.clientY,
        yaw: yawGoal,
        elev: elevGoal,
        moved: false,
        orbit: can,
        mouse: ev.pointerType === 'mouse',
      };
      if (can) {
        try {
          canvas.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (drag && drag.orbit && ev.pointerId === drag.id) {
        const dx = ev.clientX - drag.x;
        const dyy = ev.clientY - drag.y;
        if (drag.moved || Math.hypot(dx, dyy) > 4) {
          drag.moved = true;
          yawGoal = Math.min(1.43, Math.max(0.14, drag.yaw + dx * 0.006));
          if (drag.mouse) {
            elevGoal = Math.min(1.08, Math.max(0.31, drag.elev + dyy * 0.004));
          }
          canvas.style.cursor = 'grabbing';
          hovered = -1;
          refreshActive();
          kick();
          return;
        }
      }
      if (ev.pointerType !== 'mouse') return;
      const [x, y] = localCoords(ev);
      const i = hit(x, y);
      if (i !== hovered) {
        hovered = i;
        refreshActive();
      }
      canvas.style.cursor =
        i >= 0 ? 'pointer' : target === 1 ? 'grab' : 'default';
    };

    const onUp = (ev: PointerEvent) => {
      if (!drag || ev.pointerId !== drag.id) return;
      const wasMoved = drag.moved;
      drag = null;
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      canvas.style.cursor = target === 1 ? 'grab' : 'default';
      if (wasMoved) return;
      const [x, y] = localCoords(ev);
      const i = hit(x, y);
      pinned = i === pinned ? -1 : i;
      if (ev.pointerType !== 'mouse') hovered = -1;
      refreshActive();
    };

    const onCancel = () => {
      drag = null;
    };

    const onLeave = () => {
      if (drag) return;
      hovered = -1;
      refreshActive();
    };

    const onDbl = () => {
      yawGoal = 0;
      elevGoal = 0;
      kick();
    };

    const onKey = (ev: KeyboardEvent) => {
      const keys = [
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'Home',
        'End',
        'Escape',
      ];
      if (!keys.includes(ev.key) || !n) return;
      ev.preventDefault();
      if (ev.key === 'Escape') {
        pinned = -1;
        hovered = -1;
        refreshActive();
        return;
      }
      let i = pinned >= 0 ? pinned : activeIdx >= 0 ? activeIdx : n - 1;
      if (pinned >= 0 || activeIdx >= 0) {
        if (ev.key === 'ArrowLeft') i -= 7;
        if (ev.key === 'ArrowRight') i += 7;
        if (ev.key === 'ArrowUp') i -= 1;
        if (ev.key === 'ArrowDown') i += 1;
        if (ev.key === 'Home') i = 0;
        if (ev.key === 'End') i = n - 1;
      }
      i = Math.max(0, Math.min(n - 1, i));
      pinned = i;
      hovered = -1;
      refreshActive();
    };

    const onBlur = () => {
      pinned = -1;
      refreshActive();
    };

    const setTarget = () => {
      const goal = viewRef.current === '3d' ? 1 : 0;
      if (!entered) return;
      if (goal !== target) {
        target = goal;
        if (goal === 0) {
          yawGoal = 0;
          elevGoal = 0;
        }
        kick();
      }
    };

    retheme();
    load();
    relayout();

    const enter = () => {
      if (entered) return;
      entered = true;
      if (reduced) tMorph = target;
      setTarget();
      kick();
    };

    let io: IntersectionObserver | null = null;
    if ('IntersectionObserver' in window) {
      io = new IntersectionObserver(
        (entries) => {
          if (entries.some((en) => en.isIntersecting)) {
            enter();
            io?.disconnect();
          }
        },
        { threshold: 0.25 },
      );
      io.observe(stage);
    } else {
      enter();
    }

    const ro = new ResizeObserver(() => {
      if (Math.round(stage.clientWidth) !== W) relayout();
    });
    ro.observe(stage);

    const onReduce = () => {
      reduced = reduceMq.matches;
      kick();
    };
    reduceMq.addEventListener('change', onReduce);

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('dblclick', onDbl);
    canvas.addEventListener('keydown', onKey);
    canvas.addEventListener('blur', onBlur);

    engineRef.current = {
      load: () => {
        load();
        retheme();
        relayout();
      },
      retheme: () => {
        retheme();
      },
      kick: () => {
        setTarget();
        kick();
      },
      syncTipWidth: (w: number) => {
        tipW = w;
        draw();
      },
    };

    return () => {
      if (raf) cancelAnimationFrame(raf);
      io?.disconnect();
      ro.disconnect();
      reduceMq.removeEventListener('change', onReduce);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('dblclick', onDbl);
      canvas.removeEventListener('keydown', onKey);
      canvas.removeEventListener('blur', onBlur);
      engineRef.current = null;
    };
  }, []);

  return (
    <div className="rag-skyline">
      <div className="rag-skyline__bar">
        <span className="rag-skyline__hint">
          {view === '3d' ? '拖拽旋转视角 · 双击复位' : ''}
        </span>
        <div className="rag-skyline__toggle" role="group" aria-label="View mode">
          <button
            type="button"
            className="rag-skyline__toggle-btn"
            data-active={view === '2d' ? 'on' : 'off'}
            onClick={() => setView('2d')}
          >
            2D
          </button>
          <button
            type="button"
            className="rag-skyline__toggle-btn"
            data-active={view === '3d' ? 'on' : 'off'}
            onClick={() => setView('3d')}
          >
            3D
          </button>
        </div>
      </div>

      <div ref={stageRef} className="rag-skyline__stage">
        <canvas
          ref={canvasRef}
          className="rag-skyline__canvas"
          tabIndex={0}
          role="img"
          aria-label={t('setting.dashboard.contribution.activity')}
        />
        <div
          ref={tipRef}
          className={`rag-skyline__tip ${activeCell ? 'is-on' : ''}`}
          role="tooltip"
          aria-hidden={!activeCell}
        >
          {activeCell ? (
            <>
              <b>{activeCell.date.format('YYYY-MM-DD')}</b>
              <span className="rag-skyline__tip-meta">
                {t('setting.dashboard.tooltip.activity', {
                  date: activeCell.date.format('MM-DD'),
                  value: activeCell.count,
                })}
              </span>
            </>
          ) : (
            <span>&nbsp;</span>
          )}
          <i className="rag-skyline__tip-arrow" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
