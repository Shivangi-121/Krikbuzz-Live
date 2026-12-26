import { AlertCircle, Bot, Flame, Trophy, Tv } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DataFreshnessBar } from '../components/scoreboard/DataFreshnessBar';
import { HeroLiveMatch } from '../components/scoreboard/HeroLiveMatch';
import { LiveMatchCard } from '../components/scoreboard/LiveMatchCard';
import { LiveMatchPanel } from '../components/scoreboard/LiveMatchPanel';
import { Badge } from '../components/ui/Badge';
import { useCricketLiveFeed } from '../hooks/useCricketLiveFeed';
import { useLiveMatchPolling } from '../hooks/useLiveMatchPolling';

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
  const { status: cricketStatus, liveFeed, loading: feedLoading, error: feedError } =
    useCricketLiveFeed();

  // Demo match polling is only displayed when backend sets demoFallbackActive = true.
  const demoState = useLiveMatchPolling('demo');
  const realMatches = liveFeed?.matches ?? [];
  const showRealMatches = realMatches.length > 0;
  const featuredMatch = showRealMatches ? realMatches[0] : null;
  const showDemoFallback = !showRealMatches && liveFeed?.demoFallbackActive === true;

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
      {/* Data Freshness Strip */}
      <DataFreshnessBar status={cricketStatus} />

      {/* Featured Hero Live Match */}
      {featuredMatch && (
        <section aria-label="Featured live match">
          <HeroLiveMatch match={featuredMatch} isStale={liveFeed?.isStale} />
        </section>
      )}

      {/* ALL LIVE MATCHES Section */}
      <section aria-labelledby="live-matches-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-lime-400 shadow-[0_0_10px_rgba(163,230,53,0.9)] motion-safe:animate-pulse" />
            <h2
              id="live-matches-heading"
              className="text-lg font-extrabold tracking-wide text-white uppercase sm:text-xl"
            >
              {showRealMatches ? 'All Live Matches' : 'Live Matches'}
            </h2>
          </div>
          <span className="text-xs font-medium text-slate-400">
            {showRealMatches
              ? `${realMatches.length} ongoing ${realMatches.length === 1 ? 'match' : 'matches'} · Real provider feed`
              : showDemoFallback
              ? 'Demo fallback active — no real live matches currently available'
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
          <div className="rounded-2xl border border-rose-500/30 bg-[#140e19] p-6">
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
        ) : showDemoFallback ? (
          <LiveMatchPanel
            match={demoState.activeMatch}
            balls={demoState.balls}
            loading={demoState.loading}
            error={demoState.error}
            lastUpdatedAt={demoState.lastUpdatedAt}
          />
        ) : (
          <div className="rounded-2xl border border-rose-500/30 bg-[#140e19] p-6">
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
                className="group flex flex-col gap-3 rounded-2xl border border-slate-800/90 bg-[#0b1324]/85 p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-500/40 hover:bg-[#0f1a31]"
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
