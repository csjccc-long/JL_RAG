import { memo } from 'react';
import './memory-diamond-king-stage.css';

interface MemoryDiamondKingStageProps {
  /**
   * 鼠标悬停触发完整六幕：
   * 1. 正负形反转：常态「四主体色实心四分之一圆夹白色大方块」瞬间反转为「四白色四分之一圆夹主体色方块」；
   * 2. 主体色方块顺时针旋转放大，优雅撑开四瓣白圆并铺展主题色舞台，对角弧边燃起鎏金剑芒；
   * 3. 旋转对角边直接过渡带出双剑率先挥斩（先挥剑！）；
   * 4. 双剑挥斩斜切带出老 K 映花主体；
   * 5. 大方块收束消散，原地分解出两枚高对比纯色小方块，边旋转边精准靠齐并无缝过渡为真实雕花方块；
   * 6. 双剑向上/向下高举亮相、同步沿对角裂分露出上下交叉纯白三尖王冠 👑 缺口，最后利落收剑归位。
   */
  active: boolean;
}

/**
 * 沿卡片「左上 (0,0) → 右下 (240,228)」主对角线构造高辨识度「上下交叉纯白三尖王冠 👑」裂分路径：
 * - 摒弃单条锯齿线平推（只会产生等宽折线河），改用「双半片互补凹刻」设计：
 *   * halfUR（右上半片底边）在 t=[0.13..0.33] 与 [0.53..0.73] 处凹刻经典外张三尖皇冠轮廓（弧形冠谷 + 高耸中尖）；
 *   * halfLL（左下半片顶边）在 t=[0.33..0.53] 与 [0.73..0.93] 处错位凹刻对称倒置三尖皇冠轮廓；
 *   * 每顶王冠三枚尖峰顶端配标志性纯白皇冠顶珠圆点（pearls），令 4 顶上下交叉的纯白王冠 👑 0.1 秒清晰可辨！
 */
const CROWN_SPLIT_DATA = (() => {
  const W = 240;
  const H = 228;
  const len = Math.hypot(W, H);
  // 法向单位向量（指向右上方）
  const nx = H / len;
  const ny = -W / len;

  const xy = (t: number, h: number) => ({
    x: Number((t * W + h * nx).toFixed(1)),
    y: Number((t * H + h * ny).toFixed(1)),
  });
  const pt = (t: number, h: number) => {
    const p = xy(t, h);
    return `${p.x} ${p.y}`;
  };

  const pearlsUR: Array<{ cx: number; cy: number; r: number }> = [];
  const pearlsLL: Array<{ cx: number; cy: number; r: number }> = [];

  /**
   * 生成一顶经典外张式巴洛克三尖王冠 👑 轮廓段（外撇左右侧壁 + 优雅深 U 圆弧冠谷 + 高耸中央主尖 + 三枚皇冠顶珠）：
   * @param t0 冠座起点
   * @param t1 冠座终点
   * @param dir +1 = 向右上凸起（刻在 halfUR 上），-1 = 向左下倒置凸起（刻在 halfLL 上）
   */
  const crownCutout = (t0: number, t1: number, dir: 1 | -1) => {
    const span = t1 - t0;
    // 拉长修长挺拔三尖，配合深凹圆弧冠谷，皇冠 👑 剪影更加舒展霸气
    const hSide = 30 * dir;
    const hValley = 8.0 * dir;
    const hCenter = 43 * dir;
    // 外撇侧尖（比底座向外张开 13%，修长优雅倒梯形皇冠轮廓）
    const tLeftTip = t0 - span * 0.13;
    const tRightTip = t1 + span * 0.13;
    const tMid = (t0 + t1) * 0.5;
    const tValL = t0 + span * 0.25;
    const tValR = t0 + span * 0.75;

    // 标志性三枚皇冠顶珠（精确位于拉长后的三尖端外沿）
    const targetPearls = dir === 1 ? pearlsUR : pearlsLL;
    const pL = xy(tLeftTip - span * 0.025, hSide + 3.5 * dir);
    const pC = xy(tMid, hCenter + 3.9 * dir);
    const pR = xy(tRightTip + span * 0.025, hSide + 3.5 * dir);
    targetPearls.push(
      { cx: pL.x, cy: pL.y, r: 2.5 },
      { cx: pC.x, cy: pC.y, r: 3.0 },
      { cx: pR.x, cy: pR.y, r: 2.5 },
    );

    return [
      `L ${pt(t0, 0)}`,
      // 左侧外撇冠壁直抵修长左尖
      `L ${pt(tLeftTip, hSide)}`,
      // 深邃弧形冠谷折向高耸中央主峰
      `Q ${pt(tValL, hValley - 3.0 * dir)} ${pt(tMid, hCenter)}`,
      // 深邃弧形冠谷折向修长右侧尖峰
      `Q ${pt(tValR, hValley - 3.0 * dir)} ${pt(tRightTip, hSide)}`,
      // 右侧外撇冠壁收落回冠座
      `L ${pt(t1, 0)}`,
    ];
  };

  // 右上半片（halfUR）底边：在 [0.13..0.33] 与 [0.53..0.73] 凹刻 2 顶上凸王冠，其余段平直托底！
  const edgeUR = [
    `M ${pt(-0.14, 0)}`,
    ...crownCutout(0.13, 0.33, 1),
    ...crownCutout(0.53, 0.73, 1),
    `L ${pt(1.14, 0)}`,
  ].join(' ');

  // 左下半片（halfLL）顶边：与上侧错开半周期，在 [0.33..0.53] 与 [0.73..0.93] 凹刻 2 顶下凸王冠，其余段平直托底！
  const edgeLL = [
    `M ${pt(-0.14, 0)}`,
    ...crownCutout(0.33, 0.53, -1),
    ...crownCutout(0.73, 0.93, -1),
    `L ${pt(1.14, 0)}`,
  ].join(' ');

  return {
    halfUR: `${edgeUR} L 285 275 L 285 -45 L -45 -45 Z`,
    halfLL: `${edgeLL} L 285 275 L -45 275 L -45 -45 Z`,
    pearlsUR,
    pearlsLL,
  };
})();

/**
 * 个人中心右下「记忆」卡片专属动态视觉舞台：
 * - 常态：四角四分之一圆内填充越靠近外边缘越小的完整主题色正圆，四圆相切夹出镂空白色小方块，
 *   并完整保留中央大白色内凹扑克方块 ♦ 的光滑锐利边缘；
 * - Hover：正负形反色后化为主体色的中央方块旋转放大，以对角边挥出双剑并带出金色巴洛克方块老 K 映花。
 */
export const MemoryDiamondKingStage = memo(function MemoryDiamondKingStage({
  active,
}: MemoryDiamondKingStageProps) {
  return (
    <div
      aria-hidden="true"
      className={`mdk-stage${active ? ' mdk-stage--active' : ''}`}
      data-testid="memory-diamond-king-stage"
      data-active={active ? 'true' : 'false'}
    >
      {/* 0. 深主题色舞台底板（举剑瞬间沿左上↔右下对角线裂开，浮现上下交叉纯白三尖王冠 👑 缺口！） + 左侧文字护读暗角 */}
      <div className="mdk-backdrop">
        {/* 裂分后露出的纯净纯白色缺口底层 */}
        <div className="mdk-crown-rift-glow" />
        {/* 双半片互补凹刻深主题色背景（每半片自带错位凹刻的三尖王冠轮廓与三枚标志性纯白皇冠顶珠） */}
        <svg
          className="mdk-backdrop-split-svg"
          viewBox="0 0 240 228"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
        >
          <g className="mdk-backdrop-half mdk-backdrop-half--ur">
            <path className="mdk-backdrop-fill" d={CROWN_SPLIT_DATA.halfUR} />
            {CROWN_SPLIT_DATA.pearlsUR.map((p, idx) => (
              <circle
                key={idx}
                className="mdk-crown-pearl"
                cx={p.cx}
                cy={p.cy}
                r={p.r}
              />
            ))}
          </g>
          <g className="mdk-backdrop-half mdk-backdrop-half--ll">
            <path className="mdk-backdrop-fill" d={CROWN_SPLIT_DATA.halfLL} />
            {CROWN_SPLIT_DATA.pearlsLL.map((p, idx) => (
              <circle
                key={idx}
                className="mdk-crown-pearl"
                cx={p.cx}
                cy={p.cy}
                r={p.r}
              />
            ))}
          </g>
        </svg>
        {/* 裂开前完整无瑕的整片深色主题封层：1360ms 举剑启势瞬间退隐，令王冠缺口利落现身且裂前 0 渗白 */}
        <div className="mdk-backdrop-intact" />
      </div>
      <div className="mdk-scrim" />

      {/* 1. 四个实心填满的四分之一圆：
          常态为主体色填满四角、中间精准夹出纯白内凹扑克方块 ♦；
          Hover 瞬间反转为纯白色并向四角优雅退散 */}
      <svg
        className="mdk-corner-arcs"
        viewBox="0 0 240 228"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        {/* 左上实心四分之一圆 */}
        <path
          className="mdk-corner-arc mdk-corner-arc--tl"
          d="M 0 0 L 120 0 A 120 114 0 0 1 0 114 Z"
        />
        {/* 右上实心四分之一圆 */}
        <path
          className="mdk-corner-arc mdk-corner-arc--tr"
          d="M 240 0 L 240 114 A 120 114 0 0 1 120 0 Z"
        />
        {/* 左下实心四分之一圆 */}
        <path
          className="mdk-corner-arc mdk-corner-arc--bl"
          d="M 0 228 L 0 114 A 120 114 0 0 1 120 228 Z"
        />
        {/* 右下实心四分之一圆 */}
        <path
          className="mdk-corner-arc mdk-corner-arc--br"
          d="M 240 228 L 120 228 A 120 114 0 0 1 240 114 Z"
        />
      </svg>

      {/* 2. 四圆弧中间夹出的缝隙方块（无任何内部花纹）：
          常态为纯白色，Hover 瞬间反转为纯主体色 → 顺时针旋转放大 → 对角边燃起鎏金剑芒带出挥剑后收束分裂 */}
      <div className="mdk-diamond-wrap">
        <svg
          className="mdk-diamond-svg"
          viewBox="0 0 240 228"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient
              id="mdk-diag-blade-a"
              x1="50%"
              y1="0%"
              x2="100%"
              y2="50%"
            >
              <stop offset="0%" stopColor="#FFFDF0" />
              <stop offset="52%" stopColor="#F5CF74" />
              <stop offset="100%" stopColor="#C99232" stopOpacity="0.15" />
            </linearGradient>
            <linearGradient
              id="mdk-diag-blade-b"
              x1="50%"
              y1="100%"
              x2="0%"
              y2="50%"
            >
              <stop offset="0%" stopColor="#FFFDF0" />
              <stop offset="52%" stopColor="#F5CF74" />
              <stop offset="100%" stopColor="#C99232" stopOpacity="0.15" />
            </linearGradient>
          </defs>

          {/* 严格与四圆弧互补的标准内凹缝隙扑克方块（零花纹，与圆弧内界严丝合缝） */}
          <path
            className="mdk-diamond-solid"
            d="M 120 0 A 120 114 0 0 0 240 114 A 120 114 0 0 0 120 228 A 120 114 0 0 0 0 114 A 120 114 0 0 0 120 0 Z"
          />

          {/* 旋转对角边锋芒（右上弧边 & 左下弧边，中心对称一对对角边） */}
          <path
            className="mdk-diamond-diag-edge mdk-diamond-diag-edge--a"
            d="M 120 0 A 120 114 0 0 0 240 114"
          />
          <path
            className="mdk-diamond-diag-edge mdk-diamond-diag-edge--b"
            d="M 120 228 A 120 114 0 0 0 0 114"
          />
        </svg>
      </div>

      {/* 3. 旋转对角边直接化作的双剑挥斩弧光气刃 */}
      <svg
        className="mdk-slash-layer"
        viewBox="0 0 320 228"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient
            id="mdk-slash-grad-up"
            x1="0%"
            y1="0%"
            x2="100%"
            y2="100%"
          >
            <stop offset="0%" stopColor="#FFF9DB" stopOpacity="0" />
            <stop offset="46%" stopColor="#FFEB9C" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#D69E3B" stopOpacity="0" />
          </linearGradient>
          <linearGradient
            id="mdk-slash-grad-down"
            x1="100%"
            y1="100%"
            x2="0%"
            y2="0%"
          >
            <stop offset="0%" stopColor="#FFF9DB" stopOpacity="0" />
            <stop offset="46%" stopColor="#FFEB9C" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#D69E3B" stopOpacity="0" />
          </linearGradient>
        </defs>

        <path
          className="mdk-slash-arc mdk-slash-arc--up"
          d="M 156 26 Q 238 22 294 106"
          stroke="url(#mdk-slash-grad-up)"
          strokeWidth="5.2"
        />
        <path
          className="mdk-slash-arc mdk-slash-arc--down"
          d="M 290 202 Q 212 206 156 122"
          stroke="url(#mdk-slash-grad-down)"
          strokeWidth="5.2"
        />
      </svg>

      {/* 4. 五层同坐标系（512×840）金色方块老 K 映花总舞台 */}
      <div className="mdk-king-scene">
        {/* 4.1 国王映花纯主体（不含双剑与两枚小方块，在双剑率先挥斩后顺势被带出） */}
        <img
          src="/memory-king-body.webp"
          alt=""
          draggable={false}
          decoding="async"
          className="mdk-king-layer mdk-king-body"
        />

        {/* 4.2 独立右上宝剑 & 左下宝剑：率先承接旋转对角边挥斩 → 带出映花 → 上下高举 → 收剑归位 */}
        <img
          src="/memory-king-sword-up.webp"
          alt=""
          draggable={false}
          decoding="async"
          className="mdk-king-layer mdk-sword-up"
        />
        <img
          src="/memory-king-sword-down.webp"
          alt=""
          draggable={false}
          decoding="async"
          className="mdk-king-layer mdk-sword-down"
        />

        {/* 4.3 真实巴洛克金色雕花双小方块（待分解纯色小方块旋转靠齐后无缝化真显现） */}
        <img
          src="/memory-king-diamond-tl.webp"
          alt=""
          draggable={false}
          decoding="async"
          className="mdk-king-layer mdk-real-diamond mdk-real-diamond--tl"
        />
        <img
          src="/memory-king-diamond-br.webp"
          alt=""
          draggable={false}
          decoding="async"
          className="mdk-king-layer mdk-real-diamond mdk-real-diamond--br"
        />

        {/* 4.4 大方块消失后分解出的两枚高对比纯色小方块：一边自转一边靠齐真实方块坐标后过渡化真 */}
        <div className="mdk-mini-diamond mdk-mini-diamond--tl">
          <svg
            className="mdk-mini-diamond-svg"
            viewBox="0 0 109 131"
            fill="none"
            aria-hidden="true"
          >
            <path
              className="mdk-mini-diamond-fill"
              d="M54.5 2 L107 65.5 L54.5 129 L2 65.5 Z"
            />
          </svg>
        </div>
        <div className="mdk-mini-diamond mdk-mini-diamond--br">
          <svg
            className="mdk-mini-diamond-svg"
            viewBox="0 0 109 131"
            fill="none"
            aria-hidden="true"
          >
            <path
              className="mdk-mini-diamond-fill"
              d="M54.5 2 L107 65.5 L54.5 129 L2 65.5 Z"
            />
          </svg>
        </div>

        {/* 4.5 双小方块靠齐化真瞬间的鎏金菱形融合光波 */}
        <span className="mdk-morph-flash mdk-morph-flash--tl" />
        <span className="mdk-morph-flash mdk-morph-flash--br" />

        {/* 4.6 向上向下高举宝剑定格瞬间的双剑尖对称星芒 */}
        <svg
          className="mdk-glint mdk-glint--up"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M12 1 L14.2 9.8 L23 12 L14.2 14.2 L12 23 L9.8 14.2 L1 12 L9.8 9.8 Z"
            fill="#FFF7CC"
          />
        </svg>
        <svg
          className="mdk-glint mdk-glint--down"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M12 1 L14.2 9.8 L23 12 L14.2 14.2 L12 23 L9.8 14.2 L1 12 L9.8 9.8 Z"
            fill="#FFF7CC"
          />
        </svg>
      </div>
    </div>
  );
});

MemoryDiamondKingStage.displayName = 'MemoryDiamondKingStage';
