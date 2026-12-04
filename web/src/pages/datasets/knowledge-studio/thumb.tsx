import { useId, useMemo } from 'react';
import { BoxModel, BoxSurface, createCamera, Tone } from './model';

const VIEW_W = 240;
const VIEW_H = 76;
const FOCAL = 300;
const TILT = (14 * Math.PI) / 180;
const EYE = 3.2;
const YAW = (-26 * Math.PI) / 180;
const CABINET_WIDTH = 0.78;
const CABINET_HEIGHT = 2.0;
const CABINET_DEPTH = 1.15;
const UNIT_GAP = 0.03;
const BASE_Z = 7.6;

const buildBoxes = (count: number, tone: Tone): BoxModel[] => {
  const step = (CABINET_WIDTH + UNIT_GAP) * Math.cos(YAW);
  const lane = (CABINET_WIDTH + UNIT_GAP) * Math.sin(YAW);
  const start = -((count - 1) / 2) * step;
  const offsetZ = -((count - 1) / 2) * lane;

  return Array.from({ length: count }, (_, index) => ({
    key: 'thumb-' + index,
    kind: 'cabinet' as const,
    tone,
    x: start + index * step,
    z: BASE_Z + offsetZ + index * lane,
    w: CABINET_WIDTH,
    h: CABINET_HEIGHT,
    d: CABINET_DEPTH,
    yaw: YAW,
  }));
};

const cornersOf = (box: BoxModel) => {
  const yaw = box.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const points: Array<{ x: number; y: number; z: number }> = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const top of [0, 1]) {
        const lx = (sx * box.w) / 2;
        const lz = (sz * box.d) / 2;
        points.push({
          x: box.x + lx * cos - lz * sin,
          y: top ? box.h : 0,
          z: box.z + lx * sin + lz * cos,
        });
      }
    }
  }
  return points;
};

export function KnowledgeThumb({ count, accent = false }: { count: number; accent?: boolean }) {
  const uid = useId().replace(/[:]/g, '');
  const ids = {
    face: 'ks-thumb-face-' + uid,
    top: 'ks-thumb-top-' + uid,
    side: 'ks-thumb-side-' + uid,
    shadow: 'ks-thumb-shadow-' + uid,
  };

  const { boxes, camera } = useMemo(() => {
    const total = Math.min(5, Math.max(1, count));
    const tone: Tone = accent ? 'yellow' : 'white';
    const items = buildBoxes(total, tone);

    const measure = (focal: number) => {
      const probe = createCamera({
        focal,
        originX: 0,
        originY: 0,
        tilt: TILT,
        eye: EYE,
      });
      const projected = items.flatMap((box) =>
        cornersOf(box).map((point) => probe.project(point.x, point.y, point.z)),
      );
      const xs = projected.map((point) => point.x);
      const ys = projected.map((point) => point.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return { width: maxX - minX, height: maxY - minY, minX, maxX, minY, maxY };
    };

    const first = measure(FOCAL);
    const zoom = Math.min((VIEW_W * 0.86) / first.width, (VIEW_H * 0.84) / first.height);
    const focal = FOCAL * zoom;
    const second = measure(focal);

    return {
      boxes: items,
      camera: createCamera({
        focal,
        originX: VIEW_W / 2 - (second.minX + second.maxX) / 2,
        originY: VIEW_H / 2 - (second.minY + second.maxY) / 2 + 3,
        tilt: TILT,
        eye: EYE,
      }),
    };
  }, [count, accent]);

  const shades = { face: ids.face, top: ids.top, side: ids.side };
  const baseline = camera.project(0, 0, BASE_Z).y;

  return (
    <svg
      className="ks-glyph"
      viewBox={'0 0 ' + VIEW_W + ' ' + VIEW_H}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={ids.face} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.18" />
          <stop offset="34%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.12" />
        </linearGradient>
        <linearGradient id={ids.top} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.06" />
        </linearGradient>
        <linearGradient id={ids.side} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.22" />
        </linearGradient>
        <filter id={ids.shadow} x="-60%" y="-160%" width="220%" height="420%">
          <feGaussianBlur stdDeviation="3.2" />
        </filter>
      </defs>

      {boxes.map((box) => (
        <ellipse
          key={'shadow-' + box.key}
          cx={camera.project(box.x, 0, box.z).x}
          cy={baseline + 2}
          rx={(box.w + box.d) * 0.55 * (camera.focal / (camera.depthAt(BASE_Z) * 2.4))}
          ry={2.2}
          fill="var(--ks-shadow)"
          opacity="0.4"
          filter={'url(#' + ids.shadow + ')'}
        />
      ))}

      {boxes.map((box) => (
        <BoxSurface key={box.key} box={box} camera={camera} shades={shades} />
      ))}
    </svg>
  );
}