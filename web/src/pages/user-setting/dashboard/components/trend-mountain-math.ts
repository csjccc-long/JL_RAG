/*
 * 3D Perspective & Pop-Up Book Hinge Projection Math:
 * - Seamlessly transitions camera from flat 2D front view (e = 0) to
 *   interactive 3D pop-up diorama vista (e = 1) with free user orbit.
 * - Provides elastic spring-back hinge easing so each cutout mountain card
 *   stands up sequentially like a handcrafted Chinese landscape pop-up book.
 */

export const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0);

export const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v;

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export const easeInOutCubic = (x: number) => {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

export const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);

export const easeOutQuart = (x: number) => 1 - Math.pow(1 - clamp01(x), 4);

/**
 * 立体书折页弹性立起缓动（带轻微纸艺回弹过冲 1.07 → 1.0，手感极其真实！）
 */
export const easeOutBackPop = (x: number) => {
  const t = clamp01(x);
  const c1 = 1.52;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** 默认 3D 立体书黄金视角（略带微偏航与俯瞰仰角，展现纸页层次与前后空间视差） */
export const MOUNTAIN_YAW_3D = -0.16; // ≈ -9.2°
export const MOUNTAIN_ELEV_3D = (20 * Math.PI) / 180; // 20° 俯瞰立体书
export const MOUNTAIN_YAW_RANGE: [number, number] = [-0.72, 0.72];
export const MOUNTAIN_ELEV_RANGE: [number, number] = [
  (8 * Math.PI) / 180,
  (48 * Math.PI) / 180,
];

export type MountainCamera = {
  cy: number;
  sy: number;
  ce: number;
  se: number;
  persp: number;
};

export function mountainCamera(
  e: number,
  dYaw = 0,
  dElev = 0,
): MountainCamera {
  const targetYaw = clamp(
    MOUNTAIN_YAW_3D + dYaw,
    MOUNTAIN_YAW_RANGE[0],
    MOUNTAIN_YAW_RANGE[1],
  );
  const targetElev = clamp(
    MOUNTAIN_ELEV_3D + dElev,
    MOUNTAIN_ELEV_RANGE[0],
    MOUNTAIN_ELEV_RANGE[1],
  );
  const yaw = lerp(0, targetYaw, e);
  const elev = lerp(0, targetElev, e);
  return {
    cy: Math.cos(yaw),
    sy: Math.sin(yaw),
    ce: Math.cos(elev),
    se: Math.sin(elev),
    persp: 0.22 * e,
  };
}

export function projectMountain(
  cam: MountainCamera,
  x: number,
  y: number,
  z: number,
) {
  const rx = x * cam.cy - y * cam.sy;
  const ry = x * cam.sy + y * cam.cy;
  const pyOrtho = -z * cam.ce + ry * cam.se;
  const depth = ry * cam.ce + z * cam.se;
  const denom = Math.max(0.56, 1 - depth * cam.persp);
  const pScale = 1 / denom;
  return {
    px: rx * pScale,
    py: pyOrtho * pScale,
    depth,
    pScale,
  };
}
