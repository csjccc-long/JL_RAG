import { useEffect, useRef } from 'react';
import * as THREE from 'three';

import {
  CORE_CAMERA_FOV,
  CORE_CAMERA_Z,
  CORE_DETAIL,
  CORE_NOISE_AMP,
  CORE_NOISE_SCALE,
  CORE_NOISE_SPEED,
  CORE_RADIUS,
  PULSE_FIELD_GLSL,
  PULSE_RAMP_GLSL,
  SNOISE_GLSL,
  readCoreTheme,
} from './core-mesh-shaders';

/**
 * RAG 多智能体协作台入场动效：全屏 3D 网状翻涌（带金橙色脉冲电弧与火花微粒），
 * 随后平滑收敛、旋转并精准落位到中心 VoteCoreVisual 类球体的屏幕坐标与尺寸上，
 * 完成后淡出并释放全部 WebGL 资源。
 */
const ENTRANCE_CAMERA_Z = 6.0;
const FALLBACK_DISC_SIZE = 464;
const TOTAL_DURATION_MS = 2050;
const FADE_IN_MS = 240;
const SURGE_HOLD_MS = 260;
const CONVERGE_END_MS = 1680;

export interface LandingRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LandingTransform {
  worldX: number;
  worldY: number;
  scale: number;
}

/**
 * 将 DOM 目标元素（vote-core-visual / vote-disc）的屏幕矩形换算为
 * 入场覆盖层透视相机 z=0 平面上的精确世界坐标与缩放倍率，
 * 使收敛后的线框球与 VoteCoreVisual 的投影中心和像素半径完全重合。
 */
export const computeLandingTransform = (
  rect: LandingRect,
  viewportW: number,
  viewportH: number,
  cameraZ = ENTRANCE_CAMERA_Z,
): LandingTransform => {
  const safeW = Math.max(viewportW, 1);
  const safeH = Math.max(viewportH, 1);
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const discPx = Math.max(Math.min(rect.width, rect.height), 1);

  const halfH = cameraZ * Math.tan((CORE_CAMERA_FOV * Math.PI) / 360);
  const aspect = safeW / safeH;
  const ndcX = (cx / safeW) * 2 - 1;
  const ndcY = 1 - (cy / safeH) * 2;

  return {
    worldX: ndcX * halfH * aspect,
    worldY: ndcY * halfH,
    scale: (discPx / safeH) * (cameraZ / CORE_CAMERA_Z),
  };
};

const easeInOutQuart = (t: number) =>
  t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;

const SURGE_VERTEX_SHADER = /* glsl */ `
uniform float time;
uniform float pulseTime;
uniform float surge;
uniform float layerSpread;
uniform float layerPhase;

varying vec3 vNormal;
varying vec3 vPosition;
varying float vPulse;
varying float vSurge;

${SNOISE_GLSL}
${PULSE_FIELD_GLSL}

mat2 rot2d(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  vNormal = normalize(normalMatrix * normal);
  vSurge = surge;

  // 与 VoteCoreVisual 完全一致的基础球面噪声位移
  float coreDisp = snoise(position * ${CORE_NOISE_SCALE.toFixed(1)} + time * ${CORE_NOISE_SPEED.toFixed(1)}) * ${CORE_NOISE_AMP.toFixed(2)};
  float pulse = computePulse(position, pulseTime + layerPhase, 1.0 + surge * 0.55);
  vPulse = pulse;

  vec3 pos = position + normal * (coreDisp + pulse * 0.042);

  // 网状翻涌变形：在 surge > 0 时将网格铺展成层叠翻滚的 3D 波浪漩涡
  if (surge > 0.0001) {
    float waveT = pulseTime * 1.15 + layerPhase;
    // 1. 径向铺展，使线框网铺满视口
    float radialExpand = 1.0 + surge * layerSpread;
    pos *= radialExpand;

    // 2. 多频海浪式翻涌（3D Simplex 翻滚 + 交叉正弦浪涌）
    float billowNoise = snoise(position * 1.45 + vec3(waveT * 0.55, -waveT * 0.72, waveT * 0.42));
    float oceanWave =
      sin(position.x * 2.9 - waveT * 2.8 + position.z * 1.7) *
      cos(position.y * 2.4 + waveT * 2.1) * 0.68;
    float crestRipple = sin(length(position.xy) * 4.5 - waveT * 3.4) * 0.32;

    pos += normal * (billowNoise * 1.15 + oceanWave + crestRipple) * surge * (0.72 + layerSpread * 0.14);

    // 3. 轻度 3D 旋涡扭转，收拢时顺势旋入类球体
    float swirlZ = surge * (1.65 + 0.55 * position.y + layerPhase * 0.4);
    pos.xy = rot2d(swirlZ) * pos.xy;
    float swirlY = surge * (0.85 + 0.35 * position.x);
    pos.xz = rot2d(swirlY) * pos.xz;
  }

  vec4 world = modelMatrix * vec4(pos, 1.0);
  vPosition = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const SURGE_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 color;
uniform float baseAlpha;
uniform float opacity;
uniform float glowOnly;

varying vec3 vNormal;
varying vec3 vPosition;
varying float vPulse;
varying float vSurge;

${PULSE_RAMP_GLSL}

void main() {
  vec3 normal = normalize(vNormal);
  float fresnel = pow(1.0 - abs(dot(normal, normalize(cameraPosition - vPosition))), 2.0);
  vec3 baseCol = color * (0.88 + fresnel * 0.22);
  vec3 pulseCol = pulseRamp(vPulse);

  if (glowOnly > 0.5) {
    float glowAlpha = smoothstep(0.18, 0.88, vPulse) * 0.85 * opacity;
    if (glowAlpha < 0.01) discard;
    gl_FragColor = vec4(pulseCol, glowAlpha);
    return;
  }

  float mixAmt = smoothstep(0.12, 0.72, vPulse);
  vec3 finalColor = mix(baseCol, pulseCol, mixAmt);
  float finalAlpha = mix(baseAlpha, 1.0, smoothstep(0.14, 0.68, vPulse)) * opacity;
  if (finalAlpha < 0.005) discard;
  gl_FragColor = vec4(finalColor, finalAlpha);
}
`;

const SURGE_EMBER_VERTEX_SHADER = /* glsl */ `
uniform float time;
uniform float pulseTime;
uniform float surge;
uniform float layerSpread;
uniform float pixelRatio;

attribute float aSeed;

varying float vPulse;
varying float vSpark;

${SNOISE_GLSL}
${PULSE_FIELD_GLSL}

mat2 rot2d(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  float coreDisp = snoise(position * ${CORE_NOISE_SCALE.toFixed(1)} + time * ${CORE_NOISE_SPEED.toFixed(1)}) * ${CORE_NOISE_AMP.toFixed(2)};
  float pulse = computePulse(position, pulseTime, 1.0 + surge * 0.6);
  vec3 pos = position + normal * (coreDisp + pulse * 0.052);

  if (surge > 0.0001) {
    float waveT = pulseTime * 1.15;
    pos *= 1.0 + surge * layerSpread;
    float billowNoise = snoise(position * 1.45 + vec3(waveT * 0.55, -waveT * 0.72, waveT * 0.42));
    float oceanWave =
      sin(position.x * 2.9 - waveT * 2.8 + position.z * 1.7) *
      cos(position.y * 2.4 + waveT * 2.1) * 0.68;
    float crestRipple = sin(length(position.xy) * 4.5 - waveT * 3.4) * 0.32;
    pos += normal * (billowNoise * 1.15 + oceanWave + crestRipple) * surge * (0.72 + layerSpread * 0.14);
    pos.xy = rot2d(surge * (1.65 + 0.55 * position.y)) * pos.xy;
    pos.xz = rot2d(surge * (0.85 + 0.35 * position.x)) * pos.xz;
  }

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float flicker = 0.5 + 0.5 * sin(pulseTime * (3.8 + aSeed * 4.0) + aSeed * 41.0);
  vPulse = pulse;
  vSpark = clamp(pulse * 1.15 + smoothstep(0.7, 0.98, flicker) * 0.42, 0.0, 1.0);

  float baseSize = mix(1.6, 7.6, smoothstep(0.16, 0.95, vSpark)) * (0.75 + 0.5 * aSeed);
  gl_PointSize = baseSize * pixelRatio * (4.2 / max(-mvPosition.z, 0.8));
}
`;

const SURGE_EMBER_FRAGMENT_SHADER = /* glsl */ `
uniform float opacity;

varying float vPulse;
varying float vSpark;

${PULSE_RAMP_GLSL}

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float dist = length(uv);
  if (dist > 0.5) discard;
  float core = smoothstep(0.5, 0.0, dist);
  float hot = pow(core, 1.8);
  float alpha = hot * smoothstep(0.14, 0.82, vSpark) * 0.95 * opacity;
  if (alpha < 0.01) discard;
  vec3 col = pulseRamp(vPulse);
  gl_FragColor = vec4(col, alpha);
}
`;

const resolveLandingRect = (): LandingRect => {
  const coreEl =
    document.querySelector('[data-testid="vote-core-visual"]') ??
    document.querySelector('[data-testid="vote-disc"]');
  if (coreEl) {
    const rect = coreEl.getBoundingClientRect();
    if (rect.width > 16 && rect.height > 16) {
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      };
    }
  }

  // 非投票模式或团队列表尚未加载完时，落到主舞台左栏中央（与 VoteOrbit 默认居中位置一致）
  const stageEl = document.querySelector('[data-testid="agent-team-stage"]');
  if (stageEl) {
    const rect = stageEl.getBoundingClientRect();
    if (rect.width > 16 && rect.height > 16) {
      const size = Math.min(FALLBACK_DISC_SIZE, rect.width, rect.height);
      return {
        left: rect.left + (rect.width - size) * 0.5,
        top: rect.top + (rect.height - size) * 0.5,
        width: size,
        height: size,
      };
    }
  }

  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  return {
    left: (vw - FALLBACK_DISC_SIZE) * 0.5,
    top: (vh - FALLBACK_DISC_SIZE) * 0.5,
    width: FALLBACK_DISC_SIZE,
    height: FALLBACK_DISC_SIZE,
  };
};

export interface AgentTeamEntranceProps {
  onSettling?: () => void;
  onComplete: () => void;
}

const AgentTeamEntrance = ({
  onSettling,
  onComplete,
}: AgentTeamEntranceProps) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const onSettlingRef = useRef(onSettling);
  const onCompleteRef = useRef(onComplete);
  onSettlingRef.current = onSettling;
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const mount = mountRef.current;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!mount || reduceMotion || typeof WebGLRenderingContext === 'undefined') {
      onSettlingRef.current?.();
      onCompleteRef.current();
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      onSettlingRef.current?.();
      onCompleteRef.current();
      return;
    }

    const vw = window.innerWidth || mount.clientWidth || 1280;
    const vh = window.innerHeight || mount.clientHeight || 720;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    renderer.setSize(vw, vh);
    renderer.setPixelRatio(pixelRatio);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      CORE_CAMERA_FOV,
      vw / vh,
      0.1,
      1000,
    );
    camera.position.z = ENTRANCE_CAMERA_Z;

    const primaryGeo = new THREE.IcosahedronGeometry(CORE_RADIUS, CORE_DETAIL);
    const outerGeo = new THREE.IcosahedronGeometry(CORE_RADIUS, 9);

    const vertexCount = primaryGeo.attributes.position.count;
    const seeds = new Float32Array(vertexCount);
    for (let i = 0; i < vertexCount; i += 1) {
      const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
      seeds[i] = s - Math.floor(s);
    }
    primaryGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    const theme = readCoreTheme();
    const wireColor = new THREE.Color(
      theme.wireRgb[0],
      theme.wireRgb[1],
      theme.wireRgb[2],
    );

    const primaryMat = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        pulseTime: { value: 0 },
        surge: { value: 1.0 },
        layerSpread: { value: 3.25 },
        layerPhase: { value: 0.0 },
        color: { value: wireColor },
        baseAlpha: { value: theme.wireAlpha },
        opacity: { value: 0.0 },
        glowOnly: { value: 0.0 },
      },
      vertexShader: SURGE_VERTEX_SHADER,
      fragmentShader: SURGE_FRAGMENT_SHADER,
      wireframe: true,
      transparent: true,
      depthWrite: false,
    });

    const glowMat = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        pulseTime: { value: 0 },
        surge: { value: 1.0 },
        layerSpread: { value: 3.27 },
        layerPhase: { value: 0.0 },
        color: { value: new THREE.Color(0, 0, 0) },
        baseAlpha: { value: 0.0 },
        opacity: { value: 0.0 },
        glowOnly: { value: 1.0 },
      },
      vertexShader: SURGE_VERTEX_SHADER,
      fragmentShader: SURGE_FRAGMENT_SHADER,
      wireframe: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    // 外层翻涌网幕：放大滞后一拍翻滚，收敛前折入并消融进主类球体
    const outerMat = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        pulseTime: { value: 0 },
        surge: { value: 1.0 },
        layerSpread: { value: 4.55 },
        layerPhase: { value: 1.35 },
        color: { value: wireColor },
        baseAlpha: { value: theme.isDark ? 0.34 : 0.22 },
        opacity: { value: 0.0 },
        glowOnly: { value: 0.0 },
      },
      vertexShader: SURGE_VERTEX_SHADER,
      fragmentShader: SURGE_FRAGMENT_SHADER,
      wireframe: true,
      transparent: true,
      depthWrite: false,
    });

    const emberMat = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        pulseTime: { value: 0 },
        surge: { value: 1.0 },
        layerSpread: { value: 3.25 },
        pixelRatio: { value: pixelRatio },
        opacity: { value: 0.0 },
      },
      vertexShader: SURGE_EMBER_VERTEX_SHADER,
      fragmentShader: SURGE_EMBER_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const rig = new THREE.Group();
    const primaryMesh = new THREE.Mesh(primaryGeo, primaryMat);
    const glowMesh = new THREE.Mesh(primaryGeo, glowMat);
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    const embers = new THREE.Points(primaryGeo, emberMat);
    rig.add(outerMesh, primaryMesh, glowMesh, embers);
    scene.add(rig);

    const startTime = performance.now();
    let frameId = 0;
    let settlingNotified = false;
    let currentW = vw;
    let currentH = vh;

    const handleResize = () => {
      currentW = window.innerWidth || mount.clientWidth || 1280;
      currentH = window.innerHeight || mount.clientHeight || 720;
      camera.aspect = currentW / currentH;
      camera.updateProjectionMatrix();
      renderer.setSize(currentW, currentH);
    };
    window.addEventListener('resize', handleResize);

    const animate = () => {
      const now = performance.now();
      const elapsed = now - startTime;

      if (elapsed >= TOTAL_DURATION_MS) {
        onCompleteRef.current();
        return;
      }

      const fadeIn = Math.min(1, elapsed / FADE_IN_MS);
      const convergeT = Math.min(
        1,
        Math.max(0, (elapsed - SURGE_HOLD_MS) / (CONVERGE_END_MS - SURGE_HOLD_MS)),
      );
      const easedConverge = easeInOutQuart(convergeT);
      const surge = 1 - easedConverge;

      if (!settlingNotified && convergeT >= 0.68) {
        settlingNotified = true;
        onSettlingRef.current?.();
      }

      const fadeOut =
        elapsed <= CONVERGE_END_MS
          ? 1
          : Math.max(
              0,
              1 - (elapsed - CONVERGE_END_MS) / (TOTAL_DURATION_MS - CONVERGE_END_MS),
            );
      const mainOpacity = fadeIn * fadeOut;
      const outerOpacity = mainOpacity * Math.min(1, Math.max(0, (surge - 0.08) / 0.55));

      // 实时追踪中心类球体 DOM 落点，保证落位与类球体严丝合缝
      const targetRect = resolveLandingRect();
      const landing = computeLandingTransform(
        targetRect,
        currentW,
        currentH,
        ENTRANCE_CAMERA_Z,
      );

      // 翻涌阶段以视口中心铺展，随收敛平滑牵引至类球体的精确世界坐标与缩放
      rig.position.set(
        landing.worldX * easedConverge,
        landing.worldY * easedConverge,
        0,
      );
      const currentScale = landing.scale * (1 + surge * 0.35);
      rig.scale.setScalar(currentScale);

      const time = now * 0.0003;
      const pulseTime = now * 0.00115;

      primaryMat.uniforms.time.value = time;
      primaryMat.uniforms.pulseTime.value = pulseTime;
      primaryMat.uniforms.surge.value = surge;
      primaryMat.uniforms.opacity.value = mainOpacity;

      glowMat.uniforms.time.value = time;
      glowMat.uniforms.pulseTime.value = pulseTime;
      glowMat.uniforms.surge.value = surge;
      glowMat.uniforms.opacity.value = mainOpacity;

      outerMat.uniforms.time.value = time;
      outerMat.uniforms.pulseTime.value = pulseTime;
      outerMat.uniforms.surge.value = surge;
      outerMat.uniforms.opacity.value = outerOpacity;

      emberMat.uniforms.time.value = time;
      emberMat.uniforms.pulseTime.value = pulseTime;
      emberMat.uniforms.surge.value = surge;
      emberMat.uniforms.opacity.value = mainOpacity;

      renderer.render(scene, camera);
      frameId = requestAnimationFrame(animate);
    };

    frameId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', handleResize);
      primaryGeo.dispose();
      outerGeo.dispose();
      primaryMat.dispose();
      glowMat.dispose();
      outerMat.dispose();
      emberMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      data-testid="agent-team-entrance"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40"
    />
  );
};

export default AgentTeamEntrance;
