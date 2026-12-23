import { fireEvent, render, screen } from '@testing-library/react';
import ExecutionFlowBoard, {
  parseExecutionStages,
} from './execution-flow-board';
import { ITeamBoardCard } from './utils/board';
import { IAgentTeamSummary } from './utils/extract-teams';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('./vote-core-visual', () => ({
  __esModule: true,
  default: () => <div data-testid="vote-core-visual" />,
}));

jest.mock('./vote-kinetic-ring', () => ({
  __esModule: true,
  default: () => <div data-testid="vote-kinetic-ring" />,
}));

jest.mock('@/pages/next-chats/chat/components/chat-mascot-avatar', () => ({
  ChatMascotAvatar: () => <span data-testid="mascot-avatar" />,
}));

const team: IAgentTeamSummary = {
  agentId: 'a1',
  agentTitle: '风控投票组',
  componentId: 'AgentTeam:1',
  process: 'vote',
  workers: [
    { id: 'w1', name: '财务评审', role: 'finance', agent: { params: {} }, capabilities: [], description: '' },
    { id: 'w2', name: '法务评审', role: 'legal', agent: { params: {} }, capabilities: [], description: '' },
    { id: 'w3', name: '技术评审', role: 'tech', agent: { params: {} }, capabilities: [], description: '' },
  ],
  tasks: [],
  judge: '',
  managerLlmId: '',
  maxDelegations: 8,
  maxDepth: 3,
};

describe('parseExecutionStages', () => {
  it('parses JSON vote contract with checklist, evidence, and confidence', () => {
    const parsed = parseExecutionStages({
      task: '评估供应商现金流风险',
      result: JSON.stringify({
        choice: '有条件通过',
        rationale: '近两季度经营性现金流转正，但应收账款周期偏长。',
        checklist: [
          { text: '核验资产负债表', done: true },
          { text: '检查大额担保', done: true },
        ],
        evidence: ['2026Q2 财报第 14 页', '银行授信回函 #882'],
        confidence: 0.86,
      }),
      isDone: true,
    });

    expect(parsed.action).toBe('评估供应商现金流风险');
    expect(parsed.choice).toBe('有条件通过');
    expect(parsed.thought).toContain('经营性现金流转正');
    expect(parsed.checklist).toHaveLength(2);
    expect(parsed.evidence).toHaveLength(2);
    expect(parsed.confidence).toBe(86);
  });

  it('parses markdown bullets, evidence lines, and confidence percentage', () => {
    const parsed = parseExecutionStages({
      task: '审查合同条款',
      result: [
        '核心条款整体合规，违约上限需补充。',
        '- [x] 校验主体资质',
        '- [ ] 确认不可抗力条款',
        '依据：标准采购合同模板 v3.2',
        '置信度：72%',
      ].join('\n'),
      isDone: true,
    });

    expect(parsed.thought).toContain('核心条款整体合规');
    expect(parsed.checklist).toEqual([
      { text: '校验主体资质', done: true },
      { text: '确认不可抗力条款', done: false },
    ]);
    expect(parsed.evidence).toEqual(['标准采购合同模板 v3.2']);
    expect(parsed.confidence).toBe(72);
  });
});

describe('ExecutionFlowBoard', () => {
  it('stays hidden when idle with only plan cards or no execution', () => {
    const planCard: ITeamBoardCard = {
      id: 'plan:0',
      workerId: 'w1',
      workerName: '财务评审',
      role: 'finance',
      task: '计划任务',
      status: 'pending',
      round: 1,
      taskIndex: 0,
      elapsedMs: null,
      error: '',
      result: '',
      source: 'plan',
    };
    const { container } = render(
      <ExecutionFlowBoard team={team} cards={[planCard]} running={false} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('shows waiting indicator immediately when running before first dispatch', () => {
    render(
      <ExecutionFlowBoard
        team={team}
        cards={[]}
        running
        query="调研供应链风险"
      />,
    );
    expect(screen.getByTestId('ef-waiting')).toBeInTheDocument();
    expect(screen.getByText('调研供应链风险')).toBeInTheDocument();
  });

  it('renders only live cards in actual sequence order and toggles collapse', () => {
    const cards: ITeamBoardCard[] = [
      {
        id: 'c1',
        workerId: 'w1',
        workerName: '财务评审',
        role: 'finance',
        task: '评估现金流',
        status: 'done',
        round: 1,
        taskIndex: 0,
        elapsedMs: 1420,
        error: '',
        result: JSON.stringify({
          choice: '通过',
          rationale: '指标健康',
          checklist: ['检查财报'],
          evidence: ['Q2 财报'],
          confidence: 0.91,
        }),
        source: 'live',
      },
      {
        id: 'c2',
        workerId: 'w2',
        workerName: '法务评审',
        role: 'legal',
        task: '审查违约条款',
        status: 'running',
        round: 1,
        taskIndex: 1,
        elapsedMs: null,
        error: '',
        result: '',
        source: 'live',
      },
    ];
    const progress = [
      { id: 'c2', sequence: 1, started_at: 100 },
      { id: 'c1', sequence: 2, started_at: 200 },
    ] as any;

    render(
      <ExecutionFlowBoard
        team={team}
        cards={cards}
        progress={progress}
        running
      />,
    );

    expect(screen.getByTestId('execution-flow-board')).toBeInTheDocument();
    expect(screen.getByTestId('ef-worker-w1')).toBeInTheDocument();
    expect(screen.getByTestId('ef-worker-w2')).toBeInTheDocument();
    // w3 尚未派发，不预先渲染
    expect(screen.queryByTestId('ef-worker-w3')).not.toBeInTheDocument();

    // 按实际 sequence 顺序：w2（sequence=1）排在 w1（sequence=2）前面
    const rows = Array.from(document.querySelectorAll('.ef-row'));
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'ef-worker-w2',
      'ef-worker-w1',
    ]);

    expect(screen.getByText('决策：通过')).toBeInTheDocument();
    expect(screen.getByText('91%')).toBeInTheDocument();
    expect(screen.getByText('高置信')).toBeInTheDocument();
    expect(screen.getByText('Q2 财报')).toBeInTheDocument();

    // 点击 w1 标题可收起
    const w1Btn = screen
      .getByTestId('ef-worker-w1')
      .querySelector('.ef-card-head') as HTMLButtonElement;
    expect(w1Btn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(w1Btn);
    expect(w1Btn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('决策：通过')).not.toBeInTheDocument();
  });
});
