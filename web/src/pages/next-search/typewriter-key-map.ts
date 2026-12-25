/**
 * 复古 3D 打字机模型 (/typewriter-lite.glb) 26 颗圆形键帽 + 1 条长空格键的精确 3D 坐标与
 * 原版 7 色系大理石流彩晕染配置（坐标直接由原 GLB 顶点高度图毫米级自动提取）。
 */

export type KeyPalette =
  | 'ivory'
  | 'lavender'
  | 'cyan'
  | 'indigo'
  | 'obsidian'
  | 'violet'
  | 'magenta'
  | 'ink';

export interface TypewriterKeySpec {
  id: string;
  label: string;
  /** 响应的规范化按键码列表 */
  codes: readonly string[];
  /** 是否为前排长空格条 */
  isSpace?: boolean;
  /** 是否为回车提交键 */
  isEnter?: boolean;
  /** 键帽在 GLB 局部坐标系中的顶面中心 */
  pos: readonly [number, number, number];
  /** 圆形键帽半径（空格条为 [半宽, 半深]） */
  radius: number;
  spaceHalfSize?: readonly [number, number];
  /** 浅色果冻(ghost) 或 黑曜石(shadow)，与原键盘一致 */
  variant: 'ghost' | 'shadow';
  /** 与原键盘一致的 7 大色系分布 */
  palette: KeyPalette;
  /** 错落流动相位 */
  phase: number;
}

/** 每种色系的 RGB 主晕染色、高光发光色与饱和度配置（严格对应原 fluid-ghost-keyboard.css） */
export const PALETTE_SHADER_PARAMS: Record<
  KeyPalette,
  {
    tint: readonly [number, number, number];
    glow: readonly [number, number, number];
    base: readonly [number, number, number];
    saturation: number;
  }
> = {
  ivory: {
    tint: [0.88, 0.9, 0.99],
    glow: [0.68, 0.78, 1.0],
    base: [0.95, 0.96, 0.99],
    saturation: 0.45,
  },
  lavender: {
    tint: [0.76, 0.62, 1.0],
    glow: [0.66, 0.52, 1.0],
    base: [0.92, 0.91, 0.99],
    saturation: 1.15,
  },
  cyan: {
    tint: [0.36, 0.86, 1.0],
    glow: [0.24, 0.82, 1.0],
    base: [0.88, 0.96, 1.0],
    saturation: 1.48,
  },
  indigo: {
    tint: [0.36, 0.48, 1.0],
    glow: [0.38, 0.54, 1.0],
    base: [0.1, 0.12, 0.2],
    saturation: 1.32,
  },
  obsidian: {
    tint: [0.46, 0.5, 0.66],
    glow: [0.66, 0.54, 1.0],
    base: [0.08, 0.09, 0.13],
    saturation: 0.42,
  },
  violet: {
    tint: [0.74, 0.36, 1.0],
    glow: [0.82, 0.32, 1.0],
    base: [0.11, 0.09, 0.18],
    saturation: 1.3,
  },
  magenta: {
    tint: [0.98, 0.36, 0.88],
    glow: [1.0, 0.34, 0.86],
    base: [0.15, 0.08, 0.16],
    saturation: 1.44,
  },
  ink: {
    tint: [0.74, 0.78, 0.88],
    glow: [0.6, 0.72, 1.0],
    base: [0.14, 0.15, 0.19],
    saturation: 0.35,
  },
};

/**
 * 26 颗圆形键帽（上排 9 + 中排 9 + 下排 8）+ 1 条长空格键
 * 严格沿用原键盘从左到右：ivory → lavender → cyan → indigo → obsidian → violet → magenta 的流彩分布
 */
export const TYPEWRITER_KEYS: readonly TypewriterKeySpec[] = [
  // Row 0（上排 9 颗圆键，Y ≈ 0.2038, Z ≈ 0.2485）
  { id: 'Q', label: 'Q', codes: ['Q', '1', 'ESCAPE', 'TAB'], pos: [-0.2895, 0.2038, 0.2489], radius: 0.0252, variant: 'ghost', palette: 'ivory', phase: 0.0 },
  { id: 'W', label: 'W', codes: ['W', '2'], pos: [-0.2087, 0.2037, 0.249], radius: 0.0252, variant: 'ghost', palette: 'lavender', phase: 0.42 },
  { id: 'E', label: 'E', codes: ['E', '3'], pos: [-0.1363, 0.2037, 0.2485], radius: 0.0252, variant: 'ghost', palette: 'lavender', phase: 0.84 },
  { id: 'R', label: 'R', codes: ['R', '4'], pos: [-0.0727, 0.2037, 0.2487], radius: 0.0252, variant: 'ghost', palette: 'cyan', phase: 1.26 },
  { id: 'T', label: 'T', codes: ['T', '5'], pos: [-0.0072, 0.2038, 0.2484], radius: 0.0252, variant: 'shadow', palette: 'indigo', phase: 1.68 },
  { id: 'Y', label: 'Y', codes: ['Y', '6'], pos: [0.0722, 0.2038, 0.2479], radius: 0.0252, variant: 'shadow', palette: 'obsidian', phase: 2.1 },
  { id: 'U', label: 'U', codes: ['U', '7'], pos: [0.1551, 0.2037, 0.2483], radius: 0.0252, variant: 'shadow', palette: 'violet', phase: 2.52 },
  { id: 'I', label: 'I', codes: ['I', '8', '9'], pos: [0.232, 0.2038, 0.2484], radius: 0.0252, variant: 'shadow', palette: 'obsidian', phase: 2.94 },
  { id: 'O', label: 'O', codes: ['O', 'P', '0', '-', '=', 'BACKSPACE'], pos: [0.307, 0.2038, 0.2483], radius: 0.0252, variant: 'shadow', palette: 'magenta', phase: 3.36 },

  // Row 1（中排 9 颗圆键，Y ≈ 0.1540, Z ≈ 0.3250）
  { id: 'A', label: 'A', codes: ['A', 'CAPSLOCK'], pos: [-0.2999, 0.1487, 0.316], radius: 0.026, variant: 'ghost', palette: 'ivory', phase: 0.55 },
  { id: 'S', label: 'S', codes: ['S'], pos: [-0.2106, 0.1539, 0.3257], radius: 0.0262, variant: 'ghost', palette: 'lavender', phase: 0.97 },
  { id: 'D', label: 'D', codes: ['D'], pos: [-0.1264, 0.1539, 0.3266], radius: 0.0262, variant: 'ghost', palette: 'cyan', phase: 1.39 },
  { id: 'F', label: 'F', codes: ['F'], pos: [-0.0497, 0.154, 0.3259], radius: 0.0262, variant: 'shadow', palette: 'indigo', phase: 1.81 },
  { id: 'G', label: 'G', codes: ['G'], pos: [0.026, 0.1578, 0.3139], radius: 0.0258, variant: 'shadow', palette: 'obsidian', phase: 2.23 },
  { id: 'H', label: 'H', codes: ['H'], pos: [0.0903, 0.1547, 0.3236], radius: 0.026, variant: 'shadow', palette: 'obsidian', phase: 2.65 },
  { id: 'J', label: 'J', codes: ['J'], pos: [0.1588, 0.1537, 0.3261], radius: 0.0262, variant: 'shadow', palette: 'violet', phase: 3.07 },
  { id: 'K', label: 'K', codes: ['K', '['], pos: [0.2313, 0.1537, 0.3264], radius: 0.0262, variant: 'shadow', palette: 'indigo', phase: 3.49 },
  { id: 'L', label: 'L', codes: ['L', ';', "'", ']', '\\'], pos: [0.3006, 0.1541, 0.3252], radius: 0.0262, variant: 'shadow', palette: 'magenta', phase: 3.91 },

  // Row 2（下排 8 颗圆键，Y ≈ 0.1262, Z ≈ 0.4060）
  { id: 'Z', label: 'Z', codes: ['Z', 'SHIFT_L', 'CTRL'], pos: [-0.2976, 0.1255, 0.4055], radius: 0.0265, variant: 'ghost', palette: 'ivory', phase: 1.1 },
  { id: 'X', label: 'X', codes: ['X'], pos: [-0.2026, 0.1255, 0.4046], radius: 0.0265, variant: 'ghost', palette: 'lavender', phase: 1.52 },
  { id: 'C', label: 'C', codes: ['C'], pos: [-0.1186, 0.1263, 0.406], radius: 0.026, variant: 'ghost', palette: 'cyan', phase: 1.94 },
  { id: 'V', label: 'V', codes: ['V'], pos: [-0.0412, 0.1263, 0.4062], radius: 0.026, variant: 'ghost', palette: 'lavender', phase: 2.36 },
  { id: 'B', label: 'B', codes: ['B'], pos: [0.0364, 0.1263, 0.4064], radius: 0.026, variant: 'shadow', palette: 'obsidian', phase: 2.78 },
  { id: 'N', label: 'N', codes: ['N'], pos: [0.1165, 0.1263, 0.4066], radius: 0.026, variant: 'shadow', palette: 'violet', phase: 3.2 },
  { id: 'M', label: 'M', codes: ['M', ',', '.', '/'], pos: [0.2158, 0.1263, 0.4061], radius: 0.026, variant: 'shadow', palette: 'indigo', phase: 3.62 },
  { id: 'ENTER', label: '↵', codes: ['ENTER'], isEnter: true, pos: [0.3167, 0.1255, 0.4051], radius: 0.0265, variant: 'shadow', palette: 'magenta', phase: 4.04 },

  // 前排长空格键（Y ≈ 0.1062, Z ≈ 0.464）
  {
    id: 'SPACE',
    label: 'SPACE',
    codes: ['SPACE'],
    isSpace: true,
    pos: [0.004, 0.1066, 0.464],
    radius: 0.02,
    spaceHalfSize: [0.222, 0.019],
    variant: 'shadow',
    palette: 'violet',
    phase: 2.0,
  },
];

const CODE_TO_KEY_ID = new Map<string, string>();
for (const k of TYPEWRITER_KEYS) {
  for (const c of k.codes) {
    CODE_TO_KEY_ID.set(c, k.id);
  }
}

export function resolveTypewriterKeyId(rawKey: string): string | null {
  if (!rawKey) return null;
  let normalized = rawKey.toUpperCase();
  if (rawKey === ' ') normalized = 'SPACE';
  else if (rawKey === 'Backspace') normalized = 'BACKSPACE';
  else if (rawKey === 'Enter') normalized = 'ENTER';
  else if (rawKey === 'Escape') normalized = 'ESCAPE';
  else if (rawKey === 'Tab') normalized = 'TAB';
  else if (rawKey === 'Shift') normalized = 'SHIFT_L';
  else if (rawKey === 'Control') normalized = 'CTRL';

  return CODE_TO_KEY_ID.get(normalized) ?? null;
}
