import * as THREE from 'three';

export type GhostKeycapVariant = 'ghost' | 'shadow';

/**
 * 严格遵循真实 3D 物理结构构建的幽灵键帽参数化曲面（零假透视凹陷、C1 平滑圆角）：
 * 1. 上半部（t >= 0.48）：标准圆角正方体/微收机械键帽方块 —— 顶面完全水平平整，
 *    四边规整饱满，顶肩采用标准 1/4 圆弧倒角（fillet），前立面饱满挺括绝无任何凹坑；
 * 2. 下半部（t < 0.48）：从圆角方体中下部自然垂落过渡为柔软幽灵裙摆，
 *    左右两侧带圆润垂褶微鼓，底缘呈饱满厚实的三瓣云朵波浪并圆滑封底；
 * 3. 通过正常的俯视倾角（rotation.x ≈ 0.50）自然展现平整键帽顶面与参考图一致的视觉比例。
 */
export function evaluateGhostKeycapPoint(
  u: number,
  v: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const theta = u * Math.PI * 2;
  const cx = Math.cos(theta);
  const sz = Math.sin(theta);

  // 圆角正方形超椭圆轮廓（上部更规整接近标准圆角正方体，下部柔和圆润）
  const vClamped = Math.min(1, Math.max(0, v));
  const superN =
    vClamped < 0.08
      ? 3.2
      : vClamped <= 0.78
        ? 3.2 + 2.4 * Math.pow((vClamped - 0.08) / 0.7, 0.85)
        : 5.6;
  const exp = 2.0 / superN;
  const rx = Math.sign(cx) * Math.pow(Math.abs(cx), exp);
  const rz = Math.sign(sz) * Math.pow(Math.abs(sz), exp);

  const filletR = 0.14;
  const topShoulderY = 0.48;
  const topFlatY = topShoulderY + filletR; // 0.62 绝对水平平顶

  // 顶部四个棱角方向权重（±45°/±135° 为 1，四边中点为 0），用于让上面棱角自然微微向外、向上翘起
  const cornerFactor = Math.pow(Math.min(1, Math.abs(cx * sz) * 2.0), 1.35);

  // 计算底部三瓣波浪裙摆高度（仅影响下半部，上部完全水平不受影响）
  const frontWeight = 0.5 + 0.5 * sz;
  const approxX = rx * 0.86;
  const ax = Math.min(0.95, Math.abs(approxX));
  const centerDrop = -0.175 * Math.exp(-Math.pow(ax / 0.25, 2.0));
  const valleyLift = 0.068 * Math.exp(-Math.pow((ax - 0.43) / 0.14, 2.0));
  const sideDrop = -0.095 * Math.exp(-Math.pow((ax - 0.72) / 0.16, 2.0));
  const botWaveY =
    -0.58 + (centerDrop + valleyLift + sideDrop) * (0.42 + 0.58 * frontWeight);

  // 1. 底部圆滑封口（v ∈ [0, 0.08]）：防止底面空心，形成厚实果冻裙边
  if (vClamped < 0.08) {
    const b = vClamped / 0.08; // 0 = 底中心, 1 = 裙摆底缘
    const skirtProfile = 0.84;
    const hemFlare = 0.085;
    const sideDir = Math.pow(Math.abs(cx), 3.0);
    const ruffle = 0.038 * Math.cos(theta * 4.0);
    const edgeW = skirtProfile + sideDir * hemFlare + ruffle;
    const edgeD = 0.78 + ruffle * 0.8 + hemFlare * 0.3;

    const rScale = Math.sin(b * Math.PI * 0.5);
    const x = rx * edgeW * rScale;
    const z = rz * edgeD * rScale;
    const y = botWaveY + 0.055 * (1 - b * b);
    return out.set(x, y, z);
  }

  // 2. 侧壁 + 幽灵裙摆 + 顶肩标准 1/4 圆弧倒角（v ∈ [0.08, 0.78]）
  if (vClamped <= 0.78) {
    const t = (vClamped - 0.08) / 0.7; // 0 = 裙摆底缘, 1 = 平顶外缘

    if (t <= 0.82) {
      const s = t / 0.82; // 0..1 主体高度
      // 上半部为标准微微上收的圆角正方体键帽侧壁
      const baseW = 0.84 - 0.18 * Math.pow(s, 1.05); // 底部 0.84 -> 顶肩 0.66
      const baseD = 0.78 - 0.14 * Math.pow(s, 1.05); // 底部 0.78 -> 顶肩 0.64

      // 幽灵垂褶与裙摆外扩仅分布在下半部（s < 0.58），上半部彻底干净规整
      const skirtMask = Math.pow(Math.max(0, 1 - s / 0.62), 1.65);
      const sideDir = Math.pow(Math.abs(cx), 3.0);
      const earBump = Math.exp(-Math.pow((s - 0.34) / 0.16, 2)) * 0.105;
      const hemFlare = Math.exp(-Math.pow((s - 0.04) / 0.13, 2)) * 0.085;
      const ruffle = skirtMask * 0.038 * Math.cos(theta * 4.0);

      // 上半部靠近顶肩处四个棱角微微向外舒展翘起
      const upperCornerT = Math.max(0, (s - 0.56) / 0.44);
      const upperFlare = Math.pow(upperCornerT, 1.8) * 0.052 * cornerFactor;

      const x = rx * (baseW + upperFlare + sideDir * (earBump + hemFlare) + ruffle);
      const z = rz * (baseD + upperFlare * 0.92 + ruffle * 0.8 + hemFlare * 0.3);

      // 下半部跟随三瓣波浪，s -> 1 时平滑过渡到顶肩高度（四角微向上翘）
      const y = botWaveY + (topShoulderY + Math.pow(upperCornerT, 2.0) * 0.022 * cornerFactor - botWaveY) * s;
      return out.set(x, y, z);
    } else {
      // 标准 1/4 圆弧顶肩倒角（t ∈ [0.82, 1.0]），四个棱角微微向外、向上翘起并与平顶顺滑衔接
      const f = (t - 0.82) / 0.18; // 0..1
      const phi = f * Math.PI * 0.5;
      const inset = filletR * (1 - Math.cos(phi));
      const flareOut = (0.052 + 0.016 * Math.sin(phi)) * cornerFactor;
      const flareUp = (0.022 + 0.014 * Math.sin(phi)) * cornerFactor;
      const w = 0.66 - inset + flareOut;
      const d = 0.64 - inset + flareOut * 0.92;
      const x = rx * w;
      const z = rz * d;
      const y = topShoulderY + filletR * Math.sin(phi) + flareUp;
      return out.set(x, y, z);
    }
  }

  // 3. 平整的水平圆角正方形顶面（v ∈ [0.78, 1.0]，四角外缘自然衔接微翘，中心平整零凹陷）
  const capT = (vClamped - 0.78) / 0.22; // 0 = 平顶外缘, 1 = 顶面中心
  const shrink = 1 - capT;
  const edgeWeight = Math.pow(Math.max(0, 1 - capT * 1.45), 1.6);
  const flatW = 0.66 - filletR + 0.068 * cornerFactor * edgeWeight;
  const flatD = 0.64 - filletR + 0.062 * cornerFactor * edgeWeight;
  const x = rx * flatW * shrink;
  const z = rz * flatD * shrink;
  const y = topFlatY + 0.036 * cornerFactor * edgeWeight;
  return out.set(x, y, z);
}

export function createGhostKeycapBodyGeometry(
  radialSegments = 96,
  heightSegments = 68,
): THREE.BufferGeometry {
  const cols = radialSegments + 1;
  const rows = heightSegments + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];
  const p = new THREE.Vector3();

  for (let iy = 0; iy < rows; iy++) {
    const v = iy / heightSegments;
    for (let ix = 0; ix < cols; ix++) {
      const u = ix / radialSegments;
      const idx = iy * cols + ix;
      evaluateGhostKeycapPoint(u, v, p);
      positions[idx * 3] = p.x;
      positions[idx * 3 + 1] = p.y;
      positions[idx * 3 + 2] = p.z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let iy = 0; iy < heightSegments; iy++) {
    for (let ix = 0; ix < radialSegments; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function sampleFrontSurfaceZ(targetX: number, targetY: number): number {
  let bestZ = 0.68;
  let bestDist = Infinity;
  const p = new THREE.Vector3();
  for (let iv = 6; iv <= 52; iv++) {
    const v = iv / 68;
    for (let iu = 14; iu <= 34; iu++) {
      const u = iu / 96;
      evaluateGhostKeycapPoint(u, v, p);
      if (p.z < 0.25) continue;
      const d = Math.hypot(p.x - targetX, p.y - targetY);
      if (d < bestDist) {
        bestDist = d;
        bestZ = p.z;
      }
    }
  }
  return bestZ;
}

/**
 * 构建贴合在饱满圆润前立面下半部的纯 3D 立体表情（完全参考 GLB 与原图比例与柔和内嵌质感）：
 * - ghost：较大饱满的灰蓝竖椭圆双眼（微扁贴合内嵌感 + 淡灰蓝柔边）+ 温柔圆润 U 形微笑弧线
 * - shadow：冰白发光斜眼（带柔和淡冰蓝光晕层）+ 优雅坏笑弧线与对称双小獠牙
 */
export function buildPure3DFace(variant: GhostKeycapVariant): THREE.Group {
  const face = new THREE.Group();
  face.name = `ghost-3d-face-${variant}`;

  if (variant === 'ghost') {
    const eyeMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#5a677a'),
      roughness: 0.36,
      metalness: 0.02,
      clearcoat: 0.35,
      clearcoatRoughness: 0.28,
    });
    const rimMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#9aa8bc'),
      roughness: 0.42,
      metalness: 0.0,
      transparent: true,
      opacity: 0.48,
    });

    const eyeGeo = new THREE.SphereGeometry(1, 28, 20);
    [-0.255, 0.255].forEach((ex, i) => {
      const ey = -0.075;
      const ez = sampleFrontSurfaceZ(ex, ey);
      // 外圈柔和淡灰蓝内嵌过渡边
      const rim = new THREE.Mesh(eyeGeo, rimMat);
      rim.scale.set(0.102, 0.144, 0.01);
      rim.position.set(ex, ey, ez + 0.002);
      rim.rotation.y = i === 0 ? -0.05 : 0.05;
      face.add(rim);

      // 主体光滑竖椭圆眼（紧贴前脸、绝不过度外凸）
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.scale.set(0.088, 0.128, 0.012);
      eye.position.set(ex, ey, ez + 0.006);
      eye.rotation.y = i === 0 ? -0.05 : 0.05;
      face.add(eye);
    });

    // 温柔扁圆 U 形小微笑（两端圆润微翘，不呈尖 V）
    const smilePts: THREE.Vector3[] = [];
    for (let i = 0; i <= 22; i++) {
      const t = i / 22;
      const u = (t - 0.5) * 2; // -1 .. 1
      const x = u * 0.102;
      const y = -0.195 - (1 - u * u) * 0.044;
      const z = sampleFrontSurfaceZ(x, y) + 0.007;
      smilePts.push(new THREE.Vector3(x, y, z));
    }
    const smileGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(smilePts),
      26,
      0.0175,
      12,
      false,
    );
    face.add(new THREE.Mesh(smileGeo, eyeMat));

    const capGeo = new THREE.SphereGeometry(0.0175, 12, 10);
    [smilePts[0], smilePts[smilePts.length - 1]].forEach((pt) => {
      const cap = new THREE.Mesh(capGeo, eyeMat);
      cap.position.copy(pt);
      face.add(cap);
    });
  } else {
    const glowMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f4f9ff'),
      emissive: new THREE.Color('#cce6ff'),
      emissiveIntensity: 2.3,
      roughness: 0.18,
      metalness: 0.0,
    });
    const haloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#9ecaff'),
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const eyeShape = new THREE.Shape();
    eyeShape.moveTo(-0.106, 0.056);
    eyeShape.lineTo(0.108, -0.014);
    eyeShape.quadraticCurveTo(0.094, -0.082, -0.008, -0.075);
    eyeShape.quadraticCurveTo(-0.108, -0.058, -0.106, 0.056);

    const eyeGeo = new THREE.ExtrudeGeometry(eyeShape, {
      depth: 0.012,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: 4,
    });
    eyeGeo.center();

    [-1, 1].forEach((side) => {
      const ex = side * 0.265;
      const ey = -0.055;
      const ez = sampleFrontSurfaceZ(ex, ey);
      const eye = new THREE.Mesh(eyeGeo, glowMat);
      if (side > 0) eye.scale.x = -1;
      eye.position.set(ex, ey, ez + 0.007);
      eye.rotation.set(0, side * 0.07, side * 0.05);
      face.add(eye);

      const halo = new THREE.Mesh(eyeGeo, haloMat);
      halo.scale.set(side > 0 ? -1.24 : 1.24, 1.28, 0.5);
      halo.position.set(ex, ey, ez + 0.003);
      halo.rotation.set(0, side * 0.07, side * 0.05);
      face.add(halo);
    });

    const mouthPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 22; i++) {
      const t = i / 22;
      const u = (t - 0.5) * 2;
      const x = u * 0.112;
      const y = -0.215 - (1 - u * u) * 0.04;
      const z = sampleFrontSurfaceZ(x, y) + 0.008;
      mouthPts.push(new THREE.Vector3(x, y, z));
    }
    const mouthGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(mouthPts),
      26,
      0.0155,
      10,
      false,
    );
    face.add(new THREE.Mesh(mouthGeo, glowMat));

    const capGeo = new THREE.SphereGeometry(0.0155, 10, 8);
    [mouthPts[0], mouthPts[mouthPts.length - 1]].forEach((pt) => {
      const cap = new THREE.Mesh(capGeo, glowMat);
      cap.position.copy(pt);
      face.add(cap);
    });

    const fangGeo = new THREE.ConeGeometry(0.019, 0.052, 10);
    fangGeo.rotateX(Math.PI);
    [-0.074, 0.074].forEach((fx) => {
      const fy = -0.264;
      const fang = new THREE.Mesh(fangGeo, glowMat);
      fang.position.set(fx, fy, sampleFrontSurfaceZ(fx, fy) + 0.009);
      face.add(fang);
    });
  }

  return face;
}

export function createGhostKeycapMaterial(
  variant: GhostKeycapVariant,
): THREE.MeshPhysicalMaterial {
  if (variant === 'ghost') {
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#eef3fa'),
      roughness: 0.24,
      metalness: 0.0,
      clearcoat: 0.72,
      clearcoatRoughness: 0.18,
      iridescence: 0.44,
      iridescenceIOR: 1.33,
      iridescenceThicknessRange: [180, 420],
      sheen: 0.55,
      sheenRoughness: 0.36,
      sheenColor: new THREE.Color('#dcebff'),
      envMapIntensity: 0.78,
      transparent: true,
      opacity: 1,
    });
  }

  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#16191f'),
    roughness: 0.16,
    metalness: 0.16,
    clearcoat: 0.95,
    clearcoatRoughness: 0.1,
    reflectivity: 0.92,
    sheen: 0.28,
    sheenRoughness: 0.38,
    sheenColor: new THREE.Color('#7c8da8'),
    envMapIntensity: 1.12,
    transparent: true,
    opacity: 1,
  });
}

export function createGhostKeycapModel(
  variant: GhostKeycapVariant,
  sharedGeometry?: THREE.BufferGeometry,
  sharedMaterial?: THREE.MeshPhysicalMaterial,
): {
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  faceGroup: THREE.Group;
  dispose: () => void;
} {
  const group = new THREE.Group();
  group.name = `ghost-keycap-3d-${variant}`;

  const geometry = sharedGeometry ?? createGhostKeycapBodyGeometry(96, 68);
  const material = sharedMaterial ?? createGhostKeycapMaterial(variant);

  const bodyMesh = new THREE.Mesh(geometry, material);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  const faceGroup = buildPure3DFace(variant);
  group.add(faceGroup);

  // 自然俯视键帽前倾角（约 30°），通过真实 3D 透视优雅呈现水平平顶与饱满前脸
  group.rotation.x = 0.52;

  const dispose = () => {
    if (!sharedGeometry) geometry.dispose();
    if (!sharedMaterial) material.dispose();
    faceGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material.dispose();
        }
      }
    });
  };

  return { group, bodyMesh, faceGroup, dispose };
}

export function attachGhostStudioLights(
  scene: THREE.Scene,
  variant: GhostKeycapVariant,
): THREE.Group {
  const rig = new THREE.Group();
  rig.name = 'ghost-studio-lights';

  const hemi = new THREE.HemisphereLight(
    0xffffff,
    variant === 'ghost' ? 0x9cb1cf : 0x121824,
    variant === 'ghost' ? 1.15 : 0.72,
  );
  rig.add(hemi);

  const keyLight = new THREE.DirectionalLight(
    0xffffff,
    variant === 'ghost' ? 1.25 : 2.1,
  );
  keyLight.position.set(1.6, 5.2, 4.4);
  rig.add(keyLight);

  const rimL = new THREE.DirectionalLight(
    0xcce2ff,
    variant === 'ghost' ? 0.78 : 1.75,
  );
  rimL.position.set(-4.8, 1.8, -1.6);
  rig.add(rimL);

  const rimR = new THREE.DirectionalLight(
    variant === 'ghost' ? 0xffe4ee : 0xaac4ec,
    variant === 'ghost' ? 0.55 : 1.45,
  );
  rimR.position.set(4.6, 1.2, -1.4);
  rig.add(rimR);

  scene.add(rig);
  return rig;
}
