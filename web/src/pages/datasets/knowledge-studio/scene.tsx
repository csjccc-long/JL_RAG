import { useEffect, useId, useRef, useState } from 'react';
import { BoxModel, BoxSurface, createCamera, Point, Tone } from './model';
import { FloorPetals } from './petals';

const VIEW_W = 1440;
const VIEW_H = 900;

const CAMERA = createCamera({
  focal: 1700,
  originX: 720,
  originY: 666,
  tilt: (31 * Math.PI) / 180,
  eye: 7.6,
  yaw: (-10 * Math.PI) / 180,
});

const project = CAMERA.project;
const floorY = (z: number) => project(0, 0, z).y;

const deg = (value: number) => (value * Math.PI) / 180;

interface GroupSpec {
  key: string;
  tone: Tone;
  kind?: 'cabinet' | 'unit';
  z: number;
  screenCenter: number;
  screenUnit: number;
  screenHeight: number;
  count: number;
  depth: number;
  yawDeg?: number;
  y0?: number;
}

const buildGroup = (spec: GroupSpec): BoxModel[] => {
  const yaw = deg(spec.yawDeg ?? 0);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  // Solve the world x that projects onto the requested screen column, so the
  // composition stays controllable while the camera keeps its heading.
  const sinCam = Math.sin(CAMERA.yaw);
  const cosCam = Math.cos(CAMERA.yaw);
  const sinTilt = Math.sin(CAMERA.tilt);
  const cosTilt = Math.cos(CAMERA.tilt);
  const offset = spec.screenCenter - CAMERA.originX;
  const centerX =
    (offset * (CAMERA.eye * sinTilt + spec.z * cosCam * cosTilt) +
      CAMERA.focal * spec.z * sinCam) /
    (CAMERA.focal * cosCam - offset * sinCam * cosTilt);

  const depth = CAMERA.eye * sinTilt + (centerX * sinCam + spec.z * cosCam) * cosTilt;
  const unitWidth = (spec.screenUnit * depth) / CAMERA.focal;
  const bodyHeight = (spec.screenHeight * depth) / CAMERA.focal;
  const step = unitWidth * 1.03;
  const start = -((spec.count - 1) / 2) * step;

  return Array.from({ length: spec.count }, (_, index) => {
    const shift = start + index * step;
    return {
      key: spec.key + '-' + index,
      kind: spec.kind ?? 'cabinet',
      tone: spec.tone,
      x: centerX + shift * cos,
      z: spec.z + shift * sin,
      w: unitWidth,
      h: bodyHeight,
      d: spec.depth,
      y0: spec.y0 ?? 0,
      yaw,
    };
  });
};

const WALL_Z = 24.4;

/* Balanced gallery-grade spatial composition:
   - Rear wing banks with generous architectural aisles
   - Staggered mid-ground yellow accent bank & right-hand companion bank
   - Gently curved foreground showcase units with the coral centerpiece stepped forward */
const GROUPS: GroupSpec[] = [
  { key: 'north-left', tone: 'white', z: 22.8, screenCenter: 268, screenUnit: 46, screenHeight: 86, count: 4, depth: 1.15 },
  { key: 'north-mid', tone: 'white', z: 22.8, screenCenter: 735, screenUnit: 47, screenHeight: 90, count: 5, depth: 1.15 },
  { key: 'north-right', tone: 'white', z: 22.8, screenCenter: 1175, screenUnit: 46, screenHeight: 84, count: 4, depth: 1.15 },
  { key: 'row-yellow', tone: 'white', z: 19.3, screenCenter: 356, screenUnit: 50, screenHeight: 106, count: 4, depth: 1.15 },
  { key: 'row-right-mid', tone: 'white', z: 19.1, screenCenter: 1110, screenUnit: 49, screenHeight: 94, count: 2, depth: 1.15 },
  { key: 'unit-front-a', tone: 'white', kind: 'unit', z: 16.2, screenCenter: 472, screenUnit: 92, screenHeight: 112, count: 1, depth: 1.2, yawDeg: 4 },
  { key: 'unit-lag', tone: 'white', kind: 'unit', z: 15.5, screenCenter: 705, screenUnit: 100, screenHeight: 118, count: 1, depth: 1.24, yawDeg: 0 },
  { key: 'unit-front-b', tone: 'white', kind: 'unit', z: 16.1, screenCenter: 938, screenUnit: 92, screenHeight: 112, count: 1, depth: 1.2, yawDeg: -3 },
  { key: 'unit-front-c', tone: 'white', kind: 'unit', z: 16.8, screenCenter: 1138, screenUnit: 86, screenHeight: 104, count: 1, depth: 1.16, yawDeg: -5 },
];

const BOXES: BoxModel[] = GROUPS.flatMap(buildGroup);

const SORTED_BOXES = [...BOXES].sort((left, right) => right.z - left.z);

const cross2D = (o: Point, a: Point, b: Point) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

const buildBoxHull = (box: BoxModel): Point[] => {
  const yaw = box.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const base = box.y0 ?? 0;
  const pts: Point[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const y of [base, base + box.h]) {
        const lx = (sx * box.w) / 2;
        const lz = (sz * box.d) / 2;
        pts.push(project(box.x + lx * cos - lz * sin, y, box.z + lx * sin + lz * cos));
      }
    }
  }
  const s = [...pts].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const half = (arr: Point[]) => {
    const st: Point[] = [];
    for (const p of arr) {
      while (st.length >= 2 && cross2D(st[st.length - 2], st[st.length - 1], p) <= 0) st.pop();
      st.push(p);
    }
    st.pop();
    return st;
  };
  return [...half(s), ...half([...s].reverse())];
};

const pointInHull = (pt: Point, hull: Point[]) => {
  for (let i = 0; i < hull.length; i++) {
    if (cross2D(hull[i], hull[(i + 1) % hull.length], pt) < -1.0) return false;
  }
  return true;
};

/* Front-to-back hit-testing list so pointer hover always picks the nearest visible model. */
const HIT_BOXES = [...SORTED_BOXES]
  .reverse()
  .map((box) => ({ key: box.key, hull: buildBoxHull(box) }));

const LAG_BOX = BOXES.find((box) => box.key === 'unit-lag-0') ?? BOXES[0];

const WALL_BASE = floorY(WALL_Z);

const TILE = 1.6;
const FLOOR_LINES_X = Array.from({ length: 21 }, (_, index) => (index - 10) * TILE);
const FLOOR_LINES_Z = Array.from({ length: 11 }, (_, index) => 8 + index * TILE);

/** Projected footprint of a box with optional directional cast-shadow offset. */
const footprint = (box: BoxModel, expand: number, shiftX = 0, shiftZ = 0) => {
  const yaw = box.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const base = box.y0 ?? 0;
  const at = (sx: number, sz: number) => {
    const lx = (sx * box.w * expand) / 2;
    const lz = (sz * box.d * expand) / 2;
    return project(
      box.x + shiftX + lx * cos - lz * sin,
      base,
      box.z + shiftZ + lx * sin + lz * cos,
    );
  };
  const quad = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
  return quad
    .map((point) => point.x.toFixed(1) + ',' + point.y.toFixed(1))
    .join(' ');
};

const estimateLabelWidth = (text: string) => {
  let width = 0;
  for (const char of text) {
    width += /[\u3000-\u9fff\uff00-\uffef]/.test(char) ? 13.4 : 7.2;
  }
  return Math.min(320, Math.max(108, width + 38));
};

export function KnowledgeHall({ label }: { label: string }) {
  const uid = useId().replace(/:/g, '');
  const hallRef = useRef<HTMLDivElement | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const host = hallRef.current;
      if (!host) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        target.closest('.ks-header, .ks-cards, .ks-kb, .ks-empty, button, input, a, [role="dialog"]')
      ) {
        setHoveredKey((prev) => (prev === null ? prev : null));
        return;
      }
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const scale = Math.max(rect.width / VIEW_W, rect.height / VIEW_H);
      const offX = (rect.width - VIEW_W * scale) * 0.5;
      const offY = (rect.height - VIEW_H * scale) * 0.5;
      const svgPt: Point = {
        x: (e.clientX - rect.left - offX) / scale,
        y: (e.clientY - rect.top - offY) / scale,
      };
      let hit: string | null = null;
      for (let i = 0; i < HIT_BOXES.length; i++) {
        if (pointInHull(svgPt, HIT_BOXES[i].hull)) {
          hit = HIT_BOXES[i].key;
          break;
        }
      }
      setHoveredKey((prev) => (prev === hit ? prev : hit));
    };
    const onPointerLeave = () => {
      setHoveredKey((prev) => (prev === null ? prev : null));
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  const ids = {
    wall: 'ks-wall-' + uid,
    floor: 'ks-floor-grad-' + uid,
    floorGlow: 'ks-floor-glow-' + uid,
    haze: 'ks-haze-' + uid,
    shade: 'ks-shade-' + uid,
    topShade: 'ks-top-shade-' + uid,
    sideShade: 'ks-side-shade-' + uid,
    blur: 'ks-blur-' + uid,
    blurSoft: 'ks-blur-soft-' + uid,
    tagShadow: 'ks-tag-shadow-' + uid,
    clip: 'ks-floor-clip-' + uid,
    vignette: 'ks-vignette-' + uid,
  };
  const shades = { face: ids.shade, top: ids.topShade, side: ids.sideShade };

  const labelWidth = estimateLabelWidth(label);
  const lagTop = project(LAG_BOX.x, (LAG_BOX.y0 ?? 0) + LAG_BOX.h, LAG_BOX.z);
  const labelX = lagTop.x;
  const labelY = lagTop.y - 48;

  return (
    <div className="ks-hall" ref={hallRef} role="presentation">
      <svg
        className="ks-hall__svg ks-scene"
        viewBox={'0 0 ' + VIEW_W + ' ' + VIEW_H}
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id={ids.wall} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-wall-top)" />
            <stop offset="100%" stopColor="var(--ks-hall-wall)" />
          </linearGradient>
          <linearGradient id={ids.floor} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-floor-far)" />
            <stop offset="45%" stopColor="var(--ks-hall-floor)" />
            <stop offset="100%" stopColor="var(--ks-hall-floor-near)" />
          </linearGradient>
          <radialGradient id={ids.floorGlow} cx="50%" cy="54%" r="48%">
            <stop offset="0%" stopColor="var(--ks-hall-floor-sheen)" stopOpacity="0.22" />
            <stop offset="65%" stopColor="var(--ks-hall-floor-sheen)" stopOpacity="0.06" />
            <stop offset="100%" stopColor="var(--ks-hall-floor-sheen)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={ids.haze} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-haze)" stopOpacity="0.85" />
            <stop offset="100%" stopColor="var(--ks-hall-haze)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={ids.shade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.24" />
            <stop offset="32%" stopColor="#ffffff" stopOpacity="0.02" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.11" />
          </linearGradient>
          <linearGradient id={ids.topShade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={ids.sideShade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.12" />
            <stop offset="48%" stopColor="#000000" stopOpacity="0.02" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.24" />
          </linearGradient>
          <radialGradient id={ids.vignette} cx="50%" cy="42%" r="82%">
            <stop offset="58%" stopColor="#000000" stopOpacity="0" />
            <stop offset="100%" stopColor="var(--ks-hall-vignette)" stopOpacity="0.18" />
          </radialGradient>
          <clipPath id={ids.clip}>
            <rect x="0" y={WALL_BASE} width={VIEW_W} height={VIEW_H - WALL_BASE} />
          </clipPath>
          <filter id={ids.blur} x="-70%" y="-220%" width="240%" height="540%">
            <feGaussianBlur stdDeviation="8" />
          </filter>
          <filter id={ids.blurSoft} x="-70%" y="-260%" width="240%" height="620%">
            <feGaussianBlur stdDeviation="2.4" />
          </filter>
          <filter id={ids.tagShadow} x="-25%" y="-40%" width="150%" height="220%">
            <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="var(--ks-tag-shadow)" floodOpacity="0.55" />
          </filter>
        </defs>

        <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={'url(#' + ids.floor + ')'} />
        <rect
          x="0"
          y={WALL_BASE}
          width={VIEW_W}
          height={VIEW_H - WALL_BASE}
          fill={'url(#' + ids.floorGlow + ')'}
        />

        <g clipPath={'url(#' + ids.clip + ')'} fill="none" strokeLinecap="round">
          {FLOOR_LINES_Z.map((lineZ) => {
            const left = project(-60, 0, lineZ);
            const right = project(60, 0, lineZ);
            return (
              <line
                key={'floor-z-' + lineZ}
                x1={left.x}
                y1={left.y}
                x2={right.x}
                y2={right.y}
                stroke="var(--ks-hall-line)"
                strokeWidth={lineZ > 20 ? 0.95 : 1.25}
                opacity={Math.max(0.1, 0.42 - (lineZ - 9.6) / 44)}
              />
            );
          })}
          {FLOOR_LINES_X.map((lineX) => {
            const far = project(lineX, 0, WALL_Z);
            const near = project(lineX, 0, 9.4);
            return (
              <line
                key={'floor-x-' + lineX}
                x1={far.x}
                y1={far.y}
                x2={near.x}
                y2={near.y}
                stroke="var(--ks-hall-line)"
                strokeWidth="1.3"
                opacity="0.48"
              />
            );
          })}
        </g>

        <rect x="0" y="0" width={VIEW_W} height={WALL_BASE + 1} fill={'url(#' + ids.wall + ')'} />
        <rect
          x="0"
          y={WALL_BASE - 1.2}
          width={VIEW_W}
          height="1.6"
          fill="var(--ks-hall-baseboard)"
          opacity="0.55"
        />
        <rect
          x="0"
          y={WALL_BASE}
          width={VIEW_W}
          height="22"
          fill={'url(#' + ids.haze + ')'}
          opacity="0.92"
        />

        {SORTED_BOXES.map((spec, index) => (
          <g key={spec.key}>
            <g
              className="ks-pop-shadow"
              style={{ animationDelay: index * 54 + 'ms' }}
            >
              {/* Soft directional studio cast shadow */}
              <polygon
                points={footprint(spec, 1.18, 0.24, -0.14)}
                fill="var(--ks-shadow)"
                opacity="0.34"
                filter={'url(#' + ids.blur + ')'}
              />
              {/* Tight ambient-occlusion contact shadow */}
              <polygon
                points={footprint(spec, 1.035, 0.04, -0.02)}
                fill="var(--ks-shadow)"
                opacity="0.58"
                filter={'url(#' + ids.blurSoft + ')'}
              />
            </g>
            <g className="ks-pop" style={{ animationDelay: index * 54 + 'ms' }}>
              <BoxSurface
                box={hoveredKey === spec.key ? { ...spec, tone: 'yellow' } : spec}
                camera={CAMERA}
                shades={shades}
              />
            </g>
          </g>
        ))}

        <g className="ks-hall-tag" filter={'url(#' + ids.tagShadow + ')'}>
          <rect
            x={labelX - labelWidth / 2}
            y={labelY}
            width={labelWidth}
            height="33"
            rx="11.5"
            fill="var(--ks-tag-bg)"
            stroke="var(--ks-tag-border)"
            strokeWidth="1"
          />
          <path
            d={
              'M' +
              (labelX - 6) +
              ' ' +
              (labelY + 32) +
              ' L' +
              labelX +
              ' ' +
              (labelY + 40) +
              ' L' +
              (labelX + 6) +
              ' ' +
              (labelY + 32) +
              ' Z'
            }
            fill="var(--ks-tag-bg)"
          />
          <text
            x={labelX}
            y={labelY + 21.5}
            textAnchor="middle"
            fontSize="13"
            fontWeight="600"
            fill="var(--ks-tag-text)"
          >
            {label}
          </text>
        </g>

        <rect
          x="0"
          y="0"
          width={VIEW_W}
          height={VIEW_H}
          fill={'url(#' + ids.vignette + ')'}
          pointerEvents="none"
        />
      </svg>

      <FloorPetals
        camera={CAMERA}
        viewW={VIEW_W}
        viewH={VIEW_H}
        wallZ={WALL_Z}
        obstacles={BOXES}
      />
    </div>
  );
}
