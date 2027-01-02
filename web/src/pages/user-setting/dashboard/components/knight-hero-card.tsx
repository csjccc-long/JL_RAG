import { motion } from 'framer-motion';
import { ArrowUpRight, Sparkles } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { disposeThreeObject, disposeWebGLRenderer } from '@/utils/three-dispose';

import { Routes } from '@/routes';

import type { DashboardTotals } from '../utils';
import { formatCompactNumber } from '../utils';
import { LineWaves } from './line-waves';
import { RollingNumber } from './rolling-number';

/**
 * 生成整个中心海报卡片的「左上小玻璃卡片 + 右下大海报卡片」对角液态平滑融合轮廓：
 * - 左上玻璃小卡 B：[0, 0] -> [bx1, by1]（精致小卡片：宽 40%，高 44%）
 * - 右下海报大卡 A：[ax0, ay0] -> [w, h]（占主体绝大部分：宽 72%，高 87%）
 * - 右上与左下两处内凹拐角使用大半径切向贝塞尔液颈平滑连接成一体。
 */
/**
 * 生成中心海报卡片的连续形变路径（t ∈ [0, 1]）：
 * - t = 0：右下大海报完整占满整个圆角矩形 [1, 1] -> [w-1, h-1]（无左上小卡、无缺口）
 * - t = 1：双连异形组合态（左上小玻璃卡 [1, 1]->[bx1, by1] + 右下大海报 [ax0, ay0]->[w-1, h-1] + 液颈弧）
 * - t ∈ (0, 1)：所有边界与内凹液颈半径随 t 连续平滑插值，驱动 60fps 无闪烁形变过渡
 */
function buildHeroMorphPath(w: number, h: number, rawT: number): string {
  const t = Math.max(0, Math.min(1, rawT));
  const r = 24;

  // 完全占满态：干净完整的圆角矩形
  if (t <= 0.002) {
    return [
      `M 1 ${r}`,
      `Q 1 1 ${r} 1`,
      `L ${w - r} 1`,
      `Q ${w - 1} 1 ${w - 1} ${r}`,
      `L ${w - 1} ${h - r}`,
      `Q ${w - 1} ${h - 1} ${w - r} ${h - 1}`,
      `L ${r} ${h - 1}`,
      `Q 1 ${h - 1} 1 ${h - r}`,
      'Z',
    ].join(' ');
  }

  const targetAx0 = Math.round(w * 0.28);
  const targetAy0 = Math.round(h * 0.13);
  const bx1 = Math.round(w * 0.4);
  const targetBy1 = Math.round(h * 0.44);

  const ax0 = 1 + (targetAx0 - 1) * t;
  const ay0 = 1 + (targetAy0 - 1) * t;
  const by1 = h - 1 - (h - 1 - targetBy1) * t;

  const targetFTop = Math.min(28, w - bx1 - r - 6, targetAy0 - 4);
  const targetFBot = Math.min(32, targetAx0 - r - 6, h - targetBy1 - r - 6);
  const fTop = Math.max(0, Math.min(targetFTop * t, ay0 - 1));
  const fBot = Math.max(0, Math.min(targetFBot * t, ax0 - 1, h - 1 - by1));

  // 右上小卡右角与左下小卡底角的圆角随深度渐进生长，避免 t 很小时控制点交叉
  const rTop = Math.min(r, Math.max(0, (ay0 - 1) * 0.72));
  const rBot = Math.min(r, Math.max(0, (ax0 - 1) * 0.72, (h - 1 - by1) * 0.25));

  const fmt = (n: number) => n.toFixed(2);

  return [
    // 左上角
    `M 1 ${r}`,
    `Q 1 1 ${r} 1`,
    // 顶边至左上小卡右上角
    `L ${fmt(bx1 - rTop)} 1`,
    `Q ${fmt(bx1)} 1 ${fmt(bx1)} ${fmt(1 + rTop)}`,
    // 向下至右上液颈
    `L ${fmt(bx1)} ${fmt(ay0 - fTop)}`,
    // 右上内凹液颈弧
    `C ${fmt(bx1)} ${fmt(ay0 - fTop * 0.25)} ${fmt(bx1 + fTop * 0.25)} ${fmt(ay0)} ${fmt(bx1 + fTop)} ${fmt(ay0)}`,
    // 右下大卡顶边
    `L ${w - r} ${fmt(ay0)}`,
    `Q ${w - 1} ${fmt(ay0)} ${w - 1} ${fmt(ay0 + r)}`,
    // 右边
    `L ${w - 1} ${h - r}`,
    `Q ${w - 1} ${h - 1} ${w - r} ${h - 1}`,
    // 底边至右下大卡左下角
    `L ${fmt(ax0 + rBot)} ${h - 1}`,
    `Q ${fmt(ax0)} ${h - 1} ${fmt(ax0)} ${fmt(h - 1 - rBot)}`,
    // 向上至左下液颈
    `L ${fmt(ax0)} ${fmt(by1 + fBot)}`,
    // 左下内凹液颈弧
    `C ${fmt(ax0)} ${fmt(by1 + fBot * 0.25)} ${fmt(ax0 - fBot * 0.25)} ${fmt(by1)} ${fmt(ax0 - fBot)} ${fmt(by1)}`,
    // 左上小卡底边
    `L ${r} ${fmt(by1)}`,
    `Q 1 ${fmt(by1)} 1 ${fmt(by1 - r)}`,
    'Z',
  ].join(' ');
}

function buildHeroTwinPath(w: number, h: number): string {
  return buildHeroMorphPath(w, h, 1);
}

/**
 * 生成左上玻璃小卡片的基础融合路径（斜向交界处内收，供 Gooey 圆形液泡无缝融合成有机液态边缘）
 */
function buildLeftGlassCorePath(w: number, h: number): string {
  const r = 24;
  const ax0 = Math.round(w * 0.28);
  const ay0 = Math.round(h * 0.13);
  const bx1 = Math.round(w * 0.4);
  const by1 = Math.round(h * 0.44);
  const fTop = Math.min(28, w - bx1 - r - 6, ay0 - 4);
  const fBot = Math.min(32, ax0 - r - 6, h - by1 - r - 6);

  return [
    `M 0 ${r}`,
    `Q 0 0 ${r} 0`,
    `L ${bx1 - r} 0`,
    `Q ${bx1} 0 ${bx1} ${r}`,
    `L ${bx1} ${ay0 - fTop}`,
    `C ${bx1} ${ay0 - fTop * 0.25} ${bx1 + fTop * 0.25} ${ay0} ${bx1 + fTop} ${ay0}`,
    // 沿斜向过渡带略微内收，把边缘完全交给 Gooey 圆形液泡来构筑液态融合过渡
    `L ${ax0} ${by1 + fBot}`,
    `C ${ax0} ${by1 + fBot * 0.25} ${ax0 - fBot * 0.25} ${by1} ${ax0 - fBot} ${by1}`,
    `L ${r} ${by1}`,
    `Q 0 ${by1} 0 ${by1 - r}`,
    'Z',
  ].join(' ');
}

/**
 * 生成真实光学液滴（圆角矩形凸透镜）位移贴图 DataURL：
 * - 四周边缘（外圈 28% 曲率区）产生强烈的液滴边缘折弯折射；
 * - 中心区叠加轻柔的液面凸透镜曲率，让背后的 LineWaves 光丝与马棋子产生清晰肉眼可见的液体扭曲折射。
 */
function createLiquidLensMap(): string {
  if (typeof document === 'undefined') return '';
  const w = 256;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(w, h);
  const data = img.data;
  const halfW = w / 2;
  const halfH = h / 2;
  const rx = halfW - 14;
  const ry = halfH - 14;
  const corner = 26;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x - halfW;
      const py = y - halfH;
      // 圆角矩形有向距离场（SDF）
      const qx = Math.abs(px) - (rx - corner);
      const qy = Math.abs(py) - (ry - corner);
      const outX = Math.max(qx, 0);
      const outY = Math.max(qy, 0);
      const sdf =
        Math.hypot(outX, outY) + Math.min(Math.max(qx, qy), 0) - corner;

      // 归一化到内部边缘厚度（0 = 最外边沿，1 = 深入内部）
      const edgeBand = 56;
      const depth = Math.max(0, Math.min(1, -sdf / edgeBand));
      // 液滴边缘厚润凸曲面曲率梯度（边缘更陡峭、折弯范围更宽）
      const rimCurve = Math.pow(1 - depth, 1.35);

      // 边缘法线方向
      let nx = 0;
      let ny = 0;
      if (qx > 0 || qy > 0) {
        const len = Math.max(1e-4, Math.hypot(outX, outY));
        nx = (outX / len) * Math.sign(px);
        ny = (outY / len) * Math.sign(py);
      } else if (qx > qy) {
        nx = Math.sign(px);
      } else {
        ny = Math.sign(py);
      }

      // 中心强凸液面透镜 + 流动水纹折射弯曲（加大中段折射畸变）
      const u = px / halfW;
      const v = py / halfH;
      const waveX = Math.sin(v * Math.PI * 1.85) * 0.52 + u * 0.58;
      const waveY = Math.cos(u * Math.PI * 1.85) * 0.52 + v * 0.58;

      const dx = Math.max(-1, Math.min(1, nx * rimCurve * 1.0 + waveX * 0.72));
      const dy = Math.max(-1, Math.min(1, ny * rimCurve * 1.0 + waveY * 0.72));

      const idx = (y * w + x) * 4;
      data[idx] = Math.round(128 + dx * 127);
      data[idx + 1] = Math.round(128 + dy * 127);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

type KnightHeroCardProps = {
  totals: DashboardTotals;
  /** 是否处于双连组合状态（由左侧卡片展开触发）；false 时右下大海报完整占满 */
  twinMode?: boolean;
};

const KNIGHT_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  uniform vec3 uMinBounds;
  uniform vec3 uSizeBounds;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec3 normPos = (position - uMinBounds) / max(uSizeBounds, vec3(1e-4));
    vLocalPos = vec3(normPos.x - 0.5, normPos.y, normPos.z - 0.5);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

/**
 * 复刻知识库马棋子（Knight / pillar-6.glb）Hover 状态的午夜银河星空着色器：
 * 深邃宇宙靛蓝 -> 星云暮紫 -> 极光星河青 + 3D 闪烁银河微星尘 + 纯黄金金属棱角镶边
 */
const KNIGHT_FRAGMENT = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uCrownHover;
  uniform float uCrownStartY;

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float vnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x),
        f.y
      ),
      mix(
        mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x),
        f.y
      ),
      f.z
    );
  }

  float fbmFlow(vec3 p) {
    float v = 0.0;
    float a = 0.55;
    for (int i = 0; i < 3; i++) {
      v += a * vnoise3(p);
      p = p * 2.04 + vec3(1.7, 9.2, 4.3);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 keyDir  = normalize(vec3(0.58, 0.72, 0.52));
    vec3 fillDir = normalize(vec3(-0.68, 0.42, 0.48));
    vec3 rimDir  = normalize(vec3(-0.35, 0.55, -0.76));

    float keyDiff  = clamp((dot(N, keyDir)  + 0.25) / 1.25, 0.0, 1.0);
    float fillDiff = clamp((dot(N, fillDir) + 0.45) / 1.45, 0.0, 1.0);
    float rim      = pow(max(0.0, 1.0 - max(0.0, dot(N, V))), 2.6) * max(0.25, dot(N, rimDir) * 0.5 + 0.5);

    vec3 HKey = normalize(keyDir + V);
    vec3 HFill = normalize(fillDir + V);
    float specKey = pow(max(0.0, dot(N, HKey)), 64.0) * 0.55;
    float specFill = pow(max(0.0, dot(N, HFill)), 36.0) * 0.28;

    // 柔和白玉雕塑基底
    float hemi = N.y * 0.5 + 0.5;
    vec3 ambient = mix(vec3(0.42, 0.48, 0.56), vec3(0.92, 0.96, 1.0), hemi) * 0.55;
    float baseAO = mix(0.84, 1.0, smoothstep(0.0, 0.16, vLocalPos.y));
    vec3 baseCol = (vec3(0.93, 0.95, 0.98) * (ambient + vec3(1.0, 0.99, 0.97) * keyDiff * 0.75 + vec3(0.76, 0.88, 1.0) * fillDiff * 0.34)
                 + vec3(1.0) * (specKey + specFill)
                 + vec3(0.84, 0.96, 1.0) * rim * 0.36) * baseAO;

    // 3D 域扭曲流体纹理 + 午夜银河星空晕染
    vec3 flowP = vLocalPos * vec3(5.2, 6.4, 5.2) + vec3(uTime * 0.22, -uTime * 0.42, uTime * 0.16);
    float warpA = fbmFlow(flowP);
    float warpB = fbmFlow(flowP + vec3(warpA * 1.65, -warpA * 1.1, warpA * 1.35) + vec3(2.4, -uTime * 0.28, 5.1));
    float vein = sin(vLocalPos.y * 15.0 + warpA * 5.2 + warpB * 4.4 - uTime * 1.5) * 0.5 + 0.5;
    float mixFlow = clamp(warpB * 0.72 + vein * 0.28, 0.0, 1.0);

    float spanY = max(0.05, 0.985 - uCrownStartY);
    float edgeOffset = ((warpB - 0.5) * 0.14 + (vein - 0.5) * 0.045);
    float startY = mix(0.985, uCrownStartY, smoothstep(0.0, 1.0, uCrownHover));
    float crownMask = smoothstep(startY - 0.045, startY + 0.065, vLocalPos.y + edgeOffset) * smoothstep(0.0, 0.45, uCrownHover);

    vec3 color = baseCol;

    if (crownMask > 0.005) {
      float hFrac = clamp((vLocalPos.y - uCrownStartY) / spanY, 0.0, 1.0);
      float ndv = clamp(dot(N, V), 0.0, 1.0);
      float fresnel = pow(1.0 - ndv, 3.0);
      float thickness = pow(ndv, 1.15);
      float backTrans = pow(clamp(dot(-V, keyDir) * 0.5 + 0.5, 0.0, 1.0), 2.0)
                      * clamp((dot(N, -keyDir) + 0.55) / 1.55, 0.0, 1.0);
      float crystalSpecKey = pow(max(0.0, dot(N, HKey)), 175.0) * 2.3;
      float crystalSpecFill = pow(max(0.0, dot(N, HFill)), 90.0) * 0.85;
      float facetGlint = pow(max(0.0, dot(reflect(-V, N), normalize(vec3(0.45, 0.80, 0.38)))), 40.0);
      float relief = clamp(keyDiff * 0.72 + fillDiff * 0.28, 0.08, 1.0);

      float cosmosGrad = smoothstep(0.12, 0.88, hFrac * 0.62 + mixFlow * 0.38);
      float nebulaBand = smoothstep(0.36, 0.78, vein * 0.55 + warpB * 0.45);

      vec3 midnightVoid = vec3(0.02, 0.03, 0.18);
      vec3 nebulaViolet = vec3(0.24, 0.08, 0.64);
      vec3 astralCyan   = vec3(0.04, 0.62, 0.92);

      vec3 bodyTint = mix(midnightVoid * 2.4, nebulaViolet, smoothstep(0.0, 0.58, cosmosGrad));
      bodyTint = mix(bodyTint, astralCyan, smoothstep(0.45, 1.0, cosmosGrad));
      bodyTint = mix(bodyTint, vec3(0.38, 0.92, 1.18), nebulaBand * 0.36);

      // 3D 银河闪烁星点
      vec3 starCell = floor(vLocalPos * vec3(28.0, 34.0, 28.0));
      vec3 starLocal = fract(vLocalPos * vec3(28.0, 34.0, 28.0)) - 0.5;
      float starSeed = hash31(starCell + vec3(7.1, 13.7, 3.3));
      float starDot = 0.0;
      if (starSeed > 0.84) {
        float dStar = length(starLocal);
        float twinkle = 0.45 + 0.55 * sin(uTime * (2.6 + starSeed * 4.0) + starSeed * 62.8);
        starDot = smoothstep(0.28, 0.04, dStar) * twinkle * 2.25;
      }
      vec3 starCol = mix(vec3(0.85, 0.96, 1.35), vec3(1.30, 1.12, 0.78), fract(starSeed * 19.3));

      vec3 innerAbs = mix(midnightVoid, vec3(0.06, 0.08, 0.34), cosmosGrad);
      vec3 rimTint  = mix(vec3(0.36, 0.24, 1.18), vec3(0.22, 0.96, 1.24), cosmosGrad);

      vec3 crystalCol = mix(innerAbs, bodyTint, relief * 0.78) * (0.28 + 0.64 * relief)
                      + innerAbs * thickness * 0.26
                      + mix(vec3(0.24, 0.14, 0.88), vec3(0.14, 0.76, 1.18), cosmosGrad) * backTrans * 0.38
                      + rimTint * fresnel * 1.48
                      + vec3(0.96, 1.08, 1.35) * (crystalSpecKey + crystalSpecFill * 0.65)
                      + starCol * starDot
                      + vec3(0.54, 0.86, 1.32) * facetGlint * (0.48 + 0.32 * vein);

      // 纯黄金金属棱角镶边
      float nCurv = length(dFdx(N)) + length(dFdy(N));
      float ridgeBorder = smoothstep(0.14, 0.44, nCurv);
      float topRimBorder = smoothstep(0.84, 0.96, hFrac) * smoothstep(0.25, 0.85, abs(N.y) + 0.35);
      float collarTrim = (1.0 - smoothstep(0.0, 0.038, abs(vLocalPos.y - (uCrownStartY + 0.035)))) * 0.85;
      float silhouetteGold = pow(1.0 - ndv, 3.8) * 0.78;
      float goldBorderMask = clamp(max(max(ridgeBorder * 0.92, topRimBorder * 0.85), max(collarTrim, silhouetteGold)), 0.0, 1.0);

      vec3 goldMetal = mix(vec3(0.76, 0.54, 0.12), vec3(1.26, 1.04, 0.48), relief * 0.68 + fresnel * 0.32)
                     + vec3(1.35, 1.24, 0.88) * crystalSpecKey * 0.65;
      crystalCol = mix(crystalCol, goldMetal, goldBorderMask * 0.42);

      color = mix(baseCol, crystalCol, crownMask);
    }

    // 轻微色调映射与 Gamma
    color = color / (color + vec3(0.85));
    color = pow(max(color, vec3(0.0)), vec3(1.0 / 1.12));
    gl_FragColor = vec4(color, 1.0);
  }
`;

function KnightHoverCanvas() {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 30);
    camera.position.set(0, 0.16, 4.9);
    camera.lookAt(0, 0.06, 0);

    const holder = new THREE.Group();
    scene.add(holder);

    const uniforms = {
      uTime: { value: 0 },
      uCrownHover: { value: 1.0 },
      uCrownStartY: { value: 0.24 },
      uMinBounds: { value: new THREE.Vector3(-0.5, 0, -0.5) },
      uSizeBounds: { value: new THREE.Vector3(1, 1, 1) },
    };

    const shaderMat = new THREE.ShaderMaterial({
      vertexShader: KNIGHT_VERTEX,
      fragmentShader: KNIGHT_FRAGMENT,
      uniforms,
    });

    let disposed = false;
    let modelRoot: THREE.Object3D | null = null;
    const pointer = { tx: 0, ty: 0, cx: 0, cy: 0 };

    const loader = new GLTFLoader();
    loader.load(
      '/pillars/pillar-6.glb',
      (gltf) => {
        if (disposed) return;
        const root = gltf.scene;
        root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        uniforms.uMinBounds.value.copy(box.min);
        uniforms.uSizeBounds.value.copy(size);

        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) {
            const origMat = mesh.material;
            if (Array.isArray(origMat)) {
              origMat.forEach((m) => m.dispose());
            } else {
              origMat?.dispose();
            }
            mesh.material = shaderMat;
          }
        });

        const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
        const scale = 2.52 / maxDim;
        root.position.set(-center.x, -center.y, -center.z);
        holder.add(root);
        holder.scale.setScalar(scale);
        // 沿右下海报大卡斜姿并向右回摆倾斜一点（更挺拔舒展的侧颜视角）
        holder.rotation.set(0.06, 0.62, Math.PI * 0.14);
        holder.position.set(0.24, -0.14, 0);
        modelRoot = root;
      },
      undefined,
      () => {
        // 模型不可用时静默降级
      },
    );

    const resize = () => {
      const rect = host.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    let cachedRect = host.getBoundingClientRect();
    const refreshRect = () => {
      cachedRect = host.getBoundingClientRect();
    };
    resize();

    const onMove = (e: PointerEvent) => {
      const rect = cachedRect;
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      pointer.tx = Math.max(-1, Math.min(1, nx));
      pointer.ty = Math.max(-1, Math.min(1, ny));
    };
    const onLeave = () => {
      pointer.tx = 0;
      pointer.ty = 0;
    };
    host.addEventListener('pointermove', onMove, { passive: true });
    host.addEventListener('pointerleave', onLeave, { passive: true });
    window.addEventListener('resize', refreshRect, { passive: true });
    window.addEventListener('scroll', refreshRect, { passive: true });

    let raf = 0;
    let inView = true;
    const start = performance.now();
    const animate = (now: number) => {
      raf = 0;
      if (disposed || document.hidden || !inView) return;
      const t = (now - start) / 1000;
      uniforms.uTime.value = t;
      pointer.cx += (pointer.tx - pointer.cx) * 0.06;
      pointer.cy += (pointer.ty - pointer.cy) * 0.06;
      if (modelRoot) {
        holder.rotation.y =
          0.62 + Math.sin(t * 0.55) * 0.08 + pointer.cx * 0.2;
        holder.rotation.x = 0.06 + Math.cos(t * 0.45) * 0.03 + pointer.cy * 0.1;
        holder.rotation.z = Math.PI * 0.14 + Math.sin(t * 0.4) * 0.025;
        holder.position.y = -0.14 + Math.sin(t * 1.15) * 0.045;
      }
      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    const resume = () => {
      if (!disposed && !raf && !document.hidden && inView) {
        raf = requestAnimationFrame(animate);
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      } else {
        refreshRect();
        resume();
      }
    };
    const io = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (inView) {
        refreshRect();
        resume();
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    });
    io.observe(host);
    document.addEventListener('visibilitychange', onVisibilityChange);
    raf = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', refreshRect);
      window.removeEventListener('scroll', refreshRect);
      ro.disconnect();
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      if (modelRoot) {
        disposeThreeObject(modelRoot);
      }
      shaderMat.dispose();
      disposeWebGLRenderer(renderer);
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={hostRef}
      className="pointer-events-auto relative size-full"
      aria-label="知识库星空骏马雕塑"
    />
  );
}

/**
 * 6 枚极简几何国际象棋镂空徽章（战车 / 骑士 / 主教 / 国王 / 皇后 / 兵卒）
 * 统一 32×32 圆角容器包裹，内部通过 SVG <mask> 将棋子轮廓彻底镂空透出底色，
 * 轮廓采用现代包豪斯极简几何造型，去掉琐碎细节，强化特征识别（如主教 45° 斜切、皇后三峰菱钻冠）。
 */
const CHESS_SILHOUETTES: {
  key: string;
  label: string;
  /** 镂空挖去的棋子主轮廓（在 mask 中以黑色挖空） */
  cutoutPath: string;
  /** 棋子内部保留的特色实色细部（在 mask 中以白色保留，如主教斜切口） */
  featureStroke?: string;
}[] = [
  {
    key: 'rook',
    label: '战车',
    cutoutPath:
      'M9 7.6 H12.6 V10.8 H14.2 V7.6 H17.8 V10.8 H19.4 V7.6 H23 V13.1 L20.8 15.1 V21.4 L23.4 24.8 H8.6 L11.2 21.4 V15.1 L9 13.1 Z',
  },
  {
    key: 'knight',
    label: '骑士',
    cutoutPath:
      'M11.2 24.8 H22.8 C23.3 21.2 23.4 17.4 22.2 14.0 C21.1 10.6 18.4 8.3 14.8 7.8 L12.8 6.1 L12.4 9.2 C10.3 10.5 8.7 12.6 8.2 15.1 C7.9 16.4 8.9 17.3 10.2 16.9 L14.4 15.6 C15.2 15.3 15.8 16.0 15.4 16.8 C13.9 19.2 11.9 21.6 11.2 24.8 Z',
  },
  {
    key: 'bishop',
    label: '主教',
    cutoutPath:
      'M16 5.5 A2.1 2.1 0 1 1 15.99 5.5 Z M16 9.5 C12.3 12.0 10.5 15.4 11.1 18.6 C11.5 20.5 12.7 21.6 13.1 22.2 L9.3 24.8 H22.7 L18.9 22.2 C19.3 21.6 20.5 20.5 20.9 18.6 C21.5 15.4 19.7 12.0 16 9.5 Z',
    featureStroke: 'M16.3 13.1 L20.9 17.7',
  },
  {
    key: 'king',
    label: '国王',
    cutoutPath:
      'M14.7 5.5 H17.3 V7.8 H19.7 V10.2 H17.3 V12.0 H14.7 V10.2 H12.3 V7.8 H14.7 Z M16 12.2 C11.5 12.2 9.3 14.8 10.3 18.4 L11.9 22.2 L8.9 24.8 H23.1 L20.1 22.2 L21.7 18.4 C22.7 14.8 20.5 12.2 16 12.2 Z',
  },
  {
    key: 'queen',
    label: '皇后',
    cutoutPath:
      'M16 5.3 L17.8 7.5 L16 9.7 L14.2 7.5 Z M8.4 10.7 L12.7 16.5 L16 10.4 L19.3 16.5 L23.6 10.7 L21.1 21.8 L23.1 24.8 H8.9 L10.9 21.8 Z',
  },
  {
    key: 'pawn',
    label: '兵卒',
    cutoutPath:
      'M16 6.8 A4.0 4.0 0 1 1 15.99 6.8 Z M12.4 15.4 H19.6 C19.8 18.8 21.0 22.2 22.8 24.8 H9.2 C11.0 22.2 12.2 18.8 12.4 15.4 Z',
  },
];

export function KnightHeroCard({
  totals,
  twinMode = false,
}: KnightHeroCardProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');
  const uid = useId();
  const lensMapUrl = useMemo(() => createLiquidLensMap(), []);

  const heroHostRef = useRef<HTMLDivElement | null>(null);
  const [heroSize, setHeroSize] = useState({ w: 434, h: 372 });

  useEffect(() => {
    const el = heroHostRef.current;
    if (!el) return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) {
        setHeroSize({ w: Math.round(r.width), h: Math.round(r.height) });
      }
    };
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    sync();
    return () => ro.disconnect();
  }, []);

  const heroTwinPath = useMemo(
    () => buildHeroTwinPath(heroSize.w, heroSize.h),
    [heroSize.w, heroSize.h],
  );
  const leftGlassCorePath = useMemo(
    () => buildLeftGlassCorePath(heroSize.w, heroSize.h),
    [heroSize.w, heroSize.h],
  );

  const safeUid = uid.replace(/:/g, '');
  const heroStrokeGradId = `dash-hero-twin-stroke-${safeUid}`;
  const gooeyFilterId = `dash-liquid-gooey-${safeUid}`;
  const gooeyEdgeFilterId = `dash-liquid-gooey-edge-${safeUid}`;
  const leftGlassMaskId = `dash-liquid-left-mask-${safeUid}`;
  const leftGlassShapeId = `dash-liquid-left-shape-${safeUid}`;
  const heroTwinClipId = `dash-hero-twin-clip-${safeUid}`;
  const heroOuterClipId = `dash-hero-outer-clip-${safeUid}`;

  // 实时形变动画（0 = 完整占满大海报，1 = 左上小玻璃卡 + 右下大海报双连组合态）
  const morphValRef = useRef(twinMode ? 1 : 0);
  const outerClipPathRef = useRef<SVGPathElement | null>(null);
  const strokePathRef = useRef<SVGPathElement | null>(null);
  const initialMorphPath = useMemo(
    () => buildHeroMorphPath(heroSize.w, heroSize.h, twinMode ? 1 : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [heroSize.w, heroSize.h],
  );

  useEffect(() => {
    const target = twinMode ? 1 : 0;
    const from = morphValRef.current;
    const duration = twinMode ? 460 : 340;
    let raf = 0;
    const startTime = performance.now();

    const applyPath = (t: number) => {
      const d = buildHeroMorphPath(heroSize.w, heroSize.h, t);
      outerClipPathRef.current?.setAttribute('d', d);
      strokePathRef.current?.setAttribute('d', d);
    };

    if (Math.abs(target - from) < 0.001) {
      morphValRef.current = target;
      applyPath(target);
      return;
    }

    // 与左侧卡片同频的缓动曲线：展开略带弹性饱满，收拢利落平滑
    const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
    const easeInOutCubic = (x: number) =>
      x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

    const tick = (now: number) => {
      const raw = Math.min(1, (now - startTime) / duration);
      const eased = twinMode ? easeOutExpo(raw) : easeInOutCubic(raw);
      const cur = from + (target - from) * eased;
      morphValRef.current = cur;
      applyPath(cur);
      if (raw < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        morphValRef.current = target;
        applyPath(target);
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [twinMode, heroSize.w, heroSize.h]);

  // 沿左上玻璃小卡与右下海报大卡斜向连接过渡带的液态圆形基准点
  const transitionBlobs = useMemo(() => {
    const ax0 = Math.round(heroSize.w * 0.28);
    const ay0 = Math.round(heroSize.h * 0.13);
    const bx1 = Math.round(heroSize.w * 0.4);
    const by1 = Math.round(heroSize.h * 0.44);
    const fTop = Math.min(28, heroSize.w - bx1 - 30, ay0 - 4);
    const fBot = Math.min(32, ax0 - 30, heroSize.h - by1 - 30);

    // 斜向连接过渡线起点 P0 (右上接点) -> 终点 P1 (左下接点)
    const x0 = bx1 + fTop;
    const y0 = ay0;
    const x1 = ax0;
    const y1 = by1 + fBot;
    const lerp = (t: number) => ({
      x: x0 + (x1 - x0) * t,
      y: y0 + (y1 - y0) * t,
    });

    const p1 = lerp(0.18);
    const p2 = lerp(0.46);
    const p3 = lerp(0.76);
    const p4 = lerp(0.92);

    return {
      lerp,
      // 融合在斜边上、露出饱满圆弧的液态半融圆
      fused: [
        { cx: p1.x + 2, cy: p1.y + 4, r: 22, dx: 6.5, dy: 5, speed: 1.15, phase: 0 },
        { cx: p2.x + 6, cy: p2.y + 4, r: 26, dx: 8.5, dy: -5.5, speed: 0.95, phase: 1.4 },
        { cx: p3.x + 3, cy: p3.y + 2, r: 23, dx: 7.5, dy: 6, speed: 1.05, phase: 2.8 },
        { cx: p4.x - 2, cy: p4.y - 4, r: 17, dx: 5.5, dy: -4.5, speed: 1.25, phase: 4.1 },
      ],
    };
  }, [heroSize.w, heroSize.h]);

  // 使用原生 rAF 直接更新 SVG <circle> 的 cx/cy/r 属性：
  // 100% 实时驱动 <mask> 与 <use> 折光边缘重绘（零 React 重渲染、零控制台报错）
  const fusedCircleRefs = useRef<(SVGCircleElement | null)[]>([]);
  const dropCircleRefs = useRef<(SVGCircleElement | null)[]>([]);

  useEffect(() => {
    const { lerp, fused } = transitionBlobs;

    type DropState = {
      t: number; // 斜边上的随机出发位置
      rMax: number; // 完整圆半径
      outX: number; // 向右流出的水平距离（足以彻底脱离拉丝成完整圆）
      outY: number; // 垂直偏移
      driftY: number; // 独立漂浮时的垂直微晃
      dur: number; // 单次流出->完整圆悬停->回流周期（秒）
      age: number; // 当前已运行时间（秒）
      wait: number; // 下一次随机流出前的静默间隔（秒）
    };

    const spawnDrop = (initialAge = 0): DropState => ({
      t: 0.16 + Math.random() * 0.68,
      rMax: 11.5 + Math.random() * 5,
      outX: 52 + Math.random() * 24,
      outY: 4 + Math.random() * 18,
      driftY: (Math.random() - 0.5) * 14,
      dur: 4.6 + Math.random() * 1.8,
      age: initialAge,
      wait: 0.6 + Math.random() * 1.8,
    });

    // 2 个错峰随机发射槽：首颗默认直接处于「正在拉丝流出成完整圆」的黄金相位，保证打开即可见
    const drops: DropState[] = [
      {
        t: 0.34,
        rMax: 14.5,
        outX: 60,
        outY: 12,
        driftY: -6,
        dur: 5.2,
        age: 1.6,
        wait: 0.8,
      },
      spawnDrop(-1.4),
    ];

    let raf = 0;
    let last = performance.now();
    const t0 = last;

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const elapsed = (now - t0) / 1000;

      // 1. 驱动斜边半融圆弧缓慢呼吸流动
      for (let i = 0; i < fused.length; i++) {
        const el = fusedCircleRefs.current[i];
        if (!el) continue;
        const b = fused[i];
        const s1 = Math.sin(elapsed * b.speed + b.phase);
        const s2 = Math.cos(elapsed * b.speed * 0.8 + b.phase);
        el.setAttribute('cx', (b.cx + s1 * b.dx).toFixed(2));
        el.setAttribute('cy', (b.cy + s2 * b.dy).toFixed(2));
        el.setAttribute('r', (b.r + s1 * 1.8).toFixed(2));
      }

      // 2. 驱动随机流出的完整圆形液滴（拉丝脱离 -> 完整圆独立漂浮 -> 优雅回流融合 -> 随机换点再流出）
      for (let i = 0; i < drops.length; i++) {
        const el = dropCircleRefs.current[i];
        if (!el) continue;
        const d = drops[i];
        d.age += dt;

        if (d.age > d.dur + d.wait) {
          drops[i] = spawnDrop(0);
          continue;
        }

        const origin = lerp(d.t);
        if (d.age < 0 || d.age > d.dur) {
          // 静默藏回主体内
          el.setAttribute('cx', (origin.x - 16).toFixed(2));
          el.setAttribute('cy', origin.y.toFixed(2));
          el.setAttribute('r', '0');
          continue;
        }

        // u ∈ [0, 1]：0->0.38 流出并拉丝断开，0.38->0.68 完整圆独立悬停微晃，0.68->1 回流相融
        const u = d.age / d.dur;
        let reach = 0;
        let scale = 0.7;
        let drift = 0;
        if (u < 0.38) {
          const p = u / 0.38;
          // 平滑缓出（easeInOutCubic）
          reach = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
          scale = 0.72 + 0.28 * reach;
        } else if (u < 0.68) {
          const p = (u - 0.38) / 0.3;
          reach = 1 + Math.sin(p * Math.PI) * 0.06;
          scale = 1 + Math.sin(p * Math.PI) * 0.05;
          drift = Math.sin(p * Math.PI) * d.driftY;
        } else {
          const p = (u - 0.68) / 0.32;
          const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
          reach = 1 - ease;
          scale = 1 - 0.35 * ease;
        }

        const cx = origin.x - 10 + d.outX * reach;
        const cy = origin.y + d.outY * reach + drift;
        const r = Math.max(0.1, d.rMax * scale);

        el.setAttribute('cx', cx.toFixed(2));
        el.setAttribute('cy', cy.toFixed(2));
        el.setAttribute('r', r.toFixed(2));
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [transitionBlobs]);

  return (
    <div
      ref={heroHostRef}
      className="relative col-span-12 min-h-[348px] lg:col-span-5"
    >
      {/* 实时形变外轮廓 clipPath 定义：支持 60fps 零闪烁从完整圆角矩形变形为双连异形轮廓 */}
      <svg
        width="0"
        height="0"
        aria-hidden="true"
        className="pointer-events-none absolute"
      >
        <defs>
          <clipPath id={heroOuterClipId} clipPathUnits="userSpaceOnUse">
            <path ref={outerClipPathRef} d={initialMorphPath} />
          </clipPath>
        </defs>
      </svg>
      {/* 阶段 1：中心极光竖线先亮起，随即随光幕向两侧展开并渐隐 */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-4 left-1/2 z-20 w-[2px] -translate-x-1/2 rounded-full"
        style={{
          background:
            'linear-gradient(180deg, transparent 0%, rgba(94, 242, 230, 0.95) 22%, #ffffff 50%, rgba(94, 242, 230, 0.95) 78%, transparent 100%)',
          boxShadow: '0 0 18px 2px rgba(94, 242, 230, 0.72)',
        }}
        initial={{ scaleY: 0, opacity: 0 }}
        animate={{ scaleY: [0, 1, 1], opacity: [0, 1, 0] }}
        transition={{
          duration: 0.62,
          times: [0, 0.32, 1],
          ease: [0.22, 1, 0.36, 1],
        }}
      />

      {/* 阶段 2：主体双连异形卡片从中心一条线向左右两侧平滑拉开展现 */}
      <motion.article
        initial={{
          clipPath: 'inset(0% 49.7% 0% 49.7%)',
          opacity: 0.92,
        }}
        animate={{
          clipPath: 'inset(0% 0% 0% 0%)',
          opacity: 1,
        }}
        transition={{
          duration: 0.92,
          delay: 0.16,
          ease: [0.16, 1, 0.3, 1],
        }}
        className="group relative size-full"
      >
        {/* 专属于右上玻璃态小卡片的强光学折射位移 + 柔和磨砂滤镜 */}
        {lensMapUrl && (
          <svg
            width="0"
            height="0"
            aria-hidden="true"
            className="pointer-events-none absolute"
          >
            <defs>
              <filter
                id="dash-liquid-lens-refract"
                x="-28%"
                y="-28%"
                width="156%"
                height="156%"
                colorInterpolationFilters="sRGB"
              >
                <feImage
                  href={lensMapUrl}
                  preserveAspectRatio="none"
                  result="lensMap"
                />
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="lensMap"
                  scale="155"
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="displaced"
                />
                <feGaussianBlur in="displaced" stdDeviation="1.4" />
              </filter>
            </defs>
          </svg>
        )}

        {/* 上方凹槽内的液态镂空棋子长条容器：不依赖 hover，随左侧卡片展开（twinMode）从左侧小卡右壁以液体涌流特性向右流出 */}
        {(() => {
          const safeUid = uid.replace(/:/g, '');
          const barMaskId = `hero-chess-bar-mask-${safeUid}`;
          const barGradId = `hero-chess-bar-grad-${safeUid}`;
          const barSpecId = `hero-chess-bar-spec-${safeUid}`;
          const barCausticId = `hero-chess-bar-caustic-${safeUid}`;
          const barSheenId = `hero-chess-bar-sheen-${safeUid}`;
          const slotW = Math.max(196, Math.round(heroSize.w * 0.6 - 34));
          const slotH = 34;
          const padX = 12;
          const usableW = slotW - padX * 2;
          const cellW = usableW / CHESS_SILHOUETTES.length;
          const pieceScale = Math.min(0.84, (cellW - 4) / 32);
          const pieceSize = 32 * pieceScale;
          const pieceY = (slotH - pieceSize) / 2;

          return (
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute z-[1] text-[rgb(var(--accent-primary))]"
              initial={false}
              animate={
                twinMode
                  ? {
                      clipPath: 'inset(-8px -8px -8px -12px round 17px)',
                      scaleX: [0.84, 1.03, 1],
                      scaleY: [0.76, 1.06, 1],
                      x: 0,
                      opacity: 1,
                    }
                  : {
                      clipPath: 'inset(0px 100% 0px 0px round 17px)',
                      scaleX: 0.84,
                      scaleY: 0.78,
                      x: -14,
                      opacity: 0,
                    }
              }
              transition={
                twinMode
                  ? {
                      clipPath: {
                        duration: 0.64,
                        delay: 0.08,
                        ease: [0.16, 1, 0.3, 1],
                      },
                      scaleX: {
                        duration: 0.68,
                        delay: 0.08,
                        times: [0, 0.62, 1],
                        ease: [0.22, 1, 0.36, 1],
                      },
                      scaleY: {
                        duration: 0.68,
                        delay: 0.08,
                        times: [0, 0.58, 1],
                        ease: [0.22, 1, 0.36, 1],
                      },
                      x: {
                        duration: 0.58,
                        delay: 0.08,
                        ease: [0.22, 1, 0.36, 1],
                      },
                      opacity: { duration: 0.24, delay: 0.06 },
                    }
                  : {
                      clipPath: { duration: 0.3, ease: [0.4, 0, 0.2, 1] },
                      scaleX: { duration: 0.28, ease: [0.4, 0, 0.2, 1] },
                      scaleY: { duration: 0.28, ease: [0.4, 0, 0.2, 1] },
                      x: { duration: 0.28, ease: [0.4, 0, 0.2, 1] },
                      opacity: { duration: 0.22 },
                    }
              }
              style={{
                left: 'calc(40% + 18px)',
                right: '14px',
                top: '7px',
                height: `${slotH}px`,
                transformOrigin: 'left center',
                filter:
                  'drop-shadow(0 5px 12px rgba(var(--accent-primary), 0.3)) drop-shadow(0 1px 2px rgba(0, 64, 68, 0.2))',
              }}
            >
              <svg
                viewBox={`0 0 ${slotW} ${slotH}`}
                width="100%"
                height="100%"
                className="block size-full overflow-visible"
              >
                <defs>
                  {/* 晶莹液态主体渐变（冰青镜面 -> 极光青 -> 深海琉璃青） */}
                  <linearGradient
                    id={barGradId}
                    x1="0"
                    y1="0"
                    x2={slotW}
                    y2={slotH}
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="#86f8ee" stopOpacity="0.92" />
                    <stop
                      offset="38%"
                      stopColor="currentColor"
                      stopOpacity="0.94"
                    />
                    <stop offset="78%" stopColor="#00a59f" stopOpacity="0.92" />
                    <stop offset="100%" stopColor="#0c6e78" stopOpacity="0.9" />
                  </linearGradient>

                  {/* 顶部水润凸面高光反射带 */}
                  <linearGradient
                    id={barSpecId}
                    x1="0"
                    y1="1"
                    x2="0"
                    y2="16"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.72" />
                    <stop offset="55%" stopColor="#d8fffb" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
                  </linearGradient>

                  {/* 底部液体焦散反光带 */}
                  <linearGradient
                    id={barCausticId}
                    x1="0"
                    y1={slotH - 10}
                    x2="0"
                    y2={slotH}
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="#7ffaf0" stopOpacity="0" />
                    <stop offset="100%" stopColor="#b8fff8" stopOpacity="0.52" />
                  </linearGradient>

                  {/* 内部缓慢流动的液态柔光斑 */}
                  <radialGradient id={barSheenId} cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.46" />
                    <stop offset="60%" stopColor="#7bf7ec" stopOpacity="0.16" />
                    <stop offset="100%" stopColor="#7bf7ec" stopOpacity="0" />
                  </radialGradient>

                  {/* 真实镂空蒙版：外白内黑，6 枚极简几何棋子精准挖穿 */}
                  <mask id={barMaskId}>
                    <rect
                      x="0"
                      y="0"
                      width={slotW}
                      height={slotH}
                      fill="white"
                    />
                    {CHESS_SILHOUETTES.map((piece, idx) => {
                      const tx =
                        padX + idx * cellW + (cellW - pieceSize) / 2;
                      return (
                        <g
                          key={piece.key}
                          transform={`translate(${tx.toFixed(2)}, ${pieceY.toFixed(2)}) scale(${pieceScale.toFixed(3)})`}
                        >
                          <path d={piece.cutoutPath} fill="black" />
                          {piece.featureStroke && (
                            <path
                              d={piece.featureStroke}
                              stroke="white"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              fill="none"
                            />
                          )}
                        </g>
                      );
                    })}
                  </mask>
                </defs>

                {/* 液态整体组：全部受统一镂空蒙版裁剪，棋子部分完全透出后方真实底色 */}
                <g mask={`url(#${barMaskId})`}>
                  {/* 液态胶囊主体 */}
                  <rect
                    x="0.5"
                    y="0.5"
                    width={slotW - 1}
                    height={slotH - 1}
                    rx={slotH / 2}
                    fill={`url(#${barGradId})`}
                  />

                  {/* 液面内部缓缓流动的光波（营造真实液体呼吸感） */}
                  <motion.ellipse
                    cx={slotW * 0.35}
                    cy={slotH * 0.48}
                    rx={slotW * 0.28}
                    ry={slotH * 0.72}
                    fill={`url(#${barSheenId})`}
                    animate={
                      twinMode
                        ? {
                            cx: [slotW * 0.2, slotW * 0.82, slotW * 0.2],
                          }
                        : { cx: slotW * 0.2 }
                    }
                    transition={{
                      duration: 5.6,
                      repeat: Infinity,
                      ease: 'easeInOut',
                    }}
                  />

                  {/* 顶部水润液滴高光反射条 */}
                  <rect
                    x="6"
                    y="2.2"
                    width={slotW - 12}
                    height="12"
                    rx="6"
                    fill={`url(#${barSpecId})`}
                  />

                  {/* 底部液体焦散折光带 */}
                  <rect
                    x="8"
                    y={slotH - 9}
                    width={slotW - 16}
                    height="7.5"
                    rx="4"
                    fill={`url(#${barCausticId})`}
                  />
                </g>

                {/* 外缘晶莹冰青玻璃液膜描边 */}
                <rect
                  x="0.75"
                  y="0.75"
                  width={slotW - 1.5}
                  height={slotH - 1.5}
                  rx={(slotH - 1.5) / 2}
                  fill="none"
                  stroke="rgba(218, 255, 252, 0.78)"
                  strokeWidth="1.15"
                />
              </svg>
            </motion.div>
          );
        })()}

        {/* 整体裁剪体：正常态占满整个圆角矩形，左侧卡片展开时平滑形变为双连异形轮廓 */}
        <div
          className="relative z-[2] size-full overflow-hidden"
          style={{
            clipPath: `url(#${heroOuterClipId})`,
            WebkitClipPath: `url(#${heroOuterClipId})`,
            background:
              'radial-gradient(120% 100% at 38% 36%, #0a2328 0%, #06141a 52%, #04090e 100%)',
          }}
        >
          {/* 底层 WebGL2 LineWaves 极光流光波纹背景 */}
          <div className="absolute inset-0 z-0">
            <LineWaves
              color1="#ffffff"
              color2="#5ef2e6"
              color3="#8da9ff"
              speed={0.3}
              lineCount={72}
              lineWidth={1.3}
              highlight={1}
              warpIntensity={1}
              rotation={-33}
              enableMouseInteraction
              colorCycleSpeed={1}
              glow={0.65}
              brightness={1.05}
              highlightWidth={1}
              warpScale={1}
              edgeFade={0.12}
              mouseInfluence={2}
              clickRipple
              intro
              lightMode={false}
              opacity={0.95}
            />
          </div>

          {/* 柔和暗角与极光星云环境光晕 */}
          <div
            className="pointer-events-none absolute inset-0 z-[1]"
            style={{
              background:
                'radial-gradient(62% 62% at 62% 56%, rgba(0, 190, 180, 0.24) 0%, rgba(76, 48, 168, 0.16) 46%, transparent 74%), linear-gradient(180deg, rgba(4, 12, 18, 0.1) 0%, rgba(4, 12, 18, 0.56) 100%)',
            }}
          />

          {/* 3D 星空骏马雕塑（主体位于右下海报大卡片，右上至左下斜 45°） */}
          <div className="absolute inset-0 z-[2]">
            <KnightHoverCanvas />
          </div>

          {/* 隐藏 SVG 定义：将左上玻璃主体 + 斜向过渡圆形液泡 + 独立完整圆滴用 Gooey 滤镜融为一体，作为实时动态液态玻璃蒙版 */}
          <svg
            className="pointer-events-none absolute inset-0 size-full"
            width={heroSize.w}
            height={heroSize.h}
            viewBox={`0 0 ${heroSize.w} ${heroSize.h}`}
            aria-hidden="true"
          >
            <defs>
              <clipPath id={heroTwinClipId} clipPathUnits="userSpaceOnUse">
                <path d={heroTwinPath} />
              </clipPath>

              {/* 液态 Metaball 融合滤镜：让左上玻璃主体与斜边圆泡、独立圆滴像真实液体般平滑融合与拉丝 */}
              <filter
                id={gooeyFilterId}
                x="-15%"
                y="-15%"
                width="130%"
                height="130%"
                colorInterpolationFilters="sRGB"
              >
                <feGaussianBlur
                  in="SourceGraphic"
                  stdDeviation="8"
                  result="blur"
                />
                <feColorMatrix
                  in="blur"
                  mode="matrix"
                  values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10"
                  result="goo"
                />
              </filter>

              {/* 自动从流动的 Gooey 液态整体提取 1.6px 冰青白光折光边缘线 */}
              <filter
                id={gooeyEdgeFilterId}
                x="-15%"
                y="-15%"
                width="130%"
                height="130%"
                colorInterpolationFilters="sRGB"
              >
                <feMorphology
                  in="SourceAlpha"
                  operator="dilate"
                  radius="1.35"
                  result="dilated"
                />
                <feComposite
                  in="dilated"
                  in2="SourceAlpha"
                  operator="out"
                  result="ring"
                />
                <feFlood floodColor="#c8fff8" floodOpacity="0.82" result="tint" />
                <feComposite in="tint" in2="ring" operator="in" />
              </filter>

              {/* 左上玻璃主体 + 斜边融合半圆 + 随机拉丝流出的完整液态圆滴（全部原生 rAF 实时驱动） */}
              <g id={leftGlassShapeId} clipPath={`url(#${heroTwinClipId})`}>
                <g filter={`url(#${gooeyFilterId})`}>
                  <path d={leftGlassCorePath} fill="white" />
                  {transitionBlobs.fused.map((b, i) => (
                    <circle
                      key={`fused-${i}`}
                      ref={(el) => {
                        fusedCircleRefs.current[i] = el;
                      }}
                      cx={b.cx}
                      cy={b.cy}
                      r={b.r}
                      fill="white"
                    />
                  ))}
                  {[0, 1].map((slot) => (
                    <circle
                      key={`emitted-drop-${slot}`}
                      ref={(el) => {
                        dropCircleRefs.current[slot] = el;
                      }}
                      cx={transitionBlobs.lerp(0.34).x + 48}
                      cy={transitionBlobs.lerp(0.34).y + 10}
                      r={slot === 0 ? 14 : 0}
                      fill="white"
                    />
                  ))}
                </g>
              </g>

              <mask
                id={leftGlassMaskId}
                maskUnits="userSpaceOnUse"
                x="0"
                y="0"
                width={heroSize.w}
                height={heroSize.h}
              >
                <use href={`#${leftGlassShapeId}`} />
              </mask>
            </defs>
          </svg>

          {/* 左上连接的液态磨砂玻璃小卡片层（仅在组合态显现，随左侧展开平滑淡入缩放） */}
          <motion.div
            className="pointer-events-none absolute inset-0 z-[3]"
            initial={false}
            animate={{
              opacity: twinMode ? 1 : 0,
              scale: twinMode ? 1 : 0.94,
            }}
            transition={{
              duration: twinMode ? 0.42 : 0.28,
              ease: [0.22, 1, 0.36, 1],
            }}
            style={{
              transformOrigin: 'top left',
              mask: `url(#${leftGlassMaskId})`,
              WebkitMask: `url(#${leftGlassMaskId})`,
              background:
                'radial-gradient(110% 82% at 22% 12%, rgba(164,252,244,0.34) 0%, rgba(0,190,180,0.22) 42%, transparent 76%), radial-gradient(90% 80% at 32% 42%, rgba(72,118,225,0.24) 0%, transparent 70%), linear-gradient(142deg, rgba(12,72,78,0.52) 0%, rgba(8,40,54,0.46) 52%, rgba(22,58,88,0.52) 100%)',
              backdropFilter:
                'url(#dash-liquid-lens-refract) blur(3.5px) saturate(175%) contrast(1.1) brightness(1.08)',
              WebkitBackdropFilter:
                'blur(6px) saturate(175%) contrast(1.1) brightness(1.08)',
            }}
          />

          {/* 随液态圆形流动实时贴合的冰青白光折光边缘线 */}
          <motion.svg
            className="pointer-events-none absolute inset-0 z-[4] size-full"
            width={heroSize.w}
            height={heroSize.h}
            viewBox={`0 0 ${heroSize.w} ${heroSize.h}`}
            aria-hidden="true"
            initial={false}
            animate={{ opacity: twinMode ? 0.88 : 0 }}
            transition={{ duration: twinMode ? 0.4 : 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            <g filter={`url(#${gooeyEdgeFilterId})`}>
              <use href={`#${leftGlassShapeId}`} />
            </g>
          </motion.svg>

          {/* 左上玻璃态小卡片内容区（占左上 40% 宽 × 44% 高，仅在组合态显现并可交互） */}
          <motion.div
            className="absolute left-0 top-0 z-[4] flex flex-col justify-between p-3.5 sm:p-4"
            initial={false}
            animate={{
              opacity: twinMode ? 1 : 0,
              y: twinMode ? 0 : -10,
              scale: twinMode ? 1 : 0.94,
            }}
            transition={{
              duration: twinMode ? 0.38 : 0.22,
              delay: twinMode ? 0.08 : 0,
              ease: [0.22, 1, 0.36, 1],
            }}
            style={{
              width: '40%',
              height: '44%',
              transformOrigin: 'top left',
              pointerEvents: twinMode ? 'auto' : 'none',
            }}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7bf7ec]">
                STARLIGHT
              </span>
              <button
                type="button"
                onClick={() => navigate(Routes.Datasets)}
                className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-white/25 bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white transition-colors hover:bg-white/20"
              >
                <span>{isZh ? '展厅' : 'Studio'}</span>
                <ArrowUpRight className="size-3" />
              </button>
            </div>

            <div className="mt-auto flex flex-col gap-0.5">
              <div className="flex items-baseline gap-1.5">
                <span className="text-xl font-semibold leading-none tabular-nums text-white">
                  <RollingNumber
                    value={formatCompactNumber(totals.tokens)}
                    delay={0.22}
                  />
                </span>
                <span className="text-[10px] font-medium text-white/80">
                  {t('setting.dashboard.metrics.tokens')}
                </span>
              </div>
              <span className="truncate text-[10px] text-white/75">
                {isZh ? '实时向量语义索引' : 'Live semantic index'}
              </span>
            </div>
          </motion.div>

          {/* 右下海报大卡片内容区：正常态占满 100% × 100%，组合态平滑收缩至 72% × 87% */}
          <div
            className="pointer-events-none absolute bottom-0 right-0 z-[4] flex flex-col justify-between p-4 transition-[width,height] duration-[460ms] ease-[cubic-bezier(0.22,1,0.36,1)] sm:p-5"
            style={{
              width: twinMode ? '72%' : '100%',
              height: twinMode ? '87%' : '100%',
            }}
          >
            <div className="flex items-center justify-end gap-2">
              <span className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/25 px-3 py-1 text-[11px] font-medium tracking-wide text-white/95 backdrop-blur-sm">
                <Sparkles className="size-3 text-[#5ef2e6]" />
                {isZh ? 'RAG 知识星图' : 'RAG Knowledge Studio'}
              </span>
            </div>

            <div className="mt-auto">
              <h3 className="text-base font-semibold leading-snug tracking-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.55)] sm:text-[18px]">
                {isZh ? '激发知识库最大生产力' : 'Maximize knowledge power'}
              </h3>
              <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-white/80 drop-shadow-[0_1px_6px_rgba(0,0,0,0.5)]">
                {isZh
                  ? '文档、分块与语义汇聚一处，实时驱动智能检索。'
                  : 'Docs, chunks & semantics unified in one workspace.'}
              </p>

              <div className="pointer-events-auto mt-3 flex flex-wrap items-center gap-2 text-[11px] text-white/95">
                <span className="rounded-full border border-white/20 bg-black/35 px-2.5 py-0.5 tabular-nums backdrop-blur-sm">
                  <RollingNumber
                    value={formatCompactNumber(totals.knowledgeBases)}
                    delay={0.14}
                  />{' '}
                  {t('setting.dashboard.metrics.knowledgeBases')}
                </span>
                <span className="rounded-full border border-white/20 bg-black/35 px-2.5 py-0.5 tabular-nums backdrop-blur-sm">
                  <RollingNumber
                    value={formatCompactNumber(totals.documents)}
                    delay={0.2}
                  />{' '}
                  {t('setting.dashboard.metrics.documents')}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* 整个左上玻璃小卡 + 右下大海报的统一外轮廓高光边 */}
        <svg
          className="pointer-events-none absolute inset-0 z-[5] size-full overflow-visible"
          width={heroSize.w}
          height={heroSize.h}
          viewBox={`0 0 ${heroSize.w} ${heroSize.h}`}
          aria-hidden="true"
        >
          <defs>
            <linearGradient
              id={heroStrokeGradId}
              x1="100%"
              y1="100%"
              x2="0%"
              y2="0%"
            >
              <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
              <stop offset="48%" stopColor="rgba(94,242,230,0.42)" />
              <stop offset="78%" stopColor="rgba(200,255,250,0.82)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0.92)" />
            </linearGradient>
          </defs>
          <path
            ref={strokePathRef}
            d={initialMorphPath}
            fill="none"
            stroke={`url(#${heroStrokeGradId})`}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </motion.article>
    </div>
  );
}
