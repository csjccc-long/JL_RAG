import { useEffect, useRef } from 'react';
import type { BoxModel, Camera3D, Point } from './model';

interface FloorPetalsProps {
  camera: Camera3D;
  viewW: number;
  viewH: number;
  wallZ: number;
  obstacles: BoxModel[];
}

interface Petal {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  roll: number;
  vyaw: number;
  vpitch: number;
  vroll: number;
  size: number;
  aspect: number;
  lightness: number;
  paletteIndex: number;
  shape: 0 | 1 | 2;
  curl: number;
  phase: number;
}

interface WakeImpulse {
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  age: number;
  maxAge: number;
}

/* Harmonized petal palettes (strictly no yellow):
   soft sakura/blush rose, pearlescent ivory white, pale periwinkle blue (echoing
   the homepage bloom), and subtle sage mist. */
const PALETTE_LIGHT = [
  { base: '#f2a2b0', tip: '#fddce2', vein: 'rgba(255,255,255,0.58)', rim: 'rgba(176,84,102,0.14)' }, // sakura blush
  { base: '#f7c5cf', tip: '#fee9ee', vein: 'rgba(255,255,255,0.62)', rim: 'rgba(168,94,110,0.12)' }, // pale rose
  { base: '#9bb8f5', tip: '#d8e5ff', vein: 'rgba(255,255,255,0.58)', rim: 'rgba(64,96,176,0.16)' }, // periwinkle blue
  { base: '#f7f7f2', tip: '#ffffff', vein: 'rgba(208,210,214,0.48)', rim: 'rgba(116,118,122,0.18)' }, // warm ivory
  { base: '#c4dfd0', tip: '#e7f5ed', vein: 'rgba(255,255,255,0.52)', rim: 'rgba(68,116,88,0.14)' }, // pale sage
];

const PALETTE_DARK = [
  { base: '#d98899', tip: '#f3c2cc', vein: 'rgba(255,238,242,0.36)', rim: 'rgba(0,0,0,0.32)' }, // dusty sakura
  { base: '#e5aeb9', tip: '#f8dce2', vein: 'rgba(255,244,246,0.4)', rim: 'rgba(0,0,0,0.3)' }, // mist rose
  { base: '#6f96eb', tip: '#b8cffc', vein: 'rgba(235,244,255,0.4)', rim: 'rgba(0,0,0,0.34)' }, // sapphire periwinkle
  { base: '#d8d9d6', tip: '#f2f2ef', vein: 'rgba(255,255,255,0.4)', rim: 'rgba(0,0,0,0.34)' }, // moonlit white
  { base: '#85baa0', tip: '#bce0ce', vein: 'rgba(235,255,245,0.34)', rim: 'rgba(0,0,0,0.3)' }, // soft sage
];

const mulberry32 = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

interface ObstacleBox {
  x: number;
  z: number;
  h: number;
  halfW: number;
  halfD: number;
  cos: number;
  sin: number;
  hullSvg: Point[];
}

const cross2D = (o: Point, a: Point, b: Point) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

const convexHull2D = (pts: Point[]): Point[] => {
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

const pointInConvex = (pt: Point, poly: Point[]) => {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (cross2D(a, b, pt) < -2.0) return false;
  }
  return true;
};

const buildObstacles = (boxes: BoxModel[], camera: Camera3D): ObstacleBox[] =>
  boxes.map((b) => {
    const yaw = b.yaw ?? 0;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const base = b.y0 ?? 0;
    const corners: Point[] = [];
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        for (const y of [base, base + b.h]) {
          const lx = (sx * b.w) / 2;
          const lz = (sz * b.d) / 2;
          corners.push(camera.project(b.x + lx * cos - lz * sin, y, b.z + lx * sin + lz * cos));
        }
      }
    }
    return {
      x: b.x,
      z: b.z,
      h: b.h,
      halfW: b.w * 0.5 + 0.22,
      halfD: b.d * 0.5 + 0.22,
      cos,
      sin,
      hullSvg: convexHull2D(corners),
    };
  });

const insideObstacle = (x: number, z: number, obs: ObstacleBox[]) => {
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i];
    const dx = x - o.x;
    const dz = z - o.z;
    const lx = dx * o.cos + dz * o.sin;
    const lz = -dx * o.sin + dz * o.cos;
    if (Math.abs(lx) < o.halfW && Math.abs(lz) < o.halfD) return o;
  }
  return null;
};

const isOccludedByAnyBox = (
  x: number,
  y: number,
  z: number,
  svgPt: Point,
  obs: ObstacleBox[],
) => {
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i];
    /* If petal lies behind the box's front plane and within its projected silhouette */
    if (z > o.z - o.halfD * 0.35 && y < o.h * 0.92 && pointInConvex(svgPt, o.hullSvg)) {
      return true;
    }
  }
  return false;
};

const createPetals = (obs: ObstacleBox[], camera: Camera3D): Petal[] => {
  const rand = mulberry32(20261210);
  const petals: Petal[] = [];

  const colorPool = [0, 0, 0, 1, 1, 2, 2, 2, 3, 3, 3, 4];

  /* Balanced organic scatter across left, center, and right foreground floor + open aisles */
  const clusters = [
    { cx: -5.6, cz: 14.0, rx: 2.8, rz: 2.2, n: 10 },
    { cx: -2.4, cz: 12.8, rx: 2.6, rz: 1.8, n: 10 },
    { cx: 0.6, cz: 12.6, rx: 2.8, rz: 1.8, n: 10 },
    { cx: 3.6, cz: 13.4, rx: 2.8, rz: 2.0, n: 10 },
    { cx: -0.6, cz: 18.0, rx: 2.4, rz: 1.5, n: 6 },
    { cx: 5.8, cz: 14.8, rx: 2.2, rz: 1.8, n: 6 },
  ];

  for (const cl of clusters) {
    let placed = 0;
    let guard = 0;
    while (placed < cl.n && guard < cl.n * 12) {
      guard += 1;
      const angle = rand() * Math.PI * 2;
      const radius = Math.sqrt(rand());
      const x = cl.cx + Math.cos(angle) * cl.rx * radius;
      const z = cl.cz + Math.sin(angle) * cl.rz * radius;
      if (z < 10.7 || z > 20.6) continue;
      if (insideObstacle(x, z, obs)) continue;
      const svgPt = camera.project(x, 0, z);
      if (isOccludedByAnyBox(x, 0, z, svgPt, obs)) continue;

      petals.push({
        x,
        y: 0,
        z,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: rand() * Math.PI * 2,
        pitch: 0,
        roll: 0,
        vyaw: 0,
        vpitch: 0,
        vroll: 0,
        size: 0.115 + rand() * 0.085,
        aspect: 0.72 + rand() * 0.22,
        lightness: 0.82 + rand() * 0.36,
        paletteIndex: colorPool[Math.floor(rand() * colorPool.length)],
        shape: (Math.floor(rand() * 3) as 0 | 1 | 2),
        curl: (rand() - 0.5) * 0.22,
        phase: rand() * Math.PI * 2,
      });
      placed += 1;
    }
  }

  return petals;
};

/* Draw a soft, rounded camellia / sakura petal silhouette centered at (0, 0) */
const tracePetalPath = (
  ctx: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  shape: 0 | 1 | 2,
  curl: number,
) => {
  ctx.beginPath();
  if (shape === 0) {
    // Heart-notched blossom petal
    ctx.moveTo(-rx * 0.92, 0);
    ctx.bezierCurveTo(-rx * 0.48, -ry * 1.12, rx * 0.52, -ry * 1.18, rx * 0.96, -ry * 0.34);
    ctx.quadraticCurveTo(rx * 0.72, curl * ry, rx * 0.96, ry * 0.34);
    ctx.bezierCurveTo(rx * 0.52, ry * 1.18, -rx * 0.48, ry * 1.12, -rx * 0.92, 0);
  } else if (shape === 1) {
    // Plump rounded camellia petal
    ctx.moveTo(-rx * 0.95, 0);
    ctx.bezierCurveTo(-rx * 0.45, -ry * 1.15, rx * 0.78, -ry * 1.08, rx, curl * ry);
    ctx.bezierCurveTo(rx * 0.78, ry * 1.08, -rx * 0.45, ry * 1.15, -rx * 0.95, 0);
  } else {
    // Gently cupped organic petal
    ctx.moveTo(-rx * 0.92, ry * 0.06);
    ctx.bezierCurveTo(-rx * 0.36, -ry * 1.22, rx * 0.68, -ry * 1.0, rx * 0.98, -ry * 0.14);
    ctx.bezierCurveTo(rx * 0.76, ry * 1.02, -rx * 0.32, ry * 1.08, -rx * 0.92, ry * 0.06);
  }
  ctx.closePath();
};

export function FloorPetals({
  camera,
  viewW,
  viewH,
  wallZ,
  obstacles,
}: FloorPetalsProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const obsList = buildObstacles(obstacles, camera);
    const petals = createPetals(obsList, camera);
    const wakes: WakeImpulse[] = [];

    let width = 1;
    let height = 1;
    let dpr = 1;
    let sliceScale = 1;
    let sliceOffX = 0;
    let sliceOffY = 0;

    const syncMetrics = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      sliceScale = Math.max(width / viewW, height / viewH);
      sliceOffX = (width - viewW * sliceScale) * 0.5;
      sliceOffY = (height - viewH * sliceScale) * 0.5;
    };

    const svgToCanvas = (sx: number, sy: number) => ({
      x: sliceOffX + sx * sliceScale,
      y: sliceOffY + sy * sliceScale,
    });

    const clientToFloor = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const cx = clientX - rect.left;
      const cy = clientY - rect.top;
      const svgX = (cx - sliceOffX) / sliceScale;
      const svgY = (cy - sliceOffY) / sliceScale;
      return camera.unprojectFloor(svgX, svgY);
    };

    let lastPtr: { x: number; z: number; t: number } | null = null;
    let activeMotion = true;
    let rafId = 0;
    let lastTime = performance.now();

    const onPointerMove = (e: PointerEvent) => {
      if (reduced) return;
      const floorPt = clientToFloor(e.clientX, e.clientY);
      const now = performance.now();
      if (!floorPt || floorPt.z < 9.2 || floorPt.z > wallZ + 1.0) {
        lastPtr = null;
        return;
      }

      if (lastPtr) {
        const dtSec = Math.max(0.012, (now - lastPtr.t) / 1000);
        if (dtSec < 0.14) {
          const dx = floorPt.x - lastPtr.x;
          const dz = floorPt.z - lastPtr.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.018 && dist < 4.5) {
            const vx = Math.max(-12, Math.min(12, dx / dtSec));
            const vz = Math.max(-12, Math.min(12, dz / dtSec));
            const speed = Math.hypot(vx, vz);
            if (speed > 0.4) {
              wakes.push({
                x: floorPt.x,
                z: floorPt.z,
                vx,
                vz,
                speed,
                age: 0,
                maxAge: 0.22,
              });
              if (wakes.length > 10) wakes.shift();
              activeMotion = true;
            }
          }
        }
      }
      lastPtr = { x: floorPt.x, z: floorPt.z, t: now };
    };

    const onPointerLeave = () => {
      lastPtr = null;
    };

    const resolveObstacle = (p: Petal) => {
      for (let i = 0; i < obsList.length; i++) {
        const o = obsList[i];
        const dx = p.x - o.x;
        const dz = p.z - o.z;
        const lx = dx * o.cos + dz * o.sin;
        const lz = -dx * o.sin + dz * o.cos;
        if (Math.abs(lx) < o.halfW && Math.abs(lz) < o.halfD) {
          const penX = o.halfW - Math.abs(lx);
          const penZ = o.halfD - Math.abs(lz);
          let nx = 0;
          let nz = 0;
          let push = 0;
          if (penX < penZ) {
            const sx = lx >= 0 ? 1 : -1;
            nx = sx * o.cos;
            nz = sx * o.sin;
            push = penX + 0.02;
          } else {
            const sz = lz >= 0 ? 1 : -1;
            nx = -sz * o.sin;
            nz = sz * o.cos;
            push = penZ + 0.02;
          }
          p.x += nx * push;
          p.z += nz * push;
          const vn = p.vx * nx + p.vz * nz;
          if (vn < 0) {
            p.vx -= 1.25 * vn * nx;
            p.vz -= 1.25 * vn * nz;
          }
        }
      }

      if (p.z > wallZ - 0.5) {
        p.z = wallZ - 0.5;
        if (p.vz > 0) p.vz *= -0.3;
      }
      if (p.z < 10.4) {
        p.z = 10.4;
        if (p.vz < 0) p.vz *= -0.3;
      }
      if (p.x < -8.6) {
        p.x = -8.6;
        if (p.vx < 0) p.vx *= -0.3;
      }
      if (p.x > 8.6) {
        p.x = 8.6;
        if (p.vx > 0) p.vx *= -0.3;
      }
    };

    const stepPhysics = (dt: number) => {
      for (let i = wakes.length - 1; i >= 0; i--) {
        wakes[i].age += dt;
        if (wakes[i].age >= wakes[i].maxAge) {
          wakes.splice(i, 1);
        }
      }

      let anyMoving = wakes.length > 0;

      for (let i = 0; i < petals.length; i++) {
        const p = petals[i];

        let ax = 0;
        let ay = 0;
        let az = 0;
        let torqueYaw = 0;
        let torquePitch = 0;
        let torqueRoll = 0;

        /* Accumulate invisible pointer airflow (softly capped so swift sweeps
           feel like a natural studio breeze rather than a hurricane). */
        for (let w = 0; w < wakes.length; w++) {
          const wk = wakes[w];
          const life = 1 - wk.age / wk.maxAge;
          const dx = p.x - wk.x;
          const dz = p.z - wk.z;
          const distSq = dx * dx + dz * dz;
          const radius = 2.0 + Math.min(1.1, wk.speed * 0.08);
          if (distSq > radius * radius) continue;

          const falloff = Math.exp(-distSq / (2 * (radius * 0.44) * (radius * 0.44))) * life;
          const invSpd = 1 / Math.max(0.001, wk.speed);
          const dirX = wk.vx * invSpd;
          const dirZ = wk.vz * invSpd;

          const side = dx * dirZ - dz * dirX;
          const sideSign = side >= 0 ? 1 : -1;

          const pushGain = 0.98 * p.lightness * falloff;
          ax += wk.vx * pushGain;
          az += wk.vz * pushGain;

          const swirlGain = Math.min(wk.speed, 10) * 0.36 * p.lightness * falloff;
          ax += -dirZ * sideSign * swirlGain;
          az += dirX * sideSign * swirlGain;

          if (wk.speed > 2.2) {
            const liftPower = Math.min(5.6, (wk.speed - 1.8) * 0.68) * p.lightness * falloff;
            ay += liftPower;
            torquePitch += sideSign * liftPower * 1.5;
            torqueRoll += (dirX - dirZ) * liftPower * 1.2;
          }

          torqueYaw += sideSign * Math.min(wk.speed, 10) * 0.55 * falloff;
        }

        // Clamp total aerodynamic acceleration for graceful realism
        const aHoriz = Math.hypot(ax, az);
        if (aHoriz > 14.0) {
          const s = 14.0 / aHoriz;
          ax *= s;
          az *= s;
        }
        ay = Math.min(ay, 10.5);

        p.vx += ax * dt;
        p.vy += ay * dt;
        p.vz += az * dt;

        // Soft speed ceiling
        const vH = Math.hypot(p.vx, p.vz);
        if (vH > 4.6) {
          const s = 4.6 / vH;
          p.vx *= s;
          p.vz *= s;
        }
        p.vy = Math.min(p.vy, 2.35);

        p.vyaw += Math.max(-8, Math.min(8, torqueYaw)) * dt;
        p.vpitch += Math.max(-7, Math.min(7, torquePitch)) * dt;
        p.vroll += Math.max(-7, Math.min(7, torqueRoll)) * dt;

        const airborne = p.y > 0.002 || p.vy > 0.04;

        if (airborne) {
          p.phase += dt * (4.4 + Math.hypot(p.vx, p.vz) * 0.9);
          const flutter = Math.sin(p.phase) * 0.48 * p.lightness;
          p.vx += flutter * Math.cos(p.yaw) * dt;
          p.vz += flutter * Math.sin(p.yaw) * dt;

          p.vy += -5.4 * dt; // crisp yet buoyant gravity
          const airDragH = Math.exp(-1.95 * dt);
          const airDragV = Math.exp(-2.8 * dt);
          p.vx *= airDragH;
          p.vz *= airDragH;
          p.vy *= p.vy < 0 ? airDragV : Math.exp(-1.4 * dt);

          p.x += p.vx * dt;
          p.y = Math.min(1.65, p.y + p.vy * dt);
          p.z += p.vz * dt;

          p.yaw += p.vyaw * dt;
          p.pitch += p.vpitch * dt;
          p.roll += p.vroll * dt;
          const rotDrag = Math.exp(-2.4 * dt);
          p.vyaw *= rotDrag;
          p.vpitch *= rotDrag;
          p.vroll *= rotDrag;

          if (p.y <= 0) {
            p.y = 0;
            p.vy = 0;
            p.vx *= 0.58;
            p.vz *= 0.58;
            p.vpitch *= 0.2;
            p.vroll *= 0.2;
          }
          anyMoving = true;
        } else {
          const speedH = Math.hypot(p.vx, p.vz);
          if (
            speedH > 0.006 ||
            Math.abs(p.vyaw) > 0.01 ||
            Math.abs(p.pitch) > 0.01 ||
            Math.abs(p.roll) > 0.01
          ) {
            p.x += p.vx * dt;
            p.z += p.vz * dt;
            p.yaw += p.vyaw * dt;

            const groundDrag = Math.exp(-4.8 * dt);
            p.vx *= groundDrag;
            p.vz *= groundDrag;
            p.vyaw *= Math.exp(-5.6 * dt);

            const settle = Math.exp(-8.5 * dt);
            p.pitch *= settle;
            p.roll *= settle;
            p.vpitch = 0;
            p.vroll = 0;

            if (Math.hypot(p.vx, p.vz) < 0.006) {
              p.vx = 0;
              p.vz = 0;
            }
            if (Math.abs(p.vyaw) < 0.01) p.vyaw = 0;
            anyMoving = true;
          }
        }

        if (p.y < 1.35) {
          resolveObstacle(p);
        }
      }

      activeMotion = anyMoving;
    };

    const draw = () => {
      const isDark = document.documentElement.classList.contains('dark');
      const palette = isDark ? PALETTE_DARK : PALETTE_LIGHT;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const sorted = [...petals].sort((a, b) => b.z - a.z);

      for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i];
        const bodySvg = camera.project(p.x, p.y, p.z);

        /* Respect 3D depth occlusion behind cabinets & showcase units */
        if (isOccludedByAnyBox(p.x, p.y, p.z, bodySvg, obsList)) continue;

        const col = palette[p.paletteIndex];
        const shadowSvg = camera.project(p.x + p.y * 0.14, 0, p.z + p.y * 0.08);
        const sh = svgToCanvas(shadowSvg.x, shadowSvg.y);
        const bd = svgToCanvas(bodySvg.x, bodySvg.y);

        const depth = Math.max(1.2, camera.depthAt(p.z));
        const pxScale = (camera.focal / depth) * sliceScale;
        const rx = p.size * pxScale;
        const tiltFlat = Math.sin(camera.tilt);
        const airTumble = Math.abs(Math.cos(p.pitch)) * 0.42 + 0.58;
        const ryBase = rx * p.aspect;
        const ryGround = ryBase * tiltFlat;
        const ry = p.y > 0.01 ? ryBase * Math.max(0.35, airTumble) : ryGround;

        const screenYaw = p.yaw + camera.yaw;

        // 1. Soft floor shadow (only if shadow itself isn't occluded by a foreground box)
        if (!isOccludedByAnyBox(p.x, 0, p.z, shadowSvg, obsList)) {
          const heightFade = Math.max(0.14, 1 - p.y * 0.52);
          const shadowExpand = 1 + p.y * 0.34;
          ctx.save();
          ctx.translate(sh.x, sh.y + (p.y <= 0.01 ? 1.3 : 0));
          ctx.rotate(screenYaw);
          ctx.scale(shadowExpand, shadowExpand);
          tracePetalPath(ctx, rx * 1.04, ryGround * 1.08, p.shape, p.curl);
          ctx.fillStyle = isDark
            ? `rgba(0, 0, 0, ${(0.44 * heightFade).toFixed(3)})`
            : `rgba(52, 50, 44, ${(0.17 * heightFade).toFixed(3)})`;
          ctx.fill();
          ctx.restore();
        }

        // 2. Petal body with soft light gradient & central vein
        ctx.save();
        ctx.translate(bd.x, bd.y);
        ctx.rotate(screenYaw + p.roll * 0.42);
        tracePetalPath(ctx, rx, ry, p.shape, p.curl);

        const grad = ctx.createLinearGradient(-rx, -ry * 0.6, rx, ry * 0.6);
        grad.addColorStop(0, col.base);
        grad.addColorStop(1, col.tip);
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.strokeStyle = col.rim;
        ctx.lineWidth = Math.max(0.55, rx * 0.055);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(-rx * 0.68, 0);
        ctx.quadraticCurveTo(0, p.curl * ry * 0.5, rx * 0.58, p.curl * ry * 0.22);
        ctx.strokeStyle = col.vein;
        ctx.lineWidth = Math.max(0.5, rx * 0.045);
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.restore();
      }
    };

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      const dt = Math.min(0.04, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      if (activeMotion) {
        stepPhysics(dt);
        draw();
      }
    };

    syncMetrics();
    draw();
    lastTime = performance.now();
    rafId = window.requestAnimationFrame(tick);

    const observer = new ResizeObserver(() => {
      syncMetrics();
      draw();
    });
    observer.observe(canvas);

    const themeObserver = new MutationObserver(() => {
      draw();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave);

    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__ksPetals = {
        count: () => petals.length,
        getSnapshot: () =>
          petals.slice(0, 8).map((p) => ({
            x: Number(p.x.toFixed(2)),
            y: Number(p.y.toFixed(2)),
            z: Number(p.z.toFixed(2)),
            spd: Number(Math.hypot(p.vx, p.vy, p.vz).toFixed(2)),
          })),
      };
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      themeObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [camera, viewW, viewH, wallZ, obstacles]);

  return <canvas className="ks-hall__petals" ref={canvasRef} aria-hidden="true" />;
}
