import { CORTICAL_REGIONS, assignMemoryRegions } from './brain-regions';

describe('assignMemoryRegions', () => {
  it('将记忆实体交替分配到左右两侧翼，并为每个实体绑定对应侧的独立大脑皮层区域', () => {
    const items = [
      { id: 'm1', name: '长期偏好' },
      { id: 'm2', name: '项目上下文' },
      { id: 'm3', name: '供应商经验' },
      { id: 'm4', name: '风险规则' },
    ];

    const { leftItems, rightItems, activeRegions, byId } =
      assignMemoryRegions(items);

    expect(leftItems.map((x) => x.item.id)).toEqual(['m1', 'm3']);
    expect(rightItems.map((x) => x.item.id)).toEqual(['m2', 'm4']);
    expect(activeRegions).toHaveLength(4);

    // 左侧卡片绑定左半球皮层，右侧卡片绑定右半球皮层，且彼此颜色/ID 均不重复
    const ids = new Set(activeRegions.map((r) => r.region.id));
    expect(ids.size).toBe(4);
    expect(byId.get('m1')?.region.side).toBe('left');
    expect(byId.get('m2')?.region.side).toBe('right');
    expect(byId.get('m3')?.region.side).toBe('left');
    expect(byId.get('m4')?.region.side).toBe('right');
    expect(CORTICAL_REGIONS.length).toBeGreaterThanOrEqual(12);
  });
});
