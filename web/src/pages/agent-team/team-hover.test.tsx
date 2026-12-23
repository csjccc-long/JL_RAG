import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('./team-list', () => ({
  __esModule: true,
  teamKey: (team: { agentId: string; componentId?: string }) =>
    `${team.agentId}:${team.componentId ?? ''}`,
  default: ({
    onSelect,
  }: {
    onSelect: (team: unknown, key: string) => void;
  }) => (
    <button
      type="button"
      data-testid="pick-team"
      onClick={() => onSelect({ agentId: 'agent-1' }, 'agent-1:AgentTeam:1')}
    >
      pick
    </button>
  ),
}));

import TeamHover from './team-hover';

const renderTeamHover = (
  overrides: Partial<ComponentProps<typeof TeamHover>> = {},
) =>
  render(
    <TeamHover
      teams={[]}
      loading={false}
      roster={[]}
      onSelect={jest.fn()}
      onOpenCanvas={jest.fn()}
      onAssign={jest.fn()}
      onRetry={jest.fn()}
      onCreate={jest.fn()}
      {...overrides}
    />,
  );

describe('TeamHover', () => {
  it('stays collapsed on hover and opens on click', () => {
    renderTeamHover();
    expect(screen.queryByTestId('team-hover-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('team-hover-trigger')).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    fireEvent.mouseEnter(screen.getByTestId('team-hover'));
    expect(screen.queryByTestId('team-hover-panel')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('team-hover-trigger'));
    expect(screen.getByTestId('team-hover-panel')).toBeInTheDocument();
    expect(screen.getByTestId('team-hover-trigger')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('stays open when the pointer leaves and closes on Escape', () => {
    renderTeamHover();
    fireEvent.click(screen.getByTestId('team-hover-trigger'));
    expect(screen.getByTestId('team-hover-panel')).toBeInTheDocument();

    fireEvent.mouseLeave(screen.getByTestId('team-hover'));
    expect(screen.getByTestId('team-hover-panel')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('team-hover-panel')).not.toBeInTheDocument();
  });

  it('closes when clicking outside the panel', () => {
    renderTeamHover();
    fireEvent.click(screen.getByTestId('team-hover-trigger'));
    expect(screen.getByTestId('team-hover-panel')).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('team-hover-panel')).not.toBeInTheDocument();
  });

  it('closes after a team is picked', () => {
    const onSelect = jest.fn();
    renderTeamHover({ onSelect });
    fireEvent.click(screen.getByTestId('team-hover-trigger'));
    fireEvent.click(screen.getByTestId('pick-team'));

    expect(onSelect).toHaveBeenCalledWith(
      { agentId: 'agent-1' },
      'agent-1:AgentTeam:1',
    );
    expect(screen.queryByTestId('team-hover-panel')).not.toBeInTheDocument();
  });
});
