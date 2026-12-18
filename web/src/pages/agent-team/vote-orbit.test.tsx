import { render, screen } from '@testing-library/react';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// jsdom 没有 WebGL；中心核心与外圈 3D 旋转块环只验证挂载位置，不加载 three 的 ESM 包。
jest.mock('./vote-core-visual', () => ({
  __esModule: true,
  default: () => <div data-testid="vote-core-visual" />,
}));

jest.mock('./vote-kinetic-ring', () => ({
  __esModule: true,
  default: ({
    running,
    agentCount,
  }: {
    running?: boolean;
    agentCount?: number;
  }) => (
    <div
      data-testid="vote-kinetic-ring"
      data-running={String(Boolean(running))}
      data-agent-count={String(agentCount ?? 0)}
    />
  ),
}));

import VoteOrbit, { buildVoteAgents, voteAgentStatus } from './vote-orbit';
import { ITeamBoardCard } from './utils/board';

const worker = (id: string, name: string) => ({
  id,
  name,
  agent: { params: {} },
});

const card = (
  workerId: string,
  status: ITeamBoardCard['status'],
): ITeamBoardCard => ({
  id: `${workerId}-${status}`,
  workerId,
  workerName: workerId,
  role: '',
  task: '评审供应商风险',
  status,
  round: 1,
  taskIndex: 0,
  elapsedMs: null,
  error: '',
  result: '',
  source: 'live',
});

describe('voteAgentStatus', () => {
  it('running 卡优先，失败次之', () => {
    expect(
      voteAgentStatus({
        cards: [card('w1', 'running'), card('w1', 'failed')],
        running: true,
      }),
    ).toBe('running');
    expect(
      voteAgentStatus({
        cards: [card('w1', 'done'), card('w1', 'failed')],
        running: true,
      }),
    ).toBe('failed');
  });

  it('自己的票投完但整队还在跑 = 等待结果，整队停下 = 已完成', () => {
    const cards = [card('w1', 'done')];
    expect(voteAgentStatus({ cards, running: true })).toBe('waitingResult');
    expect(voteAgentStatus({ cards, running: false })).toBe('done');
  });

  it('没有任务或还没轮到自己时都在等待任务', () => {
    expect(voteAgentStatus({ cards: [], running: true })).toBe('waiting');
    expect(
      voteAgentStatus({ cards: [card('w1', 'pending')], running: false }),
    ).toBe('waiting');
  });
});

describe('buildVoteAgents', () => {
  it('以队伍名单为准，没分到任务的人也留在盘上', () => {
    const agents = buildVoteAgents({
      workers: [worker('w1', '财务评审'), worker('w2', '法务评审')],
      cards: [card('w1', 'done')],
      running: false,
    });

    expect(agents).toHaveLength(2);
    expect(agents[0]).toMatchObject({ name: '财务评审', status: 'done' });
    expect(agents[1]).toMatchObject({ name: '法务评审', status: 'waiting' });
  });

  it('没有 workers 时用看板里出现的成员兜底', () => {
    const agents = buildVoteAgents({
      workers: [],
      cards: [card('w1', 'running')],
      running: true,
    });

    expect(agents).toEqual([
      expect.objectContaining({
        workerId: 'w1',
        name: 'w1',
        status: 'running',
      }),
    ]);
  });
});

describe('VoteOrbit', () => {
  const workers = [
    worker('w1', '财务评审'),
    worker('w2', '法务评审'),
    worker('w3', '技术评审'),
    worker('w4', '业务评审'),
  ];
  const cards = [
    card('w1', 'running'),
    card('w2', 'done'),
    card('w3', 'pending'),
    card('w4', 'failed'),
  ];

  it('调度盘有 4 个成员端口和 28 个背景端点，连线分深浅两层', () => {
    render(<VoteOrbit workers={workers} cards={cards} running />);

    expect(screen.getByTestId('vote-disc')).toBeInTheDocument();
    expect(screen.getByTestId('vote-core-visual')).toBeInTheDocument();
    expect(screen.getByTestId('vote-ring')).toBeInTheDocument();
    expect(
      screen.getByTestId('vote-ring').querySelectorAll('line'),
    ).toHaveLength(0);
    expect(screen.getByTestId('vote-particles')).toBeInTheDocument();
    expect(screen.getAllByTestId('vote-background-port')).toHaveLength(28);
    const nodeCount = workers.length + 28;
    const links = screen.getAllByTestId('vote-link');
    expect(links).toHaveLength(nodeCount * (nodeCount - 1));
    const upper = links.filter(
      (link) => link.getAttribute('data-layer') === 'upper',
    );
    const base = links.filter(
      (link) => link.getAttribute('data-layer') === 'base',
    );
    expect(upper).toHaveLength(236);
    expect(base).toHaveLength(756);
    expect(
      Number(upper[0].getAttribute('stroke-opacity')),
    ).toBeGreaterThan(Number(base[0].getAttribute('stroke-opacity')));

    const kineticRing = screen.getByTestId('vote-kinetic-ring');
    expect(kineticRing).toBeInTheDocument();
    expect(kineticRing).toHaveAttribute('data-running', 'true');
    expect(kineticRing).toHaveAttribute('data-agent-count', '4');

    // 向实际实体节点汇入的网线脉冲层已渲染，且不影响原有 vote-link 数量统计
    expect(screen.getByTestId('vote-link-pulses')).toBeInTheDocument();
    expect(screen.getAllByTestId('vote-link-pulse').length).toBeGreaterThan(0);

    // 圆环上的旧成员卡片已移除，改为外圈 3D 动力学旋转块环
    expect(screen.queryByTestId('vote-agent-w1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('vote-agent-w2')).not.toBeInTheDocument();
    expect(screen.queryByTestId('vote-agent-w3')).not.toBeInTheDocument();
    expect(screen.queryByTestId('vote-agent-w4')).not.toBeInTheDocument();
  });

  it('运行结束后外圈旋转块环同步切回待机速度状态', () => {
    const { rerender } = render(
      <VoteOrbit workers={workers} cards={cards} running />,
    );
    expect(screen.getByTestId('vote-kinetic-ring')).toHaveAttribute(
      'data-running',
      'true',
    );

    rerender(<VoteOrbit workers={workers} cards={cards} running={false} />);
    expect(screen.getByTestId('vote-kinetic-ring')).toHaveAttribute(
      'data-running',
      'false',
    );
  });
});
