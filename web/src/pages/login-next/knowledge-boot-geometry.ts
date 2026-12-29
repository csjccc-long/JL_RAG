// High-precision vector geometry for the Knowledge RAG system logo.
// Uses pre-warp local-disk interpolation (PREWARP_IMG3_PETALS) BEFORE spin & Mobius tilt
// so morphology seamlessly dissolves inside continuous high-speed rotation and lands 100% identically
// on Reference Image 3 without any visible mid-stop morphing!

export type Point2D = readonly [number, number];

export interface MobiusWarpParams {
  /** Clockwise spin around the local petal center axis (degrees) */
  spinDeg: number;
  /** Real part of Mobius pole shift (+X tilts axis right, magnifying left/bottom petals) */
  tiltX: number;
  /** Imaginary part of Mobius pole shift (-Y tilts axis up, magnifying bottom/left petals) */
  tiltY: number;
  /** Radial power shaping (1.0 = flat blossom, ~1.10 = perspective depth, ~0.88 = tight sphere wrap) */
  gamma: number;
  /** Extra rotational swirl twist in radians during fold/bloom transitions */
  swirl: number;
  /** Overall normalized scale factor */
  scale: number;
  /** Pre-warp local-space shape blend (0 = State 1 canonical petals, 1 = pre-warped State 3 petals) */
  prewarpBlendToImg3: number;
  /** Optional 2D roll around screen center (degrees) when rolling/bouncing as a ball */
  ballRollDeg?: number;
}

/** Reference Mobius parameters matching State 2 (tilted near-big far-small perspective) */
export const STATE2_MOBIUS = {
  tiltX: 0.1668,
  tiltY: -0.2686,
  gamma: 1.0983,
  scale: 0.9868,
} as const;

/** Reference Mobius parameters matching State 3 (tightly wrapped visual sphere logo) */
export const STATE3_MOBIUS = {
  spinOffsetDeg: 24.5748,
  tiltX: 0.4323,
  tiltY: -0.1011,
  gamma: 0.8811,
  scale: 1.0063,
} as const;

/** Canonical single petal (Petal 0, top 12-o'clock) normalized to unit radius [-1, 1] */
export const CANONICAL_PETAL_POINTS: readonly Point2D[] = [
  [-0.0683, -0.9973],
  [-0.0182, -0.999],
  [0.0421, -0.9981],
  [0.0919, -0.9946],
  [0.1513, -0.987],
  [0.2101, -0.9756],
  [0.2582, -0.9619],
  [0.3118, -0.9359],
  [0.3572, -0.8974],
  [0.3882, -0.8585],
  [0.4187, -0.8067],
  [0.439, -0.7612],
  [0.458, -0.7042],
  [0.4717, -0.6459],
  [0.479, -0.5967],
  [0.4829, -0.537],
  [0.4818, -0.4769],
  [0.4773, -0.4272],
  [0.4686, -0.368],
  [0.4582, -0.3192],
  [0.4428, -0.2611],
  [0.4245, -0.2038],
  [0.4071, -0.1569],
  [0.383, -0.1021],
  [0.3482, -0.058],
  [0.3173, -0.0648],
  [0.3291, -0.1145],
  [0.3503, -0.1595],
  [0.3663, -0.217],
  [0.3729, -0.2764],
  [0.3733, -0.3265],
  [0.3684, -0.3862],
  [0.357, -0.4447],
  [0.3366, -0.4889],
  [0.2896, -0.5143],
  [0.2507, -0.4939],
  [0.2365, -0.4393],
  [0.251, -0.3819],
  [0.275, -0.3383],
  [0.3037, -0.2865],
  [0.3019, -0.2315],
  [0.2677, -0.2026],
  [0.2157, -0.2136],
  [0.193, -0.2538],
  [0.1946, -0.3124],
  [0.1976, -0.3718],
  [0.1872, -0.42],
  [0.1551, -0.4683],
  [0.1038, -0.4972],
  [0.0632, -0.5244],
  [0.0217, -0.5675],
  [-0.0136, -0.6032],
  [-0.0575, -0.6443],
  [-0.1031, -0.6833],
  [-0.1425, -0.7139],
  [-0.1912, -0.7489],
  [-0.2409, -0.7826],
  [-0.2804, -0.8127],
  [-0.3169, -0.8585],
  [-0.3235, -0.9048],
  [-0.2908, -0.9497],
  [-0.2358, -0.9718],
  [-0.187, -0.9827],
  [-0.1279, -0.9919],
];

/**
 * Exact 6 petals of Reference Image 3 mapped back into pre-warp unit-disk local space via inverse Mobius.
 * Blending between STATE1_PETALS and PREWARP_IMG3_PETALS BEFORE spinning & tilting guarantees
 * zero pulling/distortion at ANY rotation angle and exact identity on Reference Image 3 at rest!
 */
export const PREWARP_IMG3_PETALS: readonly (readonly Point2D[])[] = [
  // Petal 0 (pre-warp inverse Mobius of Image 3)
  [
    [-0.1169, -0.9149],
    [-0.0538, -0.919],
    [0.0105, -0.9183],
    [0.0765, -0.9155],
    [0.1296, -0.9088],
    [0.1826, -0.8976],
    [0.2347, -0.8809],
    [0.2845, -0.8567],
    [0.3311, -0.8246],
    [0.3743, -0.7862],
    [0.4036, -0.7524],
    [0.4411, -0.707],
    [0.4647, -0.6693],
    [0.4896, -0.616],
    [0.5131, -0.563],
    [0.5296, -0.5093],
    [0.5413, -0.4559],
    [0.5499, -0.3901],
    [0.5516, -0.3259],
    [0.5477, -0.264],
    [0.5377, -0.2046],
    [0.5173, -0.1375],
    [0.4905, -0.0753],
    [0.46, -0.0178],
    [0.4155, 0.0395],
    [0.3708, 0.0254],
    [0.4028, -0.0432],
    [0.4295, -0.11],
    [0.4451, -0.1719],
    [0.4536, -0.2376],
    [0.4521, -0.3063],
    [0.443, -0.3651],
    [0.4238, -0.4242],
    [0.3916, -0.4783],
    [0.343, -0.5072],
    [0.3045, -0.4899],
    [0.2905, -0.4323],
    [0.3068, -0.3661],
    [0.3346, -0.3056],
    [0.3701, -0.2386],
    [0.3766, -0.1691],
    [0.3276, -0.136],
    [0.2751, -0.1527],
    [0.2454, -0.2079],
    [0.2483, -0.2771],
    [0.2506, -0.3512],
    [0.2297, -0.4248],
    [0.1847, -0.4916],
    [0.1308, -0.5252],
    [0.0855, -0.5524],
    [0.0431, -0.5873],
    [-0.0006, -0.6216],
    [-0.0469, -0.6507],
    [-0.1045, -0.6806],
    [-0.1639, -0.7044],
    [-0.2241, -0.7226],
    [-0.2947, -0.7367],
    [-0.3946, -0.7464],
    [-0.4837, -0.7723],
    [-0.4306, -0.8272],
    [-0.3507, -0.8621],
    [-0.2726, -0.8856],
    [-0.2024, -0.9022],
    [-0.1293, -0.9135],
  ],
  // Petal 1 (pre-warp inverse Mobius of Image 3)
  [
    [0.7595, -0.5715],
    [0.8053, -0.5139],
    [0.8467, -0.4526],
    [0.8759, -0.4008],
    [0.9009, -0.3466],
    [0.9239, -0.2917],
    [0.9435, -0.2357],
    [0.9625, -0.1639],
    [0.9778, -0.092],
    [0.983, -0.0326],
    [0.9855, 0.0263],
    [0.986, 0.0987],
    [0.9784, 0.1816],
    [0.9475, 0.2657],
    [0.8916, 0.3316],
    [0.8197, 0.3802],
    [0.7453, 0.4106],
    [0.6731, 0.4292],
    [0.6023, 0.4357],
    [0.524, 0.434],
    [0.4476, 0.4223],
    [0.3865, 0.4081],
    [0.3312, 0.3908],
    [0.2731, 0.3687],
    [0.2204, 0.3433],
    [0.2065, 0.2986],
    [0.257, 0.3024],
    [0.3244, 0.3224],
    [0.3937, 0.3294],
    [0.456, 0.3267],
    [0.5179, 0.3134],
    [0.57, 0.2909],
    [0.6095, 0.2591],
    [0.632, 0.2158],
    [0.6182, 0.1674],
    [0.5718, 0.1446],
    [0.522, 0.1547],
    [0.491, 0.1776],
    [0.4673, 0.206],
    [0.4343, 0.2471],
    [0.3899, 0.2678],
    [0.331, 0.2402],
    [0.3141, 0.1812],
    [0.3345, 0.1414],
    [0.4049, 0.1252],
    [0.483, 0.1094],
    [0.5364, 0.0654],
    [0.5587, -0.0002],
    [0.5631, -0.0728],
    [0.5835, -0.1352],
    [0.6049, -0.2013],
    [0.6199, -0.2717],
    [0.6259, -0.3333],
    [0.6264, -0.3971],
    [0.6206, -0.4627],
    [0.6108, -0.5299],
    [0.6031, -0.5851],
    [0.6046, -0.6268],
    [0.6156, -0.6499],
    [0.6361, -0.6608],
    [0.6616, -0.6564],
    [0.6978, -0.6337],
    [0.7301, -0.6042],
    [0.7499, -0.5826],
  ],
  // Petal 2 (pre-warp inverse Mobius of Image 3)
  [
    [0.7967, 0.6459],
    [0.7896, 0.6581],
    [0.7817, 0.6695],
    [0.7734, 0.6803],
    [0.7562, 0.701],
    [0.7202, 0.7392],
    [0.6825, 0.7731],
    [0.6341, 0.8105],
    [0.5767, 0.8507],
    [0.5191, 0.885],
    [0.4516, 0.9176],
    [0.376, 0.9478],
    [0.2942, 0.9662],
    [0.2194, 0.9425],
    [0.1599, 0.8931],
    [0.108, 0.8299],
    [0.0676, 0.7691],
    [0.0329, 0.7041],
    [0.0035, 0.6402],
    [-0.0195, 0.5847],
    [-0.0401, 0.5297],
    [-0.0596, 0.4752],
    [-0.0774, 0.4204],
    [-0.0948, 0.3659],
    [-0.1083, 0.3102],
    [-0.0808, 0.2771],
    [-0.0538, 0.3328],
    [-0.0286, 0.395],
    [-0.001, 0.4488],
    [0.0311, 0.5028],
    [0.0694, 0.557],
    [0.1077, 0.6021],
    [0.1463, 0.6326],
    [0.1856, 0.6365],
    [0.2204, 0.6029],
    [0.2197, 0.5377],
    [0.1846, 0.4918],
    [0.1471, 0.4694],
    [0.116, 0.4578],
    [0.0795, 0.4417],
    [0.0465, 0.4087],
    [0.0389, 0.3519],
    [0.065, 0.3151],
    [0.1098, 0.3148],
    [0.1552, 0.359],
    [0.1993, 0.4333],
    [0.2562, 0.4845],
    [0.3034, 0.4905],
    [0.3401, 0.4793],
    [0.3698, 0.4747],
    [0.4372, 0.489],
    [0.512, 0.5054],
    [0.5765, 0.5136],
    [0.6296, 0.5157],
    [0.6704, 0.5144],
    [0.6984, 0.513],
    [0.7127, 0.5127],
    [0.7273, 0.5131],
    [0.757, 0.5171],
    [0.7965, 0.5374],
    [0.8116, 0.5614],
    [0.8144, 0.5754],
    [0.8143, 0.59],
    [0.808, 0.6191],
  ],
  // Petal 3 (pre-warp inverse Mobius of Image 3)
  [
    [-0.0164, 1.0018],
    [-0.0563, 0.9981],
    [-0.1038, 0.9916],
    [-0.1488, 0.983],
    [-0.2003, 0.9713],
    [-0.2573, 0.955],
    [-0.3115, 0.9368],
    [-0.3677, 0.9155],
    [-0.4181, 0.8932],
    [-0.4678, 0.8641],
    [-0.4953, 0.8285],
    [-0.5098, 0.7862],
    [-0.5153, 0.7324],
    [-0.5136, 0.6753],
    [-0.5085, 0.6182],
    [-0.5019, 0.5602],
    [-0.493, 0.5008],
    [-0.4836, 0.4472],
    [-0.4724, 0.3916],
    [-0.4588, 0.3334],
    [-0.4426, 0.272],
    [-0.4227, 0.2068],
    [-0.4025, 0.1498],
    [-0.3785, 0.0932],
    [-0.3418, 0.0311],
    [-0.2996, 0.0428],
    [-0.3198, 0.1011],
    [-0.3378, 0.1629],
    [-0.3478, 0.2218],
    [-0.3534, 0.2784],
    [-0.3565, 0.3336],
    [-0.358, 0.3878],
    [-0.3542, 0.4416],
    [-0.3377, 0.4801],
    [-0.3015, 0.4952],
    [-0.2549, 0.4673],
    [-0.2326, 0.4104],
    [-0.2345, 0.3482],
    [-0.2509, 0.3003],
    [-0.2762, 0.2475],
    [-0.275, 0.1898],
    [-0.2355, 0.1555],
    [-0.1857, 0.1607],
    [-0.1616, 0.215],
    [-0.1751, 0.2921],
    [-0.1839, 0.3573],
    [-0.177, 0.4219],
    [-0.1596, 0.4585],
    [-0.1381, 0.4803],
    [-0.1104, 0.512],
    [-0.0895, 0.5627],
    [-0.0699, 0.6273],
    [-0.0491, 0.6926],
    [-0.0288, 0.7477],
    [-0.0056, 0.804],
    [0.021, 0.8609],
    [0.0471, 0.9021],
    [0.0699, 0.9302],
    [0.0827, 0.9502],
    [0.0862, 0.9713],
    [0.0764, 0.9888],
    [0.0677, 0.9947],
    [0.0471, 1.0011],
    [0.0043, 1.0029],
  ],
  // Petal 4 (pre-warp inverse Mobius of Image 3)
  [
    [-0.8208, 0.5623],
    [-0.852, 0.5177],
    [-0.8778, 0.4764],
    [-0.9022, 0.4346],
    [-0.9242, 0.3911],
    [-0.9443, 0.345],
    [-0.9581, 0.2929],
    [-0.9565, 0.2434],
    [-0.9436, 0.1927],
    [-0.9222, 0.1395],
    [-0.8924, 0.0831],
    [-0.8598, 0.0334],
    [-0.8218, -0.0173],
    [-0.7854, -0.0589],
    [-0.7441, -0.0995],
    [-0.6973, -0.1386],
    [-0.6563, -0.1691],
    [-0.6112, -0.1981],
    [-0.5621, -0.2253],
    [-0.5084, -0.2498],
    [-0.4495, -0.2702],
    [-0.3861, -0.2868],
    [-0.3347, -0.2946],
    [-0.2808, -0.2977],
    [-0.2313, -0.2889],
    [-0.2182, -0.2622],
    [-0.2551, -0.2479],
    [-0.3223, -0.2407],
    [-0.3842, -0.2249],
    [-0.4399, -0.2017],
    [-0.4895, -0.1726],
    [-0.5445, -0.1312],
    [-0.5917, -0.085],
    [-0.6235, -0.034],
    [-0.6226, 0.0061],
    [-0.5869, 0.0252],
    [-0.529, 0.0112],
    [-0.4789, -0.0272],
    [-0.4465, -0.0804],
    [-0.4163, -0.1374],
    [-0.369, -0.1651],
    [-0.2994, -0.1454],
    [-0.2812, -0.109],
    [-0.3058, -0.0659],
    [-0.3677, -0.0344],
    [-0.4262, -0.0004],
    [-0.4618, 0.0353],
    [-0.4794, 0.0876],
    [-0.4679, 0.149],
    [-0.4802, 0.2114],
    [-0.5008, 0.2721],
    [-0.5191, 0.331],
    [-0.5334, 0.3862],
    [-0.5453, 0.4386],
    [-0.5545, 0.4968],
    [-0.5611, 0.5529],
    [-0.565, 0.6075],
    [-0.57, 0.661],
    [-0.5867, 0.7105],
    [-0.6206, 0.7352],
    [-0.6631, 0.7269],
    [-0.702, 0.6968],
    [-0.7356, 0.6641],
    [-0.7626, 0.6344],
  ],
  // Petal 5 (pre-warp inverse Mobius of Image 3)
  [
    [-0.8973, -0.3779],
    [-0.8683, -0.4329],
    [-0.8395, -0.479],
    [-0.8121, -0.5154],
    [-0.7785, -0.5493],
    [-0.7375, -0.5798],
    [-0.6901, -0.6071],
    [-0.6372, -0.6304],
    [-0.5803, -0.6491],
    [-0.5209, -0.6634],
    [-0.4591, -0.6716],
    [-0.4115, -0.6738],
    [-0.3632, -0.6724],
    [-0.3144, -0.6676],
    [-0.2653, -0.6592],
    [-0.2162, -0.6471],
    [-0.1513, -0.6262],
    [-0.1037, -0.6054],
    [-0.0576, -0.5799],
    [-0.0133, -0.5504],
    [0.0289, -0.5177],
    [0.0678, -0.4798],
    [0.1035, -0.4386],
    [0.136, -0.395],
    [0.1646, -0.3337],
    [0.1391, -0.3032],
    [0.0974, -0.342],
    [0.0563, -0.3964],
    [0.0083, -0.4432],
    [-0.0449, -0.4825],
    [-0.1028, -0.5117],
    [-0.163, -0.5335],
    [-0.2248, -0.5467],
    [-0.3031, -0.5473],
    [-0.3685, -0.5218],
    [-0.3691, -0.4772],
    [-0.3229, -0.4465],
    [-0.2526, -0.4344],
    [-0.1782, -0.4369],
    [-0.1039, -0.435],
    [-0.0425, -0.3923],
    [-0.0349, -0.3376],
    [-0.0619, -0.3118],
    [-0.1124, -0.3101],
    [-0.1738, -0.3404],
    [-0.2359, -0.3741],
    [-0.3019, -0.395],
    [-0.3683, -0.3921],
    [-0.4209, -0.3621],
    [-0.4752, -0.3192],
    [-0.5291, -0.2994],
    [-0.5906, -0.2746],
    [-0.6547, -0.2409],
    [-0.72, -0.1993],
    [-0.7836, -0.1494],
    [-0.8483, -0.0852],
    [-0.9088, -0.0069],
    [-0.9551, 0.0797],
    [-0.9862, 0.15],
    [-0.998, 0.0778],
    [-0.9962, -0.0094],
    [-0.9866, -0.0923],
    [-0.972, -0.169],
    [-0.9537, -0.2366],
  ],
];

/** Precomputed 6-fold symmetric petals for State 1 (clockwise from top: 0, 1, 2, 3, 4, 5) */
export const STATE1_PETALS: readonly (readonly Point2D[])[] = Array.from(
  { length: 6 },
  (_, k) => {
    const rad = (k * 60 * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return CANONICAL_PETAL_POINTS.map(
      ([x, y]) => [x * c - y * s, x * s + y * c] as const,
    );
  },
);

/** Centroid of each State 1 petal in normalized space (for overlap-free clockwise bloom entry) */
export const STATE1_PETAL_CENTROIDS: readonly Point2D[] = STATE1_PETALS.map(
  (pts) => {
    let sx = 0;
    let sy = 0;
    for (const [x, y] of pts) {
      sx += x;
      sy += y;
    }
    return [sx / pts.length, sy / pts.length] as const;
  },
);

/**
 * Evaluate the transformed normalized 2D coordinates of petal petalIndex (0..5).
 */
export function evaluatePetalPoints(
  petalIndex: number,
  params: MobiusWarpParams,
): [number, number][] {
  const basePts = STATE1_PETALS[petalIndex];
  const pre3Pts = PREWARP_IMG3_PETALS[petalIndex];
  const {
    spinDeg,
    tiltX,
    tiltY,
    gamma,
    swirl,
    scale,
    prewarpBlendToImg3,
    ballRollDeg = 0,
  } = params;

  const spinRad = (spinDeg * Math.PI) / 180;
  const cosS = Math.cos(spinRad);
  const sinS = Math.sin(spinRad);

  const rollRad = (ballRollDeg * Math.PI) / 180;
  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);
  const hasRoll = Math.abs(ballRollDeg) > 1e-4;
  const hasSwirl = Math.abs(swirl) > 1e-4;
  const hasGamma = Math.abs(gamma - 1.0) > 1e-4;
  const hasTilt = tiltX * tiltX + tiltY * tiltY > 1e-8;
  const b = Math.max(0, Math.min(1, prewarpBlendToImg3));

  const out: [number, number][] = new Array(basePts.length);

  for (let i = 0; i < basePts.length; i++) {
    // 0. Pre-warp local-space blend BEFORE rotation so morphology is seamlessly masked by spinning!
    let x =
      b > 1e-4
        ? basePts[i][0] + (pre3Pts[i][0] - basePts[i][0]) * b
        : basePts[i][0];
    let y =
      b > 1e-4
        ? basePts[i][1] + (pre3Pts[i][1] - basePts[i][1]) * b
        : basePts[i][1];

    if (hasSwirl) {
      const r = Math.hypot(x, y);
      const sw = swirl * Math.pow(r, 1.15);
      const csw = Math.cos(sw);
      const ssw = Math.sin(sw);
      const nx = x * csw - y * ssw;
      const ny = x * ssw + y * csw;
      x = nx;
      y = ny;
    }

    // 1. Rotate in local petal plane around center axis
    let rx = x * cosS - y * sinS;
    let ry = x * sinS + y * cosS;

    // 2. Radial power shaping
    if (hasGamma) {
      const rr = Math.hypot(rx, ry);
      if (rr > 1e-6) {
        const factor = Math.pow(Math.min(1.8, rr), gamma - 1.0);
        rx *= factor;
        ry *= factor;
      }
    }

    // 3. Conformal Mobius disk automorphism w = (z + a) / (1 + conj(a) * z)
    let wx = rx;
    let wy = ry;
    if (hasTilt) {
      const numR = rx + tiltX;
      const numI = ry + tiltY;
      const denR = 1.0 + (tiltX * rx + tiltY * ry);
      const denI = tiltX * ry - tiltY * rx;
      const denMag2 = Math.max(1e-6, denR * denR + denI * denI);
      wx = (numR * denR + numI * denI) / denMag2;
      wy = (numI * denR - numR * denI) / denMag2;
    }

    wx *= scale;
    wy *= scale;

    // 4. Optional screen-plane ball roll during parabolic bounce
    if (hasRoll) {
      const nx = wx * cosR - wy * sinR;
      const ny = wx * sinR + wy * cosR;
      wx = nx;
      wy = ny;
    }

    out[i] = [wx, wy];
  }

  return out;
}

/**
 * Convert a closed loop of 2D normalized points into a silky-smooth cubic Bezier SVG path
 * using uniform closed Catmull-Rom spline conversion (tension = 1/6).
 */
export function pointsToSmoothSvgPath(
  pts: readonly (readonly [number, number])[],
  cx: number,
  cy: number,
  radius: number,
): string {
  const n = pts.length;
  if (n < 3) return '';

  const sx = (i: number) => cx + pts[(i + n) % n][0] * radius;
  const sy = (i: number) => cy + pts[(i + n) % n][1] * radius;

  const parts: string[] = [`M ${sx(0).toFixed(2)} ${sy(0).toFixed(2)}`];

  for (let i = 0; i < n; i++) {
    const x0 = sx(i - 1);
    const y0 = sy(i - 1);
    const x1 = sx(i);
    const y1 = sy(i);
    const x2 = sx(i + 1);
    const y2 = sy(i + 1);
    const x3 = sx(i + 2);
    const y3 = sy(i + 2);

    const cp1x = x1 + (x2 - x0) / 6;
    const cp1y = y1 + (y2 - y0) / 6;
    const cp2x = x2 - (x3 - x1) / 6;
    const cp2y = y2 - (y3 - y1) / 6;

    parts.push(
      `C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)} ${cp2x.toFixed(2)} ${cp2y.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    );
  }

  parts.push('Z');
  return parts.join(' ');
}
