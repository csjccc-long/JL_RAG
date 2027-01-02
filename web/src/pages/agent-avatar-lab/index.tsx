import {
  ChatMascotAvatar,
  getMascotPaletteHex,
  MASCOT_CHARACTERS,
  type MascotCharacter,
  type MascotVariant,
} from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import {
  Check,
  Moon,
  Sparkles,
  Sun,
  Users,
  Zap,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { CollabMotionStage } from './collab-motion-stage';
import { SequentialPipelineDemo } from './sequential-pipeline-demo';

interface CharacterMeta {
  id: MascotCharacter;
  zhName: string;
  roleHint: string;
  gridPos: string;
}

const CHARACTER_META: readonly CharacterMeta[] = [
  { id: 'ops', zhName: '运维红球', roleHint: '调度 / 运维 / 守护', gridPos: 'R0·C0' },
  { id: 'sales', zhName: '玫紫星体', roleHint: '增长 / 销售 / 商务', gridPos: 'R0·C1' },
  { id: 'research', zhName: '翠绿探索者', roleHint: '深度研究 / 检索', gridPos: 'R0·C2' },
  { id: 'support', zhName: '蔚蓝客服', roleHint: '支持 / 答疑 / 协同', gridPos: 'R0·C3' },
  { id: 'inbox', zhName: '紫韵信使', roleHint: '路由 / 分发 / 收件', gridPos: 'R1·C0' },
  { id: 'finance', zhName: '琥珀金算', roleHint: '财务 / 审计 / 核算', gridPos: 'R1·C1' },
  { id: 'legal', zhName: '深蓝法务', roleHint: '法务 / 合规 / 审查', gridPos: 'R1·C2' },
  { id: 'hiring', zhName: '靛蓝伯乐', roleHint: '评估 / 面试 / 选型', gridPos: 'R1·C3' },
  { id: 'travel', zhName: '暖橙行者', roleHint: '规划 / 行程 / 路径', gridPos: 'R2·C0' },
  { id: 'data', zhName: '绯红数析', roleHint: '数据分析 / 指标', gridPos: 'R2·C1' },
  { id: 'design', zhName: '霓虹创想', roleHint: '创意 / 界面 / 设计', gridPos: 'R2·C2' },
  { id: 'billing', zhName: '金橙账务', roleHint: '结算 / 计费 / 成本', gridPos: 'R2·C3' },
  { id: 'lightbulb', zhName: '灵感灯泡', roleHint: '架构师 / 方案构思', gridPos: 'R3·C0' },
  { id: 'cloud', zhName: '幻彩云团', roleHint: '记忆 / 知识 / 同步', gridPos: 'R3·C1' },
  { id: 'octopus', zhName: '青碧章鱼', roleHint: '多任务 / 并发执行', gridPos: 'R3·C2' },
  { id: 'ghost', zhName: '灵动小幽', roleHint: '安全审查 / 漏洞猎手', gridPos: 'R3·C3' },
  { id: 'spade', zhName: '宝蓝黑桃', roleHint: '裁决者 / 终审法官', gridPos: 'R0·C4' },
  { id: 'crescent', zhName: '金月守望', roleHint: '反思 / 总结 / 共识', gridPos: 'R1·C4' },
];

type PreviewState = 'idle' | 'thinking' | 'celebrate';
type DisplayMode = 'fluffy' | 'particles' | 'compare';
type CollabMode =
  | 'sequential'
  | 'parallel'
  | 'hierarchical'
  | 'plan_and_execute'
  | 'vote'
  | 'debate'
  | 'consensus';

const COLLAB_MODES: readonly { id: CollabMode; label: string; desc: string }[] = [
  { id: 'sequential', label: 'Sequential 串行流水线', desc: 'A → B → C 依次接力传递产物与上下文' },
  { id: 'parallel', label: 'Parallel 并行分发', desc: '多个专才同时开工，最后汇合输出' },
  { id: 'hierarchical', label: 'Hierarchical 经理委派', desc: 'Manager 统筹拆解并按需委派给下属 Worker' },
  { id: 'plan_and_execute', label: 'Plan & Execute 规划执行', desc: '先出 DAG 计划，按拓扑层分批执行并写入黑板' },
  { id: 'vote', label: 'Vote 投票决策', desc: '多角色独立作答投票，由 Judge 计票定夺' },
  { id: 'debate', label: 'Debate 多轮辩论', desc: '正反/多视角交锋反驳，最终由裁判官裁决' },
  { id: 'consensus', label: 'Consensus 共识收敛', desc: '多轮交换观点直至收敛达成一致结论' },
];

export default function AgentAvatarLabPage() {
  const [displayMode, setDisplayMode] = useState<DisplayMode>('fluffy');
  const [globalState, setGlobalState] = useState<PreviewState>('idle');
  const [avatarSize, setAvatarSize] = useState<number>(84);
  const [darkCanvas, setDarkCanvas] = useState<boolean>(false);
  const [celebrateTick, setCelebrateTick] = useState<number>(0);
  const [activeThinkingMap, setActiveThinkingMap] = useState<Record<string, boolean>>({});
  const [selectedRoster, setSelectedRoster] = useState<MascotCharacter[]>([
    'lightbulb',
    'octopus',
    'ghost',
    'spade',
  ]);
  const [collabMode, setCollabMode] = useState<CollabMode>('sequential');
  const [copiedHex, setCopiedHex] = useState<string>('');

  const handleCopyHex = useCallback((hex: string) => {
    navigator.clipboard?.writeText(hex).catch(() => {});
    setCopiedHex(hex);
    setTimeout(() => setCopiedHex((prev) => (prev === hex ? '' : prev)), 1200);
  }, []);

  const toggleRoster = useCallback((id: MascotCharacter) => {
    setSelectedRoster((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((item) => item !== id)
          : prev
        : [...prev, id].slice(-6),
    );
  }, []);

  const toggleSingleThinking = useCallback((id: MascotCharacter) => {
    setActiveThinkingMap((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const triggerGlobalCelebrate = useCallback(() => {
    setGlobalState('celebrate');
    setCelebrateTick((n) => n + 1);
    setTimeout(() => {
      setGlobalState((cur) => (cur === 'celebrate' ? 'idle' : cur));
    }, 1400);
  }, []);

  const activeCollabMeta = useMemo(
    () => COLLAB_MODES.find((m) => m.id === collabMode) ?? COLLAB_MODES[0],
    [collabMode],
  );

  const senderId: MascotCharacter = selectedRoster[0] ?? 'lightbulb';
  const receiverId: MascotCharacter = selectedRoster[1] ?? 'ghost';
  const senderMeta = CHARACTER_META.find((c) => c.id === senderId) ?? CHARACTER_META[0];
  const receiverMeta = CHARACTER_META.find((c) => c.id === receiverId) ?? CHARACTER_META[1];

  const pageBg = darkCanvas
    ? 'bg-[#0b0e14] text-slate-100'
    : 'bg-[#f6f8fb] text-slate-900';
  const cardBg = darkCanvas
    ? 'bg-[#141923]/90 border-white/10 hover:border-white/25'
    : 'bg-white border-slate-200/80 hover:border-slate-300 shadow-sm';
  const mutedText = darkCanvas ? 'text-slate-400' : 'text-slate-500';
  const pillBg = darkCanvas
    ? 'bg-white/5 border-white/10'
    : 'bg-white border-slate-200/80 shadow-xs';

  return (
    <div className={`h-screen w-full overflow-y-auto overflow-x-hidden transition-colors duration-300 ${pageBg}`}>
      <div className="mx-auto max-w-[1440px] px-6 py-8">
        {/* Header */}
        <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-500">
              <Sparkles className="h-3.5 w-3.5" />
              Agent Avatar & Collaboration Motion Lab
            </div>
            <h1 className="text-2xl font-bold tracking-tight">
              全量 Agent 头像图鉴（共 {MASCOT_CHARACTERS.length} 款）
            </h1>
            <p className={`mt-1 text-sm ${mutedText}`}>
              完整陈列全部 18 款智能体形象（支持 3D 毛绒 / 粒子矩阵切换、视线跟随、眨眼、思考与庆祝反馈），点击卡片下方按钮可编排进协作模式预览槽。
            </p>
          </div>

          <button
            type="button"
            onClick={() => setDarkCanvas((v) => !v)}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${pillBg}`}
          >
            {darkCanvas ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-indigo-500" />}
            {darkCanvas ? '切换浅色画布' : '切换深色画布'}
          </button>
        </header>

        {/* Control Toolbar */}
        <section
          className={`mb-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 ${pillBg}`}
        >
          {/* Variant switch */}
          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-xs font-medium ${mutedText}`}>材质形态：</span>
            {(
              [
                { id: 'fluffy', label: '3D 毛绒（Agent 默认）' },
                { id: 'particles', label: '密集粒子矩阵' },
                { id: 'compare', label: '双形态并排对比' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDisplayMode(opt.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  displayMode === opt.id
                    ? 'bg-emerald-500 text-white shadow-sm'
                    : darkCanvas
                      ? 'bg-white/5 text-slate-300 hover:bg-white/10'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Global feedback state */}
          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-xs font-medium ${mutedText}`}>全局状态：</span>
            <button
              type="button"
              onClick={() => setGlobalState('idle')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                globalState === 'idle'
                  ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                  : darkCanvas
                    ? 'bg-white/5 text-slate-300 hover:bg-white/10'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              空闲待命
            </button>
            <button
              type="button"
              onClick={() => setGlobalState('thinking')}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                globalState === 'thinking'
                  ? 'bg-indigo-500 text-white'
                  : darkCanvas
                    ? 'bg-white/5 text-slate-300 hover:bg-white/10'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              全员思考态
            </button>
            <button
              type="button"
              onClick={triggerGlobalCelebrate}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-500 transition hover:bg-amber-500/25"
            >
              <Sparkles className="h-3.5 w-3.5" />
              触发完成礼花
            </button>
          </div>

          {/* Size slider */}
          <div className="flex items-center gap-3">
            <span className={`text-xs font-medium ${mutedText}`}>
              尺寸 {avatarSize}px
            </span>
            <input
              type="range"
              min={48}
              max={120}
              step={4}
              value={avatarSize}
              onChange={(e) => setAvatarSize(Number(e.target.value))}
              className="w-28 accent-emerald-500"
            />
          </div>
        </section>

        {/* Sequential Pipeline Layout: Left Vertical Agent Cards + Right Vertical Execution Tree */}
        <SequentialPipelineDemo
          variant={displayMode === 'particles' ? 'particles' : 'fluffy'}
          darkCanvas={darkCanvas}
        />

        {/* Interactive Collaboration Motion & Expression Theater */}
        <CollabMotionStage
          senderId={senderId}
          receiverId={receiverId}
          senderName={`${senderMeta.zhName} (${senderMeta.id})`}
          receiverName={`${receiverMeta.zhName} (${receiverMeta.id})`}
          variant={displayMode === 'particles' ? 'particles' : 'fluffy'}
          darkCanvas={darkCanvas}
        />

        {/* All 18 Agent Avatars Grid */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {CHARACTER_META.map((item, idx) => {
            const palette = getMascotPaletteHex(item.id).slice(0, 3);
            const isThinking = globalState === 'thinking' || Boolean(activeThinkingMap[item.id]);
            const isCelebrating = globalState === 'celebrate';
            const inRoster = selectedRoster.includes(item.id);

            return (
              <article
                key={item.id}
                className={`group relative flex flex-col justify-between rounded-2xl border p-4 transition-all duration-200 ${cardBg}`}
                style={{
                  boxShadow: inRoster
                    ? `0 0 0 1.5px ${palette[0]}66, 0 12px 28px -14px ${palette[0]}55`
                    : undefined,
                }}
              >
                {/* Top meta */}
                <div className="mb-3 flex items-center justify-between text-[11px]">
                  <span className={`font-mono font-semibold ${mutedText}`}>
                    #{String(idx + 1).padStart(2, '0')} · {item.id}
                  </span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                      darkCanvas ? 'bg-white/5 text-slate-400' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {item.gridPos}
                  </span>
                </div>

                {/* Avatar Showcase Stage */}
                <div
                  className="relative my-2 flex min-h-[126px] items-center justify-center rounded-xl transition-colors"
                  style={{
                    background: darkCanvas
                      ? `radial-gradient(circle at 50% 55%, ${palette[0]}24, transparent 72%)`
                      : `radial-gradient(circle at 50% 55%, ${palette[0]}18, transparent 72%)`,
                  }}
                >
                  {displayMode === 'compare' ? (
                    <div className="flex items-center gap-3">
                      <div className="flex flex-col items-center gap-1">
                        <ChatMascotAvatar
                          character={item.id}
                          variant="fluffy"
                          size={Math.min(avatarSize, 76)}
                          thinking={isThinking}
                          showStatus={isThinking}
                          celebrate={isCelebrating}
                          key={`fluffy-${item.id}-${celebrateTick}`}
                        />
                        <span className={`text-[10px] ${mutedText}`}>毛绒</span>
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        <ChatMascotAvatar
                          character={item.id}
                          variant="particles"
                          size={Math.min(avatarSize, 76)}
                          thinking={isThinking}
                          showStatus={isThinking}
                          celebrate={isCelebrating}
                          key={`particles-${item.id}-${celebrateTick}`}
                        />
                        <span className={`text-[10px] ${mutedText}`}>粒子</span>
                      </div>
                    </div>
                  ) : (
                    <ChatMascotAvatar
                      character={item.id}
                      variant={displayMode as MascotVariant}
                      size={avatarSize}
                      thinking={isThinking}
                      showStatus={isThinking}
                      celebrate={isCelebrating}
                      key={`${displayMode}-${item.id}-${celebrateTick}`}
                    />
                  )}
                </div>

                {/* Name & Role Hint */}
                <div className="mt-2">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">{item.zhName}</h2>
                    {isThinking && (
                      <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-400">
                        思考中
                      </span>
                    )}
                  </div>
                  <p className={`mt-0.5 text-xs ${mutedText}`}>{item.roleHint}</p>

                  {/* Palette swatches */}
                  <div className="mt-3 flex items-center gap-1.5">
                    {palette.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => handleCopyHex(hex)}
                        title={`点击复制 ${hex}`}
                        className="group/sw flex items-center gap-1 rounded-md border border-black/5 px-1.5 py-0.5 text-[10px] font-mono transition hover:scale-105"
                        style={{
                          background: darkCanvas ? 'rgba(255,255,255,0.04)' : '#f8fafc',
                        }}
                      >
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: hex }}
                        />
                        <span className={mutedText}>
                          {copiedHex === hex ? (
                            <Check className="inline h-2.5 w-2.5 text-emerald-500" />
                          ) : (
                            hex.replace('#', '')
                          )}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Quick interactive actions */}
                  <div className="mt-3 flex items-center gap-1.5 pt-2 border-t border-black/5 dark:border-white/5">
                    <button
                      type="button"
                      onClick={() => toggleSingleThinking(item.id)}
                      className={`flex-1 rounded-lg py-1 text-[11px] font-medium transition ${
                        activeThinkingMap[item.id]
                          ? 'bg-indigo-500 text-white'
                          : darkCanvas
                            ? 'bg-white/5 text-slate-300 hover:bg-white/10'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {activeThinkingMap[item.id] ? '停止思考' : '单测思考'}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleRoster(item.id)}
                      className={`flex-1 rounded-lg py-1 text-[11px] font-medium transition ${
                        inRoster
                          ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                          : darkCanvas
                            ? 'bg-white/5 text-slate-300 hover:bg-white/10'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {inRoster ? '已选入舞台' : '+ 选入舞台'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </section>

        {/* Collaboration Stage Sandbox (Ready for designing streaming motion & per-avatar feedback) */}
        <section className={`mt-10 rounded-2xl border p-6 ${pillBg}`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-emerald-500" />
              <h2 className="text-base font-semibold">
                多智能体协作编排舞台（动效与反馈设计沙盘）
              </h2>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COLLAB_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCollabMode(m.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    collabMode === m.id
                      ? 'bg-emerald-500 text-white'
                      : darkCanvas
                        ? 'bg-white/5 text-slate-300 hover:bg-white/10'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <p className={`mb-5 text-xs ${mutedText}`}>
            当前模式：<strong className={darkCanvas ? 'text-slate-100' : 'text-slate-800'}>{activeCollabMeta.label}</strong> — {activeCollabMeta.desc}（已选 {selectedRoster.length} 名成员，可在上方图鉴点击「+ 选入舞台」增减角色）
          </p>

          <div
            className={`flex min-h-[168px] flex-wrap items-center justify-center gap-8 rounded-xl border border-dashed p-6 ${
              darkCanvas ? 'border-white/15 bg-black/25' : 'border-slate-300 bg-slate-50/70'
            }`}
          >
            {selectedRoster.map((charId, idx) => {
              const meta = CHARACTER_META.find((c) => c.id === charId)!;
              const palette = getMascotPaletteHex(charId);
              return (
                <div key={charId} className="flex items-center gap-6">
                  <div className="flex flex-col items-center gap-2">
                    <div
                      className="flex h-24 w-24 items-center justify-center rounded-2xl border transition-transform hover:-translate-y-1"
                      style={{
                        borderColor: `${palette[0]}55`,
                        background: darkCanvas
                          ? `radial-gradient(circle at 50% 45%, ${palette[0]}28, rgba(20,25,35,0.9))`
                          : `radial-gradient(circle at 50% 45%, ${palette[0]}1f, #ffffff)`,
                      }}
                    >
                      <ChatMascotAvatar
                        character={charId}
                        variant={displayMode === 'particles' ? 'particles' : 'fluffy'}
                        size={72}
                        thinking={globalState === 'thinking' || Boolean(activeThinkingMap[charId])}
                        showStatus={globalState === 'thinking' || Boolean(activeThinkingMap[charId])}
                        celebrate={globalState === 'celebrate'}
                      />
                    </div>
                    <div className="text-center">
                      <div className="text-xs font-semibold">{meta.zhName}</div>
                      <div className={`font-mono text-[10px] ${mutedText}`}>{meta.id}</div>
                    </div>
                  </div>
                  {collabMode === 'sequential' && idx < selectedRoster.length - 1 && (
                    <div className={`font-mono text-lg ${mutedText}`}>→</div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
