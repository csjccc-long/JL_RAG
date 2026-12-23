import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GhostKeycapVariant, attachGhostStudioLights } from './ghost-keycap-3d';
import type { EntranceStage, KeycapCell } from './search-entrance';

export interface GhostKeycapStageProps {
  /** 中心主角变体：亮模式白色 ghost / 暗模式黑色 shadow */
  variant: GhostKeycapVariant;
  /** 当前动画阶段 */
  stage: EntranceStage;
  /** 是否处于中心按压瞬间 */
  isPressing: boolean;
  /** 当前已打出的拼音字符数 (0..6) */
  typedCount: number;
  /** 符合人体打字习惯的键帽矩阵 */
  cells: KeycapCell[];
  /** 是否跳过布料收缩阶段（跨页转场交接） */
  skipCloth?: boolean;
}

const smootherstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
};

const evalKeyPressCurve = (ageMs: number) => {
  if (ageMs < 75 || ageMs > 420) return 0;
  if (ageMs < 185) {
    const t = (ageMs - 75) / 110;
    return Math.sin(t * Math.PI * 0.5);
  }
  const t = (ageMs - 185) / 235;
  return (
    Math.cos(t * Math.PI * 0.5) * Math.exp(-t * 1.4) -
    Math.sin(t * Math.PI) * 0.12 * (1 - t)
  );
};

const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/**
 * 实时 Three.js 3D 舞台：
 * - 布料逐顶点收缩塑形成中心 3D 幽灵键帽（亮白 GHOST / 暗黑 SHADOW）
 * - 中心键帽真实 3D 按压回弹
 * - 周围黑白 3D 幽灵键帽交替按人体打字习惯涌现铺满屏幕，并响应鼠标悬停按压
 */
export function GhostKeycapStage({
  variant,
  stage,
  isPressing,
  typedCount,
  cells,
  skipCloth = false,
}: GhostKeycapStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ variant, stage, isPressing, typedCount });
  stateRef.current = { variant, stage, isPressing, typedCount };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof WebGLRenderingContext === 'undefined') return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = variant === 'ghost' ? 1.06 : 1.18;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
    camera.position.set(0, 1.35, 8.2);
    camera.lookAt(0, -0.05, 0);

    attachGhostStudioLights(scene, variant);

    // 加载高清无锯齿透明 PNG 贴图（中心幽灵键帽 + 白灰色光表情 + 背景黑白键帽矩阵）
    const texLoader = new THREE.TextureLoader();
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const loadSharpTex = (url: string) => {
      const tex = texLoader.load(url);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAniso;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      return tex;
    };
    const ghostTex = loadSharpTex('/ghost-keycap-light.png');
    const shadowTex = loadSharpTex('/ghost-keycap-dark.png');
    const ghostFaceTex = loadSharpTex('/ghost-face-overlay.png');
    const shadowFaceTex = loadSharpTex('/shadow-face-overlay.png');

    const hiGeo = new THREE.PlaneGeometry(2.35, 2.35, 1, 1);
    const lowGeo = new THREE.PlaneGeometry(2.15, 2.15, 1, 1);
    const ghostMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: ghostTex,
      transparent: true,
      depthWrite: false,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: shadowTex,
      transparent: true,
      depthWrite: false,
    });

    // === 影棚软光灯箱 PMREM 环境反射（参考 FoldingBill） ===
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new THREE.Scene();
    room.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(40, 40, 40),
        new THREE.MeshBasicMaterial({ color: 0x1c2026, side: THREE.BackSide }),
      ),
    );
    const addPanel = (
      w: number,
      h: number,
      x: number,
      y: number,
      z: number,
      glow: number,
    ) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color().setScalar(glow),
          side: THREE.DoubleSide,
        }),
      );
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    addPanel(14, 5, -4, 9, 9, 3.2);
    addPanel(3, 16, 12, 0, 6, 2.4);
    addPanel(16, 3, 0, -10, 6, 1.2);
    addPanel(20, 20, 0, 0, 16, 0.55);
    addPanel(10, 10, -12, 2, 2, 0.8);
    const studioEnv = pmrem.fromScene(room, 0.03).texture;
    scene.environment = studioEnv;

    // === Verlet 质点-弹簧物理布料引擎（先铺下 → 顶面勾勒键帽轮廓 → 四周重力自然下垂褶皱） ===
    const NX = 42;
    const NY = 28;
    const CREASE = 0.58;
    const clothGeo = new THREE.PlaneGeometry(11.4, 7.4, NX - 1, NY - 1);
    const clothPosAttr = clothGeo.attributes.position as THREE.BufferAttribute;
    const clothCount = clothPosAttr.count;
    const clothRest = new Float32Array(clothPosAttr.array as Float32Array);
    const clothPos = new Float32Array(clothRest);
    const clothPrev = new Float32Array(clothRest);
    const clothLinks: Array<{ a: number; b: number; len: number; k: number }> = [];
    const cid = (i: number, j: number) => j * NX + i;
    const addLink = (a: number, b: number, k: number) => {
      const dx = clothRest[a * 3] - clothRest[b * 3];
      const dy = clothRest[a * 3 + 1] - clothRest[b * 3 + 1];
      clothLinks.push({ a, b, len: Math.hypot(dx, dy), k });
    };
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        if (i < NX - 1) addLink(cid(i, j), cid(i + 1, j), 1.0);
        if (j < NY - 1) addLink(cid(i, j), cid(i, j + 1), 1.0);
        if (i < NX - 1 && j < NY - 1) {
          addLink(cid(i, j), cid(i + 1, j + 1), 0.7);
          addLink(cid(i + 1, j), cid(i, j + 1), 0.7);
        }
        if (i < NX - 2) addLink(cid(i, j), cid(i + 2, j), -1);
        if (j < NY - 2) addLink(cid(i, j), cid(i, j + 2), -1);
      }
    }
    for (let n = 0; n < clothCount; n++) {
      const k = n * 3;
      const rx = clothRest[k];
      const ry = clothRest[k + 1];
      const rz = 0.65 + Math.sin(rx * 0.9 + 0.5) * 0.14 + Math.cos(ry * 1.1) * 0.1;
      clothPos[k] = rx;
      clothPos[k + 1] = ry + 0.35;
      clothPos[k + 2] = rz;
      clothPrev[k] = rx;
      clothPrev[k + 1] = ry + 0.35;
      clothPrev[k + 2] = rz - 0.008;
    }

    const clothUniforms = {
      uEdgeShrink: { value: 0.0 },
      uCenterFade: { value: 1.0 },
    };

    const clothMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(variant === 'ghost' ? '#e6edf6' : '#1b2029'),
      metalness: 0.0,
      roughness: variant === 'ghost' ? 0.78 : 0.72,
      clearcoat: 0.0,
      envMapIntensity: variant === 'ghost' ? 0.22 : 0.32,
      transparent: true,
      opacity: 1,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    clothMat.onBeforeCompile = (shader) => {
      shader.uniforms.uEdgeShrink = clothUniforms.uEdgeShrink;
      shader.uniforms.uCenterFade = clothUniforms.uCenterFade;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec2 vClothUv;',
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvClothUv = uv;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uEdgeShrink;\nuniform float uCenterFade;\nvarying vec2 vClothUv;',
        )
        .replace(
          '#include <dithering_fragment>',
          `
          vec2 p = (vClothUv - 0.5) * vec2(11.4, 7.4);
          float d = length(p * vec2(0.92, 1.02));
          float outerRadius = mix(7.8, 1.48, uEdgeShrink);
          float feather = mix(1.9, 0.72, uEdgeShrink);
          float radialMask = 1.0 - smoothstep(outerRadius - feather, outerRadius, d);
          gl_FragColor.a *= radialMask * uCenterFade;
          #include <dithering_fragment>
          `,
        );
    };
    const clothMesh = new THREE.Mesh(clothGeo, clothMat);
    // 始终位于 hero 正前方渲染且关闭深度测试，彻底根除顶面/底角穿模
    clothMesh.position.set(0, -0.05, 0.85);
    clothMesh.rotation.set(-0.22, 0, 0);
    clothMesh.renderOrder = 10;
    clothMesh.visible = !skipCloth;
    scene.add(clothMesh);

    const stepClothPhysics = (elapsedMs: number) => {
      const H = 1 / 120;
      const bend = 0.36;
      const drapeFactor = Math.min(1, Math.max(0, (elapsedMs - 200) / 860));
      const capH = 0.78;
      const capTopZ = 0.42;
      const skirtBaseZ = -0.36;

      for (let n = 0; n < clothCount; n++) {
        const k = n * 3;
        const x = clothPos[k];
        const y = clothPos[k + 1];
        const z = clothPos[k + 2];
        const rx = clothRest[k];
        const ry = clothRest[k + 1];
        const vx = (x - clothPrev[k]) * 0.86;
        const vy = (y - clothPrev[k + 1]) * 0.86;
        const vz = (z - clothPrev[k + 2]) * 0.82;
        clothPrev[k] = x;
        clothPrev[k + 1] = y;
        clothPrev[k + 2] = z;

        const taperW = 0.86 - Math.min(1, Math.max(-1, ry / capH)) * 0.16;
        const restSD = Math.pow(
          Math.pow(Math.abs(rx) / taperW, 4.0) +
            Math.pow(Math.abs(ry) / capH, 4.0),
          0.25,
        );
        const slopeBias = -ry * 0.2;

        if (restSD < 0.92 && drapeFactor > 0.02) {
          // 顶盖中心锚定在模具正上方不下滑，保证与中心幽灵键帽落点绝对重合
          const bevel = Math.pow(Math.max(0, 1.0 - restSD * restSD), 0.45);
          const targetZ = capTopZ + slopeBias + bevel * 0.12;
          clothPos[k] = x + (rx - x) * 0.45;
          clothPos[k + 1] = y + (ry - y) * 0.45;
          clothPos[k + 2] = z + (targetZ - z) * 0.38;
          continue;
        }

        let nxPos = x + vx;
        let nyPos = y + vy - drapeFactor * 2.4 * H * H * 60 * 0.04;
        let nzPos = z + vz - drapeFactor * 0.012;
        if (restSD >= 0.92 && restSD < 2.2) {
          nxPos += (rx * 0.92 - nxPos) * 0.025 * drapeFactor;
        }
        if (drapeFactor > 0.02 && restSD < 1.52) {
          const s = Math.max(0, (restSD - 0.92) / 0.6);
          const shoulderZ =
            skirtBaseZ + slopeBias * 0.45 + (capTopZ - skirtBaseZ) * (1 - s * s);
          if (nzPos < shoulderZ) nzPos = shoulderZ;
        }
        clothPos[k] = nxPos;
        clothPos[k + 1] = nyPos;
        clothPos[k + 2] = nzPos;
      }

      for (let it = 0; it < 16; it++) {
        for (const l of clothLinks) {
          const a = l.a * 3;
          const b = l.b * 3;
          const dx = clothPos[b] - clothPos[a];
          const dy = clothPos[b + 1] - clothPos[a + 1];
          const dz = clothPos[b + 2] - clothPos[a + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6;
          let w = (l.k < 0 ? bend : l.k) * 0.48 * (d - l.len) / d;
          if (l.k < 0 && d < l.len * CREASE) {
            w = 0.5 * (d - l.len * CREASE) / d;
          }
          clothPos[a] += dx * w;
          clothPos[a + 1] += dy * w;
          clothPos[a + 2] += dz * w;
          clothPos[b] -= dx * w;
          clothPos[b + 1] -= dy * w;
          clothPos[b + 2] -= dz * w;
        }
        if (drapeFactor > 0.02) {
          for (let n = 0; n < clothCount; n++) {
            const k = n * 3;
            const rx = clothRest[k];
            const ry = clothRest[k + 1];
            const taperW = 0.86 - Math.min(1, Math.max(-1, ry / capH)) * 0.16;
            const restSD = Math.pow(
              Math.pow(Math.abs(rx) / taperW, 4.0) +
                Math.pow(Math.abs(ry) / capH, 4.0),
              0.25,
            );
            const slopeBias = -ry * 0.2;
            if (restSD < 0.92) {
              const minZ =
                capTopZ +
                slopeBias +
                Math.pow(Math.max(0, 1.0 - restSD * restSD), 0.45) * 0.12;
              clothPos[k] = rx;
              clothPos[k + 1] = ry;
              if (clothPos[k + 2] < minZ) clothPos[k + 2] = minZ;
            } else if (restSD < 1.52) {
              const s = (restSD - 0.92) / 0.6;
              const minZ =
                skirtBaseZ +
                slopeBias * 0.45 +
                (capTopZ - skirtBaseZ) * (1 - s * s);
              if (clothPos[k + 2] < minZ) clothPos[k + 2] = minZ;
            }
          }
        }
      }
    };

    const heroMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: variant === 'ghost' ? ghostTex : shadowTex,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });

    const heroGroup = new THREE.Group();
    const heroMesh = new THREE.Mesh(hiGeo, heroMat);
    heroGroup.add(heroMesh);
    heroGroup.scale.setScalar(1.08);
    heroGroup.position.set(0, -0.05, 0.85);
    heroGroup.renderOrder = 1;
    heroGroup.visible = skipCloth;
    scene.add(heroGroup);

    // 100% 像素级重合的白灰色光表情层：在布料收拢快溶解时先在布面对应位置柔和亮起
    const faceGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(variant === 'ghost' ? '#f4f6fa' : '#f2f5f9'),
      map: variant === 'ghost' ? ghostFaceTex : shadowFaceTex,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
    });
    const faceGlowMesh = new THREE.Mesh(hiGeo, faceGlowMat);
    faceGlowMesh.renderOrder = 20;
    faceGlowMesh.position.copy(heroGroup.position);
    faceGlowMesh.visible = false;
    scene.add(faceGlowMesh);

    // 2. 背景黑白交替涌现的高清贴图幽灵键帽矩阵
    const bgGroup = new THREE.Group();
    scene.add(bgGroup);

    const bgEntries: Array<{
      cell: KeycapCell;
      obj: THREE.Group;
      basePos: THREE.Vector3;
      scaleCurrent: number;
      pressCurrent: number;
      typingIdx: number;
      pressStartAt: number;
      flyOrder: number;
      flyStartPos: THREE.Vector3 | null;
      slotTarget: THREE.Vector3 | null;
      slotScale: number;
    }> = [];

    const spacingX = 1.62;
    const spacingY = 1.54;
    const midRow = 4;
    const midCol = 7;

    for (const cell of cells) {
      if (cell.isCenterGhost) continue;
      // 恢复完整 7x11 阵列（含最顶排），让最顶排键帽自然嵌合在大容器上边沿的键帽拱形轮廓中
      if (Math.abs(cell.row - midRow) > 3 || Math.abs(cell.col - midCol) > 5) {
        continue;
      }
      const keyGroup = new THREE.Group();
      const keyMesh = new THREE.Mesh(
        lowGeo,
        cell.keyVariant === 'ghost' ? ghostMat : shadowMat,
      );
      keyGroup.add(keyMesh);
      const bx = (cell.col - midCol + cell.rowStagger * 0.5) * spacingX;
      const by = (midRow - cell.row) * spacingY - 0.1;
      const bz = -2.2 - Math.abs(cell.row - midRow) * 0.16;

      keyGroup.position.set(bx, by, bz);
      keyGroup.scale.setScalar(0.001);
      bgGroup.add(keyGroup);

      bgEntries.push({
        cell,
        obj: keyGroup,
        basePos: new THREE.Vector3(bx, by, bz),
        scaleCurrent: 0,
        pressCurrent: 0,
        typingIdx: -1,
        pressStartAt: -1,
        flyOrder: bgEntries.length,
        flyStartPos: null,
        slotTarget: null,
        slotScale: 0.34,
      });
    }

    // 挑选 6 颗位于中心周围 100% 清晰可见视野内的背景键帽，逐颗弹出并按压代表 s-o-u-s-u-o 拼音输入
    const ringEntries = bgEntries.filter(
      (e) =>
        Math.abs(e.cell.row - midRow) <= 2 &&
        Math.abs(e.cell.col - midCol) <= 2 &&
        !(e.cell.row === midRow && Math.abs(e.cell.col - midCol) <= 1),
    );
    ringEntries
      .slice()
      .sort((a, b) => a.cell.spawnDelayMs - b.cell.spawnDelayMs)
      .slice(0, 6)
      .forEach((entry, idx) => {
        entry.typingIdx = idx;
      });

    // 根据当前相机投影实时计算最顶排可见键帽的 2D 屏幕坐标：
    // indentFactor = 0 时保持普通圆角矩形；快加载完时从 0 平滑过渡至 1，使上沿下凹贴合最顶排键帽轮廓
    let lastAppliedIndent = -1;
    const syncTopFramePath = (indentFactor: number, force = false) => {
      const clamped = Math.min(1, Math.max(0, indentFactor));
      if (!force && Math.abs(clamped - lastAppliedIndent) < 0.003) return;
      lastAppliedIndent = clamped;

      const clipPathEl = document.getElementById('search-keycap-frame-clip-path');
      const outlinePathEl = document.getElementById('search-frame-outline-path');
      if (!clipPathEl || !outlinePathEl) return;

      const flatY = 0.006;
      const targetBaseY = 0.048;
      const baseY = flatY + (targetBaseY - flatY) * clamped;
      const rCorner = 0.024;

      if (clamped < 0.005) {
        const buildRect = (scale: number) => {
          const s = (n: number) => (n * scale).toFixed(scale === 1 ? 4 : 1);
          return `M ${s(0)},${s(flatY + rCorner)} Q ${s(0)},${s(flatY)} ${s(rCorner)},${s(flatY)} L ${s(1 - rCorner)},${s(flatY)} Q ${s(1)},${s(flatY)} ${s(1)},${s(flatY + rCorner)} L ${s(1)},${s(1 - rCorner)} Q ${s(1)},${s(1)} ${s(1 - rCorner)},${s(1)} L ${s(rCorner)},${s(1)} Q ${s(0)},${s(1)} ${s(0)},${s(1 - rCorner)} Z`;
        };
        clipPathEl.setAttribute('d', buildRect(1));
        outlinePathEl.setAttribute('d', buildRect(1000));
        return;
      }

      const topRowEntries = bgEntries
        .filter((e) => e.cell.row === midRow - 2)
        .sort((a, b) => a.basePos.x - b.basePos.x);

      const halfCapW = 0.56;
      const arches: Array<{ l: number; r: number; topY: number }> = [];
      const vL = new THREE.Vector3();
      const vR = new THREE.Vector3();
      const vT = new THREE.Vector3();

      for (const e of topRowEntries) {
        vL.set(e.basePos.x - halfCapW, e.basePos.y, e.basePos.z).project(camera);
        vR.set(e.basePos.x + halfCapW, e.basePos.y, e.basePos.z).project(camera);
        vT.set(e.basePos.x, e.basePos.y + 0.62, e.basePos.z).project(camera);
        const ul = (vL.x + 1) * 0.5;
        const ur = (vR.x + 1) * 0.5;
        const ut = Math.max(0.003, Math.min(0.045, (1 - vT.y) * 0.5));
        if (ur > 0.025 && ul < 0.975) {
          arches.push({ l: Math.max(0.022, ul), r: Math.min(0.978, ur), topY: ut });
        }
      }

      const buildPath = (scale: number) => {
        const s = (n: number) => (n * scale).toFixed(scale === 1 ? 4 : 1);
        let d = `M ${s(0)},${s(baseY + rCorner)} Q ${s(0)},${s(baseY)} ${s(rCorner)},${s(baseY)}`;
        for (const a of arches) {
          const w = a.r - a.l;
          const shoulder = Math.min(0.022, w * 0.24);
          const peakL = a.l + shoulder;
          const peakR = a.r - shoulder;
          const peakY = Math.min(a.topY, flatY);
          d += ` L ${s(Math.max(rCorner, a.l - 0.008))},${s(baseY)}`;
          d += ` C ${s(a.l + shoulder * 0.2)},${s(baseY)} ${s(a.l + shoulder * 0.35)},${s(peakY)} ${s(peakL)},${s(peakY)}`;
          d += ` L ${s(peakR)},${s(peakY)}`;
          d += ` C ${s(a.r - shoulder * 0.35)},${s(peakY)} ${s(a.r - shoulder * 0.2)},${s(baseY)} ${s(Math.min(1 - rCorner, a.r + 0.008))},${s(baseY)}`;
        }
        d += ` L ${s(1 - rCorner)},${s(baseY)} Q ${s(1)},${s(baseY)} ${s(1)},${s(baseY + rCorner)}`;
        d += ` L ${s(1)},${s(1 - rCorner)} Q ${s(1)},${s(1)} ${s(1 - rCorner)},${s(1)}`;
        d += ` L ${s(rCorner)},${s(1)} Q ${s(0)},${s(1)} ${s(0)},${s(1 - rCorner)} Z`;
        return d;
      };

      clipPathEl.setAttribute('d', buildPath(1));
      outlinePathEl.setAttribute('d', buildPath(1000));
    };

    // 根据当前画布真实尺寸与相机投影，为每颗背景键帽精确反算实际 5 行键盘中对应键槽的 1:1 世界坐标与缩放（绝不挤压重叠）
    const assignRealKeyboardSlots = (w: number, h: number) => {
      const dockW = Math.min(860, w * 0.96) - 44;
      const dockH = 278;
      const dockCenterX = w * 0.5;
      const dockCenterY = h * 0.5 + 72;
      const colsPerRow = 14;
      const rowsCount = 5;
      const cellW = dockW / colsPerRow;
      const cellH = dockH / rowsCount;

      const planeZ = -2.2;
      const dist = camera.position.z - planeZ;
      const visH = 2 * dist * Math.tan((camera.fov * Math.PI) / 360);
      const visW = visH * (w / Math.max(1, h));
      const worldKeyW = (cellW / Math.max(1, w)) * visW;
      const exactScale = Math.max(0.18, Math.min(0.46, (worldKeyW / 2.15) * 0.92));

      const slots: THREE.Vector3[] = [];
      for (let r = 0; r < rowsCount; r++) {
        for (let c = 0; c < colsPerRow; c++) {
          const sx = dockCenterX - dockW * 0.5 + (c + 0.5) * cellW;
          const sy = dockCenterY - dockH * 0.5 + (r + 0.5) * cellH;
          const ndcX = (sx / Math.max(1, w)) * 2 - 1;
          const ndcY = 1 - (sy / Math.max(1, h)) * 2;
          const rayVec = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(camera);
          const dir = rayVec.sub(camera.position).normalize();
          const t = (planeZ - camera.position.z) / dir.z;
          slots.push(camera.position.clone().add(dir.multiplyScalar(t)));
        }
      }

      // 按屏幕从左上到右下的顺序一一配对背景键帽与真实键盘槽位
      const sorted = [...bgEntries].sort((a, b) =>
        a.cell.row !== b.cell.row
          ? a.cell.row - b.cell.row
          : a.cell.col - b.cell.col,
      );
      sorted.forEach((entry, i) => {
        entry.flyOrder = i;
        entry.slotTarget = i < slots.length ? slots[i] : null;
        entry.slotScale = exactScale;
      });
    };

    const resize = () => {
      const parent = canvas.parentElement;
      const w = parent?.clientWidth || window.innerWidth || 1280;
      const h = parent?.clientHeight || window.innerHeight || 720;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      syncTopFramePath(lastAppliedIndent < 0 ? 0 : lastAppliedIndent, true);
      assignRealKeyboardSlots(w, h);
    };
    resize();
    window.addEventListener('resize', resize);

    const pointer = { x: 0, y: 0, active: false, ndcX: -99, ndcY: -99 };
    const handlePointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointer.ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      pointer.active = true;
    };
    const handlePointerLeave = () => {
      pointer.active = false;
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerleave', handlePointerLeave);

    const startTime = performance.now();
    let keyboardStartTime = 0;
    let risingStartTime = 0;
    let lastTypedCount = 0;
    let rafId = 0;

    const tick = (now: number) => {
      const s = stateRef.current;
      const elapsed = now - startTime;

      // === 1. 立体布料：0-260ms 柔滑铺盖 → 260-1150ms 物理重力下垂 → 1150-2050ms 外围大羽化收拢成中心键帽轮廓 → 1850-2580ms 超平滑单层融化 ===
      if (!skipCloth && elapsed < 2620) {
        clothMesh.visible = true;
        const fadeIn = smootherstep(elapsed / 260);
        const edgeShrink = smootherstep((elapsed - 1100) / 920);
        const centerFadeOut = 1 - smootherstep((elapsed - 1850) / 720);
        clothUniforms.uEdgeShrink.value = edgeShrink;
        clothUniforms.uCenterFade.value = fadeIn * centerFadeOut;
        const clothPack = 1 - edgeShrink * 0.08;
        clothMesh.scale.set(clothPack, clothPack, 1);
        if (elapsed < 2080) {
          stepClothPhysics(elapsed);
          (clothPosAttr.array as Float32Array).set(clothPos);
          clothPosAttr.needsUpdate = true;
          clothGeo.computeVertexNormals();
        }
      } else {
        clothMesh.visible = false;
        clothMesh.scale.set(1, 1, 1);
      }

      if (s.stage === 'rising') {
        if (risingStartTime === 0) risingStartTime = now;
      } else {
        risingStartTime = 0;
      }
      const risingElapsed = risingStartTime > 0 ? now - risingStartTime : 0;

      // === 2. 中心高清贴图幽灵键帽：稳态呼吸；进入具体搜索（rising）时在 0-180ms 率先缩小淡出消失 ===
      const motionBlend =
        skipCloth || elapsed >= 2050
          ? skipCloth
            ? 1
            : smootherstep((elapsed - 2050) / 520)
          : 0;
      const heroVanish = s.stage === 'rising' ? smootherstep(risingElapsed / 180) : 0;
      heroGroup.visible = (skipCloth || elapsed >= 1080) && heroVanish < 0.99;
      heroMat.opacity = 1 - heroVanish;
      const breathe = Math.sin(now * 0.0022) * 0.024 * motionBlend;
      const heroBaseScale = (s.stage === 'terrain' ? 0.96 : 1.08) * (1 - heroVanish * 0.48);
      heroGroup.scale.set(heroBaseScale, heroBaseScale, heroBaseScale);
      heroGroup.position.y = -0.05 + breathe + heroVanish * 0.25;
      heroGroup.rotation.x = 0;
      heroGroup.rotation.y =
        (Math.sin(now * 0.0009) * 0.06 +
          (pointer.active ? pointer.ndcX * 0.1 : 0)) *
        motionBlend;

      // === 3. 1240-2560ms：布料收拢快溶解时，在布面对应位置先亮起 100% 像素级重合的白灰色柔光表情 ===
      if (!skipCloth && elapsed >= 1240 && elapsed < 2560) {
        faceGlowMesh.visible = true;
        const glowIn = smootherstep((elapsed - 1240) / 460);
        const glowOut = 1 - smootherstep((elapsed - 2020) / 520);
        const pulse = 0.94 + Math.sin((elapsed - 1240) * 0.006) * 0.06;
        faceGlowMat.opacity = glowIn * glowOut * 0.94 * pulse;
        faceGlowMesh.position.copy(heroGroup.position);
        faceGlowMesh.rotation.copy(heroGroup.rotation);
        faceGlowMesh.scale.copy(heroGroup.scale);
      } else {
        faceGlowMesh.visible = false;
        faceGlowMat.opacity = 0;
      }

      // 阶段 2-4：打字阶段由前 6 颗背景键帽逐颗「弹出 → 明显下压触底 → 弹性回弹」代表拼音输入；随后其余背景键帽随机依次涌现占满屏幕
      if (s.typedCount > lastTypedCount) {
        for (let idx = lastTypedCount; idx < s.typedCount; idx += 1) {
          const hit = bgEntries.find((e) => e.typingIdx === idx);
          if (hit) hit.pressStartAt = now;
        }
        lastTypedCount = s.typedCount;
      } else if (s.typedCount < lastTypedCount) {
        lastTypedCount = s.typedCount;
      }

      if (s.stage === 'keyboard' || s.stage === 'terrain') {
        if (keyboardStartTime === 0) keyboardStartTime = now;
      }

      const kbElapsed = keyboardStartTime > 0 ? now - keyboardStartTime : 0;

      // 大容器一开始保持普通圆角矩形，等键盘快加载完（keyboard 后半段进入 terrain）时再平滑上沿下凹成键帽起伏外框
      const targetIndent =
        s.stage === 'terrain'
          ? 1
          : s.stage === 'keyboard'
            ? smootherstep((kbElapsed - 460) / 680)
            : 0;
      const nextIndent =
        lastAppliedIndent < 0
          ? targetIndent
          : lastAppliedIndent + (targetIndent - lastAppliedIndent) * 0.14;
      syncTopFramePath(nextIndent);

      for (const entry of bgEntries) {
        const shouldShow =
          entry.typingIdx >= 0
            ? s.typedCount > entry.typingIdx ||
              s.stage === 'keyboard' ||
              s.stage === 'terrain' ||
              s.stage === 'rising'
            : (s.stage === 'keyboard' &&
                kbElapsed >= entry.cell.spawnDelayMs * 0.34) ||
              s.stage === 'terrain' ||
              s.stage === 'rising';

        const targetScale = shouldShow ? (s.stage === 'terrain' ? 0.68 : 0.74) : 0;
        const speed = entry.typingIdx >= 0 ? 0.34 : shouldShow ? 0.16 : 0.22;
        entry.scaleCurrent += (targetScale - entry.scaleCurrent) * speed;
        const sc = Math.max(0.001, entry.scaleCurrent);

        // 鼠标滑过范围性按压；打字阶段则执行清晰的「弹出 → 下压触底 → 弹性回弹」物理曲线
        if (s.stage === 'terrain') {
          let hoverPress = 0;
          if (pointer.active) {
            const px = pointer.ndcX * 6.8;
            const py = pointer.ndcY * 3.8;
            const dist = Math.hypot(entry.basePos.x - px, entry.basePos.y - py);
            if (dist < 2.6) {
              hoverPress = Math.pow(Math.cos((dist / 2.6) * (Math.PI / 2)), 1.5) * 0.36;
            }
          }
          entry.pressCurrent += (hoverPress - entry.pressCurrent) * 0.18;
        } else if (entry.pressStartAt >= 0) {
          entry.pressCurrent = evalKeyPressCurve(now - entry.pressStartAt);
        } else {
          entry.pressCurrent = 0;
        }

        const bounce =
          shouldShow && entry.scaleCurrent < targetScale * 0.98
            ? easeOutBack(Math.min(1, entry.scaleCurrent / Math.max(0.01, targetScale))) * 0.04
            : 0;
        const p = entry.pressCurrent;
        if (s.stage === 'rising') {
          // 中心大键帽先消失后，每颗背景键帽按序一颗一颗沿抛物弧线精准飞落到实际键盘 1:1 真实键槽（绝不整体缩放挤压）
          if (!entry.flyStartPos) {
            entry.flyStartPos = entry.obj.position.clone();
          }
          const flyDelay = 130 + entry.flyOrder * 9;
          const u = smootherstep((risingElapsed - flyDelay) / 260);
          if (entry.slotTarget) {
            const arcZ = Math.sin(u * Math.PI) * 0.85;
            entry.obj.position.x =
              entry.flyStartPos.x + (entry.slotTarget.x - entry.flyStartPos.x) * u;
            entry.obj.position.y =
              entry.flyStartPos.y + (entry.slotTarget.y - entry.flyStartPos.y) * u;
            entry.obj.position.z =
              entry.flyStartPos.z + (entry.slotTarget.z - entry.flyStartPos.z) * u + arcZ;
            const curSc = sc + (entry.slotScale - sc) * u;
            entry.obj.scale.set(curSc, curSc, curSc);
          } else {
            const fadeSc = Math.max(0.001, sc * (1 - u));
            entry.obj.scale.set(fadeSc, fadeSc, fadeSc);
          }
          entry.obj.rotation.x = (1 - u) * p * 0.16;
        } else {
          entry.flyStartPos = null;
          entry.obj.scale.set(
            sc * (1 + p * 0.14),
            sc * (1 - p * 0.24),
            sc * (1 + p * 0.14),
          );
          entry.obj.position.x += (entry.basePos.x - entry.obj.position.x) * 0.18;
          entry.obj.position.y = entry.basePos.y - p * 0.42 + bounce;
          entry.obj.position.z = entry.basePos.z - p * 0.38;
          entry.obj.rotation.x = p * 0.16;
        }
      }

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeave);
      heroMat.dispose();
      faceGlowMat.dispose();
      hiGeo.dispose();
      lowGeo.dispose();
      ghostTex.dispose();
      shadowTex.dispose();
      ghostFaceTex.dispose();
      shadowFaceTex.dispose();
      clothGeo.dispose();
      clothMat.dispose();
      studioEnv.dispose();
      pmrem.dispose();
      ghostMat.dispose();
      shadowMat.dispose();
      renderer.dispose();
    };
  }, [variant, cells, skipCloth]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="ghost-keycap-3d-canvas"
      className="search-entrance__3d-canvas"
      aria-hidden="true"
    />
  );
}
