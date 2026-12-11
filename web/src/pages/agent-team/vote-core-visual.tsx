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
 * 圆盘中心的生成式核心：一层缓慢起伏的线框球，光点跟随指针，
 * 并叠加沿网格棱线游走的炽热金橙色能量脉冲、顶点火花微粒与核心光晕。
 *
 * 它只负责“中心不该是空的”这件事：画布铺满内圆，不接收指针事件，
 * 也不参与成员卡/连线的布局。WebGL 不可用时静默退化成空画布。
 */
const WIRE_VERTEX_SHADER = /* glsl */ `
uniform float time;
uniform float pulseTime;
uniform float pulseBoost;
uniform float shellScale;

varying vec3 vNormal;
varying vec3 vPosition;
varying float vPulse;

${SNOISE_GLSL}
${PULSE_FIELD_GLSL}

void main() {
  vNormal = normalize(normalMatrix * normal);
  float displacement = snoise(position * ${CORE_NOISE_SCALE.toFixed(1)} + time * ${CORE_NOISE_SPEED.toFixed(1)}) * ${CORE_NOISE_AMP.toFixed(2)};
  float pulse = computePulse(position, pulseTime, pulseBoost);
  vPulse = pulse;

  vec3 displaced = (position + normal * (displacement + pulse * 0.042)) * shellScale;
  vec4 world = modelMatrix * vec4(displaced, 1.0);
  vPosition = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const WIRE_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 color;
uniform float baseAlpha;
uniform vec3 pointLightPosition;
uniform float glowOnly;

varying vec3 vNormal;
varying vec3 vPosition;
varying float vPulse;

${PULSE_RAMP_GLSL}

void main() {
  vec3 normal = normalize(vNormal);
  vec3 lightDir = normalize(pointLightPosition - vPosition);
  float diffuse = max(dot(normal, lightDir), 0.0);
  float fresnel = pow(1.0 - abs(dot(normal, normalize(cameraPosition - vPosition))), 2.0);

  vec3 baseCol = color * (0.88 + diffuse * 0.08 + fresnel * 0.2);
  vec3 pulseCol = pulseRamp(vPulse);

  if (glowOnly > 0.5) {
    float glowAlpha = smoothstep(0.18, 0.88, vPulse) * 0.86;
    if (glowAlpha < 0.01) discard;
    gl_FragColor = vec4(pulseCol, glowAlpha);
    return;
  }

  float mixAmt = smoothstep(0.12, 0.72, vPulse);
  vec3 finalColor = mix(baseCol, pulseCol, mixAmt);
  float finalAlpha = mix(baseAlpha, 1.0, smoothstep(0.14, 0.68, vPulse));
  gl_FragColor = vec4(finalColor, finalAlpha);
}
`;

const EMBER_VERTEX_SHADER = /* glsl */ `
uniform float time;
uniform float pulseTime;
uniform float pulseBoost;
uniform float pixelRatio;

attribute float aSeed;

varying float vPulse;
varying float vSpark;

${SNOISE_GLSL}
${PULSE_FIELD_GLSL}

void main() {
  float displacement = snoise(position * ${CORE_NOISE_SCALE.toFixed(1)} + time * ${CORE_NOISE_SPEED.toFixed(1)}) * ${CORE_NOISE_AMP.toFixed(2)};
  float pulse = computePulse(position, pulseTime, pulseBoost);
  vec3 displaced = position + normal * (displacement + pulse * 0.052);

  vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float flicker = 0.5 + 0.5 * sin(pulseTime * (3.6 + aSeed * 4.2) + aSeed * 41.0);
  float rimSpark = smoothstep(0.72, 0.98, flicker) * 0.42;
  vPulse = pulse;
  vSpark = clamp(pulse * 1.15 + rimSpark * smoothstep(0.08, 0.45, pulse + 0.12), 0.0, 1.0);

  float baseSize = mix(1.6, 7.2, smoothstep(0.16, 0.95, vSpark)) * (0.75 + 0.5 * aSeed);
  gl_PointSize = baseSize * pixelRatio * (3.0 / max(-mvPosition.z, 0.6));
}
`;

const EMBER_FRAGMENT_SHADER = /* glsl */ `
varying float vPulse;
varying float vSpark;

${PULSE_RAMP_GLSL}

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float dist = length(uv);
  if (dist > 0.5) discard;

  float core = smoothstep(0.5, 0.0, dist);
  float hot = pow(core, 1.8);
  float alpha = hot * smoothstep(0.14, 0.82, vSpark) * 0.95;
  if (alpha < 0.01) discard;

  vec3 col = pulseRamp(vPulse);
  gl_FragColor = vec4(col, alpha);
}
`;

const FLARE_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FLARE_FRAGMENT_SHADER = /* glsl */ `
uniform float intensity;
varying vec2 vUv;

void main() {
  float d = length(vUv - vec2(0.5)) * 2.0;
  if (d > 1.0) discard;
  float glow = pow(1.0 - d, 3.0);
  gl_FragColor = vec4(vec3(0.0), glow * intensity);
}
`;

interface VoteCoreVisualProps {
  running?: boolean;
}

const VoteCoreVisual = ({ running = false }: VoteCoreVisualProps) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const runningRef = useRef(running);
  runningRef.current = running;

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
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      CORE_CAMERA_FOV,
      width / height,
      0.1,
      1000,
    );
    camera.position.z = CORE_CAMERA_Z;

    const geometry = new THREE.IcosahedronGeometry(CORE_RADIUS, CORE_DETAIL);
    const vertexCount = geometry.attributes.position.count;
    const seeds = new Float32Array(vertexCount);
    for (let i = 0; i < vertexCount; i += 1) {
      // 确定性伪随机种子，让顶点火花自然错落
      const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
      seeds[i] = s - Math.floor(s);
    }
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    const theme = readCoreTheme();
    const sharedPointLight = new THREE.Vector3(0, 0, 5);

    const baseMaterial = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        pulseTime: { value: 0 },
        pulseBoost: { value: 1.0 },
        shellScale: { value: 1.0 },
        pointLightPosition: { value: sharedPointLight },
        color: {
          value: new THREE.Color(
            theme.wireRgb[0],
            theme.wireRgb[1],
            theme.wireRgb[2],
          ),
        },
        baseAlpha: { value: theme.wireAlpha },
        glowOnly: { value: 0.0 },
      },
      vertexShader: WIRE_VERTEX_SHADER,
      fragmentShader: WIRE_FRAGMENT_SHADER,
      wireframe: true,
      transparent: true,
      depthWrite: false,
    });

    const glowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        pulseTime: { value: 0 },
        pulseBoost: { value: 1.0 },
        shellScale: { value: 1.012 },
        pointLightPosition: { value: sharedPointLight },
        color: { value: new THREE.Color(0, 0, 0) },
        baseAlpha: { value: 0.0 },
        glowOnly: { value: 1.0 },
      },
      vertexShader: WIRE_VERTEX_SHADER,
      fragmentShader: WIRE_FRAGMENT_SHADER,
      wireframe: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const emberMaterial = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        pulseTime: { value: 0 },
        pulseBoost: { value: 1.0 },
        pixelRatio: { value: pixelRatio },
      },
      vertexShader: EMBER_VERTEX_SHADER,
      fragmentShader: EMBER_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const coreGroup = new THREE.Group();
    const baseMesh = new THREE.Mesh(geometry, baseMaterial);
    const glowMesh = new THREE.Mesh(geometry, glowMaterial);
    const emberPoints = new THREE.Points(geometry, emberMaterial);
    coreGroup.add(baseMesh, glowMesh, emberPoints);
    scene.add(coreGroup);

    // 两团随脉冲热点游走的柔和暗墨核心脉动光晕
    const flareGeo = new THREE.PlaneGeometry(1.05, 1.05);
    const flareMat1 = new THREE.ShaderMaterial({
      uniforms: { intensity: { value: 0.18 } },
      vertexShader: FLARE_VERTEX_SHADER,
      fragmentShader: FLARE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const flareMat2 = new THREE.ShaderMaterial({
      uniforms: { intensity: { value: 0.12 } },
      vertexShader: FLARE_VERTEX_SHADER,
      fragmentShader: FLARE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const flare1 = new THREE.Mesh(flareGeo, flareMat1);
    const flare2 = new THREE.Mesh(flareGeo, flareMat2);
    scene.add(flare1, flare2);

    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    let frameId = 0;
    let currentBoost = 1.0;

    const render = () => {
      renderer.render(scene, camera);
    };

    const animate = () => {
      const now = performance.now();
      const time = now * 0.0003;
      const targetBoost = runningRef.current ? 1.32 : 1.0;
      currentBoost += (targetBoost - currentBoost) * 0.06;
      const pulseTime = now * (runningRef.current ? 0.00145 : 0.00115);

      baseMaterial.uniforms.time.value = time;
      baseMaterial.uniforms.pulseTime.value = pulseTime;
      baseMaterial.uniforms.pulseBoost.value = currentBoost;

      glowMaterial.uniforms.time.value = time;
      glowMaterial.uniforms.pulseTime.value = pulseTime;
      glowMaterial.uniforms.pulseBoost.value = currentBoost;

      emberMaterial.uniforms.time.value = time;
      emberMaterial.uniforms.pulseTime.value = pulseTime;
      emberMaterial.uniforms.pulseBoost.value = currentBoost;

      coreGroup.rotation.y += 0.0005;
      coreGroup.rotation.x += 0.0002;

      // 让两团核心光晕跟随脉冲主方向游走并呼吸
      const r1 = 0.52;
      flare1.position.set(
        Math.cos(pulseTime * 0.78) * r1,
        Math.sin(pulseTime * 0.56) * r1 * 0.85,
        0.22 + Math.sin(pulseTime * 0.78) * 0.25,
      );
      const breath1 = 0.72 + 0.28 * Math.sin(pulseTime * 2.3);
      flareMat1.uniforms.intensity.value = 0.18 * breath1 * currentBoost;

      const r2 = 0.58;
      flare2.position.set(
        -Math.sin(pulseTime * 0.64) * r2,
        Math.cos(pulseTime * 0.86) * r2 * 0.85,
        0.18 + Math.cos(pulseTime * 0.64) * 0.22,
      );
      const breath2 = 0.68 + 0.32 * Math.cos(pulseTime * 1.9 + 1.1);
      flareMat2.uniforms.intensity.value = 0.12 * breath2 * currentBoost;

      render();
      if (!reduceMotion) frameId = requestAnimationFrame(animate);
    };

    const handlePointerMove = (event: PointerEvent) => {
      const rect = mount.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
      const vector = new THREE.Vector3(x, y, 0.5).unproject(camera);
      const direction = vector.sub(camera.position).normalize();
      const distance = -camera.position.z / direction.z;
      const position = camera.position
        .clone()
        .add(direction.multiplyScalar(distance));

      sharedPointLight.copy(position);
    };

    const handleResize = () => {
      const nextWidth = mount.clientWidth;
      const nextHeight = mount.clientHeight;
      if (!nextWidth || !nextHeight) return;
      camera.aspect = nextWidth / nextHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(nextWidth, nextHeight);
    };

    if (reduceMotion) {
      baseMaterial.uniforms.pulseTime.value = 1.6;
      glowMaterial.uniforms.pulseTime.value = 1.6;
      emberMaterial.uniforms.pulseTime.value = 1.6;
      render();
    } else {
      animate();
    }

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
      geometry.dispose();
      flareGeo.dispose();
      baseMaterial.dispose();
      glowMaterial.dispose();
      emberMaterial.dispose();
      flareMat1.dispose();
      flareMat2.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      data-testid="vote-core-visual"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0"
    />
  );
};

export default VoteCoreVisual;
