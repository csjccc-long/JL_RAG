import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUp,
  Check,
  ChevronDown,
  Lock,
  Square,
  Users,
  X,
} from 'lucide-react';
import { AgentTeamProcess } from '@/interfaces/database/agent';
import { AGENT_TEAM_PROCESSES } from '@/pages/agent/form/agent-team-form/interface';
import { PROCESS_ICONS } from './process-menu';

interface GrokPromptBarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  running: boolean;
  disabled?: boolean;
  process?: AgentTeamProcess;
  processSaving?: boolean;
  onProcessChange?: (process: AgentTeamProcess) => void;
  memberCount?: number;
  onOpenMembers?: () => void;
  menuPlacement?: 'up' | 'down';
}

const GrokPromptBar = ({
  value,
  onChange,
  onSubmit,
  onStop,
  running,
  disabled = false,
  process,
  processSaving = false,
  onProcessChange,
  memberCount = 0,
  onOpenMembers,
  menuPlacement = 'up',
}: GrokPromptBarProps) => {
  const { t } = useTranslation();
  const [modeOpen, setModeOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  // 自动根据内容高度伸缩输入框
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(54, el.scrollHeight))}px`;
  }, [value]);

  useEffect(() => {
    if (!modeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!menuWrapRef.current?.contains(e.target as Node)) {
        setModeOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModeOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [modeOpen]);

  const canSend = !disabled && !running && value.trim().length > 0;
  const ActiveIcon = process ? PROCESS_ICONS[process] : undefined;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) onSubmit();
    }
  };

  return (
    <div className="gk-composer-wrap">
      <div className="gk-composer">
        <textarea
          ref={textareaRef}
          rows={1}
          data-testid="grok-task-input"
          className="gk-composer-textarea"
          value={value}
          disabled={disabled}
          placeholder={t('flow.agentTeam.page.taskPlaceholder')}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
        />

        <div className="gk-composer-toolbar">
          <div className="gk-composer-tools">
            {process && onProcessChange ? (
              <div ref={menuWrapRef} className="gk-mode-popover">
                <button
                  type="button"
                  data-testid="process-menu"
                  data-process={process}
                  className="gk-tool-pill gk-tool-pill--process"
                  disabled={running || processSaving}
                  aria-haspopup="menu"
                  aria-expanded={modeOpen}
                  title={
                    running
                      ? t('flow.agentTeam.page.processLocked')
                      : t('flow.agentTeam.page.processHint')
                  }
                  onClick={() => setModeOpen((v) => !v)}
                >
                  {ActiveIcon ? <ActiveIcon size={13} /> : null}
                  <span>{t(`flow.agentTeam.process.${process}.label`)}</span>
                  {running ? (
                    <Lock size={11} className="opacity-70" />
                  ) : (
                    <ChevronDown size={13} className="opacity-75" />
                  )}
                </button>

                {modeOpen && !running ? (
                  <div
                    className="gk-mode-menu"
                    data-placement={menuPlacement}
                    role="menu"
                    aria-label={t('flow.agentTeam.page.processLabel')}
                  >
                    {AGENT_TEAM_PROCESSES.map((item) => {
                      const RowIcon = PROCESS_ICONS[item];
                      const selected = item === process;
                      return (
                        <button
                          key={item}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          data-selected={String(selected)}
                          data-process={item}
                          className="gk-mode-option"
                          onClick={() => {
                            setModeOpen(false);
                            if (item !== process) onProcessChange(item);
                          }}
                        >
                          <span className="gk-mode-option-icon">
                            {RowIcon ? <RowIcon size={14} /> : null}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="gk-mode-option-title">
                              {t(`flow.agentTeam.process.${item}.label`)}
                            </span>
                            <span className="gk-mode-option-desc">
                              {t(`flow.agentTeam.process.${item}.description`)}
                            </span>
                          </span>
                          {selected ? (
                            <Check
                              size={14}
                              className="mt-1 shrink-0 text-[var(--gk-brand)]"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            {onOpenMembers ? (
              <button
                type="button"
                data-testid="grok-members-btn"
                className="gk-tool-pill"
                disabled={disabled}
                onClick={onOpenMembers}
              >
                <Users size={13} />
                <span>成员 · {memberCount}</span>
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {value && !running ? (
              <button
                type="button"
                className="gk-icon-btn !h-7 !w-7"
                title="清空输入"
                aria-label="清空输入"
                onClick={() => onChange('')}
              >
                <X size={13} />
              </button>
            ) : null}

            <span className="gk-composer-shortcut hidden sm:inline">
              Enter 派发 · Shift+Enter 换行
            </span>

            {running ? (
              <button
                type="button"
                data-testid="grok-stop-btn"
                className="gk-stop-btn"
                onClick={onStop}
              >
                <Square size={10} fill="currentColor" />
                <span>{t('flow.agentTeam.page.stop')}</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="grok-run-btn"
                className="gk-send-btn"
                disabled={!canSend}
                aria-label={t('flow.agentTeam.page.run')}
                title={t('flow.agentTeam.page.run')}
                onClick={onSubmit}
              >
                <ArrowUp size={17} strokeWidth={2.3} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default GrokPromptBar;
