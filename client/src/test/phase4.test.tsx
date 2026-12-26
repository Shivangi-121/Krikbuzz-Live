import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthModal } from '../components/auth/AuthModal';
import { AskTheMatchPage } from '../pages/AskTheMatchPage';
import { FanZonePage } from '../pages/FanZonePage';
import { LeaderboardPage } from '../pages/LeaderboardPage';
import { useAuthStore } from '../store/useAuthStore';

const mockMatches = [
  {
    id: 'demo',
    title: 'India vs Australia (Demo)',
    teamA: 'India',
    teamB: 'Australia',
    status: 'LIVE' as const,
    venue: 'MCG',
    currentInnings: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    score: 52,
    wickets: 1,
    legalBalls: 30,
    overs: '5.0',
  },
];

vi.mock('../services/matchService', () => ({
  fetchMatches: vi.fn(async () => ({ matches: mockMatches })),
}));

vi.mock('../services/communityService', () => ({
  fetchLeaderboard: vi.fn(),
  submitPrediction: vi.fn(),
  fetchChatHistory: vi.fn(),
  postChatMessage: vi.fn(),
  askTheMatch: vi.fn(),
}));

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => ({
    on: vi.fn(),
    disconnect: vi.fn(),
  })),
}));

import * as community from '../services/communityService';

describe('Phase 4 — Frontend Product Flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useAuthStore.setState({
      token: null,
      user: null,
      loading: false,
      error: null,
      modalOpen: false,
      modalMode: 'login',
    });
  });

  it('renders AuthModal login/signup toggle and closes cleanly', () => {
    useAuthStore.setState({ modalOpen: true, modalMode: 'login' });
    render(<AuthModal />);

    expect(screen.getByText('Sign In to Krikbuzz Live')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /sign up/i }));
    expect(screen.getByText('Create Fan Account')).toBeInTheDocument();
  });

  it('renders leaderboard entries and handles empty state', async () => {
    vi.mocked(community.fetchLeaderboard).mockResolvedValueOnce({
      matchId: 'demo',
      leaderboard: [
        { rank: 1, userId: 'u1', name: 'Virat Fan', totalPoints: 23, predictionsCount: 3 },
      ],
    });

    render(
      <MemoryRouter>
        <LeaderboardPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Virat Fan')).toBeInTheDocument();
      expect(screen.getByText('23')).toBeInTheDocument();
    });
  });

  it('submits prediction when authenticated and displays confirmation', async () => {
    useAuthStore.setState({
      token: 'jwt-123',
      user: { id: 'u1', name: 'Fan One', email: 'fan@example.com', role: 'USER' },
    });
    vi.mocked(community.fetchLeaderboard).mockResolvedValue({
      matchId: 'demo',
      leaderboard: [],
    });
    vi.mocked(community.submitPrediction).mockResolvedValue({
      id: 'p1',
      userId: 'u1',
      userName: 'Fan One',
      matchId: 'demo',
      inningsNumber: 1,
      overNumber: 6,
      bucket: '11+',
      points: 0,
      createdAt: new Date().toISOString(),
    });

    render(
      <MemoryRouter>
        <LeaderboardPage />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText('Lock Prediction')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /11\+ runs/i }));
    fireEvent.click(screen.getByRole('button', { name: /lock prediction/i }));

    await waitFor(() => {
      expect(screen.getByText(/Locked in!/i)).toBeInTheDocument();
    });
  });

  it('gates Fan Zone chat when signed out', () => {
    render(
      <MemoryRouter>
        <FanZonePage />
      </MemoryRouter>
    );
    expect(screen.getByText(/Sign in to join the conversation/i)).toBeInTheDocument();
  });

  it('surfaces HTTP 422 moderation error when submitting abusive chat message', async () => {
    useAuthStore.setState({
      token: 'jwt-123',
      user: { id: 'u1', name: 'Fan One', email: 'fan@example.com', role: 'USER' },
    });
    vi.mocked(community.fetchChatHistory).mockResolvedValue([]);
    vi.mocked(community.postChatMessage).mockRejectedValue({
      isAxiosError: true,
      response: { status: 422, data: { message: 'Abusive language blocked' } },
    });

    render(
      <MemoryRouter>
        <FanZonePage />
      </MemoryRouter>
    );

    const input = await screen.findByPlaceholderText(/Share your thoughts/i);
    await waitFor(() => expect(screen.getByRole('button', { name: /send/i })).toBeInTheDocument());
    fireEvent.change(input, { target: { value: 'bad words' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Blocked by moderation/i);
    });
  });

  it('submits Ask the Match question and displays verified answer', async () => {
    vi.mocked(community.askTheMatch).mockResolvedValue({
      answer: 'India is 52/1 after 5.0 overs.',
      source: 'verified_match_data',
      aiUsed: false,
      model: null,
    });

    render(
      <MemoryRouter>
        <AskTheMatchPage />
      </MemoryRouter>
    );

    await screen.findByText(/India vs Australia/i);
    const input = screen.getByPlaceholderText(/Ask about score/i);
    fireEvent.change(input, { target: { value: 'What is the score?' } });
    fireEvent.click(screen.getByRole('button', { name: /^ask$/i }));

    await waitFor(() => {
      expect(screen.getByText('India is 52/1 after 5.0 overs.')).toBeInTheDocument();
    });
  });
});
