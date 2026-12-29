import { act, render, screen } from '@testing-library/react';
import SearchEntrance, {
  GATHER_DURATION_MS,
  HAND_RING_LAYERS,
  TOTAL_ENTRANCE_MS,
  UNFOLD_END_MS,
  computeLayerMotion,
} from './search-entrance';

describe('HAND_RING_LAYERS & computeLayerMotion', () => {
  it('包含多层同心剪纸手，从内到外分层依次展开且每层旋转速度各不相同', () => {
    expect(HAND_RING_LAYERS.length).toBeGreaterThanOrEqual(4);

    // 1. 初始半径从内到外严格递增，内层紧贴中心、外层铺满至屏幕边缘
    for (let i = 1; i < HAND_RING_LAYERS.length; i += 1) {
      expect(HAND_RING_LAYERS[i].startRadiusRatio).toBeGreaterThan(
        HAND_RING_LAYERS[i - 1].startRadiusRatio,
      );
      expect(HAND_RING_LAYERS[i].unfoldDelayMs).toBeGreaterThan(
        HAND_RING_LAYERS[i - 1].unfoldDelayMs,
      );
    }
    expect(HAND_RING_LAYERS[0].startRadiusRatio).toBeLessThan(0.05);
    expect(
      HAND_RING_LAYERS[HAND_RING_LAYERS.length - 1].endRadiusRatio,
    ).toBeGreaterThan(1.2);

    // 2. 每层旋转速度均非零，且绝对速度两两不同
    const absSpeeds = HAND_RING_LAYERS.map((l) =>
      Math.abs(l.rotationSpeedDegPerSec),
    );
    expect(absSpeeds.every((v) => v > 0)).toBe(true);
    expect(new Set(absSpeeds).size).toBe(HAND_RING_LAYERS.length);
  });

  it('展开过程中内层先于外层启动，且每层旋转角度变化速率不同', () => {
    const inner = HAND_RING_LAYERS[0];
    const outer = HAND_RING_LAYERS[HAND_RING_LAYERS.length - 1];

    // 展开初期：内层已开始向外移动，最外层尚处于延迟等待状态
    const earlyMs = GATHER_DURATION_MS + 180;
    const innerEarly = computeLayerMotion(inner, earlyMs);
    const outerEarly = computeLayerMotion(outer, earlyMs);
    expect(innerEarly.unfoldProgress).toBeGreaterThan(0);
    expect(outerEarly.unfoldProgress).toBe(0);

    // 展开中段：每层均在持续旋转且旋转角位移大小各异
    const midMs = GATHER_DURATION_MS + 900;
    const rotDeltas = HAND_RING_LAYERS.map((layer) => {
      const m0 = computeLayerMotion(layer, 0);
      const mMid = computeLayerMotion(layer, midMs);
      return Math.abs(mMid.rotationDeg - m0.rotationDeg);
    });
    expect(rotDeltas.every((d) => d > 10)).toBe(true);
    expect(new Set(rotDeltas.map((d) => Math.round(d))).size).toBe(
      HAND_RING_LAYERS.length,
    );

    // 展开结束：全部层均已移出视口外（radiusRatio > 1.2）
    for (const layer of HAND_RING_LAYERS) {
      const endMotion = computeLayerMotion(layer, TOTAL_ENTRANCE_MS);
      expect(endMotion.radiusRatio).toBeGreaterThan(1.2);
      expect(endMotion.opacity).toBe(0);
    }
  });
});

describe('SearchEntrance', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null);
    document.documentElement.classList.remove('dark', 'light');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    document.documentElement.classList.remove('dark', 'light');
  });

  it('自动响应亮/暗主题并渲染全屏剪纸展开画布', () => {
    document.documentElement.classList.add('light');
    const { unmount } = render(<SearchEntrance />);
    expect(screen.getByTestId('search-entrance')).toHaveAttribute(
      'data-theme',
      'light',
    );
    expect(screen.getByTestId('search-entrance-canvas')).toBeInTheDocument();
    unmount();

    document.documentElement.classList.remove('light');
    document.documentElement.classList.add('dark');
    render(<SearchEntrance />);
    expect(screen.getByTestId('search-entrance')).toHaveAttribute(
      'data-theme',
      'dark',
    );
  });

  it('依次完成 gathering 围满蓄力 → unfolding 分层旋转展开 → fading 淡出 → 卸载并触发 onComplete', () => {
    const onComplete = jest.fn();
    render(<SearchEntrance themeMode="light" onComplete={onComplete} />);

    const root = screen.getByTestId('search-entrance');
    expect(root).toHaveAttribute('data-stage', 'gathering');
    expect(root).toHaveAttribute(
      'data-layers',
      String(HAND_RING_LAYERS.length),
    );

    act(() => {
      jest.advanceTimersByTime(GATHER_DURATION_MS + 20);
    });
    expect(root).toHaveAttribute('data-stage', 'unfolding');

    act(() => {
      jest.advanceTimersByTime(UNFOLD_END_MS - GATHER_DURATION_MS);
    });
    expect(root).toHaveAttribute('data-stage', 'fading');

    act(() => {
      jest.advanceTimersByTime(TOTAL_ENTRANCE_MS - UNFOLD_END_MS + 20);
    });
    expect(screen.queryByTestId('search-entrance')).not.toBeInTheDocument();
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});
