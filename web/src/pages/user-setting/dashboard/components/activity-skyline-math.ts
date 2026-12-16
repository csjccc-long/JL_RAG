/*
 * Pure math helpers for the 2D-to-3D isometric activity skyline:
 * easing, wave rise timing, pillar height scaling, and isometric camera projection.
 * Ported from JL_ERP's CheckinSkyline engine for RAG's personal center dashboard.
 */

export const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0);

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const easeInOutCubic = (x: number) => {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

export const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);

export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Pillar height in grid units: empty cells sit as thin 3D plinths, peak days rise up to ~7.2 units. */
export const barHeight = (count: number, max: number, scale = 1) =>
  count > 0 && max > 0
    ? 0.55 + Math.pow(count / max, 0.82) * 6.4 * scale
    : 0.22;

/** Wave delay proportion: pillars rise sequentially from oldest week to newest week. */
export const WAVE = 0.42;

export const riseAt = (t: number, week: number, weeks: number, day: number) => {
  const d = (weeks > 1 ? week / (weeks - 1) : 0) * 0.36 + (day / 6) * 0.06;
  return easeOutCubic((t - d) / (1 - WAVE));
};

export const YAW_3D = Math.PI / 4;
export const ELEV_3D = (34 * Math.PI) / 180;
export const YAW_RANGE: [number, number] = [
  (8 * Math.PI) / 180,
  (82 * Math.PI) / 180,
];
export const ELEV_RANGE: [number, number] = [
  (18 * Math.PI) / 180,
  (62 * Math.PI) / 180,
];

export type SkylineCamera = {
  cs: number;
  sn: number;
  se: number;
  ce: number;
};

/**
 * e = 0 -> top-down flat 2D heatmap;
 * e = 1 -> 3D isometric skyline. Drag yaw/elev offsets scale by e so 2D view never tilts.
 */
export const skylineCamera = (
  e: number,
  dYaw = 0,
  dElev = 0,
): SkylineCamera => {
  const yaw = Math.min(YAW_RANGE[1], Math.max(0, lerp(0, YAW_3D + dYaw, e)));
  const elev = lerp(
    Math.PI / 2,
    Math.min(ELEV_RANGE[1], Math.max(ELEV_RANGE[0], ELEV_3D + dElev)),
    e,
  );
  return {
    cs: Math.cos(yaw),
    sn: Math.sin(yaw),
    se: Math.sin(elev),
    ce: Math.cos(elev),
  };
};
