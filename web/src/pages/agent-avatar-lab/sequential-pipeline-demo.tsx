import {
  ChatMascotAvatar,
  type MascotCharacter,
  type MascotExpression,
  type MascotVariant,
} from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Compass,
  Crown,
  FileDiff,
  Gavel,
  GitBranch,
  Handshake,
  Layers,
  Play,
  RotateCcw,
  Scale,
  Send,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './collab-motion-stage.css';

export type StepStatus = 'pending' | 'alert' | 'reading' | 'running' | 'handoff' | 'done';
export type PipelineRunMode =
  | 'sequential'
  | 'parallel'
  | 'hierarchical'
  | 'plan_and_execute'
  | 'vote'
  | 'debate'
  | 'consensus';

interface TreeActionItem {
  id: string;
  kind: 'add' | 'edit' | 'check';
  label: string;
  detail: string;
}

interface PipelineAgentStep {
  id: string;
  character: MascotCharacter;
  roleName: string;
  taskTitle: string;
  summary: string;
  streamText: string;
  codeDiff?: string;
  durationSec: string;
  parallelSpeed: number;
  treeActions: TreeActionItem[];
}

const PIPELINE_STEPS: readonly PipelineAgentStep[] = [
  {
    id: 'step-architect',
    character: 'lightbulb',
    roleName: '系统架构师',
    taskTitle: '拆解限流器接口契约与并发安全边界',
    summary: '已输出 TokenBucket 接口定义、单调时钟约束与线程锁方案',
    durationSec: '1.8s',
    parallelSpeed: 1.0,
    streamText:
      '1. 确定核心类 `TokenBucket(rate: float, capacity: float)`，对外暴露 `allow(cost: float = 1.0) -> bool`。\n' +
      '2. 时钟安全约束：禁止使用 `time.time()` 防止 NTP 校时回拨，强制使用 `time.monotonic()`。\n' +
      '3. 并发安全约束：所有令牌补充与扣减必须在同一把 `threading.Lock` 临界区内原子完成。',
    treeActions: [
      { id: 'a1', kind: 'add', label: '定义接口契约', detail: '+ TokenBucket(rate, capacity)' },
      { id: 'a2', kind: 'add', label: '锁定安全边界', detail: '+ monotonic + threading.Lock' },
      { id: 'a3', kind: 'check', label: '边界约束就绪', detail: '✓ 参数与并发规则定稿' },
    ],
  },
  {
    id: 'step-coder',
    character: 'octopus',
    roleName: '安全编码工程师',
    taskTitle: '编写线程安全 TokenBucket 实现与单元测试',
    summary: '已完成 68 行核心代码实现及 4 组边界与多线程并发用例',
    durationSec: '2.9s',
    parallelSpeed: 0.72,
    streamText:
      '遵循 `secure-coding` 手册完成实现：无任何动态执行/外部命令调用，全部入参做显式合法性校验。',
    codeDiff:
      '+ class TokenBucket:\n' +
      '+     def __init__(self, rate: float, capacity: float):\n' +
      '+         if rate <= 0 or capacity <= 0:\n' +
      '+             raise ValueError("rate and capacity must be positive")\n' +
      '+         self._lock = threading.Lock()\n' +
      '+         self._last = time.monotonic()\n' +
      '+     def allow(self, cost: float = 1.0) -> bool:\n' +
      '+         with self._lock:\n' +
      '+             now = time.monotonic()\n' +
      '+             self.tokens = min(self.capacity, self.tokens + (now - self._last) * self.rate)',
    treeActions: [
      { id: 'c1', kind: 'add', label: '新增核心实现', detail: '+ token_bucket.py (68 行)' },
      { id: 'c2', kind: 'add', label: '补充边界校验', detail: '+ 非法参数抛 ValueError' },
      { id: 'c3', kind: 'add', label: '编写单元测试', detail: '+ 正常 / 超限 / 并发 4 组' },
    ],
  },
  {
    id: 'step-reviewer',
    character: 'ghost',
    roleName: '安全代码审查专家',
    taskTitle: '执行静态安全硬规则审计、优化细节并沙盒验证',
    summary: '0 高危漏洞，修正浮点精度容差，Docker 强隔离沙盒 4/4 单测通过',
    durationSec: '2.3s',
    parallelSpeed: 0.86,
    streamText:
      '已按 `code-review` 手册与底层硬规则完成全量扫描：\n' +
      '- 安全审计：0 Critical / 0 High（无 eval/exec/shell=True/硬编码密钥）。\n' +
      '- 细节修正：在 `allow()` 补充 `cost <= 0` 边界拦截与浮点微误差容差 `1e-9`。\n' +
      '- 沙盒真跑：已在断网只读 Docker 容器内执行 4 组测试，全部 `PASS (exit_code=0)`。',
    codeDiff:
      '- if self.tokens >= cost:\n' +
      '+ if cost <= 0:\n' +
      '+     raise ValueError("cost must be positive")\n' +
      '+ if self.tokens + 1e-9 >= cost:',
    treeActions: [
      { id: 'r1', kind: 'check', label: '硬规则静态扫描', detail: '✓ 0 Critical / 0 High' },
      { id: 'r2', kind: 'edit', label: '修正边界与精度', detail: '~ cost<=0 + 1e-9 容差' },
      { id: 'r3', kind: 'check', label: '沙盒实机运行', detail: '✓ 隔离沙盒 4/4 PASS' },
    ],
  },
];

const MANAGER_STEP = {
  id: 'step-manager',
  character: 'spade' as MascotCharacter,
  roleName: '研发团队主控 Manager',
  taskTitle: '统筹需求拆解、按需委派专才并汇总最终交付',
  summary: '已按需委派编码工程师与安全审查专家（跳过无需介入的文档整理员），汇总交付通过',
  durationSec: '6.4s',
  stages: [
    '分析需求：需要实现线程安全 TokenBucket 并保证零注入漏洞。无需动用全部成员，先按需委派「安全编码工程师」编写核心代码…',
    '已收回「安全编码工程师」提交的 68 行实现与单测，正在阅读代码并评估风险 → 按需激活「安全代码审查专家」执行硬规则审计与沙盒实测…',
    '已收回「安全代码审查专家」审计结论（0 高危漏洞、沙盒 4/4 PASS）。文档整理员本次无需激活，保持休眠。最终代码与报告汇总完毕！',
  ],
};

const SUBORDINATE_STEPS: readonly PipelineAgentStep[] = [
  PIPELINE_STEPS[1], // 安全编码工程师（将被按需激活 #1）
  PIPELINE_STEPS[2], // 安全代码审查专家（将被按需激活 #2）
  {
    id: 'step-doc-writer',
    character: 'cloud',
    roleName: '文档与发布整理员',
    taskTitle: '撰写变更日志与外部 API 发布说明（按需休眠）',
    summary: '本次任务无需对外发布文档，保持未激活休眠态以节省成本',
    durationSec: '—',
    parallelSpeed: 1,
    streamText: '按需待命，仅当 Manager 判定需要对外发布变更日志时才会被激活。',
    treeActions: [
      { id: 'd1', kind: 'check', label: '按需休眠跳过', detail: '— Manager 判定本次无需调用' },
    ],
  },
];

const PLANNER_STEP = {
  id: 'step-planner',
  character: 'travel' as MascotCharacter,
  roleName: 'DAG 任务规划师 Planner',
  taskTitle: '拆解研发目标为两层 DAG 拓扑计划，并在容器内编排执行',
  summary: '已拆解 Layer 1（接口设计 + 安全基线并行）→ Layer 2（核心实现与沙盒验收）并汇总交付',
  durationSec: '5.8s',
  stages: [
    '正在分析任务依赖关系，生成两层 DAG 执行图：Layer 1 并行推进「接口契约设计」与「安全规则基线」，完成后汇合至 Layer 2「安全编码与沙盒验证」…',
    '计划定稿！已向容器内部 Layer 1 两位专才同步派发纸飞机，等待双路产物写入共享黑板 [E1][E2]…',
    'Layer 1 双路产物已就绪，正在交接给容器内 Layer 2「安全编码与沙盒验收」落地实现…',
    '容器内全部规划节点执行完毕，Planner 已复核最终产物并定稿交付！',
  ],
};

const PLAN_CHILD_STEPS: readonly (PipelineAgentStep & { layer: 1 | 2 })[] = [
  {
    ...PIPELINE_STEPS[0],
    id: 'plan-layer1-arch',
    layer: 1,
    taskTitle: 'Layer 1 · 拆解接口契约与并发模型',
  },
  {
    ...PIPELINE_STEPS[2],
    id: 'plan-layer1-sec',
    layer: 1,
    taskTitle: 'Layer 1 · 制定安全红线与审查基线',
    summary: '已输出 OWASP 防注入基线、单调时钟规范与边界用例清单 [E2]',
    streamText:
      '前置安全基线已写入共享黑板 `[E2]`：\n' +
      '- 严禁 `eval/exec/os.system/shell=True` 与硬编码密钥。\n' +
      '- 强制验证 `rate > 0`、`capacity > 0`、`cost > 0` 与 `1e-9` 浮点精度容差。',
    codeDiff: undefined,
  },
  {
    ...PIPELINE_STEPS[1],
    id: 'plan-layer2-impl',
    layer: 2,
    taskTitle: 'Layer 2 · 汇合 [E1][E2] 完成编码与沙盒验证',
    summary: '已整合双路规范完成 68 行实现，并在 Docker 强隔离沙盒 4/4 单测通过',
  },
];

const VOTE_STEPS: readonly (PipelineAgentStep & { voteTag: string })[] = [
  {
    id: 'vote-1',
    character: 'lightbulb',
    roleName: '架构评审员 A',
    taskTitle: '评估限流算法选型（令牌桶 vs 滑动窗口）',
    summary: '投票支持「方案 A：令牌桶」—— 支持平滑突发流量且 O(1) 内存',
    durationSec: '1.5s',
    parallelSpeed: 1.0,
    voteTag: '投票：方案 A',
    streamText: '独立评估结论：令牌桶允许合理突发流量且只需 2 个标量状态，内存 O(1)，投票选择【方案 A：令牌桶】。',
    treeActions: [
      { id: 'v1a', kind: 'check', label: '性能与内存评估', detail: '✓ O(1) 空间复杂度' },
      { id: 'v1b', kind: 'add', label: '投出选票', detail: '+ 支持方案 A（令牌桶）' },
    ],
  },
  {
    id: 'vote-2',
    character: 'ghost',
    roleName: '安全评审员 B',
    taskTitle: '评估高并发与时钟回拨抗攻击能力',
    summary: '投票支持「方案 A：令牌桶 + monotonic」—— 无窗口边界突刺风险',
    durationSec: '1.9s',
    parallelSpeed: 0.85,
    voteTag: '投票：方案 A',
    streamText: '安全角度：配合 `time.monotonic()` 与单锁原子扣减，令牌桶无固定窗口双倍突刺漏洞，投票【方案 A】。',
    treeActions: [
      { id: 'v2a', kind: 'check', label: '抗突刺安全核验', detail: '✓ 无窗口边界绕过' },
      { id: 'v2b', kind: 'add', label: '投出选票', detail: '+ 支持方案 A（令牌桶）' },
    ],
  },
  {
    id: 'vote-3',
    character: 'data',
    roleName: '性能评审员 C',
    taskTitle: '评估精确速率上限与日志审计精度',
    summary: '投票支持「方案 B：滑动日志窗口」—— 严格零突发、精度最高',
    durationSec: '1.7s',
    parallelSpeed: 0.92,
    voteTag: '投票：方案 B',
    streamText: '若业务要求绝对严格平滑、零突发容忍，滑动窗口计数更精确，投票【方案 B：滑动窗口】。',
    treeActions: [
      { id: 'v3a', kind: 'check', label: '速率精度评估', detail: '✓ 零突发严格限制' },
      { id: 'v3b', kind: 'add', label: '投出选票', detail: '+ 支持方案 B（滑动窗口）' },
    ],
  },
  {
    id: 'vote-judge',
    character: 'spade',
    roleName: '终审裁决官 Judge',
    taskTitle: '汇票统计并输出最终采纳方案',
    summary: '计票 2:1 胜出！最终采纳「方案 A：单调时钟令牌桶」',
    durationSec: '1.1s',
    parallelSpeed: 1.0,
    voteTag: '胜出：方案 A (2:1)',
    streamText: '已收回 3 份独立选票并完成计票：方案 A（2 票）vs 方案 B（1 票）。最终裁决采纳【方案 A：单调时钟令牌桶】。',
    treeActions: [
      { id: 'vj1', kind: 'check', label: '汇总三方选票', detail: '✓ 方案 A 2票 / 方案 B 1票' },
      { id: 'vj2', kind: 'add', label: '敲定最终方案', detail: '+ 采纳单调时钟令牌桶' },
    ],
  },
];

const DEBATE_STEPS: readonly PipelineAgentStep[] = [
  {
    id: 'debate-pro',
    character: 'octopus',
    roleName: '正方辩手（单机进程锁派）',
    taskTitle: '主张采用轻量 threading.Lock 单机令牌桶',
    summary: 'Round 1 立论 + Round 2 回击：零外部依赖、微秒级延迟',
    durationSec: '2.8s',
    parallelSpeed: 1,
    streamText:
      '【Round 1 立论】单机 `threading.Lock` 延迟 <1μs，无网络抖动和 Redis 单点故障。\n' +
      '【Round 2 回击反方】对于多实例场景只需抽象 `RateLimiter` 接口，本地先保底，无需一上来强绑 Redis 徒增运维复杂度。',
    treeActions: [
      { id: 'dp1', kind: 'add', label: 'Round 1 立论', detail: '+ 零外部依赖 · 微秒级延迟' },
      { id: 'dp2', kind: 'edit', label: 'Round 2 回击反方', detail: '~ 提出接口抽象兼容多实例' },
    ],
  },
  {
    id: 'debate-con',
    character: 'legal',
    roleName: '反方辩手（分布式网关派）',
    taskTitle: '质疑单机锁无法跨多副本共享配额',
    summary: 'Round 1 反驳：多容器水平扩容时单机限流会放大 N 倍阈值',
    durationSec: '2.1s',
    parallelSpeed: 1,
    streamText:
      '【Round 1 反驳正方】生产环境一旦水平扩展到 4 个副本，进程内锁会导致全局实际 QPS 放宽 4 倍，存在击穿下游风险；建议 Redis Lua 原子脚本。',
    treeActions: [
      { id: 'dc1', kind: 'edit', label: 'Round 1 指出隐患', detail: '~ 多副本扩容导致全局配额放大' },
      { id: 'dc2', kind: 'add', label: '提出替代方案', detail: '+ Redis Lua 分布式原子限流' },
    ],
  },
  {
    id: 'debate-judge',
    character: 'spade',
    roleName: '辩论裁判官 Judge',
    taskTitle: '综合两轮交锋做出折中架构裁决',
    summary: '裁决：抽象统一接口，默认落地单机令牌桶并预留 Redis Lua 后端',
    durationSec: '1.4s',
    parallelSpeed: 1,
    streamText:
      '【终局裁决】正方零依赖优势成立，反方多副本风险真实。裁决采纳正方 Round 2 折中方案：定义统一 `Limiter` 协议，一期落地线程安全单机 `TokenBucket`，二期无缝切换 Redis Lua 实现。',
    treeActions: [
      { id: 'dj1', kind: 'check', label: '审阅两轮交锋', detail: '✓ 采信双方核心论据' },
      { id: 'dj2', kind: 'add', label: '输出终局裁决', detail: '+ 统一协议 + 一期单机/二期分布式' },
    ],
  },
];

const CONSENSUS_STEPS: readonly PipelineAgentStep[] = [
  {
    id: 'cons-1',
    character: 'lightbulb',
    roleName: '架构专家',
    taskTitle: '提出模块拆分与接口协议草案',
    summary: 'Round 1 初稿 → Round 2 吸收安全与性能意见达成 100% 共识',
    durationSec: '2.4s',
    parallelSpeed: 1,
    streamText:
      '【Round 1】建议暴露 `allow(cost)` 与 `remaining()` 两个方法。\n' +
      '【Round 2 共识修正】采纳安全专家建议：移除无锁 `remaining()` 防止竞态误判，统一收敛为原子 `allow()`。',
    treeActions: [
      { id: 'cs1', kind: 'add', label: 'Round 1 提案', detail: '+ 暴露 allow & remaining' },
      { id: 'cs2', kind: 'edit', label: 'Round 2 收敛共识', detail: '~ 移除非原子方法达成一致' },
    ],
  },
  {
    id: 'cons-2',
    character: 'ghost',
    roleName: '安全专家',
    taskTitle: '核验并发竞争与输入防御红线',
    summary: 'Round 1 指出竞态隐患 → Round 2 确认各方已修正，达成共识',
    durationSec: '2.6s',
    parallelSpeed: 0.9,
    streamText:
      '【Round 1】提醒 `cost <= 0` 与时钟回拨可能导致令牌无限刷取。\n' +
      '【Round 2 共识确认】架构与性能专家均已纳入 `monotonic` 与参数强校验，同意定稿！',
    treeActions: [
      { id: 'cs3', kind: 'edit', label: 'Round 1 提出修正', detail: '~ 补充 monotonic 与 cost>0' },
      { id: 'cs4', kind: 'check', label: 'Round 2 签署共识', detail: '✓ 100% 同意最终方案' },
    ],
  },
  {
    id: 'cons-3',
    character: 'crescent',
    roleName: '性能专家',
    taskTitle: '评估锁竞争开销与内存占用',
    summary: 'Round 1 建议无锁优化 → Round 2 认可单锁足够轻量，达成共识',
    durationSec: '2.2s',
    parallelSpeed: 0.95,
    streamText:
      '【Round 1】评估临界区仅含 4 行浮点运算，建议基准压测锁开销。\n' +
      '【Round 2 共识确认】实测单线程/多线程均在微秒级，认可单 `threading.Lock` 为最优平衡，同意定稿！',
    treeActions: [
      { id: 'cs5', kind: 'check', label: 'Round 1 开销评估', detail: '✓ 临界区 <1μs 极轻' },
      { id: 'cs6', kind: 'check', label: 'Round 2 签署共识', detail: '✓ 100% 达成共识收敛' },
    ],
  },
];

/** 头像旁展开的黑白极简「阅读任务纸」微动效（带纯黑白折纸展开与逐行扫描线） */
function ReadingPaperMini({ darkCanvas }: { darkCanvas: boolean }) {
  const fill = darkCanvas ? '#F5F5F5' : '#FFFFFF';
  const stroke = darkCanvas ? '#27272A' : '#18181B';
  const line = darkCanvas ? '#52525B' : '#71717A';

  return (
    <div
      className="pointer-events-none absolute -right-4 -top-2 z-25"
      style={{
        animation: 'cms-bubble-enter 0.32s cubic-bezier(0.22, 1.35, 0.36, 1) forwards',
      }}
    >
      <svg
        width="30"
        height="34"
        viewBox="0 0 30 34"
        fill="none"
        style={{
          filter: darkCanvas
            ? 'drop-shadow(0 4px 8px rgba(0,0,0,0.5))'
            : 'drop-shadow(0 4px 8px rgba(0,0,0,0.14))',
        }}
      >
        <rect
          x="3"
          y="3"
          width="24"
          height="28"
          rx="5"
          fill={fill}
          stroke={stroke}
          strokeWidth="1.4"
        />
        <line x1="8" y1="10" x2="22" y2="10" stroke={line} strokeWidth="1.8" strokeLinecap="round" />
        <line x1="8" y1="16" x2="20" y2="16" stroke={line} strokeWidth="1.8" strokeLinecap="round" />
        <line x1="8" y1="22" x2="16" y2="22" stroke={line} strokeWidth="1.8" strokeLinecap="round" />
        {/* 极简纯黑白扫描阅读游标线 */}
        <line x1="6" y1="10" x2="24" y2="10" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" opacity="0.65">
          <animate attributeName="y1" values="9;23;9" dur="1.1s" repeatCount="indefinite" />
          <animate attributeName="y2" values="9;23;9" dur="1.1s" repeatCount="indefinite" />
        </line>
      </svg>
    </div>
  );
}

interface PlaneFlightSpec {
  id: string;
  from: [number, number];
  to: [number, number];
  delayMs: number;
  arcSign: number;
}

/** 统一圆润黑白纸飞机飞行覆盖层（带机尾短虚线拖尾，零静态线条） */
function MultiPlaneFlightOverlay({
  flights,
  flightKey,
  darkCanvas,
}: {
  flights: PlaneFlightSpec[];
  flightKey: string | null;
  darkCanvas: boolean;
}) {
  const planeRefs = useRef<(SVGGElement | null)[]>([]);
  const trailRefs = useRef<(SVGPathElement | null)[]>([]);

  useEffect(() => {
    if (!flightKey || flights.length === 0) return;
    let raf = 0;
    const start = performance.now();
    const dur = 780;

    const sampleFlight = (f: PlaneFlightSpec, u: number) => {
      const [x0, y0] = f.from;
      const [x3, y3] = f.to;
      const dy = Math.max(40, Math.abs(y3 - y0));
      const arcOut = Math.min(115, 50 + dy * 0.3) * f.arcSign;
      const p1: [number, number] = [x0 + arcOut, y0 + (y3 - y0) * 0.24];
      const p2: [number, number] = [x3 + arcOut * 0.85, y3 - (y3 - y0) * 0.24];
      const mt = 1 - u;
      const x =
        mt * mt * mt * x0 +
        3 * mt * mt * u * p1[0] +
        3 * mt * u * u * p2[0] +
        u * u * u * x3;
      const y =
        mt * mt * mt * y0 +
        3 * mt * mt * u * p1[1] +
        3 * mt * u * u * p2[1] +
        u * u * u * y3;
      const dx =
        3 * mt * mt * (p1[0] - x0) +
        6 * mt * u * (p2[0] - p1[0]) +
        3 * u * u * (x3 - p2[0]);
      const ddy =
        3 * mt * mt * (p1[1] - y0) +
        6 * mt * u * (p2[1] - p1[1]) +
        3 * u * u * (y3 - p2[1]);
      return { x, y, deg: (Math.atan2(ddy, dx) * 180) / Math.PI };
    };

    const tick = (now: number) => {
      let anyRunning = false;

      flights.forEach((f, idx) => {
        const elapsed = now - start - f.delayMs;
        const plane = planeRefs.current[idx];
        const trail = trailRefs.current[idx];
        if (elapsed < 0) {
          anyRunning = true;
          if (plane) plane.style.opacity = '0';
          if (trail) trail.style.opacity = '0';
          return;
        }
        const raw = Math.min(1, elapsed / dur);
        if (raw < 1) anyRunning = true;
        const u = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
        const pos = sampleFlight(f, u);

        if (plane) {
          const scale =
            raw < 0.14
              ? 0.5 + (raw / 0.14) * 0.5
              : raw > 0.85
                ? 1 - ((raw - 0.85) / 0.15) * 0.25
                : 1;
          plane.setAttribute(
            'transform',
            `translate(${pos.x.toFixed(1)} ${pos.y.toFixed(1)}) rotate(${pos.deg.toFixed(1)}) scale(${scale.toFixed(2)})`,
          );
          const fade = raw > 0.88 ? Math.max(0, 1 - (raw - 0.88) / 0.12) : Math.min(1, raw * 8);
          plane.style.opacity = fade.toFixed(2);
        }

        if (trail) {
          const uEnd = Math.max(0, u - 0.05);
          const uStart = Math.max(0, uEnd - 0.26);
          if (uEnd - uStart > 0.02 && raw < 0.94) {
            const pts: string[] = [];
            for (let i = 0; i <= 10; i += 1) {
              const p = sampleFlight(f, uStart + ((uEnd - uStart) * i) / 10);
              pts.push(`${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
            }
            trail.setAttribute('d', pts.join(' '));
            trail.style.opacity = (
              raw > 0.82 ? (1 - (raw - 0.82) / 0.12) * 0.72 : 0.72
            ).toFixed(2);
          } else {
            trail.style.opacity = '0';
          }
        }
      });

      if (anyRunning) {
        raf = window.requestAnimationFrame(tick);
      }
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [flightKey, flights]);

  if (!flightKey || flights.length === 0) return null;

  const mainFill = darkCanvas ? '#F5F5F5' : '#FFFFFF';
  const shadeFill = darkCanvas ? '#D4D4D8' : '#E4E4E7';
  const strokeCol = darkCanvas ? '#27272A' : '#18181B';

  return (
    <svg className="pointer-events-none absolute inset-0 z-30 h-full w-full overflow-visible" fill="none">
      {flights.map((f, idx) => (
        <g key={f.id}>
          <path
            ref={(el) => {
              trailRefs.current[idx] = el;
            }}
            d=""
            stroke={darkCanvas ? '#D4D4D8' : '#27272A'}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeDasharray="4 6"
            style={{ opacity: 0 }}
          />
          <g
            ref={(el) => {
              planeRefs.current[idx] = el;
            }}
            style={{
              opacity: 0,
              filter: darkCanvas
                ? 'drop-shadow(0 6px 10px rgba(0,0,0,0.5))'
                : 'drop-shadow(0 4px 8px rgba(0,0,0,0.16))',
            }}
          >
            <path
              d="M -14 -9 Q 12 -1.5 18 0 Q 12 1.5 -12 10 Q -8 2.5 -7 0 Q -8 -2.5 -14 -9 Z"
              fill={mainFill}
              stroke={strokeCol}
              strokeWidth="1.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <path
              d="M -7 0 L 16 0 Q -2 5 -12 10 Z"
              fill={shadeFill}
              stroke={strokeCol}
              strokeWidth="1"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>
        </g>
      ))}
    </svg>
  );
}

interface SequentialPipelineDemoProps {
  variant: MascotVariant;
  darkCanvas: boolean;
}

export function SequentialPipelineDemo({
  variant,
  darkCanvas,
}: SequentialPipelineDemoProps) {
  const [runMode, setRunMode] = useState<PipelineRunMode>('plan_and_execute');

  // 串行 & 并发状态
  const [statuses, setStatuses] = useState<StepStatus[]>(['done', 'reading', 'pending']);
  const [streamProgress, setStreamProgress] = useState<number[]>([1, 0.35, 0]);
  const [visibleActionCounts, setVisibleActionCounts] = useState<number[]>([3, 1, 0]);

  // 委派模式专属：主控大容器 Manager 状态 + 下级 3 角色状态
  const [managerStatus, setManagerStatus] = useState<StepStatus>('running');
  const [managerStageIdx, setManagerStageIdx] = useState<number>(1);
  const [subStatuses, setSubStatuses] = useState<StepStatus[]>(['done', 'reading', 'pending']);
  const [subProgress, setSubProgress] = useState<number[]>([1, 0.4, 0]);
  const [subActionCounts, setSubActionCounts] = useState<number[]>([3, 1, 0]);

  // 规划模式专属：外层大 Planner 容器状态 + 容器内部 DAG 子节点状态
  const [plannerStatus, setPlannerStatus] = useState<StepStatus>('running');
  const [plannerStageIdx, setPlannerStageIdx] = useState<number>(2);
  const [planChildStatuses, setPlanChildStatuses] = useState<StepStatus[]>(['done', 'done', 'running']);
  const [planChildProgress, setPlanChildProgress] = useState<number[]>([1, 1, 0.62]);
  const [planChildCounts, setPlanChildCounts] = useState<number[]>([3, 3, 2]);

  // 决策 / 辩论 / 共识轮次与状态（共享同一套矩形卡片结构，仅激活方式不同）
  const [collabRoundLabel, setCollabRoundLabel] = useState<string>('');
  const [voteStatuses, setVoteStatuses] = useState<StepStatus[]>(['done', 'done', 'done', 'running']);
  const [voteProgress, setVoteProgress] = useState<number[]>([1, 1, 1, 0.65]);
  const [voteCounts, setVoteCounts] = useState<number[]>([2, 2, 2, 1]);

  const [debateStatuses, setDebateStatuses] = useState<StepStatus[]>(['done', 'running', 'pending']);
  const [debateProgress, setDebateProgress] = useState<number[]>([0.55, 0.7, 0]);
  const [debateCounts, setDebateCounts] = useState<number[]>([1, 2, 0]);

  const [consStatuses, setConsStatuses] = useState<StepStatus[]>(['running', 'running', 'running']);
  const [consProgress, setConsProgress] = useState<number[]>([0.65, 0.7, 0.6]);
  const [consCounts, setConsCounts] = useState<number[]>([1, 1, 1]);

  // 右侧 Git Graph 提交节点默认折叠不展示详细内容，点击后按需展开
  const [expandedGitCommits, setExpandedGitCommits] = useState<Record<string, boolean>>({});
  const [manualExpanded, setManualExpanded] = useState<Record<string, boolean>>({});
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeFlights, setActiveFlights] = useState<{
    key: string | null;
    specs: PlaneFlightSpec[];
  }>({ key: null, specs: [] });

  const listContainerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const avatarRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const measureAvatarById = useCallback((id: string): [number, number] | null => {
    const c = listContainerRef.current;
    const a = avatarRefs.current[id];
    if (!c || !a) return null;
    const cRect = c.getBoundingClientRect();
    const aRect = a.getBoundingClientRect();
    return [
      aRect.left - cRect.left + aRect.width * 0.5,
      aRect.top - cRect.top + aRect.height * 0.5,
    ];
  }, []);

  const toggleCardExpand = useCallback((stepId: string, currentlyOpen: boolean) => {
    setManualExpanded((prev) => ({ ...prev, [stepId]: !currentlyOpen }));
  }, []);

  const focusStepFromTree = useCallback((stepId: string) => {
    setManualExpanded((prev) => ({ ...prev, [stepId]: true }));
    cardRefs.current[stepId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  const toggleGitCommit = useCallback((commitId: string) => {
    setExpandedGitCommits((prev) => ({ ...prev, [commitId]: !prev[commitId] }));
  }, []);

  const switchMode = useCallback(
    (nextMode: PipelineRunMode) => {
      clearTimers();
      setIsPlaying(false);
      setActiveFlights({ key: null, specs: [] });
      setManualExpanded({});
      setExpandedGitCommits({});
      setRunMode(nextMode);
      if (nextMode === 'sequential') {
        setStatuses(['done', 'reading', 'pending']);
        setStreamProgress([1, 0.35, 0]);
        setVisibleActionCounts([3, 1, 0]);
      } else if (nextMode === 'parallel') {
        setStatuses(['running', 'reading', 'running']);
        setStreamProgress([0.75, 0.2, 0.6]);
        setVisibleActionCounts([2, 1, 2]);
      } else if (nextMode === 'hierarchical') {
        setManagerStatus('running');
        setManagerStageIdx(1);
        setSubStatuses(['done', 'reading', 'pending']);
        setSubProgress([1, 0.4, 0]);
        setSubActionCounts([3, 1, 0]);
      } else if (nextMode === 'plan_and_execute') {
        setPlannerStatus('running');
        setPlannerStageIdx(2);
        setPlanChildStatuses(['done', 'done', 'running']);
        setPlanChildProgress([1, 1, 0.62]);
        setPlanChildCounts([3, 3, 2]);
      } else if (nextMode === 'vote') {
        setCollabRoundLabel('计票裁决阶段 · 2:1');
        setVoteStatuses(['done', 'done', 'done', 'running']);
        setVoteProgress([1, 1, 1, 0.65]);
        setVoteCounts([2, 2, 2, 1]);
      } else if (nextMode === 'debate') {
        setCollabRoundLabel('Round 1 · 正反交锋中');
        setDebateStatuses(['done', 'running', 'pending']);
        setDebateProgress([0.55, 0.7, 0]);
        setDebateCounts([1, 2, 0]);
      } else {
        setCollabRoundLabel('Round 1 · 交换观点收敛中');
        setConsStatuses(['running', 'running', 'running']);
        setConsProgress([0.65, 0.7, 0.6]);
        setConsCounts([1, 1, 1]);
      }
    },
    [clearTimers],
  );

  const runDemo = useCallback(
    (modeOverride?: PipelineRunMode) => {
      const mode = modeOverride ?? runMode;
      clearTimers();
      setIsPlaying(true);
      setManualExpanded({});
      setActiveFlights({ key: null, specs: [] });

      const schedule = (ms: number, fn: () => void) => {
        const id = window.setTimeout(fn, ms);
        timersRef.current.push(id);
      };

      if (mode === 'vote') {
        // 决策投票：前 3 名评审员同步激活独立投票 -> 3 架纸飞机同步汇聚飞向底部 Judge 裁决！
        setCollabRoundLabel('阶段 1 · 三方同步独立投票');
        setVoteStatuses(['pending', 'pending', 'pending', 'pending']);
        setVoteProgress([0, 0, 0, 0]);
        setVoteCounts([0, 0, 0, 0]);

        schedule(80, () => {
          const specs: PlaneFlightSpec[] = [];
          VOTE_STEPS.slice(0, 3).forEach((s, idx) => {
            const to = measureAvatarById(s.id);
            if (to) specs.push({ id: `vt-in-${idx}`, from: [to[0] + 110, -20], to, delayMs: idx * 60, arcSign: 0.9 });
          });
          setActiveFlights({ key: `vote-in-${Date.now()}`, specs });
        });
        schedule(720, () => setVoteStatuses(['alert', 'alert', 'alert', 'pending']));
        schedule(1200, () => {
          setActiveFlights({ key: null, specs: [] });
          setVoteStatuses(['reading', 'reading', 'reading', 'pending']);
        });
        schedule(2050, () => setVoteStatuses(['running', 'running', 'running', 'pending']));

        for (let c = 1; c <= 6; c += 1) {
          const r = c / 6;
          schedule(2050 + c * 200, () => {
            setVoteProgress([Math.min(1, r * 1.15), r, Math.min(1, r * 1.05), 0]);
            setVoteCounts([
              Math.min(2, Math.ceil(r * 2.2)),
              Math.min(2, Math.ceil(r * 2)),
              Math.min(2, Math.ceil(r * 2.1)),
              0,
            ]);
          });
        }

        // 3 名评审员同步飞出纸飞机汇聚给 Judge
        schedule(3400, () => {
          setCollabRoundLabel('阶段 2 · 汇票飞向终审裁决官');
          setVoteStatuses(['handoff', 'handoff', 'handoff', 'pending']);
          const toJ = measureAvatarById(VOTE_STEPS[3].id);
          const specs: PlaneFlightSpec[] = [];
          VOTE_STEPS.slice(0, 3).forEach((s, idx) => {
            const from = measureAvatarById(s.id);
            if (from && toJ) specs.push({ id: `vt-j-${idx}`, from, to: toJ, delayMs: idx * 70, arcSign: 1 });
          });
          setActiveFlights({ key: `vote-judge-${Date.now()}`, specs });
        });
        schedule(4250, () => {
          setActiveFlights({ key: null, specs: [] });
          setVoteStatuses(['done', 'done', 'done', 'reading']);
        });
        schedule(5150, () => setVoteStatuses(['done', 'done', 'done', 'running']));
        for (let c = 1; c <= 5; c += 1) {
          const r = c / 5;
          schedule(5150 + c * 200, () => {
            setVoteProgress([1, 1, 1, r]);
            setVoteCounts([2, 2, 2, Math.min(2, Math.ceil(r * 2))]);
          });
        }
        schedule(6300, () => {
          setCollabRoundLabel('裁决完成 · 方案 A (2:1) 胜出');
          setVoteStatuses(['done', 'done', 'done', 'done']);
          setIsPlaying(false);
        });
        return;
      }

      if (mode === 'debate') {
        // 辩论模式：正方立论 -> 飞给反方反驳 -> 反向飞回正方二次激活回击 -> 双方汇总飞给裁判官定夺！
        setCollabRoundLabel('Round 1 · 正方立论');
        setDebateStatuses(['pending', 'pending', 'pending']);
        setDebateProgress([0, 0, 0]);
        setDebateCounts([0, 0, 0]);

        let t = 120;
        schedule(t, () => setDebateStatuses(['alert', 'pending', 'pending']));
        t += 520;
        schedule(t, () => setDebateStatuses(['running', 'pending', 'pending']));
        schedule(t + 450, () => {
          setDebateProgress([0.5, 0, 0]);
          setDebateCounts([1, 0, 0]);
        });
        t += 1050;

        // 正方 -> 反方
        schedule(t, () => {
          setCollabRoundLabel('Round 1 · 正方移交论点给反方');
          setDebateStatuses(['handoff', 'pending', 'pending']);
          const from = measureAvatarById(DEBATE_STEPS[0].id);
          const to = measureAvatarById(DEBATE_STEPS[1].id);
          if (from && to) {
            setActiveFlights({ key: `db-1-${Date.now()}`, specs: [{ id: 'db1', from, to, delayMs: 0, arcSign: 1 }] });
          }
        });
        t += 780;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setCollabRoundLabel('Round 1 · 反方阅读并反驳');
          setDebateStatuses(['done', 'reading', 'pending']);
        });
        t += 850;
        schedule(t, () => setDebateStatuses(['done', 'running', 'pending']));
        schedule(t + 550, () => {
          setDebateProgress([0.5, 1, 0]);
          setDebateCounts([1, 2, 0]);
        });
        t += 1100;

        // 反方 -> 反向飞回正方（触发正方 Round 2 二次激活！）
        schedule(t, () => {
          setCollabRoundLabel('Round 2 · 反方反驳飞回正方');
          setDebateStatuses(['done', 'handoff', 'pending']);
          const from = measureAvatarById(DEBATE_STEPS[1].id);
          const to = measureAvatarById(DEBATE_STEPS[0].id);
          if (from && to) {
            setActiveFlights({ key: `db-2-${Date.now()}`, specs: [{ id: 'db2', from, to, delayMs: 0, arcSign: -0.95 }] });
          }
        });
        t += 780;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setCollabRoundLabel('Round 2 · 正方二次激活回击');
          setDebateStatuses(['reading', 'done', 'pending']);
        });
        t += 820;
        schedule(t, () => setDebateStatuses(['running', 'done', 'pending']));
        schedule(t + 500, () => {
          setDebateProgress([1, 1, 0]);
          setDebateCounts([2, 2, 0]);
        });
        t += 1050;

        // 双方汇总飞向裁判官
        schedule(t, () => {
          setCollabRoundLabel('终局 · 双方记录飞向裁判官');
          setDebateStatuses(['handoff', 'handoff', 'pending']);
          const f0 = measureAvatarById(DEBATE_STEPS[0].id);
          const f1 = measureAvatarById(DEBATE_STEPS[1].id);
          const toJ = measureAvatarById(DEBATE_STEPS[2].id);
          const specs: PlaneFlightSpec[] = [];
          if (f0 && toJ) specs.push({ id: 'dbj0', from: f0, to: toJ, delayMs: 0, arcSign: 1.05 });
          if (f1 && toJ) specs.push({ id: 'dbj1', from: f1, to: toJ, delayMs: 80, arcSign: 0.8 });
          setActiveFlights({ key: `db-j-${Date.now()}`, specs });
        });
        t += 820;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setDebateStatuses(['done', 'done', 'reading']);
        });
        t += 850;
        schedule(t, () => setDebateStatuses(['done', 'done', 'running']));
        schedule(t + 650, () => {
          setDebateProgress([1, 1, 1]);
          setDebateCounts([2, 2, 2]);
        });
        t += 1150;
        schedule(t, () => {
          setCollabRoundLabel('辩论结束 · 裁判官已定稿');
          setDebateStatuses(['done', 'done', 'done']);
          setIsPlaying(false);
        });
        return;
      }

      if (mode === 'consensus') {
        // 共识模式：Round 1 全员同步表态 -> 纸飞机互相交叉传递观点 -> 全员阅读 -> Round 2 再次同步激活达成 100% 共识！
        setCollabRoundLabel('Round 1 · 三方同步提出初版观点');
        setConsStatuses(['pending', 'pending', 'pending']);
        setConsProgress([0, 0, 0]);
        setConsCounts([0, 0, 0]);

        let t = 120;
        schedule(t, () => setConsStatuses(['alert', 'alert', 'alert']));
        t += 550;
        schedule(t, () => setConsStatuses(['running', 'running', 'running']));
        schedule(t + 600, () => {
          setConsProgress([0.5, 0.5, 0.5]);
          setConsCounts([1, 1, 1]);
        });
        t += 1200;

        // 交叉互传纸飞机（0->1, 1->2, 2->0）
        schedule(t, () => {
          setCollabRoundLabel('观点互传 · 纸飞机交叉交换意见');
          setConsStatuses(['handoff', 'handoff', 'handoff']);
          const p0 = measureAvatarById(CONSENSUS_STEPS[0].id);
          const p1 = measureAvatarById(CONSENSUS_STEPS[1].id);
          const p2 = measureAvatarById(CONSENSUS_STEPS[2].id);
          const specs: PlaneFlightSpec[] = [];
          if (p0 && p1) specs.push({ id: 'cs01', from: p0, to: p1, delayMs: 0, arcSign: 0.9 });
          if (p1 && p2) specs.push({ id: 'cs12', from: p1, to: p2, delayMs: 70, arcSign: 0.9 });
          if (p2 && p0) specs.push({ id: 'cs20', from: p2, to: p0, delayMs: 140, arcSign: -1.05 });
          setActiveFlights({ key: `cons-x-${Date.now()}`, specs });
        });
        t += 900;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setCollabRoundLabel('Round 2 · 阅读彼此意见并修正');
          setConsStatuses(['reading', 'reading', 'reading']);
        });
        t += 900;
        schedule(t, () => setConsStatuses(['running', 'running', 'running']));
        schedule(t + 650, () => {
          setConsProgress([1, 1, 1]);
          setConsCounts([2, 2, 2]);
        });
        t += 1200;
        schedule(t, () => {
          setCollabRoundLabel('✓ 100% 达成共识收敛');
          setConsStatuses(['done', 'done', 'done']);
          setIsPlaying(false);
        });
        return;
      }

      if (mode === 'plan_and_execute') {
        // 规划模式：外层大 Planner 先思考规划 -> 飞出 2 架纸飞机给容器内 Layer 1 并发执行 -> 汇合飞向 Layer 2 -> 回传顶部 Planner 定稿
        setPlannerStatus('pending');
        setPlannerStageIdx(0);
        setPlanChildStatuses(['pending', 'pending', 'pending']);
        setPlanChildProgress([0, 0, 0]);
        setPlanChildCounts([0, 0, 0]);

        let t = 120;
        schedule(t, () => setPlannerStatus('alert'));
        t += 560;
        schedule(t, () => {
          setPlannerStatus('running');
          setPlannerStageIdx(0);
        });
        t += 1150;

        // Planner 向容器内 Layer 1 两名成员同步派发纸飞机
        schedule(t, () => {
          setPlannerStatus('handoff');
          setPlannerStageIdx(1);
          const from = measureAvatarById(PLANNER_STEP.id);
          const to0 = measureAvatarById(PLAN_CHILD_STEPS[0].id);
          const to1 = measureAvatarById(PLAN_CHILD_STEPS[1].id);
          const specs: PlaneFlightSpec[] = [];
          if (from && to0) specs.push({ id: 'pl-0', from, to: to0, delayMs: 0, arcSign: -0.75 });
          if (from && to1) specs.push({ id: 'pl-1', from, to: to1, delayMs: 80, arcSign: 0.9 });
          setActiveFlights({ key: `plan-l1-${Date.now()}`, specs });
        });
        t += 820;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setPlannerStatus('running');
          setPlanChildStatuses(['reading', 'reading', 'pending']);
        });
        t += 900;
        schedule(t, () => setPlanChildStatuses(['running', 'running', 'pending']));
        for (let c = 1; c <= 6; c += 1) {
          const r0 = Math.min(1, c / 5);
          const r1 = c / 6;
          schedule(t + c * 210, () => {
            setPlanChildProgress([r0, r1, 0]);
            setPlanChildCounts([Math.min(3, Math.ceil(r0 * 3)), Math.min(3, Math.ceil(r1 * 3)), 0]);
          });
        }
        t += 6 * 210 + 200;

        // Layer 1 两名成员完成并汇合飞向容器内 Layer 2
        schedule(t, () => {
          setPlanChildStatuses(['handoff', 'handoff', 'pending']);
          setPlannerStageIdx(2);
          const from0 = measureAvatarById(PLAN_CHILD_STEPS[0].id);
          const from1 = measureAvatarById(PLAN_CHILD_STEPS[1].id);
          const to2 = measureAvatarById(PLAN_CHILD_STEPS[2].id);
          const specs: PlaneFlightSpec[] = [];
          if (from0 && to2) specs.push({ id: 'pl-0-2', from: from0, to: to2, delayMs: 0, arcSign: -0.7 });
          if (from1 && to2) specs.push({ id: 'pl-1-2', from: from1, to: to2, delayMs: 70, arcSign: 0.7 });
          setActiveFlights({ key: `plan-l2-${Date.now()}`, specs });
        });
        t += 820;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setPlanChildStatuses(['done', 'done', 'reading']);
        });
        t += 900;
        schedule(t, () => setPlanChildStatuses(['done', 'done', 'running']));
        for (let c = 1; c <= 6; c += 1) {
          const r2 = c / 6;
          schedule(t + c * 220, () => {
            setPlanChildProgress([1, 1, r2]);
            setPlanChildCounts([3, 3, Math.min(3, Math.ceil(r2 * 3))]);
          });
        }
        t += 6 * 220 + 200;

        // Layer 2 飞回顶部 Planner 阅读并定稿
        schedule(t, () => {
          setPlanChildStatuses(['done', 'done', 'handoff']);
          const from2 = measureAvatarById(PLAN_CHILD_STEPS[2].id);
          const toP = measureAvatarById(PLANNER_STEP.id);
          if (from2 && toP) {
            setActiveFlights({
              key: `plan-ret-${Date.now()}`,
              specs: [{ id: 'pl-ret', from: from2, to: toP, delayMs: 0, arcSign: -0.95 }],
            });
          }
        });
        t += 800;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setPlanChildStatuses(['done', 'done', 'done']);
          setPlannerStatus('reading');
          setPlannerStageIdx(3);
        });
        t += 880;
        schedule(t, () => {
          setPlannerStatus('done');
          setIsPlaying(false);
        });
        return;
      }

      if (mode === 'hierarchical') {
        // 委派模式：主控大容器先收到任务 -> 按需飞出纸飞机激活下级 #1 -> 阅读文件 -> 编码回传 -> 按需激活下级 #2 -> 下级 #3 全程灰态休眠
        setManagerStatus('pending');
        setManagerStageIdx(0);
        setSubStatuses(['pending', 'pending', 'pending']);
        setSubProgress([0, 0, 0]);
        setSubActionCounts([0, 0, 0]);

        let t = 120;
        schedule(t, () => setManagerStatus('alert'));
        t += 580;
        schedule(t, () => {
          setManagerStatus('running');
          setManagerStageIdx(0);
        });
        t += 1150;

        // 按需委派 #1（安全编码工程师）
        schedule(t, () => {
          setManagerStatus('handoff');
          const from = measureAvatarById(MANAGER_STEP.id);
          const to = measureAvatarById(SUBORDINATE_STEPS[0].id);
          if (from && to) {
            setActiveFlights({
              key: `mgr-to-sub0-${Date.now()}`,
              specs: [{ id: 'mgr-0', from, to, delayMs: 0, arcSign: 1 }],
            });
          }
        });
        t += 780;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setManagerStatus('running');
          setSubStatuses(['reading', 'pending', 'pending']);
        });
        t += 950;
        schedule(t, () => setSubStatuses(['running', 'pending', 'pending']));
        for (let c = 1; c <= 6; c += 1) {
          const ratio = c / 6;
          schedule(t + c * 220, () => {
            setSubProgress((p) => [ratio, p[1], p[2]]);
            setSubActionCounts((a) => [Math.min(3, Math.ceil(ratio * 3)), a[1], a[2]]);
          });
        }
        t += 6 * 220 + 200;

        // 下级 #1 完成后飞回纸飞机给 Manager
        schedule(t, () => {
          setSubStatuses(['handoff', 'pending', 'pending']);
          const from = measureAvatarById(SUBORDINATE_STEPS[0].id);
          const to = measureAvatarById(MANAGER_STEP.id);
          if (from && to) {
            setActiveFlights({
              key: `sub0-to-mgr-${Date.now()}`,
              specs: [{ id: 'ret-0', from, to, delayMs: 0, arcSign: -0.9 }],
            });
          }
        });
        t += 780;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setSubStatuses(['done', 'pending', 'pending']);
          setManagerStatus('reading');
          setManagerStageIdx(1);
        });
        t += 950;

        // Manager 阅读回传后，按需激活 #2（安全代码审查专家）
        schedule(t, () => {
          setManagerStatus('handoff');
          const from = measureAvatarById(MANAGER_STEP.id);
          const to = measureAvatarById(SUBORDINATE_STEPS[1].id);
          if (from && to) {
            setActiveFlights({
              key: `mgr-to-sub1-${Date.now()}`,
              specs: [{ id: 'mgr-1', from, to, delayMs: 0, arcSign: 1 }],
            });
          }
        });
        t += 780;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setManagerStatus('running');
          setSubStatuses(['done', 'reading', 'pending']);
        });
        t += 950;
        schedule(t, () => setSubStatuses(['done', 'running', 'pending']));
        for (let c = 1; c <= 6; c += 1) {
          const ratio = c / 6;
          schedule(t + c * 210, () => {
            setSubProgress((p) => [p[0], ratio, p[2]]);
            setSubActionCounts((a) => [a[0], Math.min(3, Math.ceil(ratio * 3)), a[2]]);
          });
        }
        t += 6 * 210 + 200;

        // 下级 #2 回传给 Manager -> Manager 阅读并汇总定稿（下级 #3 保持灰色未激活休眠）
        schedule(t, () => {
          setSubStatuses(['done', 'handoff', 'pending']);
          const from = measureAvatarById(SUBORDINATE_STEPS[1].id);
          const to = measureAvatarById(MANAGER_STEP.id);
          if (from && to) {
            setActiveFlights({
              key: `sub1-to-mgr-${Date.now()}`,
              specs: [{ id: 'ret-1', from, to, delayMs: 0, arcSign: -0.95 }],
            });
          }
        });
        t += 780;
        schedule(t, () => {
          setActiveFlights({ key: null, specs: [] });
          setSubStatuses(['done', 'done', 'pending']);
          setManagerStatus('reading');
          setManagerStageIdx(2);
        });
        t += 900;
        schedule(t, () => {
          setManagerStatus('done');
          setIsPlaying(false);
        });
        return;
      }

      setStatuses(['pending', 'pending', 'pending']);
      setStreamProgress([0, 0, 0]);
      setVisibleActionCounts([0, 0, 0]);

      if (mode === 'parallel') {
        schedule(80, () => {
          const specs: PlaneFlightSpec[] = [];
          PIPELINE_STEPS.forEach((step, idx) => {
            const target = measureAvatarById(step.id);
            if (!target) return;
            specs.push({
              id: `par-${step.id}`,
              from: [target[0] + 120, -24],
              to: target,
              delayMs: idx * 70,
              arcSign: idx % 2 === 0 ? 1 : 0.75,
            });
          });
          setActiveFlights({ key: `parallel-${Date.now()}`, specs });
        });

        // 纸飞机飞抵头像 -> 同步惊叹 -> 同步展开任务纸阅读 -> 同步流式执行
        schedule(760, () => setStatuses(['alert', 'alert', 'alert']));
        schedule(1280, () => {
          setActiveFlights({ key: null, specs: [] });
          setStatuses(['reading', 'reading', 'reading']);
        });
        schedule(2220, () => setStatuses(['running', 'running', 'running']));

        let maxEnd = 2220;
        PIPELINE_STEPS.forEach((step, idx) => {
          const chunks = 8;
          const stepInterval = Math.round(220 / step.parallelSpeed);
          for (let c = 1; c <= chunks; c += 1) {
            const ratio = c / chunks;
            const at = 2220 + c * stepInterval;
            schedule(at, () => {
              setStreamProgress((prev) => prev.map((p, i) => (i === idx ? ratio : p)));
              const actCount = Math.min(
                step.treeActions.length,
                Math.ceil(ratio * step.treeActions.length),
              );
              setVisibleActionCounts((prev) =>
                prev.map((cnt, i) => (i === idx ? actCount : cnt)),
              );
            });
          }
          const finishAt = 2220 + chunks * stepInterval + 240;
          maxEnd = Math.max(maxEnd, finishAt);
          schedule(finishAt, () => {
            setStatuses((prev) => prev.map((s, i) => (i === idx ? 'done' : s)));
          });
        });

        schedule(maxEnd + 100, () => setIsPlaying(false));
        return;
      }

      // 串行流水线：惊叹 -> 阅读任务纸 -> 思考执行 -> 纸飞机飞向下一头像
      let t = 150;
      PIPELINE_STEPS.forEach((step, idx) => {
        schedule(t, () => {
          setStatuses((prev) => prev.map((s, i) => (i === idx ? 'alert' : s)));
        });
        t += 560;
        schedule(t, () => {
          setStatuses((prev) => prev.map((s, i) => (i === idx ? 'reading' : s)));
        });
        t += 920;
        schedule(t, () => {
          setStatuses((prev) => prev.map((s, i) => (i === idx ? 'running' : s)));
        });

        const chunks = 8;
        for (let c = 1; c <= chunks; c += 1) {
          const ratio = c / chunks;
          schedule(t + c * 200, () => {
            setStreamProgress((prev) => prev.map((p, i) => (i === idx ? ratio : p)));
            const actCount = Math.min(
              step.treeActions.length,
              Math.ceil(ratio * step.treeActions.length),
            );
            setVisibleActionCounts((prev) =>
              prev.map((cnt, i) => (i === idx ? actCount : cnt)),
            );
          });
        }
        t += chunks * 200 + 220;

        if (idx < PIPELINE_STEPS.length - 1) {
          schedule(t, () => {
            setStatuses((prev) => prev.map((s, i) => (i === idx ? 'handoff' : s)));
            const from = measureAvatarById(step.id);
            const to = measureAvatarById(PIPELINE_STEPS[idx + 1].id);
            if (from && to) {
              setActiveFlights({
                key: `seq-${idx}-${Date.now()}`,
                specs: [{ id: `seq-${idx}`, from, to, delayMs: 0, arcSign: 1 }],
              });
            }
          });
          t += 820;
          schedule(t, () => {
            setActiveFlights({ key: null, specs: [] });
            setStatuses((prev) => prev.map((s, i) => (i === idx ? 'done' : s)));
          });
        } else {
          schedule(t, () => {
            setStatuses((prev) => prev.map((s, i) => (i === idx ? 'done' : s)));
            setIsPlaying(false);
          });
        }
      });
    },
    [clearTimers, measureAvatarById, runMode],
  );

  const surfaceCls = darkCanvas
    ? 'cms-stage--dark bg-[#111622] border-white/10 text-slate-100'
    : 'bg-white border-slate-200/90 text-slate-900 shadow-sm';
  const cardBaseCls = darkCanvas
    ? 'bg-[#161c2a] border-white/10'
    : 'bg-white border-slate-200/90';
  const mutedCls = darkCanvas ? 'text-slate-400' : 'text-slate-500';
  const exclFill = darkCanvas ? '#F5F5F5' : '#111111';

  const activeList =
    runMode === 'vote'
      ? VOTE_STEPS
      : runMode === 'debate'
        ? DEBATE_STEPS
        : runMode === 'consensus'
          ? CONSENSUS_STEPS
          : runMode === 'plan_and_execute'
            ? PLAN_CHILD_STEPS
            : runMode === 'hierarchical'
              ? SUBORDINATE_STEPS
              : PIPELINE_STEPS;
  const activeStatuses =
    runMode === 'vote'
      ? voteStatuses
      : runMode === 'debate'
        ? debateStatuses
        : runMode === 'consensus'
          ? consStatuses
          : runMode === 'plan_and_execute'
            ? planChildStatuses
            : runMode === 'hierarchical'
              ? subStatuses
              : statuses;
  const activeProgress =
    runMode === 'vote'
      ? voteProgress
      : runMode === 'debate'
        ? debateProgress
        : runMode === 'consensus'
          ? consProgress
          : runMode === 'plan_and_execute'
            ? planChildProgress
            : runMode === 'hierarchical'
              ? subProgress
              : streamProgress;
  const activeCounts =
    runMode === 'vote'
      ? voteCounts
      : runMode === 'debate'
        ? debateCounts
        : runMode === 'consensus'
          ? consCounts
          : runMode === 'plan_and_execute'
            ? planChildCounts
            : runMode === 'hierarchical'
              ? subActionCounts
              : visibleActionCounts;

  const completedCount = useMemo(
    () => activeStatuses.filter((s) => s === 'done' || s === 'handoff').length,
    [activeStatuses],
  );

  const exprOf = (st: StepStatus): MascotExpression =>
    st === 'alert'
      ? 'alert'
      : st === 'reading'
        ? 'listening'
        : st === 'running'
          ? 'thinking'
          : st === 'handoff'
            ? 'speaking'
            : 'idle';

  const statusTextOf = (st: StepStatus, durationSec: string, isSub = false) => {
    if (st === 'alert') return '! 收到任务';
    if (st === 'reading') return '阅读任务纸…';
    if (st === 'running') return runMode === 'parallel' ? '并发执行中…' : '执行思考中…';
    if (st === 'handoff') return isSub ? '纸飞机回传主控' : '纸飞机交接中';
    if (st === 'done') return `✓ 已完成 · ${durationSec}`;
    return isSub ? '未委派 · 按需休眠' : '未激活 · 等待流向';
  };

  const renderAvatarOverlays = (st: StepStatus) => (
    <>
      {st === 'alert' && (
        <div className="cms-alert-badge" style={{ right: -4, top: -8 }}>
          <div className="cms-alert-badge__inner">
            <svg width="22" height="30" viewBox="0 0 34 46" fill="none">
              <rect x="12" y="4" width="10" height="24" rx="5" fill={exclFill} />
              <circle cx="17" cy="38" r="5.2" fill={exclFill} />
            </svg>
          </div>
        </div>
      )}
      {st === 'reading' && <ReadingPaperMini darkCanvas={darkCanvas} />}
      {st === 'running' && (
        <div
          className="cms-think-bubble"
          style={{ left: 'calc(50% + 12px)', top: -16, transform: 'scale(0.84)' }}
        >
          <div className="cms-think-bubble__pill">
            <span className="cms-think-bubble__dot cms-think-bubble__dot--1" />
            <span className="cms-think-bubble__dot cms-think-bubble__dot--2" />
            <span className="cms-think-bubble__dot cms-think-bubble__dot--3" />
          </div>
        </div>
      )}
    </>
  );

  const mgrActive =
    managerStatus === 'alert' ||
    managerStatus === 'reading' ||
    managerStatus === 'running' ||
    managerStatus === 'handoff';
  const mgrExpanded =
    manualExpanded[MANAGER_STEP.id] !== undefined
      ? manualExpanded[MANAGER_STEP.id]
      : mgrActive || managerStatus === 'done';

  return (
    <section className={`mb-10 rounded-3xl border p-6 transition-colors ${surfaceCls}`}>
      {/* Top Toolbar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex h-6 w-6 items-center justify-center rounded-lg ${
                darkCanvas ? 'bg-white/10 text-white' : 'bg-black/5 text-black'
              }`}
            >
              {runMode === 'vote' ? (
                <Scale className="h-3.5 w-3.5" />
              ) : runMode === 'debate' ? (
                <Gavel className="h-3.5 w-3.5" />
              ) : runMode === 'consensus' ? (
                <Handshake className="h-3.5 w-3.5" />
              ) : runMode === 'plan_and_execute' ? (
                <Compass className="h-3.5 w-3.5" />
              ) : runMode === 'hierarchical' ? (
                <Crown className="h-3.5 w-3.5" />
              ) : runMode === 'parallel' ? (
                <Layers className="h-3.5 w-3.5" />
              ) : (
                <GitBranch className="h-3.5 w-3.5" />
              )}
            </span>
            <h2 className="text-lg font-bold tracking-tight">
              {runMode === 'vote'
                ? 'Vote 多方投票决策演示'
                : runMode === 'debate'
                  ? 'Debate 多轮交替辩论演示'
                  : runMode === 'consensus'
                    ? 'Consensus 交叉共识收敛演示'
                    : runMode === 'plan_and_execute'
                      ? 'Plan & Execute 大容器嵌套规划演示'
                      : runMode === 'hierarchical'
                        ? 'Hierarchical 经理按需委派演示'
                        : runMode === 'parallel'
                          ? 'Parallel 并发执行协作演示'
                          : 'Sequential 串行流水线协作演示'}
            </h2>

            {/* 7 大协作模式全量切换器 */}
            <div
              className={`ml-1 inline-flex flex-wrap rounded-xl p-0.5 ${
                darkCanvas ? 'bg-white/5 border border-white/10' : 'bg-slate-100 border border-slate-200/70'
              }`}
            >
              {(
                [
                  { id: 'sequential', label: '串行' },
                  { id: 'parallel', label: '并发' },
                  { id: 'hierarchical', label: '委派' },
                  { id: 'plan_and_execute', label: '规划' },
                  { id: 'vote', label: '决策' },
                  { id: 'debate', label: '辩论' },
                  { id: 'consensus', label: '共识' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => switchMode(m.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    runMode === m.id
                      ? darkCanvas
                        ? 'bg-white text-black'
                        : 'bg-black text-white'
                      : mutedCls
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <p className={`mt-1.5 text-xs ${mutedCls}`}>
            {runMode === 'vote'
              ? `同款流水线卡片布局 · 并发投票激活：3 名评审员同步激活独立投票，随后 3 架纸飞机同步汇聚飞向底部裁决官计票定夺。${collabRoundLabel ? `（${collabRoundLabel}）` : ''}`
              : runMode === 'debate'
                ? `同款流水线卡片布局 · 往复交替激活：正方立论 → 飞给反方反驳 → 反向飞回正方二次激活回击 → 双方汇合飞给裁判官定稿。${collabRoundLabel ? `（${collabRoundLabel}）` : ''}`
                : runMode === 'consensus'
                  ? `同款流水线卡片布局 · 多轮环状互传激活：全员同步表态 → 纸飞机循环交叉互传 → 全员阅读彼此意见并二次激活达成 100% 共识。${collabRoundLabel ? `（${collabRoundLabel}）` : ''}`
                  : runMode === 'plan_and_execute'
                    ? '嵌套规划模式：大型 Planner 容器在上方统筹全局，其余被规划的执行 Agent 全部排列在 Planner 大容器内部（Layer 1 并行 → Layer 2 汇合），纸飞机在容器内精准流转。'
                    : runMode === 'hierarchical'
                      ? '主控委派模式：顶部主控 Manager 容器更大更具统领感，按需飞出纸飞机激活所需下级（接收后展开任务纸阅读 → 执行 → 纸飞机回传），无需介入的下级保持灰色休眠。'
                      : runMode === 'parallel'
                        ? '同步激活模式：多架黑白纸飞机同时飞向各头像，全员同步阅读任务纸并展开并发执行，先完成先自动折叠。'
                        : '串行流水线模式：从上到下依次激活（感叹号 → 展开任务纸阅读 → 思考流式输出 → 纸飞机飞向下一头像）。'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => runDemo()}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition active:scale-95 ${
              darkCanvas
                ? 'bg-white text-black hover:bg-neutral-200'
                : 'bg-black text-white hover:bg-neutral-800'
            }`}
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {isPlaying
              ? '协作演示进行中…'
              : runMode === 'vote'
                ? '▶ 播放投票决策'
                : runMode === 'debate'
                  ? '▶ 播放多轮辩论'
                  : runMode === 'consensus'
                    ? '▶ 播放共识收敛'
                    : runMode === 'plan_and_execute'
                      ? '▶ 播放规划执行'
                      : runMode === 'hierarchical'
                        ? '▶ 播放按需委派'
                        : runMode === 'parallel'
                          ? '▶ 播放并发执行'
                          : '▶ 播放串行流水线'}
          </button>
          <button
            type="button"
            onClick={() => switchMode(runMode)}
            className={`inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              darkCanvas
                ? 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置
          </button>
        </div>
      </div>

      {/* Main Split Layout: Left Cards + Right Centered Alternating Git Graph */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_430px]">
        {/* LEFT: Agent Containers */}
        <div ref={listContainerRef} className="relative flex flex-col gap-4">
          <MultiPlaneFlightOverlay
            flights={activeFlights.specs}
            flightKey={activeFlights.key}
            darkCanvas={darkCanvas}
          />

          {/* Vote 模式顶部：同一容器内实时票数进度条 */}
          {runMode === 'vote' && (() => {
            // 实时统计已投出选票（vote-1: A, vote-2: A, vote-3: B）
            const voted1 = voteStatuses[0] === 'done' || voteStatuses[0] === 'handoff' || (voteStatuses[0] === 'running' && voteProgress[0] >= 0.8);
            const voted2 = voteStatuses[1] === 'done' || voteStatuses[1] === 'handoff' || (voteStatuses[1] === 'running' && voteProgress[1] >= 0.8);
            const voted3 = voteStatuses[2] === 'done' || voteStatuses[2] === 'handoff' || (voteStatuses[2] === 'running' && voteProgress[2] >= 0.8);
            const votesA = (voted1 ? 1 : 0) + (voted2 ? 1 : 0);
            const votesB = voted3 ? 1 : 0;
            const totalVotes = votesA + votesB;
            const pctA = totalVotes > 0 ? Math.round((votesA / 3) * 100) : 0;
            const pctB = totalVotes > 0 ? Math.round((votesB / 3) * 100) : 0;

            return (
              <div
                className={`rounded-2xl border p-4 transition-colors ${
                  darkCanvas ? 'border-white/15 bg-[#141926]' : 'border-slate-200/90 bg-slate-50/90'
                }`}
              >
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Scale className="h-4 w-4" />
                    <span className="text-xs font-bold">实时票数统计</span>
                  </div>
                  <span className={`font-mono text-[11px] ${mutedCls}`}>
                    已投 {totalVotes}/3 票 {voteStatuses[3] === 'done' ? '· 方案 A 胜出' : ''}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {/* 方案 A 进度条 */}
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <span>方案 A · 单调时钟令牌桶</span>
                        <span className="inline-flex items-center gap-0.5">
                          {voted1 && <ChatMascotAvatar character="lightbulb" variant={variant} size={15} animateEyes={false} />}
                          {voted2 && <ChatMascotAvatar character="ghost" variant={variant} size={15} animateEyes={false} />}
                        </span>
                      </div>
                      <span className="font-mono font-bold">
                        {votesA} 票 ({pctA}%)
                      </span>
                    </div>
                    <div
                      className={`h-2 w-full overflow-hidden rounded-full ${
                        darkCanvas ? 'bg-white/10' : 'bg-slate-200'
                      }`}
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-500 ease-out ${
                          darkCanvas ? 'bg-white' : 'bg-black'
                        }`}
                        style={{ width: `${pctA}%` }}
                      />
                    </div>
                  </div>

                  {/* 方案 B 进度条 */}
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <span>方案 B · 滑动日志窗口</span>
                        <span className="inline-flex items-center gap-0.5">
                          {voted3 && <ChatMascotAvatar character="data" variant={variant} size={15} animateEyes={false} />}
                        </span>
                      </div>
                      <span className="font-mono font-bold">
                        {votesB} 票 ({pctB}%)
                      </span>
                    </div>
                    <div
                      className={`h-2 w-full overflow-hidden rounded-full ${
                        darkCanvas ? 'bg-white/10' : 'bg-slate-200'
                      }`}
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-500 ease-out ${
                          darkCanvas ? 'bg-slate-400' : 'bg-slate-500'
                        }`}
                        style={{ width: `${pctB}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Debate 模式顶部：实时正反交锋势能拔河进度条 */}
          {runMode === 'debate' && (() => {
            // 根据辩论阶段动态计算正方 vs 反方实时支持势能
            let proPct = 50;
            let stageHint = '等待双方开辩';
            if (debateStatuses[2] === 'done') {
              proPct = 58;
              stageHint = '终局裁决：折中采纳（统一协议 + 一期单机）';
            } else if (debateStatuses[2] === 'running' || debateStatuses[2] === 'reading') {
              proPct = 60;
              stageHint = '裁判官正在综合两轮交锋权重…';
            } else if (debateProgress[0] >= 0.9) {
              proPct = 64;
              stageHint = 'Round 2 · 正方提出接口抽象成功扳回优势';
            } else if (debateStatuses[1] === 'running' || debateStatuses[1] === 'done') {
              proPct = 40;
              stageHint = 'Round 1 · 反方直击多副本扩容配额痛点占优';
            } else if (debateStatuses[0] !== 'pending') {
              proPct = 68;
              stageHint = 'Round 1 · 正方立论零依赖微秒级延迟领先';
            }
            const conPct = 100 - proPct;

            return (
              <div
                className={`rounded-2xl border p-4 transition-colors ${
                  darkCanvas ? 'border-white/15 bg-[#141926]' : 'border-slate-200/90 bg-slate-50/90'
                }`}
              >
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Gavel className="h-4 w-4" />
                    <span className="text-xs font-bold">辩论实时势能条</span>
                  </div>
                  <span className={`text-[11px] ${mutedCls}`}>{stageHint}</span>
                </div>

                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    <ChatMascotAvatar character="octopus" variant={variant} size={16} animateEyes={false} />
                    正方（单机锁）
                    <span className="font-mono font-bold">{proPct}%</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-mono font-bold">{conPct}%</span>
                    反方（分布式）
                    <ChatMascotAvatar character="legal" variant={variant} size={16} animateEyes={false} />
                  </span>
                </div>

                {/* 极简黑白双向拔河进度条 */}
                <div
                  className={`relative flex h-2.5 w-full overflow-hidden rounded-full ${
                    darkCanvas ? 'bg-white/15' : 'bg-slate-200'
                  }`}
                >
                  <div
                    className={`h-full transition-all duration-500 ease-out ${
                      darkCanvas ? 'bg-white' : 'bg-black'
                    }`}
                    style={{ width: `${proPct}%` }}
                  />
                  <div
                    className={`h-full transition-all duration-500 ease-out ${
                      darkCanvas ? 'bg-slate-500' : 'bg-slate-400'
                    }`}
                    style={{ width: `${conPct}%` }}
                  />
                  {/* 中线刻度 */}
                  <span
                    aria-hidden
                    className={`pointer-events-none absolute left-1/2 top-0 bottom-0 w-[1.5px] -translate-x-1/2 ${
                      darkCanvas ? 'bg-[#0d111a]' : 'bg-white'
                    }`}
                  />
                </div>
              </div>
            );
          })()}

          {/* Plan & Execute 专属：外层大型 Planner 容器（顶部 Planner，其余所有执行 Agent 嵌套排列在这个大容器内部！） */}
          {runMode === 'plan_and_execute' ? (
            <div
              ref={(el) => {
                cardRefs.current[PLANNER_STEP.id] = el;
              }}
              className={`relative rounded-3xl border-2 p-5 transition-all duration-300 ${
                darkCanvas
                  ? 'border-white/30 bg-[#131826]'
                  : 'border-black/80 bg-slate-50/70 shadow-md'
              }`}
            >
              {/* 大容器顶部：Planner 主规划者 */}
              <div className="flex items-center gap-5 pb-4">
                <div
                  ref={(el) => {
                    avatarRefs.current[PLANNER_STEP.id] = el;
                  }}
                  className="relative flex h-[74px] w-[74px] shrink-0 items-center justify-center"
                >
                  <ChatMascotAvatar
                    character={PLANNER_STEP.character}
                    variant={variant}
                    size={68}
                    expression={exprOf(plannerStatus)}
                    thinking={plannerStatus === 'running'}
                    showStatus={plannerStatus !== 'pending'}
                  />
                  {renderAvatarOverlays(plannerStatus)}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${
                        darkCanvas ? 'bg-white text-black' : 'bg-black text-white'
                      }`}
                    >
                      <Compass className="h-3 w-3" />
                      PLANNER · 规划主容器
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        darkCanvas ? 'bg-white/10 text-slate-200' : 'bg-white text-slate-700 border border-slate-200'
                      }`}
                    >
                      {statusTextOf(plannerStatus, PLANNER_STEP.durationSec)}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-base font-bold tracking-tight">
                    {PLANNER_STEP.taskTitle}
                  </h3>
                  <p className={`mt-1 text-xs leading-relaxed ${mutedCls}`}>
                    {PLANNER_STEP.stages[plannerStageIdx]}
                  </p>
                </div>
              </div>

              {/* 容器内部嵌套区：所有被规划的 Agent 都在这个大容器内部按 DAG 层排列 */}
              <div
                className={`mt-1 rounded-2xl border p-4 ${
                  darkCanvas
                    ? 'border-white/10 bg-[#0d111a]/85'
                    : 'border-slate-200/90 bg-white/85'
                }`}
              >
                {/* Layer 1：并排两列 */}
                <div className={`mb-2 font-mono text-[10px] font-semibold uppercase tracking-wider ${mutedCls}`}>
                  DAG LAYER 01 · 并行前置阶段
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {PLAN_CHILD_STEPS.slice(0, 2).map((step, idx) => {
                    const st = planChildStatuses[idx];
                    const isActive =
                      st === 'alert' || st === 'reading' || st === 'running' || st === 'handoff';
                    const isDone = st === 'done';
                    const isPending = st === 'pending';
                    const isExpanded =
                      manualExpanded[step.id] !== undefined ? manualExpanded[step.id] : isActive;
                    const ratio = planChildProgress[idx] ?? 0;
                    const visibleText = step.streamText.slice(
                      0,
                      Math.max(1, Math.floor(step.streamText.length * ratio)),
                    );

                    return (
                      <div
                        key={step.id}
                        ref={(el) => {
                          cardRefs.current[step.id] = el;
                        }}
                      >
                        <article
                          className={`rounded-2xl border transition-all duration-300 ${
                            isPending
                              ? darkCanvas
                                ? 'border-white/5 bg-[#121620] text-slate-500 grayscale opacity-55'
                                : 'border-slate-200/70 bg-slate-100/80 text-slate-400 grayscale opacity-70'
                              : `${cardBaseCls} ${
                                  isActive
                                    ? darkCanvas
                                      ? 'border-white/45 ring-1 ring-white/20'
                                      : 'border-black/75 ring-1 ring-black/10 shadow-sm'
                                    : ''
                                }`
                          }`}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => toggleCardExpand(step.id, isExpanded)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggleCardExpand(step.id, isExpanded);
                              }
                            }}
                            className="flex cursor-pointer items-center gap-3 px-3.5 py-3 select-none"
                          >
                            <div
                              ref={(el) => {
                                avatarRefs.current[step.id] = el;
                              }}
                              className="relative flex h-11 w-11 shrink-0 items-center justify-center"
                            >
                              <ChatMascotAvatar
                                character={step.character}
                                variant={variant}
                                size={42}
                                expression={exprOf(st)}
                                thinking={st === 'running'}
                                showStatus={isActive || isDone}
                              />
                              {renderAvatarOverlays(st)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-bold">{step.roleName}</span>
                                <span
                                  className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${
                                    isActive
                                      ? darkCanvas
                                        ? 'bg-white text-black'
                                        : 'bg-black text-white'
                                      : darkCanvas
                                        ? 'bg-white/10 text-slate-300'
                                        : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {statusTextOf(st, step.durationSec)}
                                </span>
                              </div>
                              <div className={`mt-0.5 truncate text-[11px] ${mutedCls}`}>
                                {step.taskTitle}
                              </div>
                            </div>
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                            )}
                          </div>
                          {isExpanded && (
                            <div
                              className={`border-t px-3.5 py-3 text-[11px] leading-relaxed ${
                                darkCanvas ? 'border-white/10 bg-black/20' : 'border-slate-100 bg-slate-50/70'
                              }`}
                            >
                              {isPending ? (
                                <span className={mutedCls}>等待 Planner 派发任务纸飞机…</span>
                              ) : st === 'reading' ? (
                                <span className={mutedCls}>正在展开并阅读任务纸…</span>
                              ) : (
                                <div className="whitespace-pre-line">{visibleText}</div>
                              )}
                            </div>
                          )}
                        </article>
                      </div>
                    );
                  })}
                </div>

                {/* Layer 2：汇合执行整行 */}
                <div className={`mb-2 mt-4 font-mono text-[10px] font-semibold uppercase tracking-wider ${mutedCls}`}>
                  DAG LAYER 02 · 汇合落地阶段
                </div>
                {(() => {
                  const step = PLAN_CHILD_STEPS[2];
                  const st = planChildStatuses[2];
                  const isActive =
                    st === 'alert' || st === 'reading' || st === 'running' || st === 'handoff';
                  const isDone = st === 'done';
                  const isPending = st === 'pending';
                  const isExpanded =
                    manualExpanded[step.id] !== undefined ? manualExpanded[step.id] : isActive;
                  const ratio = planChildProgress[2] ?? 0;
                  const visibleText = step.streamText.slice(
                    0,
                    Math.max(1, Math.floor(step.streamText.length * ratio)),
                  );

                  return (
                    <div
                      ref={(el) => {
                        cardRefs.current[step.id] = el;
                      }}
                    >
                      <article
                        className={`rounded-2xl border transition-all duration-300 ${
                          isPending
                            ? darkCanvas
                              ? 'border-white/5 bg-[#121620] text-slate-500 grayscale opacity-55'
                              : 'border-slate-200/70 bg-slate-100/80 text-slate-400 grayscale opacity-70'
                            : `${cardBaseCls} ${
                                isActive
                                  ? darkCanvas
                                    ? 'border-white/45 ring-1 ring-white/20'
                                    : 'border-black/75 ring-1 ring-black/10 shadow-sm'
                                  : ''
                              }`
                        }`}
                      >
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => toggleCardExpand(step.id, isExpanded)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              toggleCardExpand(step.id, isExpanded);
                            }
                          }}
                          className="flex cursor-pointer items-center gap-3.5 px-4 py-3 select-none"
                        >
                          <div
                            ref={(el) => {
                              avatarRefs.current[step.id] = el;
                            }}
                            className="relative flex h-12 w-12 shrink-0 items-center justify-center"
                          >
                            <ChatMascotAvatar
                              character={step.character}
                              variant={variant}
                              size={46}
                              expression={exprOf(st)}
                              thinking={st === 'running'}
                              showStatus={isActive || isDone}
                            />
                            {renderAvatarOverlays(st)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold">{step.roleName}</span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  isActive
                                    ? darkCanvas
                                      ? 'bg-white text-black'
                                      : 'bg-black text-white'
                                    : darkCanvas
                                      ? 'bg-white/10 text-slate-300'
                                      : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {statusTextOf(st, step.durationSec)}
                              </span>
                            </div>
                            <div className={`mt-0.5 truncate text-xs font-semibold`}>
                              {step.taskTitle}
                            </div>
                          </div>
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4 shrink-0" />
                          ) : (
                            <ChevronRight className="h-4 w-4 shrink-0" />
                          )}
                        </div>
                        {isExpanded && (
                          <div
                            className={`border-t px-4 py-3.5 text-xs leading-relaxed ${
                              darkCanvas ? 'border-white/10 bg-black/20' : 'border-slate-100 bg-slate-50/70'
                            }`}
                          >
                            {isPending ? (
                              <span className={mutedCls}>等待 Layer 1 双路产物汇合后激活…</span>
                            ) : st === 'reading' ? (
                              <span className={mutedCls}>正在展开并阅读 Layer 1 汇合任务纸…</span>
                            ) : (
                              <div className="space-y-2.5">
                                <div className="whitespace-pre-line">{visibleText}</div>
                                {step.codeDiff && ratio > 0.45 && (
                                  <pre
                                    className={`overflow-x-auto rounded-xl border p-3 font-mono text-[11px] leading-relaxed ${
                                      darkCanvas
                                        ? 'border-white/10 bg-[#0b0e14] text-slate-200'
                                        : 'border-slate-200 bg-white text-slate-800'
                                    }`}
                                  >
                                    {step.codeDiff}
                                  </pre>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </article>
                    </div>
                  );
                })()}
              </div>
            </div>
          ) : (
            <>
              {/* Hierarchical 模式专属：更大的主控委派 Manager 容器 */}
              {runMode === 'hierarchical' && (
            <div
              ref={(el) => {
                cardRefs.current[MANAGER_STEP.id] = el;
              }}
            >
              <article
                className={`relative rounded-3xl border-2 transition-all duration-300 ${cardBaseCls} ${
                  mgrActive
                    ? darkCanvas
                      ? 'border-white/70 ring-2 ring-white/15'
                      : 'border-black ring-2 ring-black/10 shadow-lg'
                    : darkCanvas
                      ? 'border-white/25'
                      : 'border-slate-300 shadow-sm'
                }`}
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleCardExpand(MANAGER_STEP.id, mgrExpanded)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleCardExpand(MANAGER_STEP.id, mgrExpanded);
                    }
                  }}
                  className="flex cursor-pointer items-center gap-5 px-6 py-5 select-none"
                >
                  {/* 更大的主控头像 (68px) */}
                  <div
                    ref={(el) => {
                      avatarRefs.current[MANAGER_STEP.id] = el;
                    }}
                    className="relative flex h-[74px] w-[74px] shrink-0 items-center justify-center"
                  >
                    <ChatMascotAvatar
                      character={MANAGER_STEP.character}
                      variant={variant}
                      size={68}
                      expression={exprOf(managerStatus)}
                      thinking={managerStatus === 'running'}
                      showStatus={managerStatus !== 'pending'}
                    />
                    {renderAvatarOverlays(managerStatus)}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${
                          darkCanvas ? 'bg-white text-black' : 'bg-black text-white'
                        }`}
                      >
                        <Crown className="h-3 w-3" />
                        MANAGER · 主控委派
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          darkCanvas ? 'bg-white/10 text-slate-200' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {statusTextOf(managerStatus, MANAGER_STEP.durationSec)}
                      </span>
                    </div>
                    <h3 className="mt-2 text-base font-bold tracking-tight">
                      {MANAGER_STEP.taskTitle}
                    </h3>
                    {!mgrExpanded && (
                      <p className={`mt-1 truncate text-xs ${mutedCls}`}>
                        {MANAGER_STEP.summary}
                      </p>
                    )}
                  </div>

                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
                    {mgrExpanded ? (
                      <ChevronDown className="h-4 w-4" />
                    ) : (
                      <ChevronRight className="h-4 w-4" />
                    )}
                  </div>
                </div>

                {mgrExpanded && (
                  <div
                    className={`border-t px-6 py-4 ${
                      darkCanvas ? 'border-white/10 bg-black/20' : 'border-slate-100 bg-slate-50/75'
                    }`}
                  >
                    <p className="text-xs leading-relaxed">
                      {MANAGER_STEP.stages[managerStageIdx]}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {SUBORDINATE_STEPS.map((sub, i) => {
                        const sst = subStatuses[i];
                        const active = sst !== 'pending';
                        return (
                          <span
                            key={sub.id}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-all ${
                              active
                                ? darkCanvas
                                  ? 'bg-white/15 text-white'
                                  : 'bg-black/10 text-black'
                                : darkCanvas
                                  ? 'bg-white/5 text-slate-500'
                                  : 'bg-slate-200/70 text-slate-400'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                active
                                  ? darkCanvas
                                    ? 'bg-white'
                                    : 'bg-black'
                                  : 'bg-slate-400'
                              }`}
                            />
                            {sub.roleName} ·{' '}
                            {sst === 'done'
                              ? '已回传'
                              : sst === 'pending'
                                ? '休眠'
                                : '已激活'}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </article>
            </div>
          )}

          {/* 下级 / 流水线 Agent 矩形卡片列表（委派模式下略微缩进并更紧凑，凸显主次层级） */}
          <div
            className={`flex flex-col ${
              runMode === 'hierarchical' ? 'gap-3 pl-5' : 'gap-4'
            }`}
          >
            {activeList.map((step, idx) => {
              const st = activeStatuses[idx];
              const isActive =
                st === 'alert' || st === 'reading' || st === 'running' || st === 'handoff';
              const isDone = st === 'done';
              const isPending = st === 'pending';

              const isExpanded =
                manualExpanded[step.id] !== undefined
                  ? manualExpanded[step.id]
                  : isActive;

              const ratio = activeProgress[idx] ?? 0;
              const visibleText = step.streamText.slice(
                0,
                Math.max(1, Math.floor(step.streamText.length * ratio)),
              );
              const isCompact = runMode === 'hierarchical';

              return (
                <div
                  key={step.id}
                  ref={(el) => {
                    cardRefs.current[step.id] = el;
                  }}
                  className="relative"
                >
                  <article
                    className={`relative rounded-2xl border transition-all duration-300 ${
                      isPending
                        ? darkCanvas
                          ? 'border-white/5 bg-[#121620] text-slate-500 grayscale opacity-55'
                          : 'border-slate-200/70 bg-slate-100/80 text-slate-400 grayscale opacity-70'
                        : `${cardBaseCls} ${
                            isActive
                              ? darkCanvas
                                ? 'border-white/45 ring-1 ring-white/20'
                                : 'border-black/75 ring-1 ring-black/10 shadow-md'
                              : ''
                          }`
                    }`}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => toggleCardExpand(step.id, isExpanded)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleCardExpand(step.id, isExpanded);
                        }
                      }}
                      className={`flex cursor-pointer items-center gap-4 select-none ${
                        isCompact ? 'px-4 py-3' : 'px-5 py-4'
                      }`}
                    >
                      <div
                        ref={(el) => {
                          avatarRefs.current[step.id] = el;
                        }}
                        className={`relative flex shrink-0 items-center justify-center ${
                          isCompact ? 'h-12 w-12' : 'h-14 w-14'
                        }`}
                      >
                        <ChatMascotAvatar
                          character={step.character}
                          variant={variant}
                          size={isCompact ? 46 : 52}
                          expression={exprOf(st)}
                          thinking={st === 'running'}
                          showStatus={isActive || isDone}
                        />
                        {renderAvatarOverlays(st)}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              darkCanvas
                                ? 'bg-white/10 text-slate-200'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {runMode === 'hierarchical'
                              ? `SUB 0${idx + 1}`
                              : runMode === 'parallel'
                                ? `WORKER 0${idx + 1}`
                                : `STEP 0${idx + 1}`}{' '}
                            · {step.roleName}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              isActive
                                ? darkCanvas
                                  ? 'bg-white text-black'
                                  : 'bg-black text-white'
                                : isDone
                                  ? darkCanvas
                                    ? 'bg-white/10 text-slate-200'
                                    : 'bg-slate-100 text-slate-700'
                                  : darkCanvas
                                    ? 'bg-white/5 text-slate-500'
                                    : 'bg-slate-100 text-slate-400'
                            }`}
                          >
                            {statusTextOf(st, step.durationSec, runMode === 'hierarchical')}
                          </span>
                        </div>

                        <h3 className={`mt-1 truncate font-bold tracking-tight ${isCompact ? 'text-xs' : 'text-sm'}`}>
                          {step.taskTitle}
                        </h3>

                        {!isExpanded && (
                          <p className={`mt-0.5 truncate text-xs ${mutedCls}`}>
                            {isDone
                              ? step.summary
                              : runMode === 'hierarchical'
                                ? '按需待命中，仅当主控 Manager 派发纸飞机时才会被激活…'
                                : '未激活，等待任务流抵达此 Agent…'}
                          </p>
                        )}
                      </div>

                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div
                        className={`border-t px-5 py-4 ${
                          darkCanvas ? 'border-white/10 bg-black/20' : 'border-slate-100 bg-slate-50/70'
                        }`}
                      >
                        {isPending ? (
                          <p className={`text-xs ${mutedCls}`}>
                            当前处于灰色未激活态，等待任务纸飞机送达后自动激活。
                          </p>
                        ) : st === 'reading' ? (
                          <p className={`text-xs font-medium ${mutedCls}`}>
                            正在展开并阅读上游递交的任务纸内容，随后立即开始执行…
                          </p>
                        ) : (
                          <div className="space-y-3">
                            <div className="whitespace-pre-line text-xs leading-relaxed">
                              {visibleText}
                              {st === 'running' && (
                                <span
                                  className={`ml-0.5 inline-block h-3.5 w-1.5 animate-pulse align-middle ${
                                    darkCanvas ? 'bg-white' : 'bg-black'
                                  }`}
                                />
                              )}
                            </div>

                            {step.codeDiff && ratio > 0.45 && (
                              <pre
                                className={`overflow-x-auto rounded-xl border p-3 font-mono text-[11px] leading-relaxed ${
                                  darkCanvas
                                    ? 'border-white/10 bg-[#0b0e14] text-slate-200'
                                    : 'border-slate-200 bg-white text-slate-800'
                                }`}
                              >
                                {step.codeDiff}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                </div>
              );
            })}
          </div>
            </>
          )}
        </div>

        {/* RIGHT: Centered Alternating Git Graph (中轴主干绝对不断线 + 左右交错分支 + 默认紧凑不展示详情) */}
        <aside
          className={`h-fit rounded-2xl border p-4 lg:sticky lg:top-6 ${
            darkCanvas ? 'border-white/10 bg-[#0d111a]' : 'border-slate-200/90 bg-slate-50/80'
          }`}
        >
          <div className="mb-4 flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4" />
              <h3 className="text-sm font-bold">Git 执行提交图</h3>
            </div>
            <span className={`font-mono text-[11px] ${mutedCls}`}>
              {completedCount}/{activeList.length} commits
            </span>
          </div>

          {(() => {
            const branchNameOf = (idx: number): string => {
              if (runMode === 'sequential') return 'main';
              if (runMode === 'vote') return idx < 3 ? `vote-${idx + 1}` : 'main';
              if (runMode === 'debate') return idx === 0 ? 'pro' : idx === 1 ? 'con' : 'main';
              if (runMode === 'consensus') return `peer-${idx + 1}`;
              if (runMode === 'hierarchical') return idx < 2 ? `deleg-${idx + 1}` : 'idle';
              if (runMode === 'plan_and_execute') return idx < 2 ? `dag-l1.${idx + 1}` : 'dag-l2';
              return `par-${idx + 1}`;
            };

            const commitHashOf = (id: string) => {
              let h = 2166136261;
              for (let i = 0; i < id.length; i += 1) {
                h ^= id.charCodeAt(i);
                h = Math.imul(h, 16777619);
              }
              return (h >>> 0).toString(16).padStart(7, '0').slice(0, 6);
            };

            const activeStroke = darkCanvas ? '#F5F5F5' : '#111111';
            const spineStroke = darkCanvas ? 'rgba(255,255,255,0.42)' : '#475569';
            const inactiveStroke = darkCanvas ? 'rgba(255,255,255,0.2)' : '#CBD5E1';

            const allMerged =
              runMode === 'plan_and_execute'
                ? plannerStatus === 'done'
                : runMode === 'hierarchical'
                  ? managerStatus === 'done'
                  : completedCount === activeList.length;

            return (
              <div className="relative">
                {/* 贯穿全程的加粗连续中轴主干线（绝对不断线！） */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute left-1/2 top-3 bottom-5 w-[3.5px] -translate-x-1/2 rounded-full"
                  style={{ backgroundColor: spineStroke }}
                />

                {/* 顶部中心 main 起点节点 */}
                <div className="relative z-10 mb-4 flex flex-col items-center">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full ${
                      darkCanvas ? 'bg-white text-black' : 'bg-black text-white'
                    }`}
                  >
                    <Circle className="h-2 w-2 fill-current" />
                  </span>
                  <span
                    className={`mt-1 rounded-full px-2 py-0.5 font-mono text-[9.5px] font-bold ${
                      darkCanvas
                        ? 'bg-[#161c2a] text-slate-200 border border-white/15'
                        : 'bg-white text-slate-800 border border-slate-200'
                    }`}
                  >
                    main · init
                  </span>
                </div>

                {/* 左右交错 Git 分支提交节点（默认单行极简，不展示详情；点击展开 diff） */}
                <div className="space-y-3">
                  {activeList.map((step, idx) => {
                    const isLeft = idx % 2 === 0;
                    const branchName = branchNameOf(idx);
                    const hash = commitHashOf(step.id);
                    const st = activeStatuses[idx];
                    const isActive =
                      st === 'alert' || st === 'reading' || st === 'running' || st === 'handoff';
                    const isDone = st === 'done';
                    const isPending = st === 'pending';
                    const isOpen = Boolean(expandedGitCommits[step.id]);
                    const shownCount = activeCounts[idx] ?? 0;
                    const isBranch = branchName !== 'main';
                    const forkStroke = isPending ? inactiveStroke : activeStroke;
                    const mergeStroke = isDone ? activeStroke : inactiveStroke;

                    const commitCard = (
                      <div
                        className={`rounded-xl border transition-all duration-200 ${
                          isPending
                            ? darkCanvas
                              ? 'border-white/5 bg-[#121620] text-slate-500 grayscale opacity-55'
                              : 'border-slate-200/70 bg-slate-100/80 text-slate-400 grayscale opacity-65'
                            : darkCanvas
                              ? `bg-[#161c2a] ${isActive ? 'border-white/50' : 'border-white/12'}`
                              : `bg-white ${isActive ? 'border-black/75 shadow-sm' : 'border-slate-200/90'}`
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleGitCommit(step.id)}
                          className="flex w-full items-center gap-1.5 px-2.5 py-2 text-left"
                        >
                          <ChatMascotAvatar
                            character={step.character}
                            variant={variant}
                            size={18}
                            animateEyes={false}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <span
                                className={`rounded px-1 font-mono text-[8.5px] font-bold ${
                                  darkCanvas
                                    ? 'bg-white/12 text-slate-200'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {branchName}
                              </span>
                              <span className={`font-mono text-[9px] ${mutedCls}`}>{hash}</span>
                            </div>
                            <div className="mt-0.5 truncate text-[11px] font-semibold">
                              {step.roleName}
                            </div>
                          </div>
                          <ChevronRight
                            className={`h-3 w-3 shrink-0 transition-transform ${mutedCls} ${
                              isOpen ? 'rotate-90' : ''
                            }`}
                          />
                        </button>

                        {/* 默认不展示详细内容，点击后按需展开 diff */}
                        {isOpen && (
                          <div
                            className={`border-t px-2.5 py-2 text-[10px] ${
                              darkCanvas ? 'border-white/10 bg-black/25' : 'border-slate-100 bg-slate-50/80'
                            }`}
                          >
                            <div className="mb-1.5 flex items-center justify-between">
                              <span className={`font-mono text-[9.5px] ${mutedCls}`}>
                                {isDone ? step.durationSec : isActive ? 'HEAD' : 'wait'}
                              </span>
                              <button
                                type="button"
                                onClick={() => focusStepFromTree(step.id)}
                                className="text-[9.5px] font-semibold underline underline-offset-2"
                              >
                                定位左侧
                              </button>
                            </div>
                            <ul className="space-y-1">
                              {step.treeActions.map((act, aIdx) => (
                                <li
                                  key={act.id}
                                  className={aIdx < shownCount || isDone ? 'opacity-100' : 'opacity-35'}
                                >
                                  <div className="flex items-center gap-1 font-medium">
                                    <span
                                      className={`rounded px-1 font-mono text-[8px] font-bold ${
                                        darkCanvas ? 'bg-white/12 text-white' : 'bg-black/10 text-black'
                                      }`}
                                    >
                                      {act.kind === 'add' ? 'NEW' : act.kind === 'edit' ? 'MOD' : 'CHK'}
                                    </span>
                                    <span className="truncate">{act.label}</span>
                                  </div>
                                  <div className={`truncate font-mono text-[9px] ${mutedCls}`}>
                                    {act.detail}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    );

                    // 中轴 SVG：固定 56x48，中轴严格在 x=28，左侧支点 x=8，右侧支点 x=48，与主干零断缝连接
                    const branchX = !isBranch ? 28 : isLeft ? 8 : 48;

                    return (
                      <div
                        key={step.id}
                        className="relative grid grid-cols-[1fr_56px_1fr] items-center"
                      >
                        {/* 左侧槽 */}
                        <div className="min-w-0">{isLeft && commitCard}</div>

                        {/* 中央 Git 轨道（精准贴合贯通中轴线 x=28） */}
                        <div className="relative z-10 flex items-center justify-center">
                          <svg width="56" height="52" viewBox="0 0 56 52" fill="none" className="overflow-visible">
                            {/* 从中轴分叉弧线到分支点 + 合并回中轴 */}
                            {isBranch ? (
                              <>
                                <path
                                  d={`M 28 0 C 28 11, ${branchX} 9, ${branchX} 26`}
                                  stroke={forkStroke}
                                  strokeWidth="2.2"
                                  strokeDasharray={isPending ? '3 3' : undefined}
                                />
                                <path
                                  d={`M ${branchX} 26 C ${branchX} 43, 28 41, 28 52`}
                                  stroke={mergeStroke}
                                  strokeWidth="2.2"
                                  strokeDasharray={isDone ? undefined : '3 3'}
                                />
                                {/* 短横连接点到卡片边缘 */}
                                <line
                                  x1={branchX}
                                  y1="26"
                                  x2={isLeft ? 0 : 56}
                                  y2="26"
                                  stroke={forkStroke}
                                  strokeWidth="2"
                                  strokeDasharray={isPending ? '2 2' : undefined}
                                />
                              </>
                            ) : (
                              <line
                                x1="28"
                                y1="26"
                                x2={isLeft ? 0 : 56}
                                y2="26"
                                stroke={forkStroke}
                                strokeWidth="2"
                                strokeDasharray={isPending ? '2 2' : undefined}
                              />
                            )}

                            {/* Commit 节点圆点 */}
                            {isActive ? (
                              <>
                                <circle cx={branchX} cy="26" r="7.5" fill={activeStroke} opacity="0.16" />
                                <circle cx={branchX} cy="26" r="4.2" fill={activeStroke} />
                              </>
                            ) : isDone ? (
                              <circle cx={branchX} cy="26" r="4.2" fill={activeStroke} />
                            ) : (
                              <circle
                                cx={branchX}
                                cy="26"
                                r="3.8"
                                fill={darkCanvas ? '#0d111a' : '#f8fafc'}
                                stroke={inactiveStroke}
                                strokeWidth="1.6"
                              />
                            )}
                          </svg>
                        </div>

                        {/* 右侧槽 */}
                        <div className="min-w-0">{!isLeft && commitCard}</div>
                      </div>
                    );
                  })}
                </div>

                {/* 底部中心 HEAD 汇合节点 */}
                <div className={`relative z-10 mt-4 flex flex-col items-center ${allMerged ? '' : 'opacity-50'}`}>
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full transition-colors ${
                      allMerged
                        ? darkCanvas
                          ? 'bg-white text-black'
                          : 'bg-black text-white'
                        : darkCanvas
                          ? 'bg-[#0d111a] border border-white/25 text-slate-500'
                          : 'bg-white border border-slate-300 text-slate-400'
                    }`}
                  >
                    <Check className="h-3 w-3 stroke-[2.5]" />
                  </span>
                  <span className={`mt-1 font-mono text-[9.5px] font-bold ${mutedCls}`}>
                    {allMerged ? 'HEAD · merged' : 'pending merge'}
                  </span>
                </div>
              </div>
            );
          })()}
        </aside>
      </div>
    </section>
  );
}
