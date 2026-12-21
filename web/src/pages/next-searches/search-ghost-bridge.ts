/**
 * RAG 搜索页跨路由「布料收缩 → 幽灵键帽」转场桥接状态。
 * 当从其他页面点击导航进入搜索页时，由 SearchGhostTransition 先将原页面当作一块布收缩到中心，
 * 随后切换路由并标记跳过 SearchEntrance 内的重复布料收缩，直接衔接中心幽灵键帽按动打拼音。
 */

let pendingSkipCloth = false;
let pendingOriginTheme: 'light' | 'dark' | null = null;

export function markSearchClothHandedOff(theme?: 'light' | 'dark') {
  pendingSkipCloth = true;
  pendingOriginTheme = theme ?? null;
}

export function consumeSearchClothHandedOff(): {
  skipCloth: boolean;
  theme: 'light' | 'dark' | null;
} {
  const result = {
    skipCloth: pendingSkipCloth,
    theme: pendingOriginTheme,
  };
  pendingSkipCloth = false;
  pendingOriginTheme = null;
  return result;
}
