import { render, screen } from '@testing-library/react';
import { AgentTeamProcess } from '@/interfaces/database/agent';
import MemberDeck from './member-deck';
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

const buildTeam = (process: AgentTeamProcess): IAgentTeamSummary => ({
  agentId: 'agent-1',
  agentTitle: '测试团队',
  componentId: 'AgentTeam:1',
  process,
  workers: [
    { id: 'w1', name: '财务评审', role: '', agent: { params: {} }, capabilities: [], description: '' },
    { id: 'w2', name: '法务评审', role: '', agent: { params: {} }, capabilities: [], description: '' },
    { id: 'w3', name: '技术评审', role: '', agent: { params: {} }, capabilities: [], description: '' },
    { id: 'w4', name: '业务评审', role: '', agent: { params: {} }, capabilities: [], description: '' },
  ],
  tasks: [],
  judge: '',
  managerLlmId: '',
  maxDelegations: 8,
  maxDepth: 3,
});

const ALL_PROCESSES: AgentTeamProcess[] = [
  'sequential',
  'hierarchical',
  'parallel',
  'vote',
  'debate',
  'consensus',
];

describe('MemberDeck', () => {
  it('renders nothing when no team or empty workers', () => {
    const { container, rerender } = render(
      <MemberDeck team={undefined} cards={[]} running={false} />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <MemberDeck
        team={{ ...buildTeam('vote'), workers: [] }}
        cards={[]}
        running={false}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it.each(ALL_PROCESSES)(
    'renders dedicated formation and all worker cards for %s mode',
    (process) => {
      render(
        <MemberDeck team={buildTeam(process)} cards={[]} running={false} />,
      );

      const deck = screen.getByTestId('member-deck');
      expect(deck).toHaveAttribute('data-process', process);
      expect(
        document.querySelector(`[data-formation="${process}"]`),
      ).toBeInTheDocument();
      expect(screen.getAllByTestId('member-deck-card')).toHaveLength(4);
    },
  );
});
