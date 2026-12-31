import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, Check, ChevronDown, Loader2, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { AgentTeamProcess, IFlow } from '@/interfaces/database/agent';
import { AGENT_TEAM_PROCESSES } from '@/pages/agent/form/agent-team-form/interface';
import {
  managerBrief,
  seedExpectedText,
  seedTaskText,
} from './utils/apply-process';
import { ChatMascotAvatar } from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import { useCreateTeam } from './hooks/use-create-team';
import { PROCESS_ICONS } from './process-menu';
import './new-team-dialog.css';

const NAME_BASE = 'newTeamDefaultName';

interface NewTeamDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roster: IFlow[];
  /** titles already in use, so a new team does not shadow an existing one */
  taken: string[];
  /** the id of the canvas that was created */
  onCreated: (agentId: string) => void;
}

const NewTeamDialog = ({
  open,
  onOpenChange,
  roster,
  taken,
  onCreated,
}: NewTeamDialogProps) => {
  const { t } = useTranslation();
  const create = useCreateTeam();
  const [title, setTitle] = useState('');
  const [plannerBriefText, setPlannerBriefText] = useState('');
  const [showPlannerPrompt, setShowPlannerPrompt] = useState(false);
  const [process, setProcess] = useState<AgentTeamProcess>('parallel');
  const [picked, setPicked] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const [search, setSearch] = useState('');

  const base = t(`flow.agentTeam.page.${NAME_BASE}`);
  const freshName = useMemo(() => {
    if (!taken.includes(base)) return base;
    let n = 2;
    while (taken.includes(`${base} ${n}`)) n += 1;
    return `${base} ${n}`;
  }, [base, taken]);

  useEffect(() => {
    if (!open) return;
    setTitle(freshName);
    setPlannerBriefText('');
    setShowPlannerPrompt(false);
    setPicked([]);
    setProcess('parallel');
    setTouched(false);
    setSearch('');
    create.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, freshName]);

  const filteredRoster = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter(
      (agent) =>
        (agent.title || agent.id).toLowerCase().includes(q) ||
        (agent.description || '').toLowerCase().includes(q),
    );
  }, [roster, search]);

  const judgeNeedsTwo =
    ['vote', 'debate', 'consensus'].includes(process) && picked.length < 2;
  const nameOk = title.trim().length > 0;
  const crewOk = picked.length > 0 && !judgeNeedsTwo;
  const canSubmit = nameOk && crewOk && !create.isPending;

  const toggle = (id: string) =>
    setPicked((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );

  const submit = () => {
    setTouched(true);
    if (!canSubmit) return;
    const name = title.trim();
    const customBrief = plannerBriefText.trim();
    create.mutate(
      {
        title: name,
        plannerName: `${name} · 规划统筹`,
        process,
        workerIds: picked,
        seed: {
          task: seedTaskText,
          expected: seedExpectedText(),
          manager: customBrief || managerBrief(name),
        },
        prologue: t('flow.agentTeam.page.newTeamPrologue'),
      },
      { onSuccess: (agentId) => onCreated(agentId) },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[660px] rounded-2xl">
        <DialogHeader>
          <DialogTitle>新建协作规划 Bot</DialogTitle>
          <DialogDescription>
            先创建专属的计划与进度跟进 Bot 作为团队主脑，再选择协作模式并指派队员
          </DialogDescription>
        </DialogHeader>

        <div className="nt-body">
          <div className="nt-field">
            <span className="nt-label">
              <span className="nt-step">1</span>
              <span>创建规划统筹 Bot（团队主脑）</span>
              <span className="nt-planner-badge">
                <Bot size={11} />
                <span>计划制定 · 进度跟进</span>
              </span>
            </span>
            <div className="nt-planner-card">
              <ChatMascotAvatar
                seed={`planner:${title || freshName}`}
                size={42}
                className="nt-face"
              />
              <div className="nt-planner-main">
                <input
                  className="nt-input"
                  value={title}
                  placeholder="输入规划 Bot / 协作团队名称，如：研发评审统筹 Bot"
                  onChange={(event) => setTitle(event.target.value)}
                  autoFocus
                />
                <button
                  type="button"
                  className="nt-prompt-toggle"
                  onClick={() => setShowPlannerPrompt((v) => !v)}
                >
                  <span>自定义规划与跟进指令（可选）</span>
                  <ChevronDown
                    size={13}
                    className={
                      showPlannerPrompt ? 'nt-chevron nt-chevron--open' : 'nt-chevron'
                    }
                  />
                </button>
              </div>
            </div>
            {showPlannerPrompt ? (
              <textarea
                className="nt-textarea"
                rows={3}
                value={plannerBriefText}
                placeholder={managerBrief(title.trim() || freshName)}
                onChange={(e) => setPlannerBriefText(e.target.value)}
              />
            ) : null}
            {touched && !nameOk ? (
              <span className="nt-error">
                {t('flow.agentTeam.page.newTeamNameRequired')}
              </span>
            ) : null}
          </div>

          <div className="nt-field">
            <span className="nt-label">
              <span className="nt-step">2</span>
              <span>{t('flow.agentTeam.page.newTeamProcess')}</span>
            </span>
            <div className="nt-chips" role="radiogroup">
              {AGENT_TEAM_PROCESSES.map((item) => {
                const Icon = PROCESS_ICONS[item];
                return (
                  <button
                    key={item}
                    type="button"
                    role="radio"
                    aria-checked={process === item}
                    data-on={process === item}
                    className="nt-chip"
                    onClick={() => setProcess(item)}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t(`flow.agentTeam.process.${item}.label`)}
                  </button>
                );
              })}
            </div>
            <span className="nt-hint">
              {t(`flow.agentTeam.process.${process}.description`)} · 均由规划统筹 Bot 开局制定计划并跟进队员进度
            </span>
          </div>

          <div className="nt-field">
            <span className="nt-label">
              <span className="nt-step">3</span>
              <span>{t('flow.agentTeam.page.newTeamMembers')}</span>
              <em className="nt-count">
                {t('flow.agentTeam.page.newTeamPicked', {
                  count: picked.length,
                })}
              </em>
            </span>

            {roster.length > 4 ? (
              <div className="nt-search-wrap">
                <Search size={13} className="nt-search-icon" />
                <input
                  type="text"
                  className="nt-search-input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索已有智能体…"
                />
              </div>
            ) : null}

            <div className="nt-roster">
              {filteredRoster.map((agent) => {
                const on = picked.includes(agent.id);
                return (
                  <button
                    key={agent.id}
                    type="button"
                    data-on={on}
                    className="nt-agent"
                    aria-pressed={on}
                    onClick={() => toggle(agent.id)}
                  >
                    <ChatMascotAvatar
                      seed={agent.id}
                      size={36}
                      className="nt-face"
                    />
                    <span className="nt-agent-text">
                      <span className="nt-agent-name">
                        {agent.title || agent.id}
                      </span>
                      <span className="nt-agent-desc">
                        {agent.description ||
                          t('flow.agentTeam.page.assignAgent')}
                      </span>
                    </span>
                    <span className="nt-check" aria-hidden>
                      {on ? <Check className="h-3.5 w-3.5" /> : null}
                    </span>
                  </button>
                );
              })}
              {roster.length === 0 ? (
                <p className="nt-hint">
                  {t('flow.agentTeam.page.newTeamNoAgents')}
                </p>
              ) : filteredRoster.length === 0 ? (
                <p className="nt-hint">没有匹配的智能体</p>
              ) : null}
            </div>
            {touched && !crewOk ? (
              <span className="nt-error">
                {judgeNeedsTwo
                  ? t('flow.agentTeam.page.newTeamJudgeNeedsTwo')
                  : t('flow.agentTeam.page.newTeamMembersRequired')}
              </span>
            ) : null}
          </div>

          {create.error ? (
            <p className="nt-error">{t('flow.agentTeam.page.newTeamFailed')}</p>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            variant="transparent"
            onClick={() => onOpenChange(false)}
            disabled={create.isPending}
          >
            {t('flow.agentTeam.page.newTeamCancel')}
          </Button>
          <Button onClick={submit} disabled={!canSubmit}>
            {create.isPending ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Plus className="mr-1 h-4 w-4" />
            )}
            {create.isPending
              ? t('flow.agentTeam.page.newTeamCreating')
              : t('flow.agentTeam.page.newTeamCreate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default NewTeamDialog;
