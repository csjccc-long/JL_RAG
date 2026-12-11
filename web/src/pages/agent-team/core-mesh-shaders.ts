/**
 * 中心线框类球体与入场网状翻涌动效共用的着色器片段、几何常量与主题探测。
 *
 * 两处渲染使用完全一致的二十面体半径、细分度、Simplex 噪声位移以及金橙色脉冲场，
 * 确保入场动画收敛到落点时与 VoteCoreVisual 类球体在形态、尺寸和光效上无缝重合。
 */

export const CORE_RADIUS = 1.05;
export const CORE_DETAIL = 12;
export const CORE_CAMERA_FOV = 75;
export const CORE_CAMERA_Z = 3;
export const CORE_NOISE_SCALE = 2.0;
export const CORE_NOISE_SPEED = 0.5;
export const CORE_NOISE_AMP = 0.22;

export const SNOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`;

/**
 * 能量脉冲场：模拟参考背景中沿网格棱线游走的炽热金橙色电弧脉冲与局部闪烁簇。
 */
export const PULSE_FIELD_GLSL = /* glsl */ `
float computePulse(vec3 p, float t, float boost) {
  vec3 dir = normalize(p + vec3(0.0001));

  // 脉冲团 1：沿倾斜轨道游走的金橙电弧热点
  vec3 d1 = normalize(vec3(cos(t * 0.78), sin(t * 0.56) * 0.85, sin(t * 0.78)));
  float n1 = snoise(p * 2.35 - vec3(t * 0.68, -t * 0.42, t * 0.36));
  float arc1 = smoothstep(0.52, 0.96, dot(dir, d1) * 0.5 + 0.5 + n1 * 0.30);
  arc1 = pow(arc1, 2.35);

  // 脉冲团 2：反向游走的第二束高频电弧簇
  vec3 d2 = normalize(vec3(-sin(t * 0.64), cos(t * 0.86) * 0.9, cos(t * 0.64) * 0.75));
  float n2 = snoise(p * 2.85 + vec3(t * 0.52, t * 0.74, -t * 0.44));
  float arc2 = smoothstep(0.56, 0.97, dot(dir, d2) * 0.5 + 0.5 + n2 * 0.32);
  arc2 = pow(arc2, 2.6);

  // 环绕波前：周期性掠过球面网格的脉冲波纹
  float wave = 0.5 + 0.5 * sin(p.y * 3.4 - t * 2.7 + snoise(p * 1.9 + t * 0.42) * 1.75);
  float crest = pow(wave, 5.2) * 0.72;

  float breath = 0.84 + 0.16 * sin(t * 2.3);
  return clamp((arc1 * 0.96 + arc2 * 0.88 + crest) * breath * boost, 0.0, 1.0);
}
`;

export const PULSE_RAMP_GLSL = /* glsl */ `
vec3 pulseRamp(float p) {
  vec3 inkSoft = vec3(0.08, 0.08, 0.09);
  vec3 inkBlack = vec3(0.0, 0.0, 0.0);
  return mix(inkSoft, inkBlack, smoothstep(0.12, 0.78, p));
}
`;

export interface CoreThemePalette {
  isDark: boolean;
  wireRgb: [number, number, number];
  wireAlpha: number;
}

/**
 * 读取当前页面主题（沿用 VoteCoreVisual 原有的 --text-primary 探测逻辑）。
 */
export const readCoreTheme = (): CoreThemePalette => {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') {
    return { isDark: true, wireRgb: [1, 1, 1], wireAlpha: 0.95 };
  }
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue('--text-primary')
    .trim();
  const channels = raw
    .replace(/,/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(Number);
  const valid =
    channels.length === 3 && channels.every((value) => Number.isFinite(value));
  const isDark = valid ? channels[0] > 128 : true;

  return {
    isDark,
    wireRgb: isDark ? [1, 1, 1] : [0.12, 0.12, 0.14],
    wireAlpha: isDark ? 0.92 : 0.42,
  };
};
