import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Bot,
  LayoutDashboard,
  ListChecks,
  MapPin,
  MessageSquareText,
  Radio,
  Trophy,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PlayerAvatar } from '../components/players/PlayerAvatar';
import { PlayingXI } from '../components/players/PlayingXI';
import { TeamLogo } from '../components/players/TeamLogo';
import { TopPerformerCard } from '../components/players/TopPerformerCard';
import { AskTheMatchPanel } from '../components/scoreboard/AskTheMatchPanel';
import { CommentaryTimeline } from '../components/scoreboard/CommentaryTimeline';
import { Badge } from '../components/ui/Badge';
import {
  fetchCricketCommentary,
  fetchCricketMatchDetail,
  fetchCricketScorecard,
} from '../services/cricketDataService';
import type {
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
      <Link
        to="/"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition hover:text-emerald-300"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Live Matches
      </Link>

      {/* Broadcast Match Header */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-800/90 bg-gradient-to-br from-[#0e1c36] via-[#0a1324] to-[#070d18] p-6 shadow-2xl">
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-lime-300 to-yellow-400" />

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={match.status === 'LIVE' ? 'yellow' : 'slate'}>
            {match.status === 'LIVE' && (
              <span className="h-1.5 w-1.5 rounded-full bg-lime-300 motion-safe:animate-pulse" />
            )}
            {match.status}
          </Badge>
          {match.format && <Badge variant="green">{match.format}</Badge>}
          <Badge variant="slate">
            <Radio className="h-3 w-3 text-emerald-400" />
            Provider: {match.provider}
          </Badge>
        </div>

        <h1 className="mt-3 text-2xl font-black tracking-tight text-white sm:text-3xl">
          {match.title}
        </h1>

        <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-400">
          {match.tournament && (
            <span className="inline-flex items-center gap-1">
              <Trophy className="h-3.5 w-3.5 text-emerald-400" />
              {match.tournament}
            </span>
          )}
          {match.venue && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-slate-500" />
              {match.venue}
            </span>
          )}
        </div>

        {match.statusText && (
          <p className="mt-3 text-sm font-bold text-yellow-300">{match.statusText}</p>
        )}

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {[match.teamA, match.teamB].map((team) => {
            const teamInns = match.innings.filter((i) => i.teamId === team.id);
            const latest = teamInns[teamInns.length - 1];
            return (
              <div
                key={team.id}
                className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/65 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <TeamLogo name={team.name} code={team.code} logoUrl={team.logoUrl} size="md" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">{team.name}</p>
                    <p className="text-[11px] text-slate-400">
                      {latest ? `Innings ${latest.inningsNumber}` : 'Yet to bat'}
                    </p>
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  {latest ? (
                    <>
                      <p className="text-2xl font-black text-white">
                        {latest.runs}/{latest.wickets}
                      </p>
                      <p className="text-[11px] text-emerald-300">
                        ({latest.overs} ov{latest.runRate ? ` · RR ${latest.runRate}` : ''})
                      </p>
                    </>
                  ) : (
                    <span className="text-xs text-slate-500">—</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Navigation Tabs */}
      <nav
        aria-label="Match centre sections"
        className="flex gap-1.5 overflow-x-auto rounded-2xl border border-slate-800/80 bg-[#0b1324]/90 p-1.5"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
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

          <CommentaryTimeline commentary={commentary} />
        </div>
      )}

      {activeTab === 'commentary' && <CommentaryTimeline commentary={commentary} />}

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
                className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-5"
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
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-5">
            <p className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Total Fours
            </p>
            <p className="mt-1 font-mono text-3xl font-black text-emerald-300 tabular-nums">
              {derivedStats.totalFours}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-5">
            <p className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Total Sixes
            </p>
            <p className="mt-1 font-mono text-3xl font-black text-yellow-300 tabular-nums">
              {derivedStats.totalSixes}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-5">
            <p className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Current Run Rate
            </p>
            <p className="mt-1 font-mono text-3xl font-black text-white tabular-nums">
              {match.runRate ?? '—'}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-5">
            <p className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Required Run Rate
            </p>
            <p className="mt-1 font-mono text-3xl font-black text-white tabular-nums">
              {match.requiredRunRate ?? '—'}
            </p>
          </div>
        </section>
      )}

      {activeTab === 'ai' && (
        <AskTheMatchPanel matchId={match.externalId} matchTitle={match.title} />
      )}
    </div>
  );
}
