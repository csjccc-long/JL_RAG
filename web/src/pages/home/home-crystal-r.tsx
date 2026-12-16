import { useEffect, useRef } from 'react';
import * as THREE from 'three';

type HomeCrystalRProps = {
  /** Whether the pointer/spotlight is currently hovering the letter "R". */
  active: boolean;
  /** Normalized pointer offset (-1..1) relative to the viewport for light glint parallax. */
  pointerRef: React.MutableRefObject<{ x: number; y: number }>;
};

type ShardBody = {
  mesh: THREE.Mesh;
  edges: THREE.LineSegments;
  group: THREE.Group;
  /** Outward fracture displacement vector (in letter-space units). */
  explodeDir: THREE.Vector3;
  /** Target rotation delta when fractured (radians). */
  explodeRot: THREE.Euler;
  /** Micro-gravity float amplitude & frequency. */
  floatAmp: THREE.Vector3;
  floatSpeed: number;
  floatPhase: number;
  /** Spin drift while hovering in zero-g. */
  spinAmp: THREE.Vector3;
  /** Stagger delay (0..0.18) so smaller splinters snap out slightly faster. */
  delay: number;
  /** Whether this piece is a loose splinter spawned from the crack (scales in from 0). */
  isSplinter: boolean;
  basePos: THREE.Vector3;
  baseScale: number;
};

/** Deterministic pseudo-random generator so crystal facets stay consistent across reloads. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Subdivide large flat triangles on the front/back caps of an extruded crystal
 * so each stem & leg of "R" displays rich, irregular multi-faceted crystal planes
 * instead of a single flat quad.
 */
function subdivideLargeTriangles(geo: THREE.BufferGeometry, maxEdge = 0.2): THREE.BufferGeometry {
  let current = geo.index ? geo.toNonIndexed() : geo.clone();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const mid = new THREE.Vector3();

  for (let pass = 0; pass < 3; pass++) {
    const pos = current.getAttribute('position') as THREE.BufferAttribute;
    const out: number[] = [];
    let didSplit = false;

    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      const ab = a.distanceTo(b);
      const bc = b.distanceTo(c);
      const ca = c.distanceTo(a);
      const longest = Math.max(ab, bc, ca);

      if (longest > maxEdge) {
        didSplit = true;
        if (ab >= bc && ab >= ca) {
          mid.addVectors(a, b).multiplyScalar(0.5);
          out.push(a.x, a.y, a.z, mid.x, mid.y, mid.z, c.x, c.y, c.z);
          out.push(mid.x, mid.y, mid.z, b.x, b.y, b.z, c.x, c.y, c.z);
        } else if (bc >= ab && bc >= ca) {
          mid.addVectors(b, c).multiplyScalar(0.5);
          out.push(b.x, b.y, b.z, mid.x, mid.y, mid.z, a.x, a.y, a.z);
          out.push(mid.x, mid.y, mid.z, c.x, c.y, c.z, a.x, a.y, a.z);
        } else {
          mid.addVectors(c, a).multiplyScalar(0.5);
          out.push(c.x, c.y, c.z, mid.x, mid.y, mid.z, b.x, b.y, b.z);
          out.push(mid.x, mid.y, mid.z, a.x, a.y, a.z, b.x, b.y, b.z);
        }
      } else {
        out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      }
    }

    const next = new THREE.BufferGeometry();
    next.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    current.dispose();
    current = next;
    if (!didSplit) break;
  }

  return current;
}

/**
 * Watertight crystalline facet perturbation:
 * Subdivides large flat faces into natural irregular crystal facets, quantizes
 * vertex positions so shared corners receive identical micro-offsets, then
 * computes crisp flat-shaded normals.
 */
function crystallizeGeometry(
  raw: THREE.BufferGeometry,
  seed: number,
  jitterXY = 0.0095,
  jitterZ = 0.024,
  cleavageBoost?: (x: number, y: number, z: number) => number,
): THREE.BufferGeometry {
  const geo = subdivideLargeTriangles(raw, 0.21);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const rand = mulberry32(seed);
  const offsetMap = new Map<string, [number, number, number]>();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 360)},${Math.round(y * 360)},${Math.round(z * 360)}`;
    let delta = offsetMap.get(key);
    if (!delta) {
      const boost = cleavageBoost ? cleavageBoost(x, y, z) : 1;
      // Stronger Z-ridge relief on front/back faces creates authentic faceted gemstone look
      const ridgeBias = Math.abs(z) > 0.05 ? 1.35 : 0.75;
      delta = [
        (rand() - 0.5) * 2 * jitterXY * boost,
        (rand() - 0.5) * 2 * jitterXY * boost,
        (rand() - 0.5) * 2 * jitterZ * boost * ridgeBias,
      ];
      offsetMap.set(key, delta);
    }
    pos.setXYZ(i, x + delta[0], y + delta[1], z + delta[2]);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create an irregular faceted crystal splinter (elongated cleaved prism / tetra-octahedron)
 * with sharp asymmetric crystal faces.
 */
function createCrystalSplinterGeometry(
  seed: number,
  radius: number,
  stretchX: number,
  stretchY: number,
  stretchZ: number,
): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const detail = rand() > 0.5 ? 0 : 1;
  const base =
    rand() > 0.45
      ? new THREE.OctahedronGeometry(radius, detail)
      : new THREE.TetrahedronGeometry(radius * 1.15, detail);
  const geo = base.toNonIndexed();
  base.dispose();

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const offsetMap = new Map<string, [number, number, number]>();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 500)},${Math.round(y * 500)},${Math.round(z * 500)}`;
    let scale = offsetMap.get(key);
    if (!scale) {
      // Asymmetric facet scaling for sharp natural crystal cleavage
      const shear = (rand() - 0.5) * 0.42;
      scale = [
        stretchX * (0.72 + rand() * 0.65) + shear * 0.35,
        stretchY * (0.7 + rand() * 0.7),
        stretchZ * (0.65 + rand() * 0.72),
      ];
      offsetMap.set(key, scale);
    }
    pos.setXYZ(i, x * scale[0], y * scale[1], z * scale[2]);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a studio-grade high-contrast equirectangular environment map specifically
 * tuned for crisp diamond/aquamarine crystal reflections.
 */
function createCrystalEnvTexture(renderer: THREE.WebGLRenderer): {
  envMap: THREE.Texture;
  source: THREE.CanvasTexture;
  pmrem: THREE.PMREMGenerator;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // High-contrast deep ocean-teal gradient base so crystal facets pop with dramatic dark/light interplay
  const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
  bg.addColorStop(0.0, '#e8ffff');
  bg.addColorStop(0.18, '#28b8c2');
  bg.addColorStop(0.45, '#072b42');
  bg.addColorStop(0.75, '#020f1c');
  bg.addColorStop(1.0, '#0a3a4f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Sharp studio light strips for crisp crystalline specular flashes
  const drawStrip = (
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    angle = 0,
  ) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, color);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  };

  drawStrip(110, 56, 170, 26, 'rgba(255, 255, 255, 0.98)', -0.22);
  drawStrip(390, 74, 150, 22, 'rgba(180, 255, 250, 0.92)', 0.28);
  drawStrip(260, 190, 220, 18, 'rgba(110, 240, 255, 0.72)', -0.1);
  drawStrip(45, 145, 85, 16, 'rgba(255, 255, 255, 0.85)', 0.45);
  drawStrip(465, 140, 90, 14, 'rgba(220, 250, 255, 0.88)', -0.4);

  const source = new THREE.CanvasTexture(canvas);
  source.mapping = THREE.EquirectangularReflectionMapping;
  source.colorSpace = THREE.SRGBColorSpace;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envMap = pmrem.fromEquirectangular(source).texture;

  return { envMap, source, pmrem };
}

/**
 * Helper to create a THREE.Shape from an array of [x, y] polygon vertices.
 */
function shapeFromPoints(pts: Array<[number, number]>): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();
  return shape;
}

/**
 * Build the 3D crystal "R" split along jagged, physically realistic cleavage planes
 * across its upper-right bowl arc:
 *  - Main R body (left stem + leg + jagged upper & mid-right cleavage fractures)
 *  - Arc Shard A (upper-right crown curve — largest cleaved arc chunk)
 *  - Arc Shard B (outer-right cheek curve — medium cleaved arc chunk)
 *  - Arc Shard C (jagged inner-corner wedge cleaved between A & B)
 * All 4 pieces interlock cleanly at fracture = 0 to form a bold Inter-900-proportioned "R".
 */
function buildFracturedCrystalR(): {
  bodyGeo: THREE.BufferGeometry;
  arcShards: Array<{
    geo: THREE.BufferGeometry;
    explodeDir: THREE.Vector3;
    explodeRot: THREE.Euler;
    floatAmp: THREE.Vector3;
    floatSpeed: number;
    floatPhase: number;
    spinAmp: THREE.Vector3;
    delay: number;
  }>;
} {
  // Bold Inter-900 uppercase "R" normalized to y ∈ [-0.50, +0.50], x ∈ [-0.36, +0.38]
  // Jagged cleavage crack #1 (top of bowl, cutting from outer top edge down into inner counter):
  const crackTop: Array<[number, number]> = [
    [-0.01, 0.50],
    [0.045, 0.445],
    [-0.008, 0.395],
    [0.036, 0.345],
    [-0.015, 0.305],
  ];

  // Jagged cleavage crack #2 (lower-right of bowl, cutting from inner counter bottom-right to outer waist):
  const crackMid: Array<[number, number]> = [
    [0.075, 0.068],
    [0.125, 0.088],
    [0.168, 0.032],
    [0.218, 0.056],
    [0.268, 0.005],
  ];

  // Jagged secondary cleavage crack #3 (splits the broken upper-right arc into 2 main chunks + 1 wedge):
  // Runs from outer upper-right shoulder (~42 deg) inward to the counter corner
  const crackArcSplit: Array<[number, number]> = [
    [0.328, 0.315],
    [0.262, 0.285],
    [0.232, 0.242],
    [0.172, 0.248],
    [0.125, 0.205],
  ];

  // Secondary wedge split near the outer elbow of the arc
  const crackWedge: Array<[number, number]> = [
    [0.328, 0.315],
    [0.285, 0.235],
    [0.232, 0.242],
  ];

  // 1) Main "R" Body (left stem + top bar up to crackTop + inner counter left/bottom + leg)
  const bodyPts: Array<[number, number]> = [
    // Left vertical stem outer edge (bottom-left -> top-left)
    [-0.36, -0.50],
    [-0.36, 0.50],
    // Top bar up to jagged crackTop
    ...crackTop,
    // Inner counter top-left -> bottom-left -> bottom-right up to crackMid
    [-0.132, 0.305],
    [-0.132, 0.068],
    ...crackMid,
    // Waist transition into bold diagonal right leg
    [0.235, -0.045],
    [0.382, -0.50],
    [0.152, -0.50],
    // Inner side of diagonal leg back up to waist
    [0.015, -0.105],
    [-0.132, -0.105],
    // Bottom of left vertical stem
    [-0.132, -0.50],
  ];

  // 2) Arc Shard A — Upper-right crown arc (largest cleaved arc piece)
  const shardAPts: Array<[number, number]> = [
    // Starts along crackTop from bottom to top
    ...([...crackTop].reverse() as Array<[number, number]>),
    // Outer curved top-right arc of "R" (crystalline polygonal facets along the curve)
    [0.115, 0.498],
    [0.215, 0.474],
    [0.288, 0.418],
    [0.328, 0.315],
    // Jagged split separating Shard A from Shard C/B
    ...crackArcSplit.slice(1),
    // Inner counter upper-right curve back to crackTop bottom
    [0.098, 0.272],
    [0.052, 0.302],
  ];

  // 3) Arc Shard B — Outer-right cheek arc (medium-large cleaved arc piece)
  const shardBPts: Array<[number, number]> = [
    // Inner counter right edge from crackMid[0] up to crackArcSplit end
    [0.075, 0.068],
    [0.118, 0.115],
    [0.125, 0.205],
    // Follow crackArcSplit outward to midpoint, then crackWedge to outer edge
    [0.172, 0.248],
    [0.232, 0.242],
    [0.285, 0.235],
    [0.348, 0.228],
    // Outer right bowl curve descending toward waist
    [0.354, 0.145],
    [0.322, 0.065],
    // Back along crackMid (reversed) to inner counter
    ...([...crackMid].reverse() as Array<[number, number]>),
  ];

  // 4) Arc Shard C — Sharp triangular crystal wedge ejected from the outer-right shoulder
  const shardCPts: Array<[number, number]> = [
    [0.328, 0.315],
    [0.352, 0.272],
    [0.348, 0.228],
    [0.285, 0.235],
    [0.232, 0.242],
    [0.262, 0.285],
  ];

  const extrudeMain: THREE.ExtrudeGeometryOptions = {
    depth: 0.155,
    bevelEnabled: true,
    bevelThickness: 0.044,
    bevelSize: 0.022,
    bevelSegments: 2,
    curveSegments: 6,
  };

  const extrudeShard: THREE.ExtrudeGeometryOptions = {
    depth: 0.148,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.016,
    bevelSegments: 2,
    curveSegments: 5,
  };

  // Helper: boost crystal facet displacement near fracture seams for stepped cleavage roughness
  const nearFractureBoost = (x: number, y: number) => {
    const d1 = Math.hypot(x - 0.02, y - 0.4);
    const d2 = Math.hypot(x - 0.18, y - 0.05);
    const d3 = Math.hypot(x - 0.24, y - 0.26);
    const dMin = Math.min(d1, d2, d3);
    return dMin < 0.14 ? 1.85 : 1.0;
  };

  const makeGeo = (pts: Array<[number, number]>, opts: THREE.ExtrudeGeometryOptions, seed: number) => {
    const shape = shapeFromPoints(pts);
    const raw = new THREE.ExtrudeGeometry(shape, opts);
    raw.translate(0, 0, -opts.depth! * 0.5);
    const crystal = crystallizeGeometry(raw, seed, 0.0075, 0.014, nearFractureBoost);
    raw.dispose();
    return crystal;
  };

  const bodyGeo = makeGeo(bodyPts, extrudeMain, 101);
  const shardAGeo = makeGeo(shardAPts, extrudeShard, 202);
  const shardBGeo = makeGeo(shardBPts, extrudeShard, 303);
  const shardCGeo = makeGeo(shardCPts, { ...extrudeShard, depth: 0.12 }, 404);

  return {
    bodyGeo,
    arcShards: [
      {
        // Largest upper-right arc crown — fractures decisively outward-upward-right while preserving arc silhouette
        geo: shardAGeo,
        explodeDir: new THREE.Vector3(0.17, 0.16, 0.11),
        explodeRot: new THREE.Euler(-0.14, 0.22, -0.17),
        floatAmp: new THREE.Vector3(0.015, 0.02, 0.016),
        floatSpeed: 1.35,
        floatPhase: 0.4,
        spinAmp: new THREE.Vector3(0.035, 0.05, 0.03),
        delay: 0.02,
      },
      {
        // Outer-right arc cheek — breaks outward to the right with slight upward & rear tilt
        geo: shardBGeo,
        explodeDir: new THREE.Vector3(0.22, 0.04, -0.09),
        explodeRot: new THREE.Euler(0.18, 0.28, -0.13),
        floatAmp: new THREE.Vector3(0.018, 0.016, 0.018),
        floatSpeed: 1.55,
        floatPhase: 2.1,
        spinAmp: new THREE.Vector3(0.048, 0.045, 0.04),
        delay: 0.0,
      },
      {
        // Sharp corner wedge — lighter mass so higher impulse velocity, flies further out
        geo: shardCGeo,
        explodeDir: new THREE.Vector3(0.39, 0.24, 0.2),
        explodeRot: new THREE.Euler(0.52, -0.46, -0.42),
        floatAmp: new THREE.Vector3(0.024, 0.026, 0.022),
        floatSpeed: 1.9,
        floatPhase: 3.7,
        spinAmp: new THREE.Vector3(0.1, 0.12, 0.08),
        delay: 0.01,
      },
    ],
  };
}

/**
 * Brittle fracture impulse curve:
 * Fast initial snap out of the lattice followed by smooth aerodynamic / zero-g damping
 * with a subtle micro-overshoot.
 */
function fractureImpulseEase(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  if (c === 0 || c === 1) return c;
  // Critically under-damped burst: rapid rise in first 35%, gentle settle to 1.0
  const decay = Math.exp(-5.4 * c);
  return 1 - decay * (Math.cos(4.2 * c) + 0.32 * Math.sin(4.2 * c));
}

export function HomeCrystalR({ active, pointerRef }: HomeCrystalRProps) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const activeRef = useRef(active);
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    activeRef.current = active;
    if (wakeRef.current) wakeRef.current();
  }, [active]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    renderer.domElement.className = 'home-hero__r-canvas';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const { envMap, source: envSource, pmrem } = createCrystalEnvTexture(renderer);
    scene.environment = envMap;

    // Crisp multi-directional crystal studio lighting
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.8);
    keyLight.position.set(-2.2, 3.2, 3.6);
    const rimLight = new THREE.DirectionalLight(0x7afff5, 2.4);
    rimLight.position.set(3.0, 2.2, -1.8);
    const fractureGlow = new THREE.PointLight(0x64fff0, 1.9, 5.0);
    fractureGlow.position.set(0.32, 0.34, 0.55);
    const fillLight = new THREE.HemisphereLight(0xc8fffd, 0x0b2a42, 0.95);
    scene.add(keyLight, rimLight, fractureGlow, fillLight);

    // Aquamarine / cyan-teal crystalline material echoing --hp-accent (#00beb4)
    const crystalMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#19d3cc'),
      emissive: new THREE.Color('#043f48'),
      emissiveIntensity: 0.16,
      roughness: 0.08,
      metalness: 0.14,
      transmission: 0.54,
      ior: 1.66,
      thickness: 0.72,
      attenuationColor: new THREE.Color('#03435e'),
      attenuationDistance: 0.42,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      iridescence: 0.78,
      iridescenceIOR: 1.48,
      iridescenceThicknessRange: [150, 440],
      envMapIntensity: 1.9,
      flatShading: true,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
    });

    // Brighter, sharper freshly-cleaved edge material for the broken arc pieces & splinters
    const shardMat = crystalMat.clone();
    shardMat.color = new THREE.Color('#47ece5');
    shardMat.emissive = new THREE.Color('#0b6b78');
    shardMat.emissiveIntensity = 0.26;
    shardMat.envMapIntensity = 2.15;

    const edgeMatBody = new THREE.LineBasicMaterial({
      color: 0xc9fffc,
      transparent: true,
      opacity: 0,
    });

    const edgeMatShard = new THREE.LineBasicMaterial({
      color: 0xe6ffff,
      transparent: true,
      opacity: 0,
    });

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const { bodyGeo, arcShards } = buildFracturedCrystalR();
    const disposables: Array<{ dispose: () => void }> = [bodyGeo];

    // Main R body mesh + crisp crystal ridge lines
    const bodyMesh = new THREE.Mesh(bodyGeo, crystalMat);
    const bodyEdgesGeo = new THREE.EdgesGeometry(bodyGeo, 18);
    disposables.push(bodyEdgesGeo);
    const bodyEdges = new THREE.LineSegments(bodyEdgesGeo, edgeMatBody);
    rootGroup.add(bodyMesh, bodyEdges);

    const shards: ShardBody[] = [];

    // Add the 3 interlocking cleaved upper-right arc chunks
    for (const def of arcShards) {
      disposables.push(def.geo);
      const group = new THREE.Group();
      const mesh = new THREE.Mesh(def.geo, shardMat);
      const eGeo = new THREE.EdgesGeometry(def.geo, 16);
      disposables.push(eGeo);
      const edges = new THREE.LineSegments(eGeo, edgeMatShard);
      group.add(mesh, edges);
      rootGroup.add(group);

      shards.push({
        mesh,
        edges,
        group,
        explodeDir: def.explodeDir,
        explodeRot: def.explodeRot,
        floatAmp: def.floatAmp,
        floatSpeed: def.floatSpeed,
        floatPhase: def.floatPhase,
        spinAmp: def.spinAmp,
        delay: def.delay,
        isSplinter: false,
        basePos: new THREE.Vector3(0, 0, 0),
        baseScale: 1,
      });
    }

    // Add 20 loose crystal splinters & fine shards ejected around the upper-right fracture zone
    // (power-law size distribution: a few medium chunks, many sharp micro-crystals)
    const rand = mulberry32(90210);
    const splinterSpecs = [
      // 6 medium faceted crystal fragments hovering close to the cleaved arc
      { r: 0.068, origin: [0.15, 0.42, 0.03], angle: 56, dist: 0.34, zOut: 0.18 },
      { r: 0.062, origin: [0.27, 0.34, -0.02], angle: 34, dist: 0.39, zOut: -0.15 },
      { r: 0.055, origin: [0.28, 0.16, 0.04], angle: 12, dist: 0.38, zOut: 0.21 },
      { r: 0.052, origin: [0.07, 0.44, -0.03], angle: 76, dist: 0.32, zOut: -0.12 },
      { r: 0.048, origin: [0.23, 0.05, 0.02], angle: -8, dist: 0.34, zOut: 0.16 },
      { r: 0.058, origin: [0.21, 0.28, 0.05], angle: 44, dist: 0.46, zOut: 0.26 },
      // 14 smaller sharp crystal splinters / dust shards floating further outward
      { r: 0.036, origin: [0.18, 0.43, 0.02], angle: 64, dist: 0.52, zOut: 0.28 },
      { r: 0.032, origin: [0.30, 0.36, -0.03], angle: 41, dist: 0.56, zOut: -0.22 },
      { r: 0.030, origin: [0.32, 0.22, 0.03], angle: 22, dist: 0.54, zOut: 0.24 },
      { r: 0.028, origin: [0.28, 0.08, -0.02], angle: 2, dist: 0.48, zOut: -0.18 },
      { r: 0.026, origin: [0.05, 0.45, 0.01], angle: 85, dist: 0.42, zOut: 0.15 },
      { r: 0.034, origin: [0.24, 0.32, 0.04], angle: 49, dist: 0.62, zOut: 0.31 },
      { r: 0.024, origin: [0.31, 0.29, -0.04], angle: 31, dist: 0.66, zOut: -0.26 },
      { r: 0.022, origin: [0.16, 0.39, 0.03], angle: 72, dist: 0.58, zOut: 0.22 },
      { r: 0.025, origin: [0.29, 0.14, 0.02], angle: 16, dist: 0.64, zOut: 0.18 },
      { r: 0.021, origin: [0.20, 0.06, -0.01], angle: -15, dist: 0.46, zOut: -0.14 },
      { r: 0.029, origin: [0.25, 0.38, 0.05], angle: 53, dist: 0.44, zOut: 0.34 },
      { r: 0.019, origin: [0.33, 0.25, 0.01], angle: 28, dist: 0.72, zOut: 0.20 },
      { r: 0.018, origin: [0.12, 0.44, -0.02], angle: 68, dist: 0.66, zOut: -0.20 },
      { r: 0.023, origin: [0.26, 0.19, 0.03], angle: 38, dist: 0.30, zOut: 0.28 },
    ];

    splinterSpecs.forEach((spec, idx) => {
      const sGeo = createCrystalSplinterGeometry(
        1000 + idx * 37,
        spec.r,
        0.75 + rand() * 0.9,
        0.65 + rand() * 1.05,
        0.55 + rand() * 0.75,
      );
      disposables.push(sGeo);

      const group = new THREE.Group();
      const mesh = new THREE.Mesh(sGeo, shardMat);
      const eGeo = new THREE.EdgesGeometry(sGeo, 14);
      disposables.push(eGeo);
      const edges = new THREE.LineSegments(eGeo, edgeMatShard);
      group.add(mesh, edges);

      // Random initial crystal orientation
      group.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      const basePos = new THREE.Vector3(spec.origin[0], spec.origin[1], spec.origin[2]);
      group.position.copy(basePos);
      group.scale.setScalar(0.001);
      rootGroup.add(group);

      const rad = (spec.angle * Math.PI) / 180;
      const explodeDir = new THREE.Vector3(
        Math.cos(rad) * spec.dist,
        Math.sin(rad) * spec.dist,
        spec.zOut,
      );

      shards.push({
        mesh,
        edges,
        group,
        explodeDir,
        explodeRot: new THREE.Euler(
          (rand() - 0.5) * 3.4,
          (rand() - 0.5) * 3.8,
          (rand() - 0.5) * 3.2,
        ),
        floatAmp: new THREE.Vector3(
          0.014 + rand() * 0.026,
          0.016 + rand() * 0.028,
          0.014 + rand() * 0.024,
        ),
        floatSpeed: 1.2 + rand() * 1.4,
        floatPhase: rand() * Math.PI * 2,
        spinAmp: new THREE.Vector3(
          0.12 + rand() * 0.26,
          0.14 + rand() * 0.28,
          0.1 + rand() * 0.22,
        ),
        delay: 0.02 + rand() * 0.08,
        isSplinter: true,
        basePos,
        baseScale: 1,
      });
    });

    // Camera setup: letter R has height 1.0 (y ∈ [-0.5, +0.5]).
    // The canvas container is 2.6x the letter height so floating shards in the upper-right
    // have generous room without ever clipping.
    const CANVAS_SCALE = 2.6;
    const fov = 26;
    const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 40);
    // Visible height at z=0 should be CANVAS_SCALE * 1.02 so the 1.0-unit crystal "R"
    // matches the exact cap-height of the surrounding Inter 900 letters.
    const visibleHeight = CANVAS_SCALE * 1.02;
    const camZ = visibleHeight / (2 * Math.tan((fov * Math.PI) / 360));
    camera.position.set(0, 0, camZ);
    camera.lookAt(0, 0, 0);

    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let running = false;
    let last = performance.now();
    // 0 = hidden/intact, 1 = fully visible & fractured
    let progress = activeRef.current ? 1 : 0;
    let elapsed = 0;

    const renderFrame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      const target = activeRef.current ? 1 : 0;
      const speed = target > progress ? 2.6 : 4.2;
      if (reduced) {
        progress = target;
      } else {
        progress += (target - progress) * Math.min(1, dt * speed);
        if (Math.abs(target - progress) < 0.0015) progress = target;
      }

      elapsed += dt;

      // Subtle 3D tilt following cursor so crystal facets catch dynamic highlights
      const px = pointerRef.current.x;
      const py = pointerRef.current.y;
      const tiltTargetY = px * 0.24 * progress;
      const tiltTargetX = -py * 0.16 * progress;
      rootGroup.rotation.y += (tiltTargetY - rootGroup.rotation.y) * Math.min(1, dt * 7);
      rootGroup.rotation.x += (tiltTargetX - rootGroup.rotation.x) * Math.min(1, dt * 7);

      // Subtle dynamic key light glint sweep
      keyLight.position.set(-2.2 + px * 1.6, 3.2 - py * 1.1, 3.6);
      fractureGlow.intensity = 1.9 * progress * (0.88 + 0.12 * Math.sin(elapsed * 3.2));

      // Fade opacity smoothly in/out
      const alpha = Math.min(1, progress * 1.65);
      crystalMat.opacity = alpha * 0.94;
      shardMat.opacity = alpha * 0.96;
      edgeMatBody.opacity = alpha * 0.48;
      edgeMatShard.opacity = alpha * 0.72;

      // Update each fractured arc chunk & floating splinter
      for (const s of shards) {
        const localT = Math.max(0, Math.min(1, (progress - s.delay) / (1 - s.delay)));
        const eased = fractureImpulseEase(localT);
        const hoverFloat = reduced ? 0 : eased;

        const fx = Math.sin(elapsed * s.floatSpeed + s.floatPhase) * s.floatAmp.x * hoverFloat;
        const fy =
          Math.cos(elapsed * s.floatSpeed * 0.85 + s.floatPhase * 1.3) * s.floatAmp.y * hoverFloat;
        const fz =
          Math.sin(elapsed * s.floatSpeed * 0.7 + s.floatPhase * 0.7) * s.floatAmp.z * hoverFloat;

        s.group.position.set(
          s.basePos.x + s.explodeDir.x * eased + fx,
          s.basePos.y + s.explodeDir.y * eased + fy,
          s.basePos.z + s.explodeDir.z * eased + fz,
        );

        s.group.rotation.set(
          s.explodeRot.x * eased +
            Math.sin(elapsed * s.floatSpeed * 0.7 + s.floatPhase) * s.spinAmp.x * hoverFloat,
          s.explodeRot.y * eased +
            Math.cos(elapsed * s.floatSpeed * 0.6 + s.floatPhase) * s.spinAmp.y * hoverFloat,
          s.explodeRot.z * eased +
            Math.sin(elapsed * s.floatSpeed * 0.8 + s.floatPhase * 1.4) * s.spinAmp.z * hoverFloat,
        );

        if (s.isSplinter) {
          const sc = s.baseScale * Math.min(1, localT * 2.2);
          s.group.scale.setScalar(Math.max(0.0001, sc));
          s.group.visible = localT > 0.02;
        }
      }

      renderer.render(scene, camera);

      // Pause RAF automatically when completely hidden & inactive to save GPU
      if (!activeRef.current && progress <= 0.001) {
        running = false;
        return;
      }
      frame = window.requestAnimationFrame(renderFrame);
    };

    const wake = () => {
      if (running) return;
      running = true;
      last = performance.now();
      frame = window.requestAnimationFrame(renderFrame);
    };
    wakeRef.current = wake;
    if (activeRef.current) wake();

    return () => {
      wakeRef.current = null;
      running = false;
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      disposables.forEach((d) => d.dispose());
      crystalMat.dispose();
      shardMat.dispose();
      edgeMatBody.dispose();
      edgeMatShard.dispose();
      envMap.dispose();
      envSource.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [pointerRef]);

  return (
    <span
      className={active ? 'home-hero__r home-hero__r--active' : 'home-hero__r'}
      ref={hostRef}
      aria-hidden="true"
    />
  );
}
