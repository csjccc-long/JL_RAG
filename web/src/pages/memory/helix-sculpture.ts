/**
 * Shared 3D sculptural twisted-helix engine for the memory detail backdrop
 * and the cross-route scatter-to-helix transition.
 *
 * Uses the exact same 3D volumetric wireframe tetrahedron primitive as the
 * GeometricBrainBackground (6 3D triangular-prism struts) densely arrayed
 * along 74 parametric hyperboloid strands, paired with an ultra-fine inner
 * metallic filament for crisp sculptural continuity.
 *
 * Everything is evaluated analytically in GLSL: top-to-bottom sequential loading
 * with per-node arrival spin & glow, torsion twist, gather dispersion, and
 * continuous rotation — zero CPU geometry rebuilds per frame.
 */
import * as THREE from 'three';

export interface HelixRig {
  group: THREE.Group;
  tubeMesh: THREE.Mesh;
  tetraMesh: THREE.Mesh;
  shardMesh: THREE.Mesh | null;
  shadowMesh: THREE.Mesh;
  update: (params: HelixUpdateParams) => void;
  dispose: () => void;
}

export interface HelixUpdateParams {
  /** Continuous elapsed time in seconds */
  time: number;
  /** Y-axis sculpture rotation in radians */
  spinY: number;
  /** Subtle pointer parallax pitch / roll in radians */
  tiltX?: number;
  tiltZ?: number;
  /** 0 = loosely dispersed & elevated, 1 = gathered into tight hyperboloid */
  gather: number;
  /** 0 = gentle loose twist, 1 = full taut hourglass torsion */
  twist: number;
  /** 0 = hidden, 1 = fully loaded sequentially from top to bottom */
  grow: number;
  /** 0 = hidden shards, 1 = shards actively cascading into strands */
  shardMix: number;
  /** 0 = raw brain-scatter palette on shards, 1 = harmonized bronze/ice palette */
  shardHarmonize?: number;
  /** 0 = crisp white studio (reference image), 1 = deep obsidian studio */
  darkMode: number;
  /** Optional subtle accent tint echoed from the clicked cortical region */
  accentColor?: THREE.Color;
  /** Overall opacity multiplier (0..1) */
  opacity?: number;
}

export const HELIX_CAM_FOV = 34;
export const HELIX_CAM_Z = 6.05;
export const HELIX_CAM_Y = 0.02;
export const HELIX_IDLE_SPIN_SPEED = 0.14;

const STRAND_COUNT = 74;
const NODES_PER_STRAND = 60;
const SEGMENTS = 56;
const RADIAL_SIDES = 6;

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* -------------------------------------------------------------------------- */
/* True 3D Volumetric Wireframe Tetrahedron Geometry (matches brain model)    */
/* -------------------------------------------------------------------------- */

function createWireframeTetrahedronGeometry(
  radius = 1.0,
  tubeRadius = 0.14,
): THREE.BufferGeometry {
  const invSqrt3 = 1 / Math.sqrt(3);
  const verts = [
    new THREE.Vector3(1, 1, 1).multiplyScalar(invSqrt3 * radius),
    new THREE.Vector3(1, -1, -1).multiplyScalar(invSqrt3 * radius),
    new THREE.Vector3(-1, 1, -1).multiplyScalar(invSqrt3 * radius),
    new THREE.Vector3(-1, -1, 1).multiplyScalar(invSqrt3 * radius),
  ];

  const edges: [number, number][] = [
    [0, 1],
    [0, 2],
    [0, 3],
    [1, 2],
    [1, 3],
    [2, 3],
  ];

  const positions: number[] = [];
  const normals: number[] = [];

  const dir = new THREE.Vector3();
  const up = new THREE.Vector3();
  const sideA = new THREE.Vector3();
  const sideB = new THREE.Vector3();
  const ringA: THREE.Vector3[] = [];
  const ringB: THREE.Vector3[] = [];
  const edgeNormal = new THREE.Vector3();
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const SIDES = 3;

  for (const [ia, ib] of edges) {
    const a = verts[ia];
    const b = verts[ib];
    dir.subVectors(b, a).normalize();

    up.set(0, 1, 0);
    if (Math.abs(dir.dot(up)) > 0.9) up.set(1, 0, 0);
    sideA.crossVectors(dir, up).normalize();
    sideB.crossVectors(dir, sideA).normalize();

    const aExt = a.clone().addScaledVector(dir, -tubeRadius * 0.65);
    const bExt = b.clone().addScaledVector(dir, tubeRadius * 0.65);

    ringA.length = 0;
    ringB.length = 0;
    for (let s = 0; s < SIDES; s += 1) {
      const ang = (s / SIDES) * Math.PI * 2;
      const offset = sideA
        .clone()
        .multiplyScalar(Math.cos(ang) * tubeRadius)
        .addScaledVector(sideB, Math.sin(ang) * tubeRadius);
      ringA.push(aExt.clone().add(offset));
      ringB.push(bExt.clone().add(offset));
    }

    for (let s = 0; s < SIDES; s += 1) {
      const sn = (s + 1) % SIDES;
      const p0 = ringA[s];
      const p1 = ringA[sn];
      const p2 = ringB[sn];
      const p3 = ringB[s];

      edgeNormal
        .crossVectors(tmpA.subVectors(p1, p0), tmpB.subVectors(p3, p0))
        .normalize();

      positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      positions.push(p0.x, p0.y, p0.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);

      for (let k = 0; k < 6; k += 1) {
        normals.push(edgeNormal.x, edgeNormal.y, edgeNormal.z);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

/* -------------------------------------------------------------------------- */
/* Parametric Strand Specification                                            */
/* -------------------------------------------------------------------------- */

interface StrandSpec {
  baseAngle: number;
  rWaist: number;
  rTop: number;
  rBot: number;
  twistAmount: number;
  yTop: number;
  yBot: number;
  flareExp: number;
  tubeRadius: number;
  tetraSize: number;
  delay: number;
  scatterR: number;
  scatterY: number;
  phase: number;
  color: THREE.Color;
  metalness: number;
  roughness: number;
  glass: number;
  opacity: number;
}

function generateStrandSpecs(): StrandSpec[] {
  const rng = makeRng(20261218);

  const bronzePalette = ['#9c724d', '#b5875b', '#865e3d', '#c3976c', '#a97d54'];
  const champagnePalette = ['#e1c69e', '#d4b386', '#ebd7b7', '#cfb088'];
  const graphitePalette = ['#54473e', '#685b52', '#443a33', '#75685f'];
  const icePalette = ['#b4d5e6', '#cde5f2', '#97c1d8', '#c6d5e1', '#dcecf4'];

  const specs: StrandSpec[] = [];

  for (let i = 0; i < STRAND_COUNT; i += 1) {
    const shellRoll = i % 3;
    const shellOffset = shellRoll === 0 ? 0.0 : shellRoll === 1 ? 0.11 : 0.22;
    const golden = (i / STRAND_COUNT) * Math.PI * 2 + (rng() - 0.5) * 0.14;

    const rWaist = 0.21 + shellOffset + rng() * 0.095;
    const rTop = 1.12 + shellOffset * 1.15 + rng() * 0.48;
    const rBot = 1.06 + shellOffset * 1.08 + rng() * 0.44;
    const twistAmount = 2.38 + (rng() - 0.5) * 0.52 + (shellRoll === 0 ? 0.16 : 0);
    const yTop = 1.44 + (rng() - 0.5) * 0.28 + (shellRoll === 2 ? -0.06 : 0.04);
    const yBot = -1.44 + (rng() - 0.5) * 0.26;
    const flareExp = 2.45 + rng() * 1.25;

    const matRoll = rng();
    const color = new THREE.Color();
    let metalness = 0.84;
    let roughness = 0.24;
    let glass = 0.0;
    let opacity = 0.96;
    let tubeRadius = 0.0046 + rng() * 0.0022;
    let tetraSize = 0.032 + rng() * 0.014;

    if (matRoll < 0.34) {
      color.set(bronzePalette[Math.floor(rng() * bronzePalette.length)]);
      metalness = 0.88;
      roughness = 0.22 + rng() * 0.12;
      tetraSize = 0.034 + rng() * 0.014;
    } else if (matRoll < 0.57) {
      color.set(champagnePalette[Math.floor(rng() * champagnePalette.length)]);
      metalness = 0.72;
      roughness = 0.26 + rng() * 0.14;
      tetraSize = 0.03 + rng() * 0.012;
      opacity = 0.92;
    } else if (matRoll < 0.77) {
      color.set(graphitePalette[Math.floor(rng() * graphitePalette.length)]);
      metalness = 0.82;
      roughness = 0.28 + rng() * 0.12;
      tetraSize = 0.036 + rng() * 0.014;
    } else {
      color.set(icePalette[Math.floor(rng() * icePalette.length)]);
      metalness = 0.32;
      roughness = 0.14 + rng() * 0.08;
      glass = 1.0;
      opacity = 0.88;
      tetraSize = 0.029 + rng() * 0.012;
    }

    specs.push({
      baseAngle: golden,
      rWaist,
      rTop,
      rBot,
      twistAmount,
      yTop,
      yBot,
      flareExp,
      tubeRadius,
      tetraSize,
      delay: rng(),
      scatterR: 1.55 + rng() * 2.65,
      scatterY: 0.75 + rng() * 1.9,
      phase: rng() * Math.PI * 2,
      color,
      metalness,
      roughness,
      glass,
      opacity,
    });
  }

  return specs;
}

/* -------------------------------------------------------------------------- */
/* Shared GLSL Hyperboloid Curve & Studio Softbox Shading                     */
/* -------------------------------------------------------------------------- */

const HELIX_CURVE_GLSL = /* glsl */ `
  vec3 evalHelixCenter(
    float u,
    vec4 geomA,
    vec4 geomB,
    vec4 motion,
    float time,
    float gather,
    float twist
  ) {
    float baseAngle = geomA.x;
    float rWaist = geomA.y;
    float rTop = geomA.z;
    float rBot = geomA.w;

    float twistAmount = geomB.x;
    float yTop = geomB.y;
    float yBot = geomB.z;
    float flareExp = geomB.w;

    float delay = motion.x;
    float scatterR = motion.y;
    float scatterY = motion.z;
    float phase = motion.w;

    float s = (u - 0.5) * 2.0; // -1 top -> +1 bottom
    float absS = abs(s);
    float safeAbsS = max(absS, 0.0001);

    float breath = sin(time * 0.65 + phase + u * 3.1) * 0.012;

    float rEnd = s < 0.0 ? rTop : rBot;
    float hyper = sqrt(rWaist * rWaist + (rEnd - rWaist) * (rEnd - rWaist) * absS * absS * 0.58);
    float trumpet = pow(safeAbsS, flareExp) * (rEnd - rWaist) * 0.62;
    float r = hyper + trumpet + breath;

    float y = mix(yTop, yBot, u);
    y += sign(s) * pow(safeAbsS, 4.2) * 0.04;

    float twistCurve = 0.46 * s + 0.24 * sin(s * 1.48) + 0.30 * s * s * s;
    float theta = baseAngle + twistAmount * mix(0.12, 1.0, twist) * twistCurve;

    // Top-to-bottom staggered gather: upper nodes pull inward first, cascading downward
    float localGather = clamp(gather * 1.62 - u * 0.46 - delay * 0.16, 0.0, 1.0);
    float gEase = localGather * localGather * (3.0 - 2.0 * localGather);
    float disperse = 1.0 - gEase;

    r += disperse * scatterR * (0.65 + 0.55 * absS);
    y += disperse * (scatterY * (1.15 - u * 0.55) + sin(phase + time * 1.2) * 0.18);
    theta -= disperse * (2.15 + delay * 0.85);

    return vec3(cos(theta) * r, y, sin(theta) * r);
  }
`;

const STUDIO_FRAGMENT_GLSL = /* glsl */ `
  uniform float uDarkMode;
  uniform float uOpacity;
  uniform vec3 uAccentColor;

  varying vec3 vNormalWorld;
  varying vec3 vTangentWorld;
  varying vec3 vWorldPos;
  varying vec3 vColor;
  varying vec4 vMat;
  varying float vU;
  varying float vVisibility;
  varying float vTipGlow;
  varying float vRadialRatio;

  void main() {
    if (vVisibility < 0.01) discard;

    vec3 N = normalize(gl_FrontFacing ? vNormalWorld : -vNormalWorld);
    vec3 T = normalize(vTangentWorld);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 2.6);

    float metalness = vMat.x;
    float roughness = vMat.y;
    float isGlass = vMat.z;
    float baseAlpha = vMat.w;

    vec3 L1 = normalize(vec3(0.38, 0.86, 0.56));
    vec3 L2 = normalize(vec3(-0.82, 0.28, 0.52));
    vec3 L3 = normalize(vec3(0.25, -0.58, -0.78));

    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);
    vec3 H3 = normalize(L3 + V);

    float shininess = mix(18.0, 96.0, 1.0 - roughness);
    float spec1 = pow(max(dot(N, H1), 0.0), shininess) * (1.0 - abs(dot(T, H1)) * 0.24);
    float spec2 = pow(max(dot(N, H2), 0.0), shininess * 0.65);
    float spec3 = pow(max(dot(N, H3), 0.0), shininess * 0.45);

    vec3 R = reflect(-V, N);
    float envBand1 = smoothstep(0.32, 0.78, R.y) * 0.55;
    float envBand2 = smoothstep(-0.15, 0.18, R.y) * (1.0 - smoothstep(0.18, 0.48, R.y)) * 0.32;
    float envDarkStripe = 1.0 - smoothstep(0.0, 0.22, abs(R.x + 0.25)) * 0.24 * (1.0 - uDarkMode * 0.4);

    float diff1 = max(dot(N, L1), 0.0);
    float diff2 = max(dot(N, L2), 0.0);
    float diff3 = max(dot(N, L3), 0.0);

    float waistAO = mix(0.78, 1.0, vRadialRatio);
    float studioBounce = mix(0.50, 0.26, uDarkMode);

    vec3 baseCol = vColor;
    baseCol = mix(baseCol, baseCol * vec3(1.22, 1.18, 1.16) + vec3(0.06, 0.055, 0.07), uDarkMode * 0.68);

    vec3 diffuse = baseCol * (1.0 - metalness * 0.54) * (studioBounce + diff1 * 0.64 + diff2 * 0.32 + diff3 * 0.18);
    vec3 specTint = mix(vec3(1.0), baseCol * 1.25 + vec3(0.24), metalness);
    vec3 keyLightCol = vec3(1.0, 0.985, 0.96);
    vec3 fillLightCol = vec3(0.88, 0.95, 1.0);
    vec3 rimLightCol = mix(vec3(1.0, 0.92, 0.82), vec3(0.95, 0.86, 0.72), uDarkMode);

    vec3 specular =
      specTint * keyLightCol * (spec1 * 1.4 + envBand1 * metalness) +
      specTint * fillLightCol * (spec2 * 0.82 + envBand2 * 0.55) +
      rimLightCol * spec3 * (0.5 + uDarkMode * 0.48);

    vec3 col = (diffuse + specular) * waistAO * envDarkStripe;

    vec3 fresnelCol = isGlass > 0.5
      ? mix(vec3(0.86, 0.95, 1.0), vec3(0.68, 0.88, 1.0), uDarkMode)
      : mix(vec3(1.0, 0.96, 0.90), vec3(0.95, 0.88, 0.78), uDarkMode);
    col += fresnelCol * fresnel * mix(0.30, 0.72, isGlass) * (1.0 + uDarkMode * 0.45);

    float floorBounce = smoothstep(0.62, 1.0, vU) * max(-N.y, 0.0) * (1.0 - uDarkMode) * 0.24;
    col += vec3(0.98, 0.96, 0.93) * floorBounce;

    // Luminous leading-edge highlight as each wireframe tetrahedron loads top-to-bottom
    vec3 tipCol = mix(vec3(1.0, 0.90, 0.68), uAccentColor * 1.3 + vec3(0.3), 0.35);
    col += tipCol * vTipGlow * (1.05 + uDarkMode * 0.55);

    float alpha = baseAlpha * vVisibility * uOpacity;
    float tipSoft = smoothstep(0.0, 0.055, vU) * smoothstep(0.0, 0.055, 1.0 - vU);
    alpha *= mix(0.68, 1.0, tipSoft);

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

/* -------------------------------------------------------------------------- */
/* Primary Hero: Instanced 3D Wireframe Tetrahedrons Tracing Every Strand     */
/* -------------------------------------------------------------------------- */

const TETRA_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aNodeInfo; // u, size, spinPhase, jitter
  attribute vec4 aGeomA;
  attribute vec4 aGeomB;
  attribute vec4 aMotion;
  attribute vec3 aColor;
  attribute vec4 aMat;

  uniform float uTime;
  uniform float uGather;
  uniform float uTwist;
  uniform float uGrow;

  varying vec3 vNormalWorld;
  varying vec3 vTangentWorld;
  varying vec3 vWorldPos;
  varying vec3 vColor;
  varying vec4 vMat;
  varying float vU;
  varying float vVisibility;
  varying float vTipGlow;
  varying float vRadialRatio;

  ${HELIX_CURVE_GLSL}

  vec3 rotateAxis(vec3 v, vec3 axis, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
  }

  void main() {
    float u = aNodeInfo.x;
    float baseSize = aNodeInfo.y;
    float spinPhase = aNodeInfo.z;
    float jitter = aNodeInfo.w;

    float delay = aMotion.x;
    float phase = aMotion.w;

    // Sequential top-to-bottom loading along each strand
    float head = uGrow * 1.36 - delay * 0.24 - jitter * 0.025;
    float rawVis = head - u;
    float arrive = smoothstep(0.0, 0.14, rawVis);
    float growActive = 1.0 - smoothstep(0.94, 1.0, uGrow);
    float tipGlow = smoothstep(0.16, 0.0, abs(rawVis - 0.055)) * growActive;

    // Subtle crisp overshoot pop when each wireframe tetrahedron materializes
    float pop = arrive + sin(arrive * 3.14159265) * 0.34 * growActive;
    // Slight size tapering near the very top/bottom flaring ends
    float endTaper = 0.78 + 0.22 * smoothstep(0.0, 0.1, u) * smoothstep(0.0, 0.1, 1.0 - u);
    float finalScale = baseSize * endTaper * pop;

    // Slide down slightly from slightly above its slot as it loads in
    float uEval = clamp(u - (1.0 - arrive) * 0.032, 0.0, 1.0);
    vec3 center = evalHelixCenter(uEval, aGeomA, aGeomB, aMotion, uTime, uGather, uTwist);

    float eps = 0.008;
    vec3 pNext = evalHelixCenter(min(1.0, uEval + eps), aGeomA, aGeomB, aMotion, uTime, uGather, uTwist);
    vec3 pPrev = evalHelixCenter(max(0.0, uEval - eps), aGeomA, aGeomB, aMotion, uTime, uGather, uTwist);
    vec3 tangent = normalize(pNext - pPrev);

    vec3 radialHint = normalize(vec3(center.x, 0.0, center.z) + vec3(0.0001, 0.0, 0.0));
    vec3 binormal = normalize(cross(tangent, radialHint));
    vec3 surfNorm = normalize(cross(binormal, tangent));

    // Align wireframe tetrahedron with the strand tangent and spin it briskly while loading
    float localSpin = spinPhase + u * 7.5 + uTime * (0.48 + jitter * 0.28) + (1.0 - arrive) * 5.2;
    vec3 spunPos = rotateAxis(position, vec3(0.0, 1.0, 0.0), localSpin);
    vec3 spunNorm = rotateAxis(normal, vec3(0.0, 1.0, 0.0), localSpin);

    // Extra subtle tumble during arrival, then sleek tangent-elongated interlocking chain
    vec3 tiltAxis = normalize(vec3(cos(phase), 0.35, sin(phase)));
    float tumble = (1.0 - arrive) * 3.1 + (1.0 - uGather) * 2.4;
    spunPos = rotateAxis(spunPos, tiltAxis, tumble);
    spunNorm = rotateAxis(spunNorm, tiltAxis, tumble);

    // Slight elongation along tangent so consecutive tetrahedrons weave into unmistakable flowing lines
    spunPos.y *= 1.38;

    mat3 basis = mat3(surfNorm, tangent, binormal);
    vec3 localPos = center + basis * (spunPos * finalScale);
    vec3 localNormal = normalize(basis * spunNorm);

    vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
    mat3 normMat = mat3(modelMatrix);

    vNormalWorld = normalize(normMat * localNormal);
    vTangentWorld = normalize(normMat * tangent);
    vWorldPos = worldPos.xyz;
    vColor = aColor;
    vMat = aMat;
    vU = u;
    vVisibility = arrive;
    vTipGlow = tipGlow;
    vRadialRatio = clamp(length(center.xz) / 1.4, 0.0, 1.0);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

function buildStrandTetraMesh(
  specs: StrandSpec[],
  baseTetraGeo: THREE.BufferGeometry,
  material: THREE.ShaderMaterial,
): { mesh: THREE.Mesh; instGeo: THREE.InstancedBufferGeometry } {
  const rng = makeRng(20261219);
  const count = specs.length * NODES_PER_STRAND;

  const aNodeInfo = new Float32Array(count * 4);
  const aGeomA = new Float32Array(count * 4);
  const aGeomB = new Float32Array(count * 4);
  const aMotion = new Float32Array(count * 4);
  const aColor = new Float32Array(count * 3);
  const aMat = new Float32Array(count * 4);

  let idx = 0;
  for (let si = 0; si < specs.length; si += 1) {
    const s = specs[si];
    for (let ni = 0; ni < NODES_PER_STRAND; ni += 1) {
      const u = ni / (NODES_PER_STRAND - 1);
      const i3 = idx * 3;
      const i4 = idx * 4;

      aNodeInfo[i4] = u;
      aNodeInfo[i4 + 1] = s.tetraSize * (0.86 + rng() * 0.28);
      aNodeInfo[i4 + 2] = rng() * Math.PI * 2;
      aNodeInfo[i4 + 3] = rng();

      aGeomA[i4] = s.baseAngle;
      aGeomA[i4 + 1] = s.rWaist;
      aGeomA[i4 + 2] = s.rTop;
      aGeomA[i4 + 3] = s.rBot;

      aGeomB[i4] = s.twistAmount;
      aGeomB[i4 + 1] = s.yTop;
      aGeomB[i4 + 2] = s.yBot;
      aGeomB[i4 + 3] = s.flareExp;

      aMotion[i4] = s.delay;
      aMotion[i4 + 1] = s.scatterR;
      aMotion[i4 + 2] = s.scatterY;
      aMotion[i4 + 3] = s.phase;

      aColor[i3] = s.color.r;
      aColor[i3 + 1] = s.color.g;
      aColor[i3 + 2] = s.color.b;

      aMat[i4] = s.metalness;
      aMat[i4 + 1] = s.roughness;
      aMat[i4 + 2] = s.glass;
      aMat[i4 + 3] = s.opacity;

      idx += 1;
    }
  }

  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.attributes.position = baseTetraGeo.attributes.position;
  instGeo.attributes.normal = baseTetraGeo.attributes.normal;
  instGeo.instanceCount = count;

  instGeo.setAttribute('aNodeInfo', new THREE.InstancedBufferAttribute(aNodeInfo, 4));
  instGeo.setAttribute('aGeomA', new THREE.InstancedBufferAttribute(aGeomA, 4));
  instGeo.setAttribute('aGeomB', new THREE.InstancedBufferAttribute(aGeomB, 4));
  instGeo.setAttribute('aMotion', new THREE.InstancedBufferAttribute(aMotion, 4));
  instGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(aColor, 3));
  instGeo.setAttribute('aMat', new THREE.InstancedBufferAttribute(aMat, 4));
  instGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 10);

  const mesh = new THREE.Mesh(instGeo, material);
  mesh.frustumCulled = false;
  return { mesh, instGeo };
}

/* -------------------------------------------------------------------------- */
/* Subtle Inner Metallic Filament (anchors visual continuity between nodes)   */
/* -------------------------------------------------------------------------- */

function buildBatchedTubeGeometry(specs: StrandSpec[]): THREE.BufferGeometry {
  const ringsPerStrand = SEGMENTS + 1;
  const ringVerts = RADIAL_SIDES;
  const vertsPerStrand = ringsPerStrand * ringVerts;
  const totalVerts = specs.length * vertsPerStrand;

  const positions = new Float32Array(totalVerts * 3);
  const aStrandUV = new Float32Array(totalVerts * 4);
  const aGeomA = new Float32Array(totalVerts * 4);
  const aGeomB = new Float32Array(totalVerts * 4);
  const aMotion = new Float32Array(totalVerts * 4);
  const aColor = new Float32Array(totalVerts * 3);
  const aMat = new Float32Array(totalVerts * 4);

  const indices: number[] = [];
  let vCursor = 0;

  for (let si = 0; si < specs.length; si += 1) {
    const s = specs[si];
    const baseVertex = vCursor;

    for (let r = 0; r <= SEGMENTS; r += 1) {
      const u = r / SEGMENTS;
      for (let c = 0; c < RADIAL_SIDES; c += 1) {
        const angle = (c / RADIAL_SIDES) * Math.PI * 2;
        const i3 = vCursor * 3;
        const i4 = vCursor * 4;

        positions[i3] = 0;
        positions[i3 + 1] = 0;
        positions[i3 + 2] = 0;

        aStrandUV[i4] = u;
        aStrandUV[i4 + 1] = angle;
        aStrandUV[i4 + 2] = s.tubeRadius;
        aStrandUV[i4 + 3] = 0;

        aGeomA[i4] = s.baseAngle;
        aGeomA[i4 + 1] = s.rWaist;
        aGeomA[i4 + 2] = s.rTop;
        aGeomA[i4 + 3] = s.rBot;

        aGeomB[i4] = s.twistAmount;
        aGeomB[i4 + 1] = s.yTop;
        aGeomB[i4 + 2] = s.yBot;
        aGeomB[i4 + 3] = s.flareExp;

        aMotion[i4] = s.delay;
        aMotion[i4 + 1] = s.scatterR;
        aMotion[i4 + 2] = s.scatterY;
        aMotion[i4 + 3] = s.phase;

        aColor[i3] = s.color.r;
        aColor[i3 + 1] = s.color.g;
        aColor[i3 + 2] = s.color.b;

        aMat[i4] = s.metalness;
        aMat[i4 + 1] = s.roughness;
        aMat[i4 + 2] = s.glass;
        aMat[i4 + 3] = s.opacity * 0.42;

        vCursor += 1;
      }
    }

    for (let r = 0; r < SEGMENTS; r += 1) {
      const rowA = baseVertex + r * RADIAL_SIDES;
      const rowB = baseVertex + (r + 1) * RADIAL_SIDES;
      for (let c = 0; c < RADIAL_SIDES; c += 1) {
        const cn = (c + 1) % RADIAL_SIDES;
        const a = rowA + c;
        const b = rowB + c;
        const d = rowA + cn;
        const e = rowB + cn;
        indices.push(a, b, d);
        indices.push(d, b, e);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aStrandUV', new THREE.BufferAttribute(aStrandUV, 4));
  geo.setAttribute('aGeomA', new THREE.BufferAttribute(aGeomA, 4));
  geo.setAttribute('aGeomB', new THREE.BufferAttribute(aGeomB, 4));
  geo.setAttribute('aMotion', new THREE.BufferAttribute(aMotion, 4));
  geo.setAttribute('aColor', new THREE.BufferAttribute(aColor, 3));
  geo.setAttribute('aMat', new THREE.BufferAttribute(aMat, 4));
  geo.setIndex(indices);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 10);
  return geo;
}

const TUBE_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aStrandUV;
  attribute vec4 aGeomA;
  attribute vec4 aGeomB;
  attribute vec4 aMotion;
  attribute vec3 aColor;
  attribute vec4 aMat;

  uniform float uTime;
  uniform float uGather;
  uniform float uTwist;
  uniform float uGrow;

  varying vec3 vNormalWorld;
  varying vec3 vTangentWorld;
  varying vec3 vWorldPos;
  varying vec3 vColor;
  varying vec4 vMat;
  varying float vU;
  varying float vVisibility;
  varying float vTipGlow;
  varying float vRadialRatio;

  ${HELIX_CURVE_GLSL}

  void main() {
    float u = aStrandUV.x;
    float ringAngle = aStrandUV.y;
    float baseRadius = aStrandUV.z;
    float delay = aMotion.x;

    float head = uGrow * 1.36 - delay * 0.24;
    float rawVis = head - u;
    float vis = smoothstep(0.0, 0.14, rawVis);
    float growActive = 1.0 - smoothstep(0.94, 1.0, uGrow);
    float tipGlow = smoothstep(0.14, 0.0, abs(rawVis - 0.05)) * growActive;

    float radius = baseRadius * smoothstep(0.0, 0.1, rawVis);

    vec3 center = evalHelixCenter(u, aGeomA, aGeomB, aMotion, uTime, uGather, uTwist);
    float eps = 0.008;
    vec3 pNext = evalHelixCenter(min(1.0, u + eps), aGeomA, aGeomB, aMotion, uTime, uGather, uTwist);
    vec3 pPrev = evalHelixCenter(max(0.0, u - eps), aGeomA, aGeomB, aMotion, uTime, uGather, uTwist);
    vec3 tangent = normalize(pNext - pPrev);

    vec3 radialHint = normalize(vec3(center.x, 0.0, center.z) + vec3(0.0001, 0.0, 0.0));
    vec3 binormal = normalize(cross(tangent, radialHint));
    vec3 normal = normalize(cross(binormal, tangent));

    vec3 localNormal = normalize(normal * cos(ringAngle) + binormal * sin(ringAngle));
    vec3 localPos = center + localNormal * radius;
    vec4 worldPos = modelMatrix * vec4(localPos, 1.0);

    mat3 normMat = mat3(modelMatrix);
    vNormalWorld = normalize(normMat * localNormal);
    vTangentWorld = normalize(normMat * tangent);
    vWorldPos = worldPos.xyz;
    vColor = aColor;
    vMat = aMat;
    vU = u;
    vVisibility = vis;
    vTipGlow = tipGlow;
    vRadialRatio = clamp(length(center.xz) / 1.4, 0.0, 1.0);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

/* -------------------------------------------------------------------------- */
/* Companion 3D Wireframe Tetrahedron Shards (bridges brain -> forming helix) */
/* -------------------------------------------------------------------------- */

const SHARD_COUNT = 720;

const SHARD_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aScatterPos;
  attribute vec4 aGeomA;
  attribute vec4 aGeomB;
  attribute vec4 aMotion;
  attribute vec3 aBrainColor;
  attribute vec3 aHelixColor;
  attribute vec4 aShardInfo; // targetU, scale, spinSpeed, seed
  attribute vec3 aRotAxis;

  uniform float uTime;
  uniform float uGather;
  uniform float uTwist;
  uniform float uGrow;
  uniform float uShardMix;
  uniform float uShardHarmonize;

  varying vec3 vColor;
  varying vec3 vNormal;
  varying float vAlpha;

  ${HELIX_CURVE_GLSL}

  vec3 rotateAxis(vec3 v, vec3 axis, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
  }

  void main() {
    float targetU = aShardInfo.x;
    float baseScale = aShardInfo.y;
    float spinSpeed = aShardInfo.z;
    float seed = aShardInfo.w;
    float delay = aMotion.x;

    float localT = clamp(uGather * 1.55 - targetU * 0.42 - seed * 0.16, 0.0, 1.0);
    float ease = localT * localT * (3.0 - 2.0 * localT);

    vec3 targetPos = evalHelixCenter(targetU, aGeomA, aGeomB, aMotion, uTime, 1.0, uTwist);

    vec3 startPos = aScatterPos;
    float swirlAngle = (1.0 - ease) * (1.65 + seed * 1.4) + uTime * (0.22 + seed * 0.2);
    float cs = cos(swirlAngle * 0.45);
    float sn = sin(swirlAngle * 0.45);
    startPos.xz = mat2(cs, -sn, sn, cs) * startPos.xz;
    startPos.y += sin(uTime * 0.9 + seed * 6.283) * 0.09 * (1.0 - ease);

    vec3 center = mix(startPos, targetPos, ease);

    float head = uGrow * 1.36 - delay * 0.24;
    float consumed = smoothstep(targetU - 0.04, targetU + 0.12, head);
    float lifeAlpha = (1.0 - consumed * 0.92) * (1.0 - smoothstep(0.86, 1.0, ease) * 0.55);

    float scale = baseScale * mix(1.35, 0.48, ease) * (1.0 - consumed * 0.85) * uShardMix;
    vec3 rotPos = rotateAxis(position, aRotAxis, uTime * spinSpeed + seed * 6.283);
    vec3 rotNorm = rotateAxis(normal, aRotAxis, uTime * spinSpeed + seed * 6.283);

    vec4 worldPos = modelMatrix * vec4(center + rotPos * scale, 1.0);
    gl_Position = projectionMatrix * viewMatrix * worldPos;

    vNormal = normalize(mat3(modelMatrix) * rotNorm);
    float harm = clamp(uShardHarmonize * 0.75 + ease * 0.65, 0.0, 1.0);
    vColor = mix(aBrainColor, aHelixColor, harm);
    vAlpha = clamp(lifeAlpha * uShardMix, 0.0, 1.0);
  }
`;

const SHARD_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vNormal;
  varying float vAlpha;

  void main() {
    if (vAlpha < 0.015) discard;
    vec3 n = normalize(vNormal);
    float l = 0.66 + abs(dot(n, normalize(vec3(0.4, 0.8, 0.5)))) * 0.5;
    gl_FragColor = vec4(vColor * l, vAlpha);
  }
`;

function buildShardMesh(
  specs: StrandSpec[],
  baseTetraGeo: THREE.BufferGeometry,
): { mesh: THREE.Mesh; instGeo: THREE.InstancedBufferGeometry; mat: THREE.ShaderMaterial } {
  const rng = makeRng(904217);

  const aScatterPos = new Float32Array(SHARD_COUNT * 3);
  const aGeomA = new Float32Array(SHARD_COUNT * 4);
  const aGeomB = new Float32Array(SHARD_COUNT * 4);
  const aMotion = new Float32Array(SHARD_COUNT * 4);
  const aBrainColor = new Float32Array(SHARD_COUNT * 3);
  const aHelixColor = new Float32Array(SHARD_COUNT * 3);
  const aShardInfo = new Float32Array(SHARD_COUNT * 4);
  const aRotAxis = new Float32Array(SHARD_COUNT * 3);

  const brainColors = [
    new THREE.Color('#ffd836'),
    new THREE.Color('#f59e0b'),
    new THREE.Color('#a78bfa'),
    new THREE.Color('#c084fc'),
    new THREE.Color('#38bdf8'),
    new THREE.Color('#2dd4bf'),
    new THREE.Color('#f1f5f9'),
  ];

  for (let i = 0; i < SHARD_COUNT; i += 1) {
    const s = specs[i % specs.length];
    const i3 = i * 3;
    const i4 = i * 4;

    const ang = rng() * Math.PI * 2;
    const rad = 0.45 + Math.pow(rng(), 0.65) * 3.85;
    aScatterPos[i3] = Math.cos(ang) * rad * 1.38;
    aScatterPos[i3 + 1] = (rng() - 0.42) * 3.8;
    aScatterPos[i3 + 2] = (rng() - 0.5) * 3.2;

    aGeomA[i4] = s.baseAngle;
    aGeomA[i4 + 1] = s.rWaist;
    aGeomA[i4 + 2] = s.rTop;
    aGeomA[i4 + 3] = s.rBot;

    aGeomB[i4] = s.twistAmount;
    aGeomB[i4 + 1] = s.yTop;
    aGeomB[i4 + 2] = s.yBot;
    aGeomB[i4 + 3] = s.flareExp;

    aMotion[i4] = s.delay;
    aMotion[i4 + 1] = s.scatterR;
    aMotion[i4 + 2] = s.scatterY;
    aMotion[i4 + 3] = s.phase;

    const bc = brainColors[Math.floor(rng() * brainColors.length)];
    aBrainColor[i3] = bc.r;
    aBrainColor[i3 + 1] = bc.g;
    aBrainColor[i3 + 2] = bc.b;

    aHelixColor[i3] = s.color.r;
    aHelixColor[i3 + 1] = s.color.g;
    aHelixColor[i3 + 2] = s.color.b;

    aShardInfo[i4] = rng();
    aShardInfo[i4 + 1] = 0.024 + rng() * 0.036;
    aShardInfo[i4 + 2] = 0.8 + rng() * 2.2;
    aShardInfo[i4 + 3] = rng();

    const ax = rng() * 2 - 1;
    const ay = rng() * 2 - 1;
    const az = rng() * 2 - 1;
    const len = Math.hypot(ax, ay, az) || 1;
    aRotAxis[i3] = ax / len;
    aRotAxis[i3 + 1] = ay / len;
    aRotAxis[i3 + 2] = az / len;
  }

  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.attributes.position = baseTetraGeo.attributes.position;
  instGeo.attributes.normal = baseTetraGeo.attributes.normal;
  instGeo.instanceCount = SHARD_COUNT;

  instGeo.setAttribute('aScatterPos', new THREE.InstancedBufferAttribute(aScatterPos, 3));
  instGeo.setAttribute('aGeomA', new THREE.InstancedBufferAttribute(aGeomA, 4));
  instGeo.setAttribute('aGeomB', new THREE.InstancedBufferAttribute(aGeomB, 4));
  instGeo.setAttribute('aMotion', new THREE.InstancedBufferAttribute(aMotion, 4));
  instGeo.setAttribute('aBrainColor', new THREE.InstancedBufferAttribute(aBrainColor, 3));
  instGeo.setAttribute('aHelixColor', new THREE.InstancedBufferAttribute(aHelixColor, 3));
  instGeo.setAttribute('aShardInfo', new THREE.InstancedBufferAttribute(aShardInfo, 4));
  instGeo.setAttribute('aRotAxis', new THREE.InstancedBufferAttribute(aRotAxis, 3));
  instGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 10);

  const mat = new THREE.ShaderMaterial({
    vertexShader: SHARD_VERTEX_SHADER,
    fragmentShader: SHARD_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uGather: { value: 0 },
      uTwist: { value: 0 },
      uGrow: { value: 0 },
      uShardMix: { value: 0 },
      uShardHarmonize: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(instGeo, mat);
  mesh.frustumCulled = false;
  return { mesh, instGeo, mat };
}

/* -------------------------------------------------------------------------- */
/* Soft Studio Floor Contact Shadow                                           */
/* -------------------------------------------------------------------------- */

function buildFloorShadow(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(4.4, 4.4);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0 },
      uDarkMode: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uDarkMode;
      varying vec2 vUv;
      void main() {
        float d = length((vUv - 0.5) * 2.0);
        float core = exp(-d * d * 4.2) * 0.14;
        float ring = exp(-pow(d - 0.48, 2.0) * 14.0) * 0.065;
        float a = (core + ring) * (1.0 - smoothstep(0.75, 1.0, d)) * uOpacity;
        vec3 col = mix(vec3(0.24, 0.20, 0.17), vec3(0.0, 0.0, 0.0), uDarkMode);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, -1.56, 0);
  return mesh;
}

export function createHelixRig(options?: { withShards?: boolean }): HelixRig {
  const specs = generateStrandSpecs();
  const group = new THREE.Group();

  const sharedUniforms = {
    uTime: { value: 0 },
    uGather: { value: 1 },
    uTwist: { value: 1 },
    uGrow: { value: 1 },
    uDarkMode: { value: 0 },
    uOpacity: { value: 1 },
    uAccentColor: { value: new THREE.Color('#c3976c') },
  };

  const baseTetraGeo = createWireframeTetrahedronGeometry(1.0, 0.145);

  const tetraMat = new THREE.ShaderMaterial({
    vertexShader: TETRA_VERTEX_SHADER,
    fragmentShader: STUDIO_FRAGMENT_GLSL,
    uniforms: sharedUniforms,
    transparent: true,
    depthTest: true,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  const { mesh: tetraMesh, instGeo: tetraInstGeo } = buildStrandTetraMesh(
    specs,
    baseTetraGeo,
    tetraMat,
  );
  tetraMesh.rotation.set(0.08, 0, -0.025);
  group.add(tetraMesh);

  const tubeGeo = buildBatchedTubeGeometry(specs);
  const tubeMat = new THREE.ShaderMaterial({
    vertexShader: TUBE_VERTEX_SHADER,
    fragmentShader: STUDIO_FRAGMENT_GLSL,
    uniforms: sharedUniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
  tubeMesh.frustumCulled = false;
  tubeMesh.rotation.copy(tetraMesh.rotation);
  group.add(tubeMesh);

  let shardBundle: {
    mesh: THREE.Mesh;
    instGeo: THREE.InstancedBufferGeometry;
    mat: THREE.ShaderMaterial;
  } | null = null;
  if (options?.withShards) {
    shardBundle = buildShardMesh(specs, baseTetraGeo);
    shardBundle.mesh.rotation.copy(tetraMesh.rotation);
    group.add(shardBundle.mesh);
  }

  const shadowMesh = buildFloorShadow();
  group.add(shadowMesh);

  const update = (params: HelixUpdateParams) => {
    const opacity = params.opacity ?? 1;
    group.rotation.y = params.spinY;
    group.rotation.x = params.tiltX ?? 0;
    group.rotation.z = params.tiltZ ?? 0;

    sharedUniforms.uTime.value = params.time;
    sharedUniforms.uGather.value = params.gather;
    sharedUniforms.uTwist.value = params.twist;
    sharedUniforms.uGrow.value = params.grow;
    sharedUniforms.uDarkMode.value = params.darkMode;
    sharedUniforms.uOpacity.value = opacity;
    if (params.accentColor) {
      sharedUniforms.uAccentColor.value.copy(params.accentColor);
    }

    if (shardBundle) {
      const sm = shardBundle.mat;
      sm.uniforms.uTime.value = params.time;
      sm.uniforms.uGather.value = params.gather;
      sm.uniforms.uTwist.value = params.twist;
      sm.uniforms.uGrow.value = params.grow;
      sm.uniforms.uShardMix.value = params.shardMix * opacity;
      sm.uniforms.uShardHarmonize.value = params.shardHarmonize ?? 0;
      shardBundle.mesh.visible = params.shardMix * opacity > 0.005;
    }

    const shMat = shadowMesh.material as THREE.ShaderMaterial;
    const shadowPresence = Math.max(0, (params.grow - 0.55) / 0.45);
    shMat.uniforms.uOpacity.value = shadowPresence * opacity;
    shMat.uniforms.uDarkMode.value = params.darkMode;
    shadowMesh.visible = shadowPresence * opacity > 0.005;
  };

  const dispose = () => {
    baseTetraGeo.dispose();
    tetraInstGeo.dispose();
    tetraMat.dispose();
    tubeGeo.dispose();
    tubeMat.dispose();
    if (shardBundle) {
      shardBundle.instGeo.dispose();
      shardBundle.mat.dispose();
    }
    shadowMesh.geometry.dispose();
    (shadowMesh.material as THREE.Material).dispose();
  };

  return {
    group,
    tubeMesh,
    tetraMesh,
    shardMesh: shardBundle?.mesh ?? null,
    shadowMesh,
    update,
    dispose,
  };
}
