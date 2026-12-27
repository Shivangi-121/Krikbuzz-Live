import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Bot,
  LayoutDashboard,
  ListChecks,
  MessageSquareText,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { StadiumAudioEngine } from '../audio/stadiumAudioEngine';
import { AudioControlPanel } from '../components/broadcast/AudioControlPanel';
import { PlayerAvatar } from '../components/players/PlayerAvatar';
import { PlayingXI } from '../components/players/PlayingXI';
import { TopPerformerCard } from '../components/players/TopPerformerCard';
import { AskTheMatchPanel } from '../components/scoreboard/AskTheMatchPanel';
import { CommentaryTimeline } from '../components/scoreboard/CommentaryTimeline';
import { MatchHeader } from '../components/scoreboard/MatchHeader';
import { MatchStatisticsPanel } from '../components/scoreboard/MatchStatisticsPanel';
import { Badge } from '../components/ui/Badge';
import { useLiveSocket } from '../hooks/useLiveSocket';
import { useAudioStore } from '../store/useAudioStore';
import {
  fetchCricketCommentary,
  fetchCricketMatchDetail,
  fetchCricketScorecard,
  fetchMatchAICommentary,
  fetchPlayerEnrichment,
} from '../services/cricketDataService';
import type {
  AICommentaryEvent,
  LiveMatchesApiResponse,
  NormalizedCommentary,
  NormalizedMatchDetail,
  NormalizedScorecard,
} from '../types/cricket';

type MatchTab = 'overview' | 'commentary' | 'scorecard' | 'squads' | 'stats' | 'ai';

const TABS: Array<{ id: MatchTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'commentary', label: 'Commentary', icon: MessageSquareText },
  { id: 'scorecard', label: 'Scorecard', icon: ListChecks },
  { id: 'squads', label: 'Squads', icon: Users },
  { id: 'stats', label: 'Statistics', icon: BarChart3 },
  { id: 'ai', label: 'AI Insights', icon: Bot },
];

export function MatchCentrePage() {
  const { id } = useParams<{ id: string }>();
  const [activeTab, setActiveTab] = useState<MatchTab>('overview');
  const [match, setMatch] = useState<NormalizedMatchDetail | null>(null);
  const [scorecard, setScorecard] = useState<NormalizedScorecard | null>(null);
  const [commentary, setCommentary] = useState<NormalizedCommentary | null>(null);
  const [aiCommentary, setAICommentary] = useState<AICommentaryEvent[]>([]);
  const [aiCommentaryLoading, setAICommentaryLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const audioPrefs = useAudioStore();
  const sfxEngineRef = useRef<StadiumAudioEngine | null>(null);

  useEffect(() => {
    const sfx = new StadiumAudioEngine();
    sfxEngineRef.current = sfx;
    return () => {
      sfx.dispose();
      sfxEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    sfxEngineRef.current?.applySettings({
      masterMuted: audioPrefs.masterMuted,
      ambienceEnabled: audioPrefs.ambienceEnabled,
      sfxEnabled: audioPrefs.sfxEnabled,
      crowdVolume: audioPrefs.crowdVolume,
      effectsVolume: audioPrefs.effectsVolume,
    });
  }, [
    audioPrefs.masterMuted,
    audioPrefs.ambienceEnabled,
    audioPrefs.sfxEnabled,
    audioPrefs.crowdVolume,
    audioPrefs.effectsVolume,
  ]);

  const handleEnableAudio = async () => {
    const unlocked = (await sfxEngineRef.current?.unlock()) ?? false;
    audioPrefs.setAudioUnlocked(unlocked);
  };

  const handleRealtimeUpdate = useCallback(
    (payload: LiveMatchesApiResponse) => {
      if (!id) return;
      const updated = payload.matches.find((m) => m.externalId === id);
      if (!updated) return;
      setMatch((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          status: updated.status,
          statusText: updated.statusText,
          currentInnings: updated.currentInnings,
          score: updated.score,
          wickets: updated.wickets,
          overs: updated.overs,
          runRate: updated.runRate,
          innings: updated.innings,
          lastSyncedAt: updated.lastSyncedAt,
        };
      });
    },
    [id]
  );

  const handleAICommentary = useCallback(
    (incoming: AICommentaryEvent) => {
      if (!id || incoming.matchId !== id) return;
      setAICommentary((prev) => {
        if (prev.some((item) => item.eventKey === incoming.eventKey)) return prev;
        return [...prev, incoming].sort((a, b) => {
          if (a.seq !== null && b.seq !== null) return a.seq - b.seq;
          if (a.inningsNumber !== b.inningsNumber) return a.inningsNumber - b.inningsNumber;
          if (a.overNumber !== b.overNumber) return a.overNumber - b.overNumber;
          return a.ballNumber - b.ballNumber;
        });
      });
    },
    [id]
  );

  const { socketState } = useLiveSocket({
    matchId: id,
    onLiveMatches: handleRealtimeUpdate,
    onAICommentary: handleAICommentary,
  });

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    const load = async () => {
      try {
        setLoading(true);
        const [detailRes, scorecardRes, commentaryRes] = await Promise.all([
          fetchCricketMatchDetail(id),
          fetchCricketScorecard(id),
          fetchCricketCommentary(id),
        ]);
        if (cancelled) return;
        setMatch(detailRes);
        setScorecard(scorecardRes);
        setCommentary(commentaryRes);
        setError(null);

        // Non-blocking historical AI commentary retrieval (strictly separated from provider commentary).
        setAICommentaryLoading(true);
        void fetchMatchAICommentary(id)
          .then((res) => {
            if (!cancelled) {
              setAICommentary(res.events);
            }
          })
          .catch(() => {
            if (!cancelled) {
              setAICommentary([]);
            }
          })
          .finally(() => {
            if (!cancelled) {
              setAICommentaryLoading(false);
            }
          });

        // Non-blocking supplementary captain enrichment via cached Gemini + Google Search backend endpoint.
        void fetchPlayerEnrichment(id)
          .then((enrichment) => {
            if (cancelled) return;
            setMatch((prev) => {
              if (!prev) return prev;
              const teamAEnrich = enrichment.teams.find((t) => t.teamId === prev.teamA.id);
              const teamBEnrich = enrichment.teams.find((t) => t.teamId === prev.teamB.id);
              return {
                ...prev,
                teamA: {
                  ...prev.teamA,
                  captain:
                    prev.teamA.captain ??
                    (teamAEnrich?.captain
                      ? {
                          id: teamAEnrich.captain.playerId,
                          name: teamAEnrich.captain.name,
                          imageUrl: teamAEnrich.captain.imageUrl,
                          role: 'Captain',
                        }
                      : null),
                },
                teamB: {
                  ...prev.teamB,
                  captain:
                    prev.teamB.captain ??
                    (teamBEnrich?.captain
                      ? {
                          id: teamBEnrich.captain.playerId,
                          name: teamBEnrich.captain.name,
                          imageUrl: teamBEnrich.captain.imageUrl,
                          role: 'Captain',
                        }
                      : null),
                },
              };
            });
          })
          .catch(() => {
            // Keep Match Centre working normally even if enrichment fails.
          });
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : 'Unable to load match details from provider.'
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Compute strictly verified top performers and boundary totals from real scorecard rows.
  const derivedStats = useMemo(() => {
    let topBatter: {
      name: string;
      team: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      sr: string | null;
    } | null = null;
    let topBowler: {
      name: string;
      team: string;
      wickets: number;
      runs: number;
      overs: string;
      econ: string | null;
    } | null = null;
    let totalFours = 0;
    let totalSixes = 0;

    if (scorecard) {
      for (const inn of scorecard.innings) {
        for (const b of inn.batting) {
          totalFours += b.fours;
          totalSixes += b.sixes;
          if (!topBatter || b.runs > topBatter.runs) {
            topBatter = {
              name: b.playerName,
              team: inn.battingTeam,
              runs: b.runs,
              balls: b.balls,
              fours: b.fours,
              sixes: b.sixes,
              sr: b.strikeRate,
            };
          }
        }
        for (const bw of inn.bowling) {
          if (
            !topBowler ||
            bw.wickets > topBowler.wickets ||
            (bw.wickets === topBowler.wickets && bw.runs < topBowler.runs)
          ) {
            topBowler = {
              name: bw.playerName,
              team: inn.battingTeam,
              wickets: bw.wickets,
              runs: bw.runs,
              overs: bw.overs,
              econ: bw.economy,
            };
          }
        }
      }
    }

    return { topBatter, topBowler, totalFours, totalSixes };
  }, [scorecard]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-10 sm:px-6 lg:px-8">
        <div className="h-44 rounded-3xl border border-slate-800 bg-[#0b1324] motion-safe:animate-pulse" />
        <div className="h-64 rounded-2xl border border-slate-800 bg-[#0b1324] motion-safe:animate-pulse" />
      </div>
    );
  }

  if (error || !match) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <div className="rounded-2xl border border-rose-500/30 bg-[#140e19] p-6">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 text-rose-400" />
            <div className="space-y-2">
              <h1 className="text-base font-bold text-white">Match Centre Unavailable</h1>
              <p className="text-xs text-slate-300">
                {error ?? 'Match could not be found from the configured provider.'}
              </p>
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Live Matches
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition hover:text-emerald-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Live Matches
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="green">LIVE_PROVIDER</Badge>
          <Badge variant={socketState === 'connected' ? 'green' : 'yellow'}>
            Socket: {socketState}
          </Badge>
        </div>
      </div>

      {/* Broadcast Match Header with Captain Portraits */}
      <MatchHeader match={match} />

      {/* Stadium Audio Controls (ambience only on real matches without delivery-level feed) */}
      <AudioControlPanel
        onEnableAudio={() => void handleEnableAudio()}
        note={
          commentary?.available
            ? 'Verified delivery-level audio enabled.'
            : 'Stadium ambience active when enabled. Delivery celebration horns/wickets are disabled on this match because SportScore does not supply verified ball-by-ball events.'
        }
      />

      {/* Honest delivery-level availability notice */}
      {(!commentary || !commentary.available) && (
        <div className="stadium-glass rounded-xl border border-emerald-500/20 px-4 py-2.5 text-xs text-slate-300">
          Verified live scores and scorecards are active from <strong className="text-white">{match.provider}</strong>.
          Delivery-by-delivery ball events and commentary are currently unavailable from this provider — no simulated balls are mixed into this real match.
        </div>
      )}

      {/* Navigation Tabs */}
      <nav
        aria-label="Match centre sections"
        className="stadium-glass flex gap-1.5 overflow-x-auto rounded-2xl p-1.5"
      >
        <div role="tablist" className="flex gap-1.5">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex min-h-[38px] shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  active
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
        <Link
          to="/leaderboard"
          className="ml-auto inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-2 text-xs font-bold text-amber-200 transition hover:bg-amber-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          Predictions
        </Link>
      </nav>

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {(derivedStats.topBatter || derivedStats.topBowler) && (
            <section className="grid gap-4 md:grid-cols-2">
              {derivedStats.topBatter && (
                <TopPerformerCard
                  label="Top Scorer"
                  playerName={derivedStats.topBatter.name}
                  teamName={derivedStats.topBatter.team}
                  primaryStat={`${derivedStats.topBatter.runs} (${derivedStats.topBatter.balls})`}
                  secondaryStat={`${derivedStats.topBatter.fours} fours · ${derivedStats.topBatter.sixes} sixes · SR ${
                    derivedStats.topBatter.sr ?? '—'
                  }`}
                />
              )}
              {derivedStats.topBowler && (
                <TopPerformerCard
                  label="Top Bowler"
                  playerName={derivedStats.topBowler.name}
                  teamName={`vs ${derivedStats.topBowler.team}`}
                  primaryStat={`${derivedStats.topBowler.wickets}/${derivedStats.topBowler.runs}`}
                  secondaryStat={`${derivedStats.topBowler.overs} ov · ECON ${
                    derivedStats.topBowler.econ ?? '—'
                  }`}
                />
              )}
            </section>
          )}

          <CommentaryTimeline
            commentary={commentary}
            aiCommentary={aiCommentary}
            aiLoading={aiCommentaryLoading}
          />
        </div>
      )}

      {activeTab === 'commentary' && (
        <CommentaryTimeline
          commentary={commentary}
          aiCommentary={aiCommentary}
          aiLoading={aiCommentaryLoading}
        />
      )}

      {activeTab === 'scorecard' && (
        <section className="space-y-4">
          {!scorecard || scorecard.innings.length === 0 ? (
            <div className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-8 text-center text-sm text-slate-400">
              Detailed scorecard is currently unavailable from the provider.
            </div>
          ) : (
            scorecard.innings.map((inn) => (
              <div
                key={inn.inningsNumber}
                className="stadium-glass rounded-2xl p-5"
              >
                <div className="flex flex-wrap items-center justify-between border-b border-slate-800 pb-3">
                  <h2 className="text-base font-bold text-white">
                    {inn.battingTeam} — Innings {inn.inningsNumber}
                  </h2>
                  <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                    {inn.runs}/{inn.wickets} ({inn.overs} ov)
                  </span>
                </div>

                {inn.batting.length > 0 && (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] text-slate-400 uppercase">
                          <th className="pb-2 pr-3">Batter</th>
                          <th className="px-2 pb-2 text-right">R</th>
                          <th className="px-2 pb-2 text-right">B</th>
                          <th className="px-2 pb-2 text-right">4s</th>
                          <th className="px-2 pb-2 text-right">6s</th>
                          <th className="pl-2 pb-2 text-right">SR</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                        {inn.batting.map((b) => (
                          <tr key={b.playerId}>
                            <td className="py-2.5 pr-3 font-sans">
                              <div className="flex items-center gap-2.5">
                                <PlayerAvatar name={b.playerName} size="sm" />
                                <div>
                                  <span className="font-semibold text-white">
                                    {b.playerName}
                                    {b.isActive ? '*' : ''}
                                  </span>
                                  {b.dismissal && (
                                    <span className="block text-[11px] text-slate-500">
                                      {b.dismissal}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-2 py-2.5 text-right font-bold text-white">{b.runs}</td>
                            <td className="px-2 py-2.5 text-right text-slate-400">{b.balls}</td>
                            <td className="px-2 py-2.5 text-right text-slate-300">{b.fours}</td>
                            <td className="px-2 py-2.5 text-right text-slate-300">{b.sixes}</td>
                            <td className="pl-2 py-2.5 text-right text-emerald-300">
                              {b.strikeRate ?? '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {inn.bowling.length > 0 && (
                  <div className="mt-5 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] text-slate-400 uppercase">
                          <th className="pb-2 pr-3">Bowler</th>
                          <th className="px-2 pb-2 text-right">O</th>
                          <th className="px-2 pb-2 text-right">M</th>
                          <th className="px-2 pb-2 text-right">R</th>
                          <th className="px-2 pb-2 text-right">W</th>
                          <th className="pl-2 pb-2 text-right">ECON</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                        {inn.bowling.map((bw) => (
                          <tr key={bw.playerId}>
                            <td className="py-2.5 pr-3 font-sans">
                              <div className="flex items-center gap-2.5">
                                <PlayerAvatar name={bw.playerName} size="sm" />
                                <span className="font-semibold text-white">{bw.playerName}</span>
                              </div>
                            </td>
                            <td className="px-2 py-2.5 text-right text-slate-300">{bw.overs}</td>
                            <td className="px-2 py-2.5 text-right text-slate-400">{bw.maidens}</td>
                            <td className="px-2 py-2.5 text-right text-slate-300">{bw.runs}</td>
                            <td className="px-2 py-2.5 text-right font-bold text-yellow-300">
                              {bw.wickets}
                            </td>
                            <td className="pl-2 py-2.5 text-right text-emerald-300">
                              {bw.economy ?? '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {activeTab === 'squads' && (
        <div className="space-y-4">
          {scorecard && scorecard.innings.length > 0 ? (
            scorecard.innings.map((inn) => (
              <PlayingXI
                key={inn.inningsNumber}
                teamName={`${inn.battingTeam} (Batting Appearance)`}
                players={inn.batting.map((b) => ({
                  id: b.playerId,
                  name: b.playerName,
                  role: b.isActive ? 'Not out' : b.dismissal,
                  statLabel: 'Runs',
                  statValue: `${b.runs} (${b.balls})`,
                }))}
              />
            ))
          ) : (
            <PlayingXI teamName={match.teamA.name} players={[]} />
          )}
        </div>
      )}

      {activeTab === 'stats' && (
        <MatchStatisticsPanel
          match={match}
          scorecard={scorecard}
          totalFours={derivedStats.totalFours}
          totalSixes={derivedStats.totalSixes}
        />
      )}

      {activeTab === 'ai' && (
        <AskTheMatchPanel matchId={match.externalId} matchTitle={match.title} />
      )}
    </div>
  );
}
