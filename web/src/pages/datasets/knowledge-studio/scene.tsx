import { useId } from 'react';
import { BoxModel, BoxSurface, createCamera, Tone } from './model';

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
  const step = unitWidth * 1.02;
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

const GROUPS: GroupSpec[] = [
  { key: 'north-left', tone: 'white', z: 22.4, screenCenter: 330, screenUnit: 48, screenHeight: 82, count: 4, depth: 1.15 },
  { key: 'north-mid', tone: 'white', z: 22.4, screenCenter: 720, screenUnit: 48, screenHeight: 80, count: 4, depth: 1.15 },
  { key: 'north-right', tone: 'white', z: 22.4, screenCenter: 1050, screenUnit: 48, screenHeight: 80, count: 5, depth: 1.15 },
  { key: 'row-yellow', tone: 'yellow', z: 19.2, screenCenter: 330, screenUnit: 50, screenHeight: 108, count: 5, depth: 1.15 },
  { key: 'unit-front-a', tone: 'white', kind: 'unit', z: 16.0, screenCenter: 500, screenUnit: 96, screenHeight: 118, count: 1, depth: 1.2 },
  { key: 'unit-lag', tone: 'coral', kind: 'unit', z: 16.0, screenCenter: 700, screenUnit: 96, screenHeight: 112, count: 1, depth: 1.2 },
  { key: 'unit-front-b', tone: 'white', kind: 'unit', z: 16.0, screenCenter: 900, screenUnit: 96, screenHeight: 118, count: 1, depth: 1.2 },
  { key: 'unit-front-c', tone: 'white', kind: 'unit', z: 16.0, screenCenter: 1100, screenUnit: 96, screenHeight: 118, count: 1, depth: 1.2 },
];

const BOXES: BoxModel[] = GROUPS.flatMap(buildGroup);

const SORTED_BOXES = [...BOXES].sort((left, right) => right.z - left.z);

const LAG_BOX = BOXES.find((box) => box.key === 'unit-lag-0') ?? BOXES[0];

const WALL_BASE = floorY(WALL_Z);

const TILE = 1.6;
const FLOOR_LINES_X = Array.from({ length: 21 }, (_, index) => (index - 10) * TILE);
const FLOOR_LINES_Z = Array.from({ length: 11 }, (_, index) => 8 + index * TILE);

/** Projected footprint of a box, used to cast a shadow that hugs its base. */
const footprint = (box: BoxModel, expand: number) => {
  const yaw = box.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const base = box.y0 ?? 0;
  const at = (sx: number, sz: number) => {
    const lx = (sx * box.w * expand) / 2;
    const lz = (sz * box.d * expand) / 2;
    return project(
      box.x + lx * cos - lz * sin,
      base,
      box.z + lx * sin + lz * cos,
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
  return Math.min(320, Math.max(104, width + 34));
};

export function KnowledgeHall({ label }: { label: string }) {
  const uid = useId().replace(/:/g, '');
  const ids = {
    wall: 'ks-wall-' + uid,
    floor: 'ks-floor-grad-' + uid,
    haze: 'ks-haze-' + uid,
    shade: 'ks-shade-' + uid,
    topShade: 'ks-top-shade-' + uid,
    sideShade: 'ks-side-shade-' + uid,
    blur: 'ks-blur-' + uid,
    blurSoft: 'ks-blur-soft-' + uid,
    clip: 'ks-floor-clip-' + uid,
    vignette: 'ks-vignette-' + uid,
  };
  const shades = { face: ids.shade, top: ids.topShade, side: ids.sideShade };

  const labelWidth = estimateLabelWidth(label);
  const lagTop = project(LAG_BOX.x, (LAG_BOX.y0 ?? 0) + LAG_BOX.h, LAG_BOX.z);
  const labelX = lagTop.x;
  const labelY = lagTop.y - 44;

  return (
    <div className="ks-hall" role="presentation">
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
          <linearGradient id={ids.haze} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-haze)" stopOpacity="0.8" />
            <stop offset="100%" stopColor="var(--ks-hall-haze)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={ids.shade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.2" />
            <stop offset="34%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.08" />
          </linearGradient>
          <linearGradient id={ids.topShade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.3" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={ids.sideShade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.1" />
            <stop offset="50%" stopColor="#000000" stopOpacity="0" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.2" />
          </linearGradient>
          <radialGradient id={ids.vignette} cx="50%" cy="40%" r="80%">
            <stop offset="60%" stopColor="#000000" stopOpacity="0" />
            <stop offset="100%" stopColor="var(--ks-hall-vignette)" stopOpacity="0.14" />
          </radialGradient>
          <clipPath id={ids.clip}>
            <rect x="0" y={WALL_BASE} width={VIEW_W} height={VIEW_H - WALL_BASE} />
          </clipPath>
          <filter id={ids.blur} x="-70%" y="-220%" width="240%" height="540%">
            <feGaussianBlur stdDeviation="7" />
          </filter>
          <filter id={ids.blurSoft} x="-70%" y="-260%" width="240%" height="620%">
            <feGaussianBlur stdDeviation="2.6" />
          </filter>
        </defs>

        <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={'url(#' + ids.floor + ')'} />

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
                strokeWidth={lineZ > 20 ? 1 : 1.3}
                opacity={Math.max(0.1, 0.4 - (lineZ - 9.6) / 46)}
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
                strokeWidth="1.4"
                opacity="0.5"
              />
            );
          })}
        </g>

        <rect x="0" y="0" width={VIEW_W} height={WALL_BASE + 1} fill={'url(#' + ids.wall + ')'} />
        <rect
          x="0"
          y={WALL_BASE - 1}
          width={VIEW_W}
          height="1.4"
          fill="var(--ks-hall-baseboard)"
          opacity="0.5"
        />
        <rect
          x="0"
          y={WALL_BASE}
          width={VIEW_W}
          height="16"
          fill={'url(#' + ids.haze + ')'}
          opacity="0.9"
        />

        {SORTED_BOXES.map((spec, index) => (
          <g key={spec.key}>
            <g
              className="ks-pop-shadow"
              style={{ animationDelay: index * 62 + 'ms' }}
            >
              <polygon
                points={footprint(spec, 1.16)}
                fill="var(--ks-shadow)"
                opacity="0.4"
                filter={'url(#' + ids.blur + ')'}
              />
              <polygon
                points={footprint(spec, 1.03)}
                fill="var(--ks-shadow)"
                opacity="0.5"
                filter={'url(#' + ids.blurSoft + ')'}
              />
            </g>
            <g className="ks-pop" style={{ animationDelay: index * 62 + 'ms' }}>
              <BoxSurface box={spec} camera={CAMERA} shades={shades} />
            </g>
          </g>
        ))}

        <g className="ks-hall-tag">
          <rect
            x={labelX - labelWidth / 2}
            y={labelY}
            width={labelWidth}
            height="32"
            rx="11"
            fill="var(--ks-tag-bg)"
          />
          <path
            d={
              'M' +
              (labelX - 6) +
              ' ' +
              (labelY + 31) +
              ' L' +
              labelX +
              ' ' +
              (labelY + 39) +
              ' L' +
              (labelX + 6) +
              ' ' +
              (labelY + 31) +
              ' Z'
            }
            fill="var(--ks-tag-bg)"
          />
          <text
            x={labelX}
            y={labelY + 21}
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
    </div>
  );
}