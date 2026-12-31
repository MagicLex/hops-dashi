// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type FunctionComponent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import scorePanel from 'src/front-components/score-panel.front-component';

const { queryMock, selectedRecordIdsMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  selectedRecordIdsMock: vi.fn(),
}));

vi.mock('twenty-sdk/front-component', () => ({
  useSelectedRecordIds: selectedRecordIdsMock,
  useTranslate: () => ({
    locale: 'en',
    t: (message: string, values?: Record<string, string>) =>
      message.replace(/\{(\w+)\}/g, (_, key: string) => values?.[key] ?? ''),
  }),
}));

vi.mock('twenty-client-sdk/core', () => ({
  CoreApiClient: class {
    query = queryMock;
  },
}));

const ScorePanel = scorePanel.config.component as FunctionComponent;

const PERSON = {
  id: 'person-1',
  dashiScore: 0.31,
  dashiScoreState: 'TRIAL',
  dashiFirstReason: 'Read the pricing page twice',
  dashiLastSeenAt: '2026-01-31T10:00:00.000Z',
  dashiLink: {
    primaryLinkUrl: 'https://dashi.example.com/?person=person-1',
    primaryLinkLabel: 'Open in hops-dashi',
  },
  dashiDetails: {
    recipe: 'account_returns',
    scoredAt: '2026-01-31T11:00:00.000Z',
    reasons: [
      { text: 'Read the pricing page twice', effect: 0.12 },
      { text: 'No visit for 20 days', effect: -0.04 },
      { text: 'Came from a search', effect: 0.01 },
    ],
  },
};

const show = (person: unknown) => {
  queryMock.mockResolvedValue({ person });
  render(<ScorePanel />);
};

beforeEach(() => {
  vi.resetAllMocks();
  selectedRecordIdsMock.mockReturnValue(['person-1']);
});

afterEach(cleanup);

describe('ScorePanel', () => {
  it('should name a trial, with its reasons and the last visit', async () => {
    show(PERSON);

    expect(await screen.findByText('31%')).toBeTruthy();
    expect(screen.getByText('Chance of coming back')).toBeTruthy();
    expect(screen.getByText('On trial')).toBeTruthy();
    expect(screen.getByText(/This score is on trial/)).toBeTruthy();
    expect(screen.getByText('+12 points')).toBeTruthy();
    expect(screen.getByText('−4 points')).toBeTruthy();
    expect(screen.getByText('+1 point')).toBeTruthy();
    expect(screen.getByText(/^Last seen Jan 31, 2026/)).toBeTruthy();
  });

  it('should open hops-dashi in a new tab', async () => {
    show(PERSON);

    const link = await screen.findByText('Open in hops-dashi');
    const anchor = link.closest('a');

    expect(anchor?.getAttribute('href')).toBe(
      'https://dashi.example.com/?person=person-1',
    );
    expect(anchor?.getAttribute('target')).toBe('_blank');
    expect(anchor?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('should not call a live score a trial', async () => {
    show({ ...PERSON, dashiScoreState: 'LIVE' });

    expect(await screen.findByText('Live')).toBeTruthy();
    expect(screen.queryByText(/trial/i)).toBeNull();
  });

  it('should show no score when there are too few cases', async () => {
    show({ ...PERSON, dashiScore: null, dashiScoreState: 'TOO_FEW' });

    expect(await screen.findByText('Too few cases for a score yet')).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it.each([
    ['has no score', { ...PERSON, dashiScoreState: null }],
    ['is not found', null],
  ])('should say so in one line when the person %s', async (_, person) => {
    show(person);

    expect(await screen.findByText('No score for this person yet')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.querySelector('a')).toBeNull();
  });

  it('should offer another try when the score cannot be loaded', async () => {
    queryMock.mockRejectedValueOnce(new Error('offline'));
    queryMock.mockResolvedValueOnce({ person: PERSON });
    render(<ScorePanel />);

    fireEvent.click(await screen.findByText('Try again'));

    expect(await screen.findByText('31%')).toBeTruthy();
  });

  it('should not open an unsafe link', async () => {
    show({ ...PERSON, dashiLink: { primaryLinkUrl: 'javascript:alert(1)' } });

    expect(await screen.findByText('31%')).toBeTruthy();
    expect(document.querySelector('a')).toBeNull();
  });
});
