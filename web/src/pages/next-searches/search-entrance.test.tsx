import { act, render, screen } from '@testing-library/react';
import SearchEntrance, {
  CENTER_COL,
  CENTER_ROW,
  CIRCLE_BASE_RATIO,
  CIRCLE_PEAK_SCALE,
  GRID_COLS,
  GRID_ROWS,
  MAX_PILLAR_HEIGHT,
  MIN_PILLAR_HEIGHT,
  RADICAL_CHAR,
  buildSearchEntranceGrid,
  computeHoverDepression,
  groupCellsByRing,
} from './search-entrance';

describe('buildSearchEntranceGrid', () => {
  it('相邻格子的颜色交替不重复，方柱高度参差起伏，且翻面圆形在同心环反向公转与放大峰值时均不重合', () => {
    const cells = buildSearchEntranceGrid();
    expect(cells).toHaveLength(GRID_ROWS * GRID_COLS);

    const byPos = new Map(cells.map((c) => [`${c.row}-${c.col}`, c]));
    const heights = new Set<number>();
    for (const cell of cells) {
      const right = byPos.get(`${cell.row}-${cell.col + 1}`);
      if (right) expect(right.tone).not.toBe(cell.tone);
      const down = byPos.get(`${cell.row + 1}-${cell.col}`);
      if (down) expect(down.tone).not.toBe(cell.tone);
      expect(cell.baseHeight).toBeGreaterThanOrEqual(MIN_PILLAR_HEIGHT);
      expect(cell.baseHeight).toBeLessThanOrEqual(MAX_PILLAR_HEIGHT);
      heights.add(cell.baseHeight);
    }
    // 高度参差不齐，不是单一平面
    expect(heights.size).toBeGreaterThan(10);

    const tightestChord = 2 * Math.sin(Math.PI / 8);
    expect(CIRCLE_BASE_RATIO * CIRCLE_PEAK_SCALE).toBeLessThan(tightestChord);

    const groups = groupCellsByRing(cells);
    expect(groups.length).toBeGreaterThan(3);
    for (const group of groups) {
      expect(group.spinDirection).toBe(group.ring % 2 === 0 ? 1 : -1);
    }
  });

  it('中心右侧一格对应左移合成「搜」，中心左侧一格对应右移合成「找」', () => {
    const cells = buildSearchEntranceGrid();
    const rightOfCenter = cells.find(
      (c) => c.row === CENTER_ROW && c.col === CENTER_COL + 1,
    );
    const leftOfCenter = cells.find(
      (c) => c.row === CENTER_ROW && c.col === CENTER_COL - 1,
    );

    expect(rightOfCenter).toMatchObject({ part: '叟', full: '搜' });
    expect(leftOfCenter).toMatchObject({ part: '戈', full: '找' });
  });

  it('鼠标范围凹陷函数严格满足越靠近凹陷越深、超出半径为 0', () => {
    const r = 300;
    const atCenter = computeHoverDepression(0, r);
    const near = computeHoverDepression(80, r);
    const far = computeHoverDepression(220, r);
    const outside = computeHoverDepression(320, r);

    expect(atCenter).toBeGreaterThan(near);
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
    expect(outside).toBe(0);
  });
});

describe('SearchEntrance', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('依次完成偏旁出现 → 左移合成「搜」→ 右移合成「找」→ 贴地镜头 → 翻面公转 → 反转斜45° → 常驻 3D 参差方柱背景', () => {
    const onComplete = jest.fn();
    render(<SearchEntrance onComplete={onComplete} />);

    const root = screen.getByTestId('search-entrance');
    expect(root).toHaveAttribute('data-stage', 'intro');
    expect(root).toHaveAttribute('data-shift', '0');
    expect(
      screen.getByTestId('search-entrance-center-radical'),
    ).toHaveTextContent(RADICAL_CHAR);

    act(() => {
      jest.advanceTimersByTime(820);
    });
    expect(root).toHaveAttribute('data-stage', 'shift1');
    expect(root).toHaveAttribute('data-shift', '-1');
    expect(
      screen.getByTestId('search-entrance-center-radical'),
    ).toHaveTextContent('搜');

    act(() => {
      jest.advanceTimersByTime(820);
    });
    expect(root).toHaveAttribute('data-stage', 'shift2');
    expect(root).toHaveAttribute('data-shift', '1');
    expect(
      screen.getByTestId('search-entrance-center-radical'),
    ).toHaveTextContent('找');

    act(() => {
      jest.advanceTimersByTime(600);
    });
    expect(root).toHaveAttribute('data-stage', 'lowAngle');

    act(() => {
      jest.advanceTimersByTime(700);
    });
    expect(root).toHaveAttribute('data-stage', 'flip');
    expect(
      screen.queryByTestId('search-entrance-center-radical'),
    ).not.toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(1400);
    });
    expect(root).toHaveAttribute('data-stage', 'reverseFlip');

    act(() => {
      jest.advanceTimersByTime(1100);
    });
    // 常驻为 3D 参差方柱背景，不卸载
    expect(screen.getByTestId('search-entrance')).toHaveAttribute(
      'data-stage',
      'terrain',
    );
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});
