/**
 * 记忆实体与 3D 大脑皮层区域的映射表。
 *
 * 每新建或展示一个记忆实体，都会自动绑定到大脑模型上的一个独立皮层分区：
 * - 偶数索引卡片（左侧翼）优先绑定左半球 / 左侧可见皮层区；
 * - 奇数索引卡片（右侧翼）优先绑定右半球 / 右侧可见皮层区；
 * 每个分区拥有独立的高辨识度神经光色、解剖区名称及 3D 中心坐标，
 * 在 3D 几何大脑着色器中既保持常态分区辨识，又支持悬停高亮与聚焦转向。
 */

export interface CorticalRegionSpec {
  id: string;
  label: string;
  side: 'left' | 'right';
  /** 3D 大脑模型局部坐标系中心 [x, y, z]（与 brain-cerebrum.bin 空间一致） */
  center: [number, number, number];
  /** 皮层分区半径 */
  radius: number;
  /** 高辨识度发光色 */
  color: string;
  /** 悬停该区域时，大脑模型轻微朝向观众偏转的视角偏移 (rad) */
  focusRotY: number;
  focusRotX: number;
}

export const MAX_BRAIN_REGIONS = 12;

export const CORTICAL_REGIONS: readonly CorticalRegionSpec[] = [
  // 左侧翼优先映射区域（偶数序号：0, 2, 4, 6, 8, 10）
  {
    id: 'prefrontal-l',
    label: '左前额叶',
    side: 'left',
    center: [-0.42, 0.24, 0.56],
    radius: 0.44,
    color: '#34d399', // 翡翠绿
    focusRotY: 0.24,
    focusRotX: -0.06,
  },
  // 右侧翼优先映射区域（奇数序号：1, 3, 5, 7, 9, 11）
  {
    id: 'prefrontal-r',
    label: '右前额叶',
    side: 'right',
    center: [0.42, 0.24, 0.56],
    radius: 0.44,
    color: '#38bdf8', // 天青蓝
    focusRotY: -0.24,
    focusRotX: -0.06,
  },
  {
    id: 'parietal-l',
    label: '左顶叶区',
    side: 'left',
    center: [-0.46, 0.46, -0.08],
    radius: 0.45,
    color: '#fbbf24', // 琥珀金
    focusRotY: 0.34,
    focusRotX: 0.14,
  },
  {
    id: 'parietal-r',
    label: '右顶叶区',
    side: 'right',
    center: [0.46, 0.46, -0.08],
    radius: 0.45,
    color: '#c084fc', // 紫罗兰
    focusRotY: -0.34,
    focusRotX: 0.14,
  },
  {
    id: 'temporal-l',
    label: '左颞叶区',
    side: 'left',
    center: [-0.62, -0.14, 0.12],
    radius: 0.44,
    color: '#fb7185', // 珊瑚玫
    focusRotY: 0.48,
    focusRotX: -0.12,
  },
  {
    id: 'temporal-r',
    label: '右颞叶区',
    side: 'right',
    center: [0.62, -0.14, 0.12],
    radius: 0.44,
    color: '#2dd4bf', // 碧玉青
    focusRotY: -0.48,
    focusRotX: -0.12,
  },
  {
    id: 'occipital-l',
    label: '左枕叶区',
    side: 'left',
    center: [-0.36, 0.04, -0.66],
    radius: 0.46,
    color: '#fb923c', // 暖橘橙
    focusRotY: 0.72,
    focusRotX: 0.04,
  },
  {
    id: 'occipital-r',
    label: '右枕叶区',
    side: 'right',
    center: [0.36, 0.04, -0.66],
    radius: 0.46,
    color: '#818cf8', // 靛青蓝
    focusRotY: -0.72,
    focusRotX: 0.04,
  },
  {
    id: 'motor-l',
    label: '左运动皮层',
    side: 'left',
    center: [-0.28, 0.54, 0.24],
    radius: 0.42,
    color: '#4ade80', // 薄荷绿
    focusRotY: 0.18,
    focusRotX: 0.22,
  },
  {
    id: 'motor-r',
    label: '右运动皮层',
    side: 'right',
    center: [0.28, 0.54, 0.24],
    radius: 0.42,
    color: '#e879f9', // 兰花紫
    focusRotY: -0.18,
    focusRotX: 0.22,
  },
  {
    id: 'limbic-l',
    label: '左边缘皮层',
    side: 'left',
    center: [-0.48, -0.22, -0.34],
    radius: 0.44,
    color: '#facc15', // 灿金色
    focusRotY: 0.56,
    focusRotX: -0.18,
  },
  {
    id: 'limbic-r',
    label: '右边缘皮层',
    side: 'right',
    center: [0.48, -0.22, -0.34],
    radius: 0.44,
    color: '#60a5fa', // 晴空蓝
    focusRotY: -0.56,
    focusRotX: -0.18,
  },
];

export interface AssignedMemoryRegion {
  memoryId: string;
  regionIndex: number;
  region: CorticalRegionSpec;
  wing: 'left' | 'right';
}

/**
 * 将记忆列表稳定分配到左右两侧翼，并为每个记忆实体绑定一个对应的 3D 大脑皮层区域。
 * 新建记忆加入列表后会自动获得专属的皮层分区与色彩标识。
 */
export function assignMemoryRegions<T extends { id: string }>(
  memories: readonly T[],
): {
  byId: Map<string, AssignedMemoryRegion>;
  leftItems: Array<{ item: T; assignment: AssignedMemoryRegion }>;
  rightItems: Array<{ item: T; assignment: AssignedMemoryRegion }>;
  activeRegions: AssignedMemoryRegion[];
} {
  const byId = new Map<string, AssignedMemoryRegion>();
  const leftItems: Array<{ item: T; assignment: AssignedMemoryRegion }> = [];
  const rightItems: Array<{ item: T; assignment: AssignedMemoryRegion }> = [];
  const activeRegions: AssignedMemoryRegion[] = [];

  memories.forEach((item, index) => {
    const regionIndex = index % CORTICAL_REGIONS.length;
    const region = CORTICAL_REGIONS[regionIndex];
    const wing: 'left' | 'right' = index % 2 === 0 ? 'left' : 'right';
    const assignment: AssignedMemoryRegion = {
      memoryId: item.id,
      regionIndex,
      region,
      wing,
    };

    byId.set(item.id, assignment);
    if (activeRegions.length < MAX_BRAIN_REGIONS) {
      activeRegions.push(assignment);
    }
    if (wing === 'left') {
      leftItems.push({ item, assignment });
    } else {
      rightItems.push({ item, assignment });
    }
  });

  return { byId, leftItems, rightItems, activeRegions };
}
