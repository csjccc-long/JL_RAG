import { RotateCcw, Sparkles, Sun, Moon, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { FluidGhostKeyboard } from './fluid-ghost-keyboard';

/**
 * 独立 3D 复古打字机交互与入场运镜展示页（无后端依赖，无 API 报错干扰）
 * 访问路由：/typewriter-showcase
 */
export default function TypewriterShowcasePage() {
  const [text, setText] = useState('');
  const [replayKey, setReplayKey] = useState(0);
  const [darkStage, setDarkStage] = useState(false);
  const [submittedText, setSubmittedText] = useState<string | null>(null);

  const handleSubmit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setSubmittedText(trimmed);
  };

  return (
    <main
      className={`relative flex min-h-screen w-full flex-col items-center justify-center overflow-x-hidden px-6 py-10 transition-colors duration-300 ${
        darkStage
          ? 'dark bg-[#090d12] text-white'
          : 'bg-[#f4f8f8] text-[#0f172a]'
      }`}
      style={{
        backgroundImage: darkStage
          ? 'radial-gradient(900px 460px at 18% 0%, rgba(0, 190, 180, 0.16), transparent 60%), radial-gradient(760px 420px at 85% 100%, rgba(99, 102, 241, 0.14), transparent 60%)'
          : 'radial-gradient(900px 460px at 18% 0%, rgba(0, 190, 180, 0.13), transparent 60%), radial-gradient(760px 420px at 85% 100%, rgba(56, 189, 248, 0.1), transparent 60%)',
      }}
    >
      {/* 右上角轻盈控制栏：重播入场 / 清空 / 明暗舞台切换 */}
      <div className="fixed right-5 top-5 z-40 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setReplayKey((k) => k + 1)}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
            darkStage
              ? 'border-white/15 bg-white/10 text-white hover:border-[#00beb4] hover:bg-[#00beb4]/20'
              : 'border-slate-900/10 bg-white/80 text-slate-700 hover:border-[#00beb4] hover:text-[#00968e]'
          }`}
        >
          <RotateCcw className="size-3.5" />
          <span>重播入场</span>
        </button>

        {text && (
          <button
            type="button"
            onClick={() => {
              setText('');
              setSubmittedText(null);
            }}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
              darkStage
                ? 'border-white/15 bg-white/10 text-white/80 hover:text-white'
                : 'border-slate-900/10 bg-white/80 text-slate-600 hover:text-slate-900'
            }`}
          >
            <Trash2 className="size-3.5" />
            <span>清空</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setDarkStage((v) => !v)}
          aria-label="切换明暗舞台"
          className={`inline-flex size-8 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
            darkStage
              ? 'border-white/15 bg-white/10 text-amber-300 hover:bg-white/15'
              : 'border-slate-900/10 bg-white/80 text-slate-700 hover:bg-white'
          }`}
        >
          {darkStage ? (
            <Sun className="size-4" />
          ) : (
            <Moon className="size-4" />
          )}
        </button>
      </div>

      {/* 顶部标题与纸带式实时同步输入框 */}
      <div className="relative z-10 flex w-full max-w-[720px] flex-col items-center text-center">
        <span
          className={`mb-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
            darkStage
              ? 'border-[#00beb4]/35 bg-[#00beb4]/12 text-[#5ef2e6]'
              : 'border-[#00beb4]/30 bg-[#00beb4]/10 text-[#008d86]'
          }`}
        >
          <Sparkles className="size-3.5" />
          <span>3D 打字机交互展厅</span>
        </span>

        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          敲击键盘或点击 3D 键帽开始输入
        </h1>

        <div className="mt-5 w-full max-w-[600px]">
          <div
            className={`flex items-center gap-2 rounded-2xl border px-4 py-3 shadow-sm transition-colors ${
              darkStage
                ? 'border-white/15 bg-white/[0.06] focus-within:border-[#00beb4]'
                : 'border-slate-900/10 bg-white/90 focus-within:border-[#00beb4]'
            }`}
          >
            <input
              type="text"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (submittedText) setSubmittedText(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSubmit();
              }}
              placeholder="在此输入或直接敲击键盘 / 点击下方 3D 键帽..."
              className={`w-full bg-transparent text-sm outline-none ${
                darkStage
                  ? 'text-white placeholder:text-white/40'
                  : 'text-slate-800 placeholder:text-slate-400'
              }`}
            />
            <button
              type="button"
              onClick={handleSubmit}
              className="shrink-0 rounded-xl bg-[#00beb4] px-3.5 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
            >
              检索
            </button>
          </div>

          {submittedText && (
            <p className="mt-2 text-xs text-[#00beb4]">
              已触发检索指令：「{submittedText}」
            </p>
          )}
        </div>
      </div>

      {/* 3D 复古打字机主舞台（落位视觉宽度精确对齐上方 600px 输入框，紧凑贴近） */}
      <div className="relative z-10 -mt-3 w-full max-w-[1020px] overflow-visible">
        <FluidGhostKeyboard
          key={replayKey}
          value={text}
          targetVisualWidth={600}
          onChange={(next) => {
            setText(next);
            if (submittedText) setSubmittedText(null);
          }}
          onSubmit={handleSubmit}
        />
      </div>
    </main>
  );
}
