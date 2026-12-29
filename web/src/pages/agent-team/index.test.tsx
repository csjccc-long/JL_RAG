import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockRun = jest.fn();
const mockStop = jest.fn();
const mockSetProcess = jest.fn();
const mockAssign = jest.fn();

let mockSearchParams = new URLSearchParams();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-router', () => ({
  useNavigate: () => jest.fn(),
  useSearchParams: () => [mockSearchParams, jest.fn()],
}));

jest.mock('@/routes', () => ({
  Routes: { Chats: '/chats' },
}));

jest.mock('@/services/agent-service', () => ({
  __esModule: true,
  default: { getAgent: jest.fn(), listAgents: jest.fn() },
  updateAgent: jest.fn(),
}));

jest.mock('@/pages/next-chats/chat/components/chat-mascot-avatar', () => ({
  ChatMascotAvatar: () => <span data-testid="mascot-avatar" />,
}));

jest.mock('./hooks/use-agent-roster', () => ({
  useAgentRoster: () => ({
    roster: [
      { id: 'worker_1', title: '调研员', description: '负责调研' },
      { id: 'worker_2', title: '分析员', description: '负责分析' },
    ],
  }),
}));

jest.mock('./hooks/use-assign-workers', () => ({
  useAssignWorkers: () => ({
    mutate: mockAssign,
    isPending: false,
    error: undefined,
    variables: undefined,
  }),
}));

jest.mock('./hooks/use-set-process', () => ({
  useSetProcess: () => ({
    mutate: mockSetProcess,
    isPending: false,
    error: undefined,
  }),
}));

jest.mock('./hooks/use-create-team', () => ({
  useCreateTeam: () => ({ mutate: jest.fn(), isPending: false, error: undefined }),
}));

const buildTeam = (overrides: Record<string, any> = {}) => ({
  agentId: 'agent-1',
  agentTitle: '供应链团队',
  componentId: 'AgentTeam:1',
  process: 'hierarchical',
  workers: [
    { id: 'worker_1', name: '调研员', role: '', capabilities: [], description: '' },
  ],
  tasks: [
    {
      task: '调研供应商风险',
      worker: 'worker_1',
      context: '',
      expected_output: '',
    },
  ],
  judge: '',
  managerLlmId: 'qwen',
  maxDelegations: 8,
  maxDepth: 3,
  ...overrides,
});

let mockTeams = [buildTeam()];

jest.mock('./hooks/use-agent-teams', () => ({
  useAgentTeams: () => ({
    teams: mockTeams,
    loading: false,
    refetch: jest.fn(),
  }),
}));

jest.mock('./hooks/use-team-progress', () => ({
  useTeamProgress: () => ({ progress: [] }),
}));

jest.mock('./hooks/use-team-run', () => ({
  useTeamRun: () => ({
    run: mockRun,
    stop: mockStop,
    running: false,
    taskId: 'task-1',
    query: '',
    snapshot: undefined,
    answer: '',
    error: '',
  }),
}));

import AgentTeamPage from './index';

describe('AgentTeamPage (Grok Bot Workspace)', () => {
  beforeEach(() => {
    mockRun.mockClear();
    mockStop.mockClear();
    mockSetProcess.mockClear();
    mockAssign.mockClear();
    mockTeams = [buildTeam()];
    mockSearchParams = new URLSearchParams(
      'task=帮我分别调研供应链风险&auto=1',
    );
  });

  it('renders Grok sidebar, center composer, and toggles right Studio board & config panels', () => {
    mockSearchParams = new URLSearchParams();
    render(<AgentTeamPage />);

    // 左侧 Grok 边栏默认展开并渲染团队列表
    expect(screen.getByTestId('grok-sidebar')).toBeInTheDocument();
    expect(screen.getByTestId('team-list')).toBeInTheDocument();

    // 右侧执行看板默认收起，点击顶部看板按钮后展开
    expect(screen.queryByTestId('grok-studio-panel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dispatch-dock-toggle'));
    expect(screen.getByTestId('grok-studio-panel')).toBeInTheDocument();
    expect(screen.getByTestId('dispatch-board')).toBeInTheDocument();

    // 切换至协作调整面板，可调整协作策略与成员
    fireEvent.click(screen.getByTestId('studio-tab-config'));
    expect(screen.getByTestId('grok-config-panel')).toBeInTheDocument();
  });

  it('prefills the task from the url query', () => {
    render(<AgentTeamPage />);
    expect(
      screen.getByDisplayValue('帮我分别调研供应链风险'),
    ).toBeInTheDocument();
  });

  it('auto runs the selected team once when auto=1', async () => {
    render(<AgentTeamPage />);
    await waitFor(() =>
      expect(mockRun).toHaveBeenCalledWith('agent-1', '帮我分别调研供应链风险'),
    );
    expect(mockRun).toHaveBeenCalledTimes(1);
  });

  it('prefers the hierarchical team when the task comes from chat', async () => {
    mockTeams = [
      buildTeam({ agentId: 'agent-parallel', process: 'parallel' }),
      buildTeam({ agentId: 'agent-boss', process: 'hierarchical' }),
    ];
    render(<AgentTeamPage />);
    await waitFor(() =>
      expect(mockRun).toHaveBeenCalledWith('agent-boss', '帮我分别调研供应链风险'),
    );
  });

  it('does not auto run when auto is absent', async () => {
    mockSearchParams = new URLSearchParams('task=帮我分别调研供应链风险');
    render(<AgentTeamPage />);
    await waitFor(() =>
      expect(screen.getByTestId('dispatch-dock-toggle')).toBeInTheDocument(),
    );
    expect(mockRun).not.toHaveBeenCalled();
  });
});
