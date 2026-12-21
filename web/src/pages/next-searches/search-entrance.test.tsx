import { act, render, screen } from '@testing-library/react';
jest.mock('./ghost-keycap-stage', () => ({
  GhostKeycapStage: () => null,
}));
import SearchEntrance, {
  CENTER_COL,
  CENTER_ROW,
  GRID_COLS,
  GRID_ROWS,
  SEARCH_PINYIN,
  buildErgonomicKeycapGrid,
  computeKeycapPressDepth,
} from './search-entrance';
import { markSearchClothHandedOff } from './search-ghost-bridge';

describe('buildErgonomicKeycapGrid', () => {
  it('相邻幽灵键帽黑白（ghost/shadow）交替不撞色，且正中心位置保留给中心幽灵键帽', () => {
    const cells = buildErgonomicKeycapGrid();
    expect(cells).toHaveLength(GRID_ROWS * GRID_COLS);

    const byPos = new Map(cells.map((c) => [`${c.row}-${c.col}`, c]));
    for (const cell of cells) {
      const right = byPos.get(`${cell.row}-${cell.col + 1}`);
      if (right) expect(right.keyVariant).not.toBe(cell.keyVariant);
      const down = byPos.get(`${cell.row + 1}-${cell.col}`);
      if (down) expect(down.keyVariant).not.toBe(cell.keyVariant);
    }

    const center = byPos.get(`${CENTER_ROW}-${CENTER_COL}`);
    expect(center?.isCenterGhost).toBe(true);
    expect(center?.typingOrder).toBe(0);
  });

  it('背景键帽采用随机依次出现的错落延迟分布', () => {
    const cells = buildErgonomicKeycapGrid();
    const nonCenter = cells.filter((c) => !c.isCenterGhost);
    const delays = nonCenter.map((c) => c.spawnDelayMs);
    expect(new Set(delays).size).toBeGreaterThan(nonCenter.length * 0.7);
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(80);
  });

  it('鼠标按压衰减函数越靠近越深、超出半径为 0', () => {
    const r = 240;
    const atCenter = computeKeycapPressDepth(0, r);
    const near = computeKeycapPressDepth(60, r);
    const far = computeKeycapPressDepth(180, r);
    const outside = computeKeycapPressDepth(260, r);

    expect(atCenter).toBeGreaterThan(near);
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
    expect(outside).toBe(0);
  });
});

describe('SearchEntrance', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    document.documentElement.classList.remove('dark', 'light');
  });

  afterEach(() => {
    jest.useRealTimers();
    document.documentElement.classList.remove('dark', 'light');
  });

  it('亮模式生成白色 ghost 幽灵键帽，暗模式生成黑色 shadow 幽灵键帽', () => {
    document.documentElement.classList.add('light');
    const { unmount } = render(<SearchEntrance />);
    expect(screen.getByTestId('search-entrance')).toHaveAttribute(
      'data-theme',
      'ghost',
    );
    unmount();

    document.documentElement.classList.remove('light');
    document.documentElement.classList.add('dark');
    render(<SearchEntrance />);
    expect(screen.getByTestId('search-entrance')).toHaveAttribute(
      'data-theme',
      'shadow',
    );
  });

  it('依次完成布料收缩 → 中心幽灵键帽按动逐字打出 sousuo → 键帽涌现占满屏幕 → 常驻背景', () => {
    const onComplete = jest.fn();
    render(<SearchEntrance themeMode="light" onComplete={onComplete} />);

    const root = screen.getByTestId('search-entrance');
    expect(root).toHaveAttribute('data-stage', 'cloth');
    expect(screen.getByTestId('search-entrance-cloth')).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(1060);
    });
    expect(root).toHaveAttribute('data-stage', 'typing');
    expect(root).toHaveAttribute('data-typed', 's');

    act(() => {
      jest.advanceTimersByTime(260 * 5 + 40);
    });
    expect(root).toHaveAttribute('data-typed', SEARCH_PINYIN);
    expect(screen.getByTestId('search-entrance-pinyin')).toHaveTextContent(
      SEARCH_PINYIN,
    );
    expect(screen.getByTestId('search-entrance-pinyin')).not.toHaveTextContent(
      '搜',
    );

    act(() => {
      jest.advanceTimersByTime(450);
    });
    expect(root).toHaveAttribute('data-stage', 'keyboard');
    expect(screen.getAllByTestId('search-entrance-cell')).toHaveLength(
      GRID_ROWS * GRID_COLS,
    );

    act(() => {
      jest.advanceTimersByTime(1200);
    });
    expect(root).toHaveAttribute('data-stage', 'terrain');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('跨页布料收缩交接后直接从 typing 阶段衔接幽灵键帽按动打拼音', () => {
    markSearchClothHandedOff('dark');
    render(<SearchEntrance />);

    const root = screen.getByTestId('search-entrance');
    expect(root).toHaveAttribute('data-stage', 'typing');
    expect(root).toHaveAttribute('data-theme', 'shadow');
    expect(
      screen.queryByTestId('search-entrance-cloth'),
    ).not.toBeInTheDocument();
  });
});
