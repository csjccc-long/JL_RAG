import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AgentTeamProcess } from '@/interfaces/database/agent';
import { useAgentTeams } from '@/pages/agent-team/hooks/use-agent-teams';
import { useSetProcess } from '@/pages/agent-team/hooks/use-set-process';
import { useTeamProgress } from '@/pages/agent-team/hooks/use-team-progress';
import { useTeamRun } from '@/pages/agent-team/hooks/use-team-run';
import { teamKey } from '@/pages/agent-team/team-list';
import { IDelegationLike } from '@/pages/agent-team/utils/board';
import { useInChatCollabStore } from './store';

/**
 * Coordinates real backend AgentTeam execution inside the chat page without
 * navigating away to /agent-team.
 */
export function useInChatCollabRunner() {
  const { t } = useTranslation();
  const open = useInChatCollabStore((s) => s.open);
  const phase = useInChatCollabStore((s) => s.phase);
  const query = useInChatCollabStore((s) => s.query);
  const selectedTeamKey = useInChatCollabStore((s) => s.selectedTeamKey);
  const process = useInChatCollabStore((s) => s.process);
  const lanes = useInChatCollabStore((s) => s.lanes);
  const setSelectedTeam = useInChatCollabStore((s) => s.setSelectedTeam);
  const setProcessInStore = useInChatCollabStore((s) => s.setProcess);
  const markRunning = useInChatCollabStore((s) => s.markRunning);
  const syncLiveState = useInChatCollabStore((s) => s.syncLiveState);

  const { teams, loading: teamsLoading } = useAgentTeams();
  const setProcessMutation = useSetProcess();
  const { run, stop, running, taskId, snapshot, answer, error } = useTeamRun();
  const { progress } = useTeamProgress(taskId, running);

  // Track whether this runner has actually started a run for the current session
  const hasStartedRunRef = useRef(false);

  const selectedTeam = useMemo(
    () => teams.find((team) => teamKey(team) === selectedTeamKey),
    [teams, selectedTeamKey],
  );

  // Auto-select preferred team whenever collaboration opens and teams are loaded
  useEffect(() => {
    if (!open || teams.length === 0) return;
    if (selectedTeamKey && selectedTeam && lanes.length > 0) return;

    const preferred =
      selectedTeam ??
      teams.find((team) => team.process === 'hierarchical') ??
      teams[0];
    setSelectedTeam(teamKey(preferred), preferred);
  }, [open, teams, selectedTeamKey, selectedTeam, lanes.length, setSelectedTeam]);

  // Re-initialize lane tasks when a brand-new query triggers collaboration
  const lastQueryRef = useRef('');
  useEffect(() => {
    if (!open || !query || query === lastQueryRef.current) return;
    lastQueryRef.current = query;
    hasStartedRunRef.current = false;
    if (selectedTeam) {
      setSelectedTeam(teamKey(selectedTeam), selectedTeam);
    }
  }, [open, query, selectedTeam, setSelectedTeam]);

  // Sync live backend progress & delegations into the store while running/finishing
  useEffect(() => {
    if (!hasStartedRunRef.current) return;
    const rawDelegations = snapshot?.outputs?.delegations;
    const delegations: IDelegationLike[] = Array.isArray(rawDelegations)
      ? rawDelegations
      : [];
    syncLiveState(progress, delegations, running, answer, error);
  }, [progress, snapshot, running, answer, error, syncLiveState]);

  const handleSelectTeam = useCallback(
    (key: string) => {
      if (running) return;
      const matched = teams.find((item) => teamKey(item) === key);
      if (matched) {
        setSelectedTeam(key, matched);
      }
    },
    [running, teams, setSelectedTeam],
  );

  const handleChangeProcess = useCallback(
    (nextProcess: AgentTeamProcess) => {
      if (running) return;
      setProcessInStore(nextProcess);
    },
    [running, setProcessInStore],
  );

  const handleStartCollaboration = useCallback(async () => {
    if (!selectedTeam || !query.trim() || running) return;

    // Persist changed collaboration mode back to the team canvas before running
    if (selectedTeam.process !== process) {
      try {
        await setProcessMutation.mutateAsync({
          team: selectedTeam,
          process,
          seed: {
            task: (worker) =>
              t('flow.agentTeam.page.seedTask', {
                name: worker.name || worker.id,
              }),
            expected: t('flow.agentTeam.page.seedExpected'),
            manager: t('flow.agentTeam.page.seedManager', {
              name: selectedTeam.agentTitle,
            }),
          },
        });
      } catch {
        // Non-fatal: continue running with existing backend team config
      }
    }

    // Build enriched query carrying the user's explicit per-agent assignments
    const assignmentLines = lanes
      .filter((lane) => lane.task.trim())
      .map((lane, i) => `${i + 1}. [${lane.workerName}] ${lane.task.trim()}`)
      .join('\n');

    const enrichedQuery = assignmentLines
      ? `${query.trim()}\n\n【协作分工要求】\n${assignmentLines}`
      : query.trim();

    hasStartedRunRef.current = true;
    markRunning();
    await run(selectedTeam.agentId, enrichedQuery);
  }, [
    selectedTeam,
    query,
    running,
    process,
    setProcessMutation,
    t,
    lanes,
    markRunning,
    run,
  ]);

  const handleStopCollaboration = useCallback(() => {
    stop();
  }, [stop]);

  return {
    teams,
    teamsLoading,
    selectedTeam,
    running: running || phase === 'running',
    handleSelectTeam,
    handleChangeProcess,
    handleStartCollaboration,
    handleStopCollaboration,
  };
}
