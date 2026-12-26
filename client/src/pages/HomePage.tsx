import { AlertCircle, ArrowRight, Bookmark, Bot, Flame, Play, Radio, Trophy, Tv, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DataFreshnessBar } from '../components/scoreboard/DataFreshnessBar';
import { HeroLiveMatch } from '../components/scoreboard/HeroLiveMatch';
import { LiveMatchCard } from '../components/scoreboard/LiveMatchCard';
import { Badge } from '../components/ui/Badge';
import { useCricketLiveFeed } from '../hooks/useCricketLiveFeed';
import { useFavoritesStore } from '../store/useFavoritesStore';
import { DemoBroadcastPage } from './DemoBroadcastPage';

const UPCOMING_PILLARS = [
  {
    title: 'Live Match Centre',
    description: 'Real-time scorecards, commentary timelines, and verified highlights.',
    to: '/matches',
    icon: Tv,
  },
  {
    title: 'Prediction Leaderboard',
    description: 'Compete on live over outcomes and climb the matchday rankings.',
    to: '/leaderboard',
    icon: Trophy,
  },
  {
    title: 'Fan Zone',
    description: 'Live matchday rooms, supporter reactions, and community polls.',
    to: '/fan-zone',
    icon: Flame,
  },
  {
    title: 'Ask the Match AI',
    description: 'Natural-language tactical insights grounded strictly in verified stats.',
    to: '/ask-the-match',
    icon: Bot,
  },
];

export function HomePage() {
  const {
    status: cricketStatus,
    liveFeed,
    loading: feedLoading,
    error: feedError,
    socketState,
  } = useCricketLiveFeed();
  const { favorites, removeFavorite } = useFavoritesStore();

  const realMatches = liveFeed?.matches ?? [];
  const showRealMatches = realMatches.length > 0;
  const featuredMatch = showRealMatches ? realMatches[0] : null;
  const showAutoDemoFallback = !showRealMatches && liveFeed?.demoFallbackActive === true;

  // Live-First, Simulation-Only-As-Fallback:
  // Automatically render the simulated India vs England broadcast ONLY when zero genuine live matches exist.
  if (!feedLoading && !feedError && showAutoDemoFallback) {
    return (
      <div className="space-y-4">
        <div className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:px-8">
          <DataFreshnessBar status={cricketStatus} />
        </div>
        <DemoBroadcastPage />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
      {/* Data Freshness & Real-Time Socket Strip */}
      <div className="space-y-2">
        <DataFreshnessBar status={cricketStatus} />
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <Radio
              className={`h-3 w-3 ${
                socketState === 'connected'
                  ? 'text-emerald-400'
                  : socketState === 'reconnecting'
                  ? 'text-yellow-300'
                  : 'text-slate-500'
              }`}
            />
            Realtime stream:{' '}
            <strong className="font-semibold text-slate-200 uppercase">{socketState}</strong>
          </span>
          {showRealMatches && (
            <Badge variant="green">matchSource: LIVE_PROVIDER</Badge>
          )}
        </div>
      </div>

      {/* Featured Hero Live Match */}
      {featuredMatch && (
        <section aria-label="Featured live match">
          <HeroLiveMatch match={featuredMatch} isStale={liveFeed?.isStale} />
        </section>
      )}

      {/* Saved / Favourite Matches (local browser persistence) */}
      {favorites.length > 0 && (
        <section aria-labelledby="saved-matches-heading" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bookmark className="h-4 w-4 fill-amber-300 text-amber-300" />
              <h2
                id="saved-matches-heading"
                className="text-sm font-extrabold tracking-wide text-white uppercase sm:text-base"
              >
                Saved Matches ({favorites.length})
              </h2>
            </div>
            <span className="text-[11px] text-slate-400">Saved locally in this browser</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {favorites.map((fav) => (
              <div
                key={fav.externalId}
                className="stadium-glass flex items-center justify-between gap-3 rounded-xl px-4 py-3"
              >
                <Link
                  to={`/matches/${encodeURIComponent(fav.externalId)}`}
                  className="min-w-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <p className="truncate text-sm font-bold text-white hover:text-emerald-300">
                    {fav.teamAName} vs {fav.teamBName}
                  </p>
                  <p className="truncate text-[11px] text-slate-400">
                    {fav.format ? `${fav.format} · ` : ''}
                    {fav.title}
                  </p>
                </Link>
                <button
                  type="button"
                  onClick={() => removeFavorite(fav.externalId)}
                  aria-label={`Remove ${fav.title} from saved matches`}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 text-slate-400 transition hover:border-rose-400/50 hover:text-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ALL LIVE MATCHES Section */}
      <section aria-labelledby="live-matches-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(74,222,128,0.95)] motion-safe:animate-pulse" />
            <h2
              id="live-matches-heading"
              className="text-lg font-extrabold tracking-wide text-white uppercase sm:text-xl"
            >
              All Live Matches
            </h2>
          </div>
          <span className="text-xs font-medium text-slate-400">
            {showRealMatches
              ? `${realMatches.length} ongoing ${
                  realMatches.length === 1 ? 'match' : 'matches'
                } · Verified SportScore feed`
              : 'Checking live cricket feed'}
          </span>
        </div>

        {feedLoading ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-52 rounded-2xl border border-slate-800 bg-[#0b1324] motion-safe:animate-pulse"
              />
            ))}
          </div>
        ) : feedError ? (
          <div className="stadium-glass rounded-2xl border border-rose-500/30 p-6">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 text-rose-400" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-rose-200">
                  Unable to Reach Cricket Data Endpoint
                </p>
                <p className="text-xs text-slate-400">{feedError}</p>
              </div>
            </div>
          </div>
        ) : showRealMatches ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {realMatches.map((match) => (
              <LiveMatchCard
                key={`${match.provider}-${match.externalId}`}
                match={match}
                isStale={liveFeed?.isStale}
              />
            ))}
          </div>
        ) : (
          <div className="stadium-glass rounded-2xl border border-rose-500/30 p-6">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 text-rose-400" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-rose-200">Cricket Data Provider Error</p>
                <p className="text-xs text-slate-400">
                  {liveFeed?.errorMessage ??
                    'The cricket data provider is temporarily unavailable. Demo scores are not substituted for provider errors.'}
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Separately Accessible Simulated Broadcast Demo */}
      <section className="stadium-glass relative overflow-hidden rounded-3xl border border-emerald-400/30 p-6">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="yellow">DEMO_SIMULATOR</Badge>
              <Badge variant="green">1 Delivery / 3s</Badge>
            </div>
            <h2 className="text-xl font-black tracking-tight text-white">
              India vs England T20 — Broadcast Studio Demo
            </h2>
            <p className="max-w-2xl text-xs leading-relaxed text-slate-300">
              Separately accessible ball-by-ball broadcast simulation with boundary animations,
              wicket alerts, Manhattan &amp; worm charts. Never mixed with real SportScore matches.
            </p>
          </div>
          <Link
            to="/demo-broadcast"
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/25 transition hover:bg-emerald-400"
          >
            <Play className="h-4 w-4 fill-current" />
            Watch Demo Broadcast
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {/* Platform Modules Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-extrabold tracking-wide text-white uppercase">
            Platform Modules
          </h2>
          <Badge variant="slate">Krikbuzz Live</Badge>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {UPCOMING_PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <Link
                key={pillar.to}
                to={pillar.to}
                className="stadium-glass group flex flex-col gap-3 rounded-2xl p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-400/50"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-800/90 text-emerald-400 transition-colors group-hover:bg-emerald-500/15 group-hover:text-emerald-300">
                  <Icon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white group-hover:text-emerald-300">
                    {pillar.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    {pillar.description}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
