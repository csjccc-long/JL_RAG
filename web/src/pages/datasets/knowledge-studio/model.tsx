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

function CabinetFront({ quad }: { quad: Point[] }) {
  const width = span(quad[0], quad[1]);
  const height = span(quad[0], quad[3]);
  const doorQuad = quadInset(quad, 0.085, 0.075);
  const panelQuad = quadInset(quad, 0.11, 0.11);
  const doorRadius = faceRadius(doorQuad, 0.16);
  const panelRadius = faceRadius(panelQuad, 0.14);
  const count = clamp(Math.round(height / 4.6), 9, 30);
  const louverWidth = Math.max(1, height / count / 2.4);
  const handleWidth = clamp(width * 0.028, 2.2, 4.4);
  const ledRadius = clamp(width * 0.018, 1.1, 2.4);

  return (
    <g>
      <path d={roundedPolygonPath(doorQuad, doorRadius)} fill="var(--ks-rack-door)" />
      <path
        d={roundedPolygonPath(doorQuad, doorRadius)}
        fill="none"
        stroke={FACE_DARK}
        strokeWidth={Math.max(0.8, width * 0.014)}
      />
      <path
        d={roundedPolygonPath(panelQuad, panelRadius)}
        fill="none"
        stroke="rgba(255,255,255,0.5)"
        strokeWidth="1"
      />
      {Array.from({ length: count }, (_, index) => {
        const v = 0.1 + ((index + 0.5) * 0.8) / count;
        const from = quadPoint(quad, 0.1, v);
        const to = quadPoint(quad, 0.9, v);
        const gloss = quadPoint(quad, 0.1, v - 0.012);
        const glossTo = quadPoint(quad, 0.9, v - 0.012);
        return (
          <g key={index}>
            <line
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke="var(--ks-rack-louver)"
              strokeWidth={louverWidth}
              strokeLinecap="round"
            />
            <line
              x1={gloss.x}
              y1={gloss.y}
              x2={glossTo.x}
              y2={glossTo.y}
              stroke="rgba(255,255,255,0.36)"
              strokeWidth={Math.max(0.6, louverWidth * 0.5)}
              strokeLinecap="round"
            />
          </g>
        );
      })}
      <line
        x1={quadPoint(quad, 0.9, 0.34).x}
        y1={quadPoint(quad, 0.9, 0.34).y}
        x2={quadPoint(quad, 0.9, 0.66).x}
        y2={quadPoint(quad, 0.9, 0.66).y}
        stroke="var(--ks-rack-handle)"
        strokeWidth={handleWidth}
        strokeLinecap="round"
      />
      <line
        x1={quadPoint(quad, 0.9, 0.34).x - 1}
        y1={quadPoint(quad, 0.9, 0.34).y}
        x2={quadPoint(quad, 0.9, 0.66).x - 1}
        y2={quadPoint(quad, 0.9, 0.66).y}
        stroke="rgba(255,255,255,0.55)"
        strokeWidth={Math.max(0.5, handleWidth * 0.3)}
        strokeLinecap="round"
      />
      <circle
        cx={quadPoint(quad, 0.13, 0.9).x}
        cy={quadPoint(quad, 0.13, 0.9).y}
        r={ledRadius}
        fill="var(--ks-led)"
      />
      <circle
        cx={quadPoint(quad, 0.19, 0.9).x}
        cy={quadPoint(quad, 0.19, 0.9).y}
        r={ledRadius * 0.78}
        fill="var(--ks-rack-handle)"
      />
      <polygon
        points={quadPolygon([
          quad[0],
          quad[1],
          quadPoint(quad, 1, 0.035),
          quadPoint(quad, 0, 0.035),
        ])}
        fill="rgba(0,0,0,0.1)"
      />
    </g>
  );
}

function UnitFront({ quad, tone }: { quad: Point[]; tone: Tone }) {
  const width = span(quad[0], quad[1]);
  const frame = quadInset(quad, 0.072, 0.098);
  const inner = quadInset(quad, 0.11, 0.15);
  const ledRadius = clamp(width * 0.012, 1, 2);

  if (tone === 'coral') {
    const panel = quadInset(quad, 0.145, 0.225);
    const frameRadius = faceRadius(frame, 0.14);
    const panelRadius = faceRadius(panel, 0.12);
    return (
      <g>
        <path d={roundedPolygonPath(frame, frameRadius)} fill="var(--ks-coral-door)" />
        <path
          d={roundedPolygonPath(frame, frameRadius)}
          fill="none"
          stroke={FACE_DARK}
          strokeWidth={Math.max(0.8, width * 0.01)}
        />
        <path d={roundedPolygonPath(panel, panelRadius)} fill="var(--ks-coral-front)" />
        <path
          d={roundedPolygonPath(panel, panelRadius)}
          fill="none"
          stroke={FACE_LIGHT}
          strokeWidth="1.4"
        />
        <path
          d={roundedPolygonPath(panel, panelRadius)}
          fill="none"
          stroke="rgba(0,0,0,0.14)"
          strokeWidth={Math.max(1, width * 0.012)}
        />
        <circle
          cx={quadPoint(quad, 0.11, 0.82).x}
          cy={quadPoint(quad, 0.11, 0.82).y}
          r={ledRadius}
          fill="var(--ks-led)"
        />
      </g>
    );
  }

  const grill = [
    quadPoint(quad, 0.1, 0.15),
    quadPoint(quad, 0.4, 0.15),
    quadPoint(quad, 0.4, 0.48),
    quadPoint(quad, 0.1, 0.48),
  ];
  const columns = Math.max(8, Math.round(span(grill[0], grill[1]) / 3));
  const rows = Math.max(4, Math.round(span(grill[0], grill[3]) / 3));

  return (
    <g>
      <path d={roundedPolygonPath(frame, faceRadius(frame, 0.13))} fill="var(--ks-rack-door)" />
      <path
        d={roundedPolygonPath(frame, faceRadius(frame, 0.13))}
        fill="none"
        stroke={FACE_DARK}
        strokeWidth={Math.max(0.7, width * 0.008)}
      />
      <path d={roundedPolygonPath(inner, faceRadius(inner, 0.12))} fill="var(--ks-rack-front)" />
      <path
        d={roundedPolygonPath(inner, faceRadius(inner, 0.12))}
        fill="none"
        stroke={FACE_LIGHT}
        strokeWidth="1.2"
      />
      <polygon points={quadPolygon(grill)} fill="var(--ks-unit-grill)" />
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
      <circle
        cx={quadPoint(quad, 0.1, 0.82).x}
        cy={quadPoint(quad, 0.1, 0.82).y}
        r={ledRadius}
        fill="var(--ks-led)"
      />
      <circle
        cx={quadPoint(quad, 0.15, 0.82).x}
        cy={quadPoint(quad, 0.1, 0.82).y}
        r={ledRadius * 0.7}
        fill="var(--ks-rack-handle)"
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
      <CabinetFront quad={front.quad} />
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
      {top ? (
        <line
          x1={top.quad[0].x}
          y1={top.quad[0].y}
          x2={top.quad[1].x}
          y2={top.quad[1].y}
          stroke="rgba(255,255,255,0.72)"
          strokeWidth="1.4"
        />
      ) : null}
      {sides.map((face) => renderSolid(face, colors.side, shades.side))}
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