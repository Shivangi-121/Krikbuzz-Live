import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchStatisticsPanel } from '../components/scoreboard/MatchStatisticsPanel';
import { CommentaryTimeline } from '../components/scoreboard/CommentaryTimeline';
import { FavoriteButton } from '../components/ui/FavoriteButton';
import { ShareMatchButton } from '../components/ui/ShareMatchButton';
import { useFavoritesStore } from '../store/useFavoritesStore';
import type { NormalizedMatchDetail, NormalizedScorecard } from '../types/cricket';

describe('UI Polish Features — Favourites, Share, and Match Statistics', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useFavoritesStore.setState({ favorites: [] });
  });

  it('toggles favourite match and persists locally across store reads', () => {
    render(
      <FavoriteButton
        externalId="m-123"
        title="India vs Australia"
        teamAName="India"
        teamBName="Australia"
        format="T20I"
        showLabel
      />
    );

    const button = screen.getByRole('button', { name: /save india vs australia/i });
    expect(button).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(useFavoritesStore.getState().favorites).toHaveLength(1);
    expect(window.localStorage.getItem('krikbuzz:favorite-matches:v1')).toContain('m-123');

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(useFavoritesStore.getState().favorites).toHaveLength(0);
  });

  it('copies match URL to clipboard when native share API is unavailable', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(
      <ShareMatchButton
        title="India vs England"
        url="https://krikbuzz.live/matches/demo"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /share india vs england/i }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('https://krikbuzz.live/matches/demo');
      expect(screen.getByText('Link Copied')).toBeInTheDocument();
    });
  });

  it('renders verified boundary distribution and honest unavailable states in MatchStatisticsPanel', () => {
    const match: NormalizedMatchDetail = {
      externalId: 'm-123',
      provider: 'sportscore',
      title: 'India vs Australia',
      tournament: 'Bilateral',
      format: 'T20I',
      status: 'LIVE',
      statusText: 'Live',
      venue: 'MCG',
      currentInnings: 1,
      score: 120,
      wickets: 3,
      overs: '14.0',
      runRate: '8.57',
      requiredRunRate: null,
      lastSyncedAt: new Date().toISOString(),
      teamA: { id: 'a', name: 'India', code: 'IND', logoUrl: null },
      teamB: { id: 'b', name: 'Australia', code: 'AUS', logoUrl: null },
      innings: [
        {
          inningsNumber: 1,
          teamId: 'a',
          teamName: 'India',
          teamCode: 'IND',
          runs: 120,
          wickets: 3,
          overs: '14.0',
          runRate: '8.57',
        },
      ],
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      target: null,
      startedAt: null,
      players: [],
    };

    const scorecard: NormalizedScorecard = {
      externalId: 'm-123',
      provider: 'sportscore',
      innings: [
        {
          inningsNumber: 1,
          battingTeam: 'India',
          runs: 120,
          wickets: 3,
          overs: '14.0',
          batting: [],
          bowling: [],
        },
      ],
      lastSyncedAt: new Date().toISOString(),
    };

    render(
      <MatchStatisticsPanel
        match={match}
        scorecard={scorecard}
        totalFours={10}
        totalSixes={4}
      />
    );

    expect(screen.getByText('14 total boundaries')).toBeInTheDocument();
    expect(screen.getByText(/Fours: 10 \(71%\)/)).toBeInTheDocument();
    expect(screen.getByText(/Sixes: 4 \(29%\)/)).toBeInTheDocument();
    expect(screen.getByText('Not applicable / unavailable')).toBeInTheDocument();
  });

  it('renders separated AI-generated commentary with language and event badges', () => {
    render(
      <CommentaryTimeline
        commentary={null}
        aiCommentary={[
          {
            eventKey: 'gemini:demo:seq:4',
            matchId: 'demo',
            inningsNumber: 1,
            overNumber: 2,
            ballNumber: 4,
            seq: 4,
            eventType: 'FOUR',
            text: 'Kya shandaar boundary! Four runs added to India total.',
            language: 'hinglish',
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            source: 'ai_generated',
            sourceProvider: 'demo_simulator',
            createdAt: new Date().toISOString(),
          },
        ]}
      />
    );

    expect(screen.getByText('AI-Generated Commentary')).toBeInTheDocument();
    expect(screen.getByText('AI Generated · Gemini')).toBeInTheDocument();
    expect(screen.getByText('Hinglish')).toBeInTheDocument();
    expect(screen.getByText('FOUR')).toBeInTheDocument();
    expect(screen.getByRole('log')).toHaveTextContent(
      'Kya shandaar boundary! Four runs added to India total.'
    );
  });
});
