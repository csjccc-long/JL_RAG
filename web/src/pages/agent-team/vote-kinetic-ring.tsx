import { useEffect, useRef } from 'react';
import * as THREE from 'three';

import { readCoreTheme } from './core-mesh-shaders';

/**
 * 环绕中心球形建模的 3D 环形切分柱体阵（参照实景装置）。
 *
 * 几何与运动规律：
 * - 由一整个圆环（内半径 238px、外半径 400px）等分切出的 40 根细长梯形扇环柱体
 *   （默认 20 对 = 40 根；若协作智能体超过 40 个则自动扩容），越靠近中心越窄、
 *   越靠外越宽，相邻柱体之间保持均匀紧凑的缝隙，无贯穿连接圆环。
 * - 每两根主柱体（偶数位）中间的交错柱体（奇数位）与相邻柱体保持约 80° 的固定夹角，
 *   形成立体的纵深穿插层次。
 * - 围绕中心按顺时针顺序依次执行连续顺滑的延迟翻转波浪：整圈按 16 档阶梯梯度
 *   （每档 22.5°）分配延迟相位，始终同时呈现由平铺 → 微倾 → 半立 → 竖立的连续
 *   多角度梯度，无机械卡位停顿。
 * - 严格使用两种中性配色：深曜石炭灰（凿刻棱面浮雕）与冷银钛灰（拉丝金属面），
 *   翻转时依次在两面之间切换。
 *
 * WebGL 不可用时静默退化为空容器。
 */
export const DEFAULT_PAIR_COUNT = 20;
export const KINETIC_RING_PAD = 48;

const CAMERA_FOV = 38;
const CAMERA_Z = 14;
const VARIANT_COUNT = 4;

/* 与 VoteOrbit 880×820 舞台精确对齐：内盘半径 232px，外环半径 405px。 */
const INNER_RADIUS_PX = 238;
const OUTER_RADIUS_PX = 400;
const MID_RADIUS_PX = (INNER_RADIUS_PX + OUTER_RADIUS_PX) * 0.5;
const PILLAR_LENGTH_PX = OUTER_RADIUS_PX - INNER_RADIUS_PX;
const PILLAR_THICK_PX = 20;
const SECTOR_FILL_RATIO = 0.85;
const SECTOR_GAP_PX = 10;

/* 奇数位交错柱体与相邻偶数位柱体的基准夹角（约 79°）。 */
const INTERLEAVE_ANGLE_RAD = Math.PI * 0.44;
/* 整圈 360° 按 16 档阶梯梯度（每档 22.5°）分配延迟相位，并做连续顺滑翻转。 */
const STEPS_PER_TURN = 16;

export const computeKineticPairCount = (agentCount: number) =>
  Math.max(DEFAULT_PAIR_COUNT, Math.ceil(Math.max(agentCount, 0) / 2));

/* 确定性 2D 哈希与值噪声，用于生成凿刻棱面浮雕与拉丝粗糙度贴图。 */
const hash2 = (x: number, y: number, seed: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
};

const valueNoise2 = (x: number, y: number, seed: number) => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
};

/* 锐利山脊式分形噪声，模拟凿刻岩石与棱面金属折痕。 */
const ridgedFbm = (x: number, y: number, seed: number) => {
  let sum = 0;
  let amp = 0.56;
  let freq = 1;
  for (let o = 0; o < 4; o += 1) {
    const n = valueNoise2(x * freq, y * freq, seed + o * 19.3);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
};

/**
 * 构建由圆环等分切出的梯形扇环柱体（内窄外宽，相邻缝隙均匀平行）。
 *
 * BoxGeometry 面组顺序：
 * 0: +X（外端面，曜石）   1: -X（内端面，曜石）
 * 2: +Y（窄侧面，曜石）   3: -Y（窄侧面，冷银）
 * 4: +Z（宽正面，曜石浮雕） 5: -Z（宽背面，冷银平整）
 */
const buildWedgePillarGeometry = ({
  length,
  innerRadius,
  outerRadius,
  thickness,
  halfSectorRad,
  gap,
  seed,
}: {
  length: number;
  innerRadius: number;
  outerRadius: number;
  thickness: number;
  halfSectorRad: number;
  gap: number;
  seed: number;
}) => {
  const segX = 16;
  const segY = 6;
  const segZ = 3;
  // 先以单位宽度 1 构建，再按每个顶点的径向位置精确缩放为内窄外宽的梯形。
  const raw = new THREE.BoxGeometry(length, 1, thickness, segX, segY, segZ);
  const pos = raw.attributes.position as THREE.BufferAttribute;
  const halfX = length * 0.5;
  const halfZ = thickness * 0.5;
  const tanHalf = Math.tan(halfSectorRad);
  const minWidth = thickness * 0.45;
  const relief = thickness * 0.28;
  const eps = 1e-4;

  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    const ny = pos.getY(i) * 2; // [-1, 1]
    let z = pos.getZ(i);

    const u = Math.max(0, Math.min(1, (x + halfX) / length));
    const r = innerRadius + u * (outerRadius - innerRadius);
    const widthAtX = Math.max(
      minWidth,
      2 * r * tanHalf * SECTOR_FILL_RATIO - gap,
    );
    let y = ny * widthAtX * 0.5;

    const onTop = z > halfZ - eps;
    const onBottom = z < -halfZ + eps;
    const onPosX = x > halfX - eps;
    const onNegX = x < -halfX + eps;
    const onPosY = ny > 1 - eps;

    // 保留 -Z 冷银面完全平整，仅对曜石正面（+Z）和端面施加立体凿刻起伏。
    if (!onBottom && (onTop || onPosX || onNegX || onPosY)) {
      const edgeX = 1 - Math.pow(Math.min(Math.abs(x) / halfX, 1), 6) * 0.6;
      const edgeY = 1 - Math.pow(Math.min(Math.abs(ny), 1), 5) * 0.5;
      const ridge = ridgedFbm(u * 4.8 + 1.1, ny * 1.15 + 0.6, seed);

      if (onTop) {
        z += (ridge - 0.46) * relief * edgeX * edgeY;
      } else if (onPosX || onNegX) {
        const zFade = Math.max(0, (z + halfZ) / thickness);
        const endRidge = ridgedFbm(ny * 1.8, (z / thickness) * 2.8, seed + 5.7);
        x += (onPosX ? 1 : -1) * (endRidge - 0.48) * relief * 0.42 * zFade;
      } else if (onPosY) {
        const zFade = Math.max(0, (z + halfZ) / thickness);
        const sideRidge = ridgedFbm(u * 5.2, (z / thickness) * 2.4, seed + 9.3);
        y += (sideRidge - 0.5) * relief * 0.2 * zFade;
      }
    }

    pos.setXYZ(i, x, y, z);
  }

  const geo = raw.toNonIndexed();
  raw.dispose();
  geo.computeVertexNormals();
  return geo;
};

/* 细腻拉丝粗糙度贴图，让冷银钛灰面在翻转时呈现利落金属质感。 */
const createBrushedRoughnessTexture = () => {
  const width = 256;
  const height = 64;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#363636';
    ctx.fillRect(0, 0, width, height);
    for (let y = 0; y < height; y += 1) {
      const shade = 28 + Math.round(hash2(y, 1.3, 11.2) * 32);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(0, y, width, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
};

/* 纯中性冷白/深灰影棚反射环境，严格保持双色体系并拉大翻转明暗层次。 */
const buildStudioEnvMap = (renderer: THREE.WebGLRenderer, isDark: boolean) => {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(isDark ? 0x1e222b : 0x262b34);

  const addPanel = (
    color: number,
    w: number,
    h: number,
    pos: [number, number, number],
    look: [number, number, number],
  ) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
    );
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(look[0], look[1], look[2]);
    envScene.add(mesh);
  };

  addPanel(0xffffff, 22, 10, [0, 10, 6], [0, 0, 0]);
  addPanel(0xf0f4f8, 8, 18, [-11, 1, 7], [0, 0, 0]);
  addPanel(0xe5eaf2, 8, 18, [11, 1, 7], [0, 0, 0]);
  addPanel(0xf6f8fb, 14, 7, [0, 5, 12], [0, 0, 0]);
  addPanel(0xd0d7e2, 14, 7, [-2, -7, 10], [0, 0, 0]);
  addPanel(0x101318, 22, 18, [0, 0, -12], [0, 0, 0]);

  const rt = pmrem.fromScene(envScene, 0.03);
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();
  return rt;
};

interface PillarEntry {
  mesh: THREE.Mesh;
  baseAngle: number;
  delay: number;
}

interface VoteKineticRingProps {
  running?: boolean;
  agentCount?: number;
}

const VoteKineticRing = ({
  running = false,
  agentCount = 0,
}: VoteKineticRingProps) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const runningRef = useRef(running);
  runningRef.current = running;

  const pairCount = computeKineticPairCount(agentCount);
  const totalCount = pairCount * 2;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || typeof WebGLRenderingContext === 'undefined') return;

    const width = mount.clientWidth;
    const height = mount.clientHeight;
    if (!width || !height) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return;
    }

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setSize(width, height);
    renderer.setPixelRatio(pixelRatio);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.14;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mount.appendChild(renderer.domElement);

    const theme = readCoreTheme();
    const scene = new THREE.Scene();
    const envRT = buildStudioEnvMap(renderer, theme.isDark);
    scene.environment = envRT.texture;

    const camera = new THREE.PerspectiveCamera(
      CAMERA_FOV,
      width / height,
      0.1,
      100,
    );
    camera.position.set(0, 0, CAMERA_Z);

    const ambient = new THREE.AmbientLight(
      0xffffff,
      theme.isDark ? 0.88 : 0.78,
    );
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.35);
    keyLight.position.set(-3, 9, 11);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xdce3ec, 1.5);
    rimLight.position.set(10, -2, 8);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xc4ccd8, 1.2);
    fillLight.position.set(-8, -8, 8);
    scene.add(fillLight);

    const pointerLight = new THREE.PointLight(0xffffff, 18, 28, 1.4);
    pointerLight.position.set(0, 3, 7);
    scene.add(pointerLight);

    const visibleH = 2 * CAMERA_Z * Math.tan((CAMERA_FOV * Math.PI) / 360);
    const pxToWorld = visibleH / height;
    const innerRadius = INNER_RADIUS_PX * pxToWorld;
    const outerRadius = OUTER_RADIUS_PX * pxToWorld;
    const midRadius = MID_RADIUS_PX * pxToWorld;
    const pillarLength = PILLAR_LENGTH_PX * pxToWorld;
    const scaleRatio = Math.min(1, DEFAULT_PAIR_COUNT / pairCount);
    const pillarThick =
      PILLAR_THICK_PX * pxToWorld * Math.max(0.65, scaleRatio);
    const gap = SECTOR_GAP_PX * pxToWorld * Math.max(0.6, scaleRatio);
    const halfSectorRad = Math.PI / totalCount;

    const brushedRough = createBrushedRoughnessTexture();

    // 配色 1：深曜石炭灰（凿刻棱面浮雕）
    const obsidianMaterial = new THREE.MeshStandardMaterial({
      color: theme.isDark ? 0x333944 : 0x20252d,
      metalness: 0.8,
      roughness: 0.32,
      envMapIntensity: theme.isDark ? 1.7 : 1.3,
      flatShading: true,
    });

    // 配色 2：冷银钛灰（平整拉丝金属面）
    const silverMaterial = new THREE.MeshStandardMaterial({
      color: theme.isDark ? 0xd2d9e4 : 0xbac3d0,
      metalness: 0.88,
      roughness: 0.2,
      roughnessMap: brushedRough,
      envMapIntensity: 1.5,
    });

    const pillarMaterials: THREE.Material[] = [
      obsidianMaterial, // +X
      obsidianMaterial, // -X
      obsidianMaterial, // +Y
      silverMaterial, // -Y
      obsidianMaterial, // +Z（曜石浮雕宽面）
      silverMaterial, // -Z（冷银拉丝宽面）
    ];

    const geometries = Array.from({ length: VARIANT_COUNT }, (_, v) =>
      buildWedgePillarGeometry({
        length: pillarLength,
        innerRadius,
        outerRadius,
        thickness: pillarThick,
        halfSectorRad,
        gap,
        seed: 2.3 + v * 13.7,
      }),
    );

    const ringGroup = new THREE.Group();
    scene.add(ringGroup);

    const entries: PillarEntry[] = [];
    for (let i = 0; i < totalCount; i += 1) {
      // 从 12 点钟方向顺时针等分排布
      const theta = Math.PI * 0.5 - (i * Math.PI * 2) / totalCount;
      const isEven = i % 2 === 0;

      const pivot = new THREE.Group();
      pivot.position.set(
        Math.cos(theta) * midRadius,
        Math.sin(theta) * midRadius,
        0,
      );
      // 局部 +X 沿径向朝外（梯形宽端），局部 +Y 沿圆环切向（翻转轴），局部 +Z 朝向镜头
      pivot.rotation.z = theta;

      const mesh = new THREE.Mesh(
        geometries[i % VARIANT_COUNT],
        pillarMaterials,
      );
      pivot.add(mesh);
      ringGroup.add(pivot);

      entries.push({
        mesh,
        // 奇数位柱体与两侧偶数位柱体始终保持约 79° 夹角
        baseAngle: isEven ? 0 : INTERLEAVE_ANGLE_RAD,
        // 按 16 档阶梯梯度（每档 22.5°）分配顺时针延迟相位
        delay: Math.floor((i * STEPS_PER_TURN) / totalCount) / STEPS_PER_TURN,
      });
    }

    const applyPose = (cycles: number) => {
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        // 无卡位停顿，按 16 档阶梯相位差持续顺滑翻转
        entry.mesh.rotation.y =
          entry.baseAngle + (cycles - entry.delay) * Math.PI * 2;
      }
    };

    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    let frameId = 0;
    let lastNow = performance.now();
    // 初始相位：静态帧即展现完整 360° 多角度阶梯梯度
    let cycles = 0.12;
    // 完整 360° 阶梯翻转频率（周期/秒）：待机约 4.4s/全圈（2.2s/半圈），运行中约 2.8s/全圈
    let currentRate = runningRef.current ? 1 / 2.8 : 1 / 4.4;

    const animate = (now: number) => {
      const dt = Math.min((now - lastNow) * 0.001, 0.05);
      lastNow = now;
      const targetRate = runningRef.current ? 1 / 2.8 : 1 / 4.4;
      currentRate += (targetRate - currentRate) * 0.05;
      cycles += dt * currentRate;

      applyPose(cycles);
      renderer.render(scene, camera);
      frameId = requestAnimationFrame(animate);
    };

    if (reduceMotion) {
      applyPose(cycles);
      renderer.render(scene, camera);
    } else {
      frameId = requestAnimationFrame(animate);
    }

    const handlePointerMove = (event: PointerEvent) => {
      const rect = mount.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
      pointerLight.position.set(nx * 6.5, ny * 6.5, 7);
    };

    const handleResize = () => {
      const nextW = mount.clientWidth;
      const nextH = mount.clientHeight;
      if (!nextW || !nextH) return;
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
    };

    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(handleResize);
    observer?.observe(mount);
    window.addEventListener('pointermove', handlePointerMove);

    return () => {
      cancelAnimationFrame(frameId);
      observer?.disconnect();
      window.removeEventListener('pointermove', handlePointerMove);
      geometries.forEach((g) => g.dispose());
      obsidianMaterial.dispose();
      silverMaterial.dispose();
      brushedRough.dispose();
      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, [pairCount, totalCount]);

  return (
    <div
      ref={mountRef}
      data-testid="vote-kinetic-ring"
      data-bar-count={totalCount}
      aria-hidden="true"
      className="pointer-events-none absolute z-20"
      style={{
        inset: -KINETIC_RING_PAD,
      }}
    />
  );
};

export default VoteKineticRing;
