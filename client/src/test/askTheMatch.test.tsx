import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AskTheMatchPage } from '../pages/AskTheMatchPage';

const fetchMatchesMock = vi.fn();
const askTheMatchMock = vi.fn();

vi.mock('../services/matchService', () => ({
  fetchMatches: (...args: unknown[]) => fetchMatchesMock(...args),
}));

vi.mock('../services/communityService', () => ({
  askTheMatch: (...args: unknown[]) => askTheMatchMock(...args),
}));

describe('AskTheMatchPage regression tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMatchesMock.mockResolvedValue({
      matches: [
        {
          id: 'demo',
          title: 'India vs Australia (Demo)',
          teamA: 'India',
          teamB: 'Australia',
          status: 'LIVE',
          venue: 'MCG',
          currentInnings: 1,
          battingTeam: 'India',
          bowlingTeam: 'Australia',
          score: 45,
          wickets: 1,
          legalBalls: 30,
          overs: '5.0',
        },
        {
          id: 'm-2',
          title: 'England vs South Africa',
          teamA: 'England',
          teamB: 'South Africa',
          status: 'LIVE',
          venue: 'Lords',
          currentInnings: 1,
          battingTeam: 'England',
          bowlingTeam: 'South Africa',
          score: 80,
          wickets: 2,
          legalBalls: 60,
          overs: '10.0',
        },
      ],
    });
  });

  it('submits a question, shows loading, prevents duplicates, and renders answer', async () => {
    let resolveAsk!: (val: unknown) => void;
    askTheMatchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveAsk = resolve;
      })
    );

    render(<AskTheMatchPage />);
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('demo'));

    const input = screen.getByLabelText(/ask a question about the match/i);
    fireEvent.change(input, { target: { value: 'What is the score?' } });
    fireEvent.click(screen.getByRole('button', { name: /^ask$/i }));

    expect(screen.getByRole('status')).toHaveTextContent(/analyzing verified match data/i);
    expect(screen.getByRole('button', { name: /analyzing/i })).toBeDisabled();

    resolveAsk({
      answer: 'India are 45/1 after 5.0 overs.',
      source: 'verified_match_data',
      aiUsed: true,
      model: 'openai/gpt-oss-120b',
    });

    await waitFor(() =>
      expect(screen.getByText('India are 45/1 after 5.0 overs.')).toBeInTheDocument()
    );
    expect(askTheMatchMock).toHaveBeenCalledTimes(1);
    expect(askTheMatchMock).toHaveBeenCalledWith('demo', 'What is the score?');
  });

  it('shows error with Retry button and clears previous state on match switch', async () => {
    askTheMatchMock
      .mockRejectedValueOnce(new Error('AI provider rate limit or quota exhausted.'))
      .mockResolvedValueOnce({
        answer: 'India are 45/1.',
        source: 'verified_match_data',
        aiUsed: false,
        model: null,
      });

    render(<AskTheMatchPage />);
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('demo'));

    const input = screen.getByLabelText(/ask a question about the match/i);
    fireEvent.change(input, { target: { value: 'Score please?' } });
    fireEvent.click(screen.getByRole('button', { name: /^ask$/i }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/quota exhausted/i)
    );

    // Retry succeeds
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    await waitFor(() => expect(screen.getByText('India are 45/1.')).toBeInTheDocument());

    // Switching matches clears previous answer
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'm-2' } });
    await waitFor(() =>
      expect(screen.queryByText('India are 45/1.')).not.toBeInTheDocument()
    );
  });
});
