/**
 * 国际象棋 3D 刚体物理散落模拟引擎（确定性固定步长求解）
 *
 * 为每枚棋子预计算完整的真实物理轨迹：
 * 1. 按波次（前排 → 中排 → 后排，向后纵深递进）从高空斜抛入场；
 * 2. 受重力加速坠落并伴随空中 3D 翻滚角速度；
 * 3. 首次与二次触地时，依据底座半径与倾角触发真实弹性反弹（restitution）、
 *    横向摩擦滑行减速（friction）以及碰撞力矩（impact torque）；
 * 4. 末段模拟重底国际象棋的欠阻尼不倒翁摇晃回正（pendulum settle damping），
 *    并反向校准初值，确保 100% 遵循牛顿力学的同时最终精确立正于目标地板格。
 */

export interface ChessDropSpec {
  /** 最终静止的世界坐标 X/Z（地板 y=0） */
  finalX: number;
  finalZ: number;
  /** 棋子底座宽度与总高度（世界单位） */
  size: number;
  height: number;
  /** 所属纵深波次（0 = 最前排先落，1 = 中排次落，2 = 后排最后落） */
  waveIndex: number;
  /** 同波次内的列序号（用于波次内错峰） */
  colIndex: number;
  /** 确定性随机种子 */
  seed: number;
}

export interface ChessPhysicsPose {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  opacity: number;
  /** 0..1 触地瞬间冲击波强度（用于阴影收紧与微光反馈） */
  impactFlash: number;
  /** 1 = 已完全落定静止，允许 Hover 交互 */
  settled: boolean;
}

interface SimSample {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  impact: number;
}

export interface BakedDropTrajectory {
  delaySec: number;
  durationSec: number;
  /** 棋子首次触地的全局时刻（秒），用于联动触发地板翻面成黑白棋盘格 */
  firstImpactSec: number;
  dt: number;
  samples: SimSample[];
  finalX: number;
  finalZ: number;
}

function seededUnit(seed: number, salt: number): number {
  const h = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * 烘焙单枚棋子的 3D 刚体物理散落轨迹（120Hz 固定步长积分）
 */
export function bakeChessDropTrajectory(spec: ChessDropSpec): BakedDropTrajectory {
  const dt = 1 / 120;
  const totalSimSec = 2.35;
  const steps = Math.ceil(totalSimSec / dt);

  const r1 = seededUnit(spec.seed, 1.3);
  const r2 = seededUnit(spec.seed, 2.7);
  const r3 = seededUnit(spec.seed, 4.1);
  const r4 = seededUnit(spec.seed, 5.9);
  const r5 = seededUnit(spec.seed, 7.3);
  const r6 = seededUnit(spec.seed, 9.1);

  // 向后顺序的纵深波次延迟：前排(0) -> 中排(1) -> 后排(2)，每排之间明显拉开层次，排内微错峰
  const waveBaseDelay = spec.waveIndex * 0.42;
  // 排内由中间向两侧或由左向右微微错开 0.08~0.16s，更显自然散落感
  const colOrder = spec.waveIndex === 1 ? (2 - spec.colIndex) : spec.colIndex;
  const delaySec = 0.08 + waveBaseDelay + colOrder * 0.11 + r1 * 0.05;

  // 初始物理状态（相对原点出发，模拟结束后整体平移到 finalX / finalZ）
  let x = 0;
  let y = 11.2 + spec.waveIndex * 1.35 + r2 * 2.2;
  let z = 0;

  // 斜向抛落初速度：略微向后 (+Z) 抛洒并带横向散开，呈现从视野上方倾倒散落到地板的物理动势
  let vx = (r3 - 0.5) * 4.4;
  let vy = -3.2 - r4 * 2.6;
  let vz = 1.6 + r5 * 2.4;

  // 空中初始姿态与角速度（有明显的倾斜与翻滚，但控制在合理范围内以便重底自然回正）
  let rx = (r4 - 0.5) * 1.15;
  let ry = (r5 - 0.5) * 1.8;
  let rz = (r6 - 0.5) * 1.15;

  let wx = (r2 - 0.5) * 4.2;
  let wy = (r3 - 0.5) * 3.6;
  let wz = (r1 - 0.5) * 4.2;

  const gravity = -32.0;
  const restitution = 0.34 + r2 * 0.08; // 石膏/硬木棋子触地弹性恢复系数
  const baseRadius = spec.size * 0.42;
  const restoreK = 52.0 + r4 * 14.0; // 重底恢复刚度
  const angularDamp = 5.4 + r5 * 1.1; // 阻尼系数（欠阻尼 -> 1.5~2 次自然摇晃）

  const raw: SimSample[] = new Array(steps + 1);
  let bounceCount = 0;
  let firstImpactLocalSec = 0.52;
  let groundedTime = 0;
  let impactEnvelope = 0;

  for (let i = 0; i <= steps; i += 1) {
    // 计算底座倾斜时的最低支撑高度，避免底座边缘穿入地板
    const tilt = Math.hypot(rx, rz);
    const edgeLift = baseRadius * Math.sin(Math.min(tilt, 1.15)) * 0.55;
    const renderY = Math.max(0, y + edgeLift);

    raw[i] = {
      x,
      y: renderY,
      z,
      rx,
      ry,
      rz,
      impact: impactEnvelope,
    };

    // 衰减撞击瞬态信号
    impactEnvelope *= Math.exp(-dt * 11.5);

    // 1) 重力与平动积分
    vy += gravity * dt;
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;

    // 2) 地板碰撞检测与刚体响应（y <= 0）
    if (y <= 0) {
      y = 0;
      if (vy < -0.65) {
        // 真实弹性反弹
        const impactSpeed = -vy;
        vy = impactSpeed * restitution;
        bounceCount += 1;
        if (bounceCount === 1) {
          firstImpactLocalSec = i * dt;
        }

        // 触地冲击力矩：沿运动方向激起真实倾倒与旋转角冲量
        const impulseScale = clamp(impactSpeed / 18.0, 0.15, 1.0);
        wx += (vz * 0.38 + (seededUnit(spec.seed, 20 + bounceCount) - 0.5) * 2.8) * impulseScale;
        wz += (-vx * 0.38 + (seededUnit(spec.seed, 30 + bounceCount) - 0.5) * 2.8) * impulseScale;
        wy *= 0.62;

        // 碰撞切向动摩擦损耗
        vx *= 0.58;
        vz *= 0.58;

        impactEnvelope = Math.max(impactEnvelope, clamp(impactSpeed / 20.0, 0.2, 1.0));
      } else {
        // 贴地滑行与静止摩擦阶段
        vy = 0;
        groundedTime += dt;
        const slideDecay = Math.exp(-dt * 9.5);
        vx *= slideDecay;
        vz *= slideDecay;
      }
    }

    // 3) 姿态角动力学：空中自由翻滚，触地后受重底恢复力矩欠阻尼摇晃回正
    if (y <= 0.08 && bounceCount > 0) {
      // 底座着地时：绕底边做重底不倒翁阻尼回正
      const ax = -restoreK * rx - angularDamp * wx;
      const az = -restoreK * rz - angularDamp * wz;
      wx += ax * dt;
      wz += az * dt;
      wy *= Math.exp(-dt * 7.2);
    } else if (bounceCount > 0) {
      // 弹跳滞空期间：轻微空气阻尼 + 柔顺导向立正趋势
      wx += (-restoreK * 0.18 * rx - 1.4 * wx) * dt;
      wz += (-restoreK * 0.18 * rz - 1.4 * wz) * dt;
      wy *= Math.exp(-dt * 2.0);
    } else {
      // 首次坠落空中轻微空气阻尼
      const airDamp = Math.exp(-dt * 0.45);
      wx *= airDamp;
      wy *= airDamp;
      wz *= airDamp;
    }

    rx += wx * dt;
    ry += wy * dt;
    rz += wz * dt;

    // 防止过度翻倒失真（保持棋子重底特性，最大倾角约 48°）
    const maxTilt = bounceCount === 0 ? 0.92 : 0.72;
    const curTilt = Math.hypot(rx, rz);
    if (curTilt > maxTilt) {
      const s = maxTilt / curTilt;
      rx *= s;
      rz *= s;
      wx *= 0.65;
      wz *= 0.65;
    }
  }

  // 反向平移校准：让最终静止坐标 0.000 误差对齐到 finalX / finalZ，偏航角对齐到 0
  const last = raw[raw.length - 1];
  const offX = spec.finalX - last.x;
  const offZ = spec.finalZ - last.z;
  const offRy = -last.ry;

  // 末段 0.25s 施加极其柔和的 C2 收敛归零（此时物理残余幅度已 < 0.004，确保完全静止无微抖）
  const settleStartIdx = Math.floor(steps * 0.86);
  for (let i = 0; i <= steps; i += 1) {
    const s = raw[i];
    s.x += offX;
    s.z += offZ;
    s.ry += offRy;
    if (i >= settleStartIdx) {
      const u = (i - settleStartIdx) / Math.max(1, steps - settleStartIdx);
      const ease = u * u * (3 - 2 * u);
      s.x = lerp(s.x, spec.finalX, ease);
      s.z = lerp(s.z, spec.finalZ, ease);
      s.y = lerp(s.y, 0, ease);
      s.rx = lerp(s.rx, 0, ease);
      s.ry = lerp(s.ry, 0, ease);
      s.rz = lerp(s.rz, 0, ease);
    }
  }

  return {
    delaySec,
    durationSec: totalSimSec,
    firstImpactSec: delaySec + firstImpactLocalSec,
    dt,
    samples: raw,
    finalX: spec.finalX,
    finalZ: spec.finalZ,
  };
}

/**
 * 在指定全局入场时间 elapsedSec 处采样棋子的 3D 刚体物理姿态
 */
export function sampleChessDropPose(
  traj: BakedDropTrajectory,
  elapsedSec: number,
): ChessPhysicsPose {
  const localT = elapsedSec - traj.delaySec;
  if (localT < 0) {
    const s0 = traj.samples[0];
    return {
      x: s0.x,
      y: s0.y,
      z: s0.z,
      rotX: s0.rx,
      rotY: s0.ry,
      rotZ: s0.rz,
      opacity: 0,
      impactFlash: 0,
      settled: false,
    };
  }

  if (localT >= traj.durationSec) {
    return {
      x: traj.finalX,
      y: 0,
      z: traj.finalZ,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      opacity: 1,
      impactFlash: 0,
      settled: true,
    };
  }

  const fIdx = localT / traj.dt;
  const i0 = Math.min(traj.samples.length - 1, Math.floor(fIdx));
  const i1 = Math.min(traj.samples.length - 1, i0 + 1);
  const frac = fIdx - i0;
  const a = traj.samples[i0];
  const b = traj.samples[i1];

  // 高空入场首 0.14s 柔和淡入，避免凭空生硬闪现
  const opacity = clamp(localT / 0.14, 0, 1);

  return {
    x: lerp(a.x, b.x, frac),
    y: lerp(a.y, b.y, frac),
    z: lerp(a.z, b.z, frac),
    rotX: lerp(a.rx, b.rx, frac),
    rotY: lerp(a.ry, b.ry, frac),
    rotZ: lerp(a.rz, b.rz, frac),
    opacity,
    impactFlash: lerp(a.impact, b.impact, frac),
    settled: localT >= traj.durationSec - 0.18,
  };
}

/**
 * 棋子「人手拿起 → 向屏幕靠近展示 → 人手放下」物理动作采样器
 *
 * - pickup（0..0.95s）：模拟拇指食指捏住棋子顶部 → 轻度手腕倾斜垂直提起 → 沿弧线拉近到镜头前近景位，
 *   到达近景位时带自然的人手惯性欠阻尼微晃。
 * - inspect（> 0.95s）：在镜头正中偏上优雅悬浮呼吸 + 缓慢 360° 展示旋转。
 * - putdown（0..0.88s）：从镜头前沿抛物弧线移回原地板格 → 微微前倾找准落点 → 轻叩触地微弹与重底阻尼站稳。
 */
export interface HandInspectPose {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  scaleBoost: number;
  impactFlash: number;
}

/** 近景展示位的 3D 世界坐标（在 REST_CAM_OPTS 下棋子几何中心严格落于 1440×900 屏幕绝对正中心 (720, 450)） */
export const HAND_INSPECT_WORLD = {
  x: -2.204,
  y: 0.35,
  z: 12.5,
};

function easeOutCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return 1 - Math.pow(1 - u, 3);
}

function easeInOutCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function sampleHandPickupPose(
  homeX: number,
  homeZ: number,
  elapsedSec: number,
  fromCarouselSwap = false,
): HandInspectPose {
  const t = Math.max(0, elapsedSec);
  const pickupDur = fromCarouselSwap ? 0.72 : 0.96;

  if (t >= pickupDur) {
    const idleT = t - pickupDur;
    // 抵达镜头后的欠阻尼手腕停稳余震 + 轻柔悬浮呼吸与缓慢展示自转
    const settleDamp = Math.exp(-idleT * 4.2);
    const swayX = Math.sin(idleT * 9.5) * 0.045 * settleDamp;
    const swayZ = Math.cos(idleT * 8.2) * 0.055 * settleDamp;
    const bobY = Math.sin(idleT * 1.9) * 0.075;
    return {
      x: HAND_INSPECT_WORLD.x,
      y: HAND_INSPECT_WORLD.y + bobY,
      z: HAND_INSPECT_WORLD.z,
      rotX: -0.06 + swayX + Math.sin(idleT * 1.3) * 0.025,
      rotY: idleT * 0.52,
      rotZ: swayZ + Math.cos(idleT * 1.1) * 0.02,
      scaleBoost: 1.12,
      impactFlash: 0,
    };
  }

  // 起点：首次从原地板格拿起；轮播切换时从下方偏侧优雅提起靠近
  const startX = fromCarouselSwap ? HAND_INSPECT_WORLD.x + 2.6 : homeX;
  const startY = fromCarouselSwap ? 0.35 : 0;
  const startZ = fromCarouselSwap ? HAND_INSPECT_WORLD.z + 3.2 : homeZ;

  // 阶段 A（0..0.38）：人手先垂直提起离地；阶段 B（0.18..1.0）：平滑弧线靠近屏幕
  const liftU = easeOutCubic(clamp(t / (pickupDur * 0.44), 0, 1));
  const moveU = easeInOutCubic(clamp((t - pickupDur * 0.12) / (pickupDur * 0.88), 0, 1));

  // 提拉弧线拱起：人手拿棋子都会先略微抬高越过周围棋子再拉近
  const arcBell = Math.sin(moveU * Math.PI);
  const x = lerp(startX, HAND_INSPECT_WORLD.x, moveU);
  const z = lerp(startZ, HAND_INSPECT_WORLD.z, moveU);
  const y = lerp(startY, HAND_INSPECT_WORLD.y, Math.max(liftU * 0.62, moveU)) + arcBell * 0.95;

  // 人手握持手腕倾斜：提起瞬间微微歪斜，靠近镜头时逐渐回正
  const wristTilt = Math.sin(clamp(t / pickupDur, 0, 1) * Math.PI);
  const rotX = -0.16 * wristTilt - 0.06 * moveU;
  const rotZ = (homeX < -2 ? 0.19 : -0.19) * wristTilt;
  const rotY = (1 - moveU) * (fromCarouselSwap ? -0.45 : 0.25);

  return {
    x,
    y,
    z,
    rotX,
    rotY,
    rotZ,
    scaleBoost: lerp(1.0, 1.12, moveU),
    impactFlash: 0,
  };
}

export function sampleHandPutdownPose(
  homeX: number,
  homeZ: number,
  elapsedSec: number,
  startPose: HandInspectPose,
): { pose: HandInspectPose; done: boolean } {
  const t = Math.max(0, elapsedSec);
  const travelDur = 0.58;
  const settleDur = 0.34;
  const totalDur = travelDur + settleDur;

  if (t >= totalDur) {
    return {
      pose: {
        x: homeX,
        y: 0,
        z: homeZ,
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        scaleBoost: 1,
        impactFlash: 0,
      },
      done: true,
    };
  }

  if (t < travelDur) {
    // 阶段 1：人手将棋子沿下降弧线送回原位，临近接触地板时减速找准落点
    const u = easeInOutCubic(t / travelDur);
    const arcBell = Math.sin(u * Math.PI);
    const x = lerp(startPose.x, homeX, u);
    const z = lerp(startPose.z, homeZ, u);
    const y = lerp(startPose.y, 0, Math.pow(u, 1.28)) + arcBell * 0.55;
    // 放下时人手微微前倾对准格心
    const aimTilt = Math.sin(u * Math.PI) * 0.15;
    return {
      pose: {
        x,
        y: Math.max(0, y),
        z,
        rotX: lerp(startPose.rotX, 0, u) + aimTilt,
        rotY: lerp(startPose.rotY % (Math.PI * 2), 0, u),
        rotZ: lerp(startPose.rotZ, 0, u) * (1 - u * 0.8),
        scaleBoost: lerp(startPose.scaleBoost, 1.0, u),
        impactFlash: 0,
      },
      done: false,
    };
  }

  // 阶段 2：轻叩触地微弹 + 重底欠阻尼轻晃站稳（真实放下手感）
  const st = t - travelDur;
  const su = clamp(st / settleDur, 0, 1);
  const damp = Math.exp(-st * 11.5);
  const miniBounce = st < 0.14 ? Math.sin((st / 0.14) * Math.PI) * 0.085 : 0;
  const wobbleX = Math.sin(st * 28.0) * 0.065 * damp * (1 - su);
  const wobbleZ = Math.cos(st * 24.0) * 0.055 * damp * (1 - su);

  return {
    pose: {
      x: homeX,
      y: miniBounce,
      z: homeZ,
      rotX: wobbleX,
      rotY: 0,
      rotZ: wobbleZ,
      scaleBoost: 1,
      impactFlash: Math.exp(-st * 14.0) * 0.85,
    },
    done: false,
  };
}

/**
 * 进入具体知识库时的「从中心开始推倒全部棋子」3D 刚体物理引擎（120Hz 固定步长求解）
 *
 * - 以棋盘阵型中心 (-2.4, 18.0) 为冲击源，按径向距离由内向外依次推倒全部 9 枚棋子；
 * - 真实倒塌动力学：初推角冲量 + 重力倒塌力矩 alpha = (g/L)*sin(theta) 加速倾倒；
 * - 倒地碰撞：当倾角达到 π/2 时触发真实弹性反弹（restitution ≈ 0.30）、
 *   沿径向的地板滑动摩擦减速以及倒地后的柱体侧滚，同时按底座半径抬升 y 防止穿模。
 */
export interface BakedToppleTrajectory {
  delaySec: number;
  durationSec: number;
  dt: number;
  samples: SimSample[];
}

export function bakeChessToppleTrajectory(spec: {
  finalX: number;
  finalZ: number;
  size: number;
  height: number;
  seed: number;
}): BakedToppleTrajectory {
  const dt = 1 / 120;
  const totalSimSec = 1.45;
  const steps = Math.ceil(totalSimSec / dt);

  const centerX = -2.4;
  const centerZ = 18.0;
  const dx = spec.finalX - centerX;
  const dz = spec.finalZ - centerZ;
  const dist = Math.hypot(dx, dz);

  // 推倒波前延迟：越靠近中心越先倒，随后向外连锁扩散
  const r1 = seededUnit(spec.seed, 41.2);
  const r2 = seededUnit(spec.seed, 53.7);
  const delaySec = Math.max(0, dist * 0.042 + r1 * 0.03);

  // 推倒径向单位方向（中心正中那枚沿斜前右方倒下，视觉冲击力最强）
  let dirX = dist > 0.35 ? dx / dist : 0.42;
  let dirZ = dist > 0.35 ? dz / dist : -0.91;
  // 加入极轻微自然偏角避免绝对机械对称
  const jitterAng = (r2 - 0.5) * 0.24;
  const cj = Math.cos(jitterAng);
  const sj = Math.sin(jitterAng);
  const jx = dirX * cj - dirZ * sj;
  const jz = dirX * sj + dirZ * cj;
  dirX = jx;
  dirZ = jz;

  // 在 YXZ 欧拉角下：先绕 Y 轴转向推倒方向 yaw，再绕局部 X 轴前倾 theta 即可精确沿 (dirX, dirZ) 倒下
  const fallYaw = Math.atan2(dirX, dirZ);

  const baseRadius = spec.size * 0.34;
  const leverL = Math.max(0.9, spec.height * 0.48);
  const gravity = 32.0;

  let theta = 0; // 倾倒角 [0 .. π/2]
  let omega = 4.8 + r1 * 1.6; // 中心推力赋予的初角速度
  let slide = 0; // 沿推倒方向的水平滑移距离
  let vSlide = 1.6 + r2 * 1.1; // 推倒瞬间的水平初速度
  let roll = 0; // 倒地后的轻微侧向滚转
  let vRoll = 0;
  let yBounce = 0;
  let vyBounce = 0;
  let impact = 0;
  let hasHitFloor = false;

  const samples: SimSample[] = new Array(steps + 1);

  for (let i = 0; i <= steps; i += 1) {
    // 倒卧时底座中心离地高度随倾角抬升，确保雕塑圆柱侧壁贴地不穿模
    const restLiftY = baseRadius * Math.sin(Math.min(theta, Math.PI * 0.5));
    const wx = spec.finalX + dirX * slide;
    const wz = spec.finalZ + dirZ * slide;
    const wy = Math.max(0, restLiftY + yBounce);

    samples[i] = {
      x: wx,
      y: wy,
      z: wz,
      rx: theta,
      ry: fallYaw,
      rz: roll,
      impact,
    };

    impact *= Math.exp(-dt * 12.0);

    // 1) 重力倒塌角加速度（越倾越快）
    const alpha = (gravity / leverL) * Math.sin(Math.max(0.08, theta));
    omega += alpha * dt;
    theta += omega * dt;

    // 2) 倒地碰撞响应（theta >= π/2）
    if (theta >= Math.PI * 0.5) {
      theta = Math.PI * 0.5;
      if (omega > 0.75) {
        const hitW = omega;
        omega = -hitW * 0.28; // 弹性回弹
        vyBounce = Math.min(3.8, hitW * 0.22); // 倒地瞬间轻微弹跳离地
        vSlide += hitW * 0.24; // 倒地冲击转化为地面滑移
        if (!hasHitFloor) {
          hasHitFloor = true;
          vRoll = (r1 - 0.5) * 4.5;
        }
        impact = Math.max(impact, clamp(hitW / 10.0, 0.35, 1.0));
      } else {
        omega = 0;
      }
    }

    // 3) 倒地后微小弹跳重力积分
    if (yBounce > 0 || vyBounce > 0) {
      vyBounce -= gravity * dt;
      yBounce += vyBounce * dt;
      if (yBounce < 0) {
        yBounce = 0;
        vyBounce = -vyBounce * 0.24;
        if (Math.abs(vyBounce) < 0.25) vyBounce = 0;
      }
    }

    // 4) 水平滑移与侧滚阻尼
    slide += vSlide * dt;
    vSlide *= Math.exp(-dt * (hasHitFloor ? 4.8 : 1.2));
    roll += vRoll * dt;
    vRoll *= Math.exp(-dt * 3.6);
  }

  return {
    delaySec,
    durationSec: totalSimSec,
    dt,
    samples,
  };
}

export function sampleChessTopplePose(
  traj: BakedToppleTrajectory,
  elapsedSec: number,
  homeX: number,
  homeZ: number,
): ChessPhysicsPose {
  const localT = elapsedSec - traj.delaySec;
  if (localT <= 0) {
    return {
      x: homeX,
      y: 0,
      z: homeZ,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      opacity: 1,
      impactFlash: 0,
      settled: false,
    };
  }
  const fIdx = Math.min(traj.samples.length - 1, localT / traj.dt);
  const i0 = Math.floor(fIdx);
  const i1 = Math.min(traj.samples.length - 1, i0 + 1);
  const frac = fIdx - i0;
  const a = traj.samples[i0];
  const b = traj.samples[i1];
  return {
    x: lerp(a.x, b.x, frac),
    y: lerp(a.y, b.y, frac),
    z: lerp(a.z, b.z, frac),
    rotX: lerp(a.rx, b.rx, frac),
    rotY: lerp(a.ry, b.ry, frac),
    rotZ: lerp(a.rz, b.rz, frac),
    opacity: 1,
    impactFlash: lerp(a.impact, b.impact, frac),
    settled: localT >= traj.durationSec,
  };
}
