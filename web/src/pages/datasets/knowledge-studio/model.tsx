import type { ReactNode } from 'react';

export type Tone = 'white' | 'yellow' | 'coral' | 'studio';

export interface Point {
  x: number;
  y: number;
}

export interface Camera3D {
  focal: number;
  originX: number;
  originY: number;
  tilt: number;
  eye: number;
  yaw: number;
  project: (x: number, y: number, z: number) => Point;
  unprojectFloor: (sx: number, sy: number) => { x: number; z: number } | null;
  depthAt: (z: number) => number;
}

export interface BoxModel {
  key: string;
  kind: 'cabinet' | 'unit' | 'slab';
  tone: Tone;
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  y0?: number;
  yaw?: number;
}

export const createCamera = (options: {
  focal: number;
  originX: number;
  originY: number;
  tilt: number;
  eye: number;
  /** Camera heading: positive turns the view to the right. */
  yaw?: number;
}): Camera3D => {
  const yaw = options.yaw ?? 0;
  const sinYaw = Math.sin(yaw);
  const cosYaw = Math.cos(yaw);
  const sin = Math.sin(options.tilt);
  const cos = Math.cos(options.tilt);
  const depthAt = (y: number, z: number) => (options.eye - y) * sin + z * cos;

  return {
    ...options,
    yaw,
    depthAt: (z) => depthAt(0, z),
    project: (x, y, z) => {
      const right = x * cosYaw - z * sinYaw;
      const forward = x * sinYaw + z * cosYaw;
      const depth = Math.max(0.6, depthAt(y, forward));
      return {
        x: options.originX + (options.focal * right) / depth,
        y:
          options.originY -
          (options.focal * ((y - options.eye) * cos + forward * sin)) / depth,
      };
    },
    unprojectFloor: (sx, sy) => {
      const u = (sx - options.originX) / options.focal;
      const v = (options.originY - sy) / options.focal;
      const denom = sin - v * cos;
      if (Math.abs(denom) < 1e-4) return null;
      const forward = (options.eye * (cos + v * sin)) / denom;
      const depth = options.eye * sin + forward * cos;
      if (depth <= 0.6) return null;
      const right = u * depth;
      return {
        x: right * cosYaw + forward * sinYaw,
        z: -right * sinYaw + forward * cosYaw,
      };
    },
  };
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const lerpPoint = (from: Point, to: Point, t: number): Point => ({
  x: from.x + (to.x - from.x) * t,
  y: from.y + (to.y - from.y) * t,
});

/** Quad order: bottom-left, bottom-right, top-right, top-left. */
const quadPoint = (quad: Point[], u: number, v: number): Point => {
  const bottom = lerpPoint(quad[0], quad[1], u);
  const top = lerpPoint(quad[3], quad[2], u);
  return lerpPoint(bottom, top, v);
};

const quadInset = (quad: Point[], u: number, v: number): Point[] => [
  quadPoint(quad, u, v),
  quadPoint(quad, 1 - u, v),
  quadPoint(quad, 1 - u, 1 - v),
  quadPoint(quad, u, 1 - v),
];

const quadPolygon = (quad: Point[]) =>
  quad.map((point) => point.x.toFixed(1) + ',' + point.y.toFixed(1)).join(' ');

const span = (from: Point, to: Point) => Math.hypot(to.x - from.x, to.y - from.y);

const toward = (from: Point, to: Point, distance: number): Point => {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return {
    x: from.x + ((to.x - from.x) * distance) / length,
    y: from.y + ((to.y - from.y) * distance) / length,
  };
};

/** Rounded-corner path for a convex polygon, radius expressed in user units. */
const roundedPolygonPath = (points: Point[], radius: number) => {
  const n = points.length;
  const corners = points.map((current, index) => {
    const previous = points[(index - 1 + n) % n];
    const next = points[(index + 1) % n];
    const incoming = span(previous, current);
    const outgoing = span(current, next);
    const limit = Math.min(radius, incoming * 0.42, outgoing * 0.42);
    return {
      current,
      start: toward(current, previous, limit),
      end: toward(current, next, limit),
    };
  });

  let path = 'M ' + corners[0].start.x.toFixed(1) + ' ' + corners[0].start.y.toFixed(1);
  for (let index = 0; index < n; index += 1) {
    const corner = corners[index];
    const next = corners[(index + 1) % n];
    path +=
      ' Q ' +
      corner.current.x.toFixed(1) +
      ' ' +
      corner.current.y.toFixed(1) +
      ' ' +
      corner.end.x.toFixed(1) +
      ' ' +
      corner.end.y.toFixed(1);
    path += ' L ' + next.start.x.toFixed(1) + ' ' + next.start.y.toFixed(1);
  }
  return path + ' Z';
};

/** Corner radius sized to the face so every box reads as a soft moulded shell. */
const faceRadius = (quad: Point[], factor = 0.1) => {
  const width = Math.min(span(quad[0], quad[1]), span(quad[3], quad[2]));
  const height = Math.min(span(quad[0], quad[3]), span(quad[1], quad[2]));
  return clamp(Math.min(width, height) * factor, 2.4, 14);
};

/** Eight projected corners of a box, used to derive its moulded silhouette. */
const boxCorners = (box: BoxModel, camera: Camera3D): Point[] => {
  const base = box.y0 ?? 0;
  const yaw = box.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const points: Point[] = [];
  [-1, 1].forEach((sx) => {
    [-1, 1].forEach((sz) => {
      [base, base + box.h].forEach((y) => {
        const lx = (sx * box.w) / 2;
        const lz = (sz * box.d) / 2;
        points.push(
          camera.project(
            box.x + lx * cos - lz * sin,
            y,
            box.z + lx * sin + lz * cos,
          ),
        );
      });
    });
  });
  return points;
};

const crossOf = (origin: Point, a: Point, b: Point) =>
  (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);

/** Convex hull of the projected corners: the outline the whole box should keep. */
const convexHull = (points: Point[]): Point[] => {
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const build = (list: Point[]) => {
    const stack: Point[] = [];
    list.forEach((point) => {
      while (
        stack.length >= 2 &&
        crossOf(stack[stack.length - 2], stack[stack.length - 1], point) <= 0
      ) {
        stack.pop();
      }
      stack.push(point);
    });
    stack.pop();
    return stack;
  };
  return [...build(sorted), ...build([...sorted].reverse())];
};

const faceCenter = (quad: Point[]): Point => ({
  x: (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4,
  y: (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4,
});

/** Soft shading strip along one face edge, used to read the edge as a bevel. */
const edgeBand = (quad: Point[], a: number, b: number, depth: number) => {
  const center = faceCenter(quad);
  const from = quad[a];
  const to = quad[b];
  const innerFrom = toward(from, center, depth);
  const innerTo = toward(to, center, depth);
  return {
    points: quadPolygon([from, to, innerTo, innerFrom]),
    start: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
    end: { x: (innerFrom.x + innerTo.x) / 2, y: (innerFrom.y + innerTo.y) / 2 },
  };
};

const hullRadius = (hull: Point[], kind: BoxModel['kind']) => {
  let shortest = Number.POSITIVE_INFINITY;
  hull.forEach((point, index) => {
    shortest = Math.min(shortest, span(point, hull[(index + 1) % hull.length]));
  });
  // Rack banks share walls, so only the outer ends should read as rounded.
  const factor = kind === 'cabinet' ? 0.09 : 0.185;
  return clamp(shortest * factor, 2.2, 34);
};

interface Face {
  id: 'front' | 'back' | 'left' | 'right' | 'top';
  quad: Point[];
}

const boxFaces = (box: BoxModel, camera: Camera3D): Face[] => {
  const { x, z, w, h, d } = box;
  const base = box.y0 ?? 0;
  const yaw = box.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  const at = (sx: number, sz: number, top: boolean) => {
    const lx = (sx * w) / 2;
    const lz = (sz * d) / 2;
    return camera.project(
      x + lx * cos - lz * sin,
      top ? base + h : base,
      z + lx * sin + lz * cos,
    );
  };

  const facing = (normalX: number, normalZ: number, offsetX: number, offsetZ: number) => {
    const centerX = x + offsetX * cos - offsetZ * sin;
    const centerZ = z + offsetX * sin + offsetZ * cos;
    return normalX * -centerX + normalZ * -centerZ > 0;
  };

  const faces: Face[] = [
    {
      id: 'top',
      quad: [at(-1, -1, true), at(1, -1, true), at(1, 1, true), at(-1, 1, true)],
    },
  ];

  if (facing(sin, -cos, 0, -d / 2)) {
    faces.push({
      id: 'front',
      quad: [at(-1, -1, false), at(1, -1, false), at(1, -1, true), at(-1, -1, true)],
    });
  }
  if (facing(-sin, cos, 0, d / 2)) {
    faces.push({
      id: 'back',
      quad: [at(1, 1, false), at(-1, 1, false), at(-1, 1, true), at(1, 1, true)],
    });
  }
  if (facing(cos, sin, w / 2, 0)) {
    faces.push({
      id: 'right',
      quad: [at(1, -1, false), at(1, 1, false), at(1, 1, true), at(1, -1, true)],
    });
  }
  if (facing(-cos, -sin, -w / 2, 0)) {
    faces.push({
      id: 'left',
      quad: [at(-1, 1, false), at(-1, -1, false), at(-1, -1, true), at(-1, 1, true)],
    });
  }

  return faces;
};

export interface ShadeIds {
  face: string;
  top: string;
  side: string;
}

const TONE_COLORS: Record<
  Tone,
  { front: string; side: string; top: string; door: string; louver: string; edge: string }
> = {
  white: {
    front: 'var(--ks-rack-front)',
    side: 'var(--ks-rack-side)',
    top: 'var(--ks-rack-top)',
    door: 'var(--ks-rack-door)',
    louver: 'var(--ks-rack-louver)',
    edge: 'var(--ks-rack-edge)',
  },
  yellow: {
    front: 'var(--ks-yellow-front)',
    side: 'var(--ks-yellow-side)',
    top: 'var(--ks-yellow-top)',
    door: 'var(--ks-yellow-door)',
    louver: 'var(--ks-yellow-louver)',
    edge: 'var(--ks-yellow-edge)',
  },
  studio: {
    front: 'var(--ks-studio-front)',
    side: 'var(--ks-studio-side)',
    top: 'var(--ks-studio-top)',
    door: 'var(--ks-studio-front)',
    louver: 'var(--ks-studio-front)',
    edge: 'var(--ks-studio-edge)',
  },
  coral: {
    front: 'var(--ks-coral-front)',
    side: 'var(--ks-coral-side)',
    top: 'var(--ks-coral-top)',
    door: 'var(--ks-coral-door)',
    louver: 'var(--ks-coral-louver)',
    edge: 'var(--ks-coral-edge)',
  },
};

const FACE_LIGHT = 'rgba(255,255,255,0.62)';
const FACE_DARK = 'rgba(24,24,20,0.14)';

function CabinetFront({ quad, tone }: { quad: Point[]; tone: Tone }) {
  const colors = TONE_COLORS[tone];
  const width = span(quad[0], quad[1]);
  const height = span(quad[0], quad[3]);
  const doorQuad = quadInset(quad, 0.08, 0.068);
  const panelQuad = quadInset(quad, 0.115, 0.105);
  const doorRadius = faceRadius(doorQuad, 0.15);
  const panelRadius = faceRadius(panelQuad, 0.13);
  const count = clamp(Math.round(height / 4.8), 8, 26);
  const louverWidth = Math.max(0.95, height / count / 2.6);
  const handleWidth = clamp(width * 0.032, 2.0, 4.2);
  const ledRadius = clamp(width * 0.02, 1.1, 2.3);
  const midSplit = Math.floor(count * 0.54);

  const badgeQuad = [
    quadPoint(quad, 0.56, 0.878),
    quadPoint(quad, 0.84, 0.878),
    quadPoint(quad, 0.84, 0.916),
    quadPoint(quad, 0.56, 0.916),
  ];

  const handleTop = quadPoint(quad, 0.895, 0.65);
  const handleBot = quadPoint(quad, 0.895, 0.35);

  return (
    <g>
      <path d={roundedPolygonPath(doorQuad, doorRadius)} fill={colors.door} />
      <path
        d={roundedPolygonPath(doorQuad, doorRadius)}
        fill="none"
        stroke={FACE_DARK}
        strokeWidth={Math.max(0.85, width * 0.015)}
      />
      <path
        d={roundedPolygonPath(panelQuad, panelRadius)}
        fill="none"
        stroke="rgba(255,255,255,0.46)"
        strokeWidth="0.95"
      />
      {/* Precision upper & lower louvered rack bays with subtle metallic crossbar */}
      {Array.from({ length: count }, (_, index) => {
        if (index === midSplit) {
          const vMid = 0.105 + ((index + 0.5) * 0.72) / count;
          const b1 = quadPoint(quad, 0.11, vMid);
          const b2 = quadPoint(quad, 0.86, vMid);
          return (
            <line
              key={'bar-' + index}
              x1={b1.x}
              y1={b1.y}
              x2={b2.x}
              y2={b2.y}
              stroke="rgba(255,255,255,0.45)"
              strokeWidth={Math.max(1.1, louverWidth * 0.9)}
              strokeLinecap="round"
            />
          );
        }
        const v = 0.105 + ((index + 0.5) * 0.72) / count;
        const from = quadPoint(quad, 0.125, v);
        const to = quadPoint(quad, 0.845, v);
        const gloss = quadPoint(quad, 0.125, v - 0.011);
        const glossTo = quadPoint(quad, 0.845, v - 0.011);
        return (
          <g key={index}>
            <line
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke={colors.louver}
              strokeWidth={louverWidth}
              strokeLinecap="round"
            />
            <line
              x1={gloss.x}
              y1={gloss.y}
              x2={glossTo.x}
              y2={glossTo.y}
              stroke="rgba(255,255,255,0.34)"
              strokeWidth={Math.max(0.55, louverWidth * 0.45)}
              strokeLinecap="round"
            />
          </g>
        );
      })}
      {/* Recessed nameplate slot */}
      <polygon
        points={quadPolygon(badgeQuad)}
        fill="rgba(0,0,0,0.12)"
        stroke="rgba(255,255,255,0.28)"
        strokeWidth="0.6"
      />
      {/* Vertical anodized handle with shadow & specular edge */}
      <line
        x1={handleBot.x + 1.2}
        y1={handleBot.y + 0.8}
        x2={handleTop.x + 1.2}
        y2={handleTop.y + 0.8}
        stroke="rgba(0,0,0,0.18)"
        strokeWidth={handleWidth}
        strokeLinecap="round"
      />
      <line
        x1={handleBot.x}
        y1={handleBot.y}
        x2={handleTop.x}
        y2={handleTop.y}
        stroke="var(--ks-rack-handle)"
        strokeWidth={handleWidth}
        strokeLinecap="round"
      />
      <line
        x1={handleBot.x - 0.8}
        y1={handleBot.y}
        x2={handleTop.x - 0.8}
        y2={handleTop.y}
        stroke="rgba(255,255,255,0.58)"
        strokeWidth={Math.max(0.55, handleWidth * 0.32)}
        strokeLinecap="round"
      />
      {/* Dual status LEDs (active emerald + subtle secondary indicator) */}
      <circle
        cx={quadPoint(quad, 0.16, 0.896).x}
        cy={quadPoint(quad, 0.16, 0.896).y}
        r={ledRadius * 1.9}
        fill="var(--ks-led)"
        opacity="0.22"
      />
      <circle
        cx={quadPoint(quad, 0.16, 0.896).x}
        cy={quadPoint(quad, 0.16, 0.896).y}
        r={ledRadius}
        fill="var(--ks-led)"
      />
      <circle
        cx={quadPoint(quad, 0.245, 0.896).x}
        cy={quadPoint(quad, 0.245, 0.896).y}
        r={ledRadius * 0.78}
        fill={tone === 'yellow' ? 'var(--ks-yellow-louver)' : 'var(--ks-led-warm)'}
        opacity="0.72"
      />
      {/* Heavy recessed plinth & floor ambient occlusion strip */}
      <polygon
        points={quadPolygon([
          quad[0],
          quad[1],
          quadPoint(quad, 1, 0.048),
          quadPoint(quad, 0, 0.048),
        ])}
        fill="rgba(0,0,0,0.18)"
      />
    </g>
  );
}

function TopDetail({ quad, kind, tone }: { quad: Point[]; kind: BoxModel['kind']; tone: Tone }) {
  const colors = TONE_COLORS[tone];
  const inset = quadInset(quad, kind === 'cabinet' ? 0.14 : 0.12, kind === 'cabinet' ? 0.12 : 0.13);
  const rad = faceRadius(inset, 0.16);
  const ventCount = kind === 'cabinet' ? 4 : 3;

  return (
    <g>
      <path
        d={roundedPolygonPath(inset, rad)}
        fill="none"
        stroke={colors.edge}
        strokeWidth="0.9"
        opacity="0.6"
      />
      <path
        d={roundedPolygonPath(quadInset(quad, 0.16, 0.15), rad * 0.8)}
        fill="none"
        stroke="rgba(255,255,255,0.42)"
        strokeWidth="0.75"
      />
      {Array.from({ length: ventCount }, (_, i) => {
        const v = 0.62 + (i * 0.18) / Math.max(1, ventCount - 1);
        const a = quadPoint(quad, 0.22, v);
        const b = quadPoint(quad, 0.78, v);
        return (
          <line
            key={'tv-' + i}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={colors.louver}
            strokeWidth={kind === 'cabinet' ? 0.95 : 1.15}
            strokeLinecap="round"
            opacity="0.52"
          />
        );
      })}
    </g>
  );
}

function SideDetail({ quad, tone }: { quad: Point[]; tone: Tone }) {
  const colors = TONE_COLORS[tone];
  const seamBot = quadPoint(quad, 0.5, 0.07);
  const seamTop = quadPoint(quad, 0.5, 0.93);
  return (
    <g opacity="0.45">
      <line
        x1={seamBot.x}
        y1={seamBot.y}
        x2={seamTop.x}
        y2={seamTop.y}
        stroke={colors.edge}
        strokeWidth="0.85"
      />
      <polygon
        points={quadPolygon([
          quad[0],
          quad[1],
          quadPoint(quad, 1, 0.048),
          quadPoint(quad, 0, 0.048),
        ])}
        fill="rgba(0,0,0,0.22)"
      />
    </g>
  );
}

function UnitFront({ quad, tone }: { quad: Point[]; tone: Tone }) {
  const colors = TONE_COLORS[tone];
  const width = span(quad[0], quad[1]);
  const frame = quadInset(quad, 0.068, 0.088);
  const inner = quadInset(quad, 0.108, 0.138);
  const ledRadius = clamp(width * 0.015, 1.2, 2.3);

  const grill = [
    quadPoint(quad, 0.115, 0.155),
    quadPoint(quad, 0.44, 0.155),
    quadPoint(quad, 0.44, 0.49),
    quadPoint(quad, 0.115, 0.49),
  ];
  const columns = Math.max(8, Math.round(span(grill[0], grill[1]) / 3.2));
  const rows = Math.max(5, Math.round(span(grill[0], grill[3]) / 3.2));
  const statusBarA = quadPoint(quad, 0.52, 0.815);
  const statusBarB = quadPoint(quad, 0.84, 0.815);
  const statusBarFill = quadPoint(quad, 0.72, 0.815);

  return (
    <g>
      <path d={roundedPolygonPath(frame, faceRadius(frame, 0.14))} fill={colors.door} />
      <path
        d={roundedPolygonPath(frame, faceRadius(frame, 0.14))}
        fill="none"
        stroke={FACE_DARK}
        strokeWidth={Math.max(0.75, width * 0.009)}
      />
      <path d={roundedPolygonPath(inner, faceRadius(inner, 0.12))} fill={colors.front} />
      <path
        d={roundedPolygonPath(inner, faceRadius(inner, 0.12))}
        fill="none"
        stroke={FACE_LIGHT}
        strokeWidth="1.2"
      />
      {/* Precision micro-perforated intake grill with recessed bezel */}
      <polygon
        points={quadPolygon(grill)}
        fill="var(--ks-unit-grill)"
        stroke="rgba(0,0,0,0.22)"
        strokeWidth="0.9"
      />
      {Array.from({ length: columns }, (_, index) => {
        const u = index / (columns - 1);
        const from = quadPoint(grill, u, 0);
        const to = quadPoint(grill, u, 1);
        return (
          <line
            key={'c' + index}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            stroke="var(--ks-unit-grill-line)"
            strokeWidth="0.6"
          />
        );
      })}
      {Array.from({ length: rows }, (_, index) => {
        const v = index / (rows - 1);
        const from = quadPoint(grill, 0, v);
        const to = quadPoint(grill, 1, v);
        return (
          <line
            key={'r' + index}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            stroke="var(--ks-unit-grill-line)"
            strokeWidth="0.6"
          />
        );
      })}
      {/* Right-hand hot-swap drive bays */}
      {[0.24, 0.36, 0.48, 0.62].map((v, idx) => {
        const a = quadPoint(quad, 0.52, v);
        const b = quadPoint(quad, 0.85, v);
        const gA = quadPoint(quad, 0.52, v - 0.012);
        const gB = quadPoint(quad, 0.85, v - 0.012);
        return (
          <g key={'bay-' + idx}>
            <line
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={colors.louver}
              strokeWidth="1.3"
              strokeLinecap="round"
            />
            <line
              x1={gA.x}
              y1={gA.y}
              x2={gB.x}
              y2={gB.y}
              stroke="rgba(255,255,255,0.34)"
              strokeWidth="0.7"
              strokeLinecap="round"
            />
          </g>
        );
      })}
      {/* Mini OLED telemetry strip */}
      <line
        x1={statusBarA.x}
        y1={statusBarA.y}
        x2={statusBarB.x}
        y2={statusBarB.y}
        stroke="rgba(0,0,0,0.16)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <line
        x1={statusBarA.x}
        y1={statusBarA.y}
        x2={statusBarFill.x}
        y2={statusBarFill.y}
        stroke="var(--ks-led)"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.82"
      />
      {/* Dual status LEDs */}
      <circle
        cx={quadPoint(quad, 0.125, 0.815).x}
        cy={quadPoint(quad, 0.125, 0.815).y}
        r={ledRadius * 2.0}
        fill="var(--ks-led)"
        opacity="0.22"
      />
      <circle
        cx={quadPoint(quad, 0.125, 0.815).x}
        cy={quadPoint(quad, 0.125, 0.815).y}
        r={ledRadius}
        fill="var(--ks-led)"
      />
      <circle
        cx={quadPoint(quad, 0.185, 0.815).x}
        cy={quadPoint(quad, 0.185, 0.815).y}
        r={ledRadius * 0.72}
        fill="var(--ks-led-warm)"
        opacity="0.78"
      />
      {/* Base plinth occlusion */}
      <polygon
        points={quadPolygon([
          quad[0],
          quad[1],
          quadPoint(quad, 1, 0.045),
          quadPoint(quad, 0, 0.045),
        ])}
        fill="rgba(0,0,0,0.14)"
      />
    </g>
  );
}

export function BoxSurface({
  box,
  camera,
  shades,
}: {
  box: BoxModel;
  camera: Camera3D;
  shades: ShadeIds;
}) {
  const colors = TONE_COLORS[box.tone];
  const faces = boxFaces(box, camera);
  const hull = convexHull(boxCorners(box, camera));
  const hullId = shades.top + '-shell-' + box.key;
  const top = faces.find((face) => face.id === 'top');
  const front = faces.find((face) => face.id === 'front');
  const sides = faces.filter(
    (face) => face.id === 'left' || face.id === 'right' || face.id === 'back',
  );

  const shell = hullRadius(hull, box.kind);
  const sideFace = sides.find((face) => face.id === 'right' || face.id === 'left');
  const sideEdge: [number, number] | null =
    sideFace?.id === 'right' ? [1, 2] : sideFace?.id === 'left' ? [0, 3] : null;

  const renderBevel = (
    face: Face,
    a: number,
    b: number,
    depth: number,
    color: string,
    opacity: number,
  ) => {
    const band = edgeBand(face.quad, a, b, depth);
    const gradientId = hullId + '-bevel-' + face.id + a + b;
    return (
      <g key={gradientId}>
        <defs>
          <linearGradient
            id={gradientId}
            gradientUnits="userSpaceOnUse"
            x1={band.start.x}
            y1={band.start.y}
            x2={band.end.x}
            y2={band.end.y}
          >
            <stop offset="0%" stopColor={color} stopOpacity={opacity} />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={band.points} fill={'url(#' + gradientId + ')'} />
      </g>
    );
  };

  const renderSolid = (face: Face, fill: string, gradient: string) => (
    <g key={face.id}>
      <polygon points={quadPolygon(face.quad)} fill={fill} />
      <polygon points={quadPolygon(face.quad)} fill={'url(#' + gradient + ')'} />
    </g>
  );

  const detail: ReactNode =
    box.kind === 'cabinet' && front ? (
      <CabinetFront quad={front.quad} tone={box.tone} />
    ) : box.kind === 'unit' && front ? (
      <UnitFront quad={front.quad} tone={box.tone} />
    ) : null;

  return (
    <g>
      <defs>
        <clipPath id={hullId}>
          <path d={roundedPolygonPath(hull, shell)} />
        </clipPath>
      </defs>
      <g clipPath={'url(#' + hullId + ')'}>
      {top ? renderSolid(top, colors.top, shades.top) : null}
      {top ? <TopDetail quad={top.quad} kind={box.kind} tone={box.tone} /> : null}
      {top ? (
        <line
          x1={top.quad[0].x}
          y1={top.quad[0].y}
          x2={top.quad[1].x}
          y2={top.quad[1].y}
          stroke="rgba(255,255,255,0.78)"
          strokeWidth="1.45"
        />
      ) : null}
      {sides.map((face) => (
        <g key={face.id}>
          {renderSolid(face, colors.side, shades.side)}
          <SideDetail quad={face.quad} tone={box.tone} />
        </g>
      ))}
      {front ? renderSolid(front, colors.front, shades.face) : null}
      {top ? renderBevel(top, 0, 1, shell * 1.8, '#3d3d38', 0.18) : null}
      {front ? renderBevel(front, 3, 2, shell * 1.3, '#ffffff', 0.22) : null}
      {front && sideEdge
        ? renderBevel(front, sideEdge[0], sideEdge[1], shell * 1.1, '#3d3d38', 0.12)
        : null}
      {sideFace && sideEdge
        ? renderBevel(
            sideFace,
            sideFace.id === 'right' ? 0 : 1,
            sideFace.id === 'right' ? 3 : 2,
            shell * 1.2,
            '#ffffff',
            0.2,
          )
        : null}
      {front ? (
        <polygon
          points={quadPolygon(front.quad)}
          fill="none"
          stroke="rgba(255,255,255,0.5)"
          strokeWidth="1.2"
        />
      ) : null}
      {detail}
      </g>
    </g>
  );
}