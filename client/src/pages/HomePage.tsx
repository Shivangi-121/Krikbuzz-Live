import { Bot, Flame, ShieldCheck, Trophy, Tv } from 'lucide-react';
import { Link } from 'react-router-dom';
import { LiveMatchPanel } from '../components/scoreboard/LiveMatchPanel';
import { ScoreboardPreview } from '../components/scoreboard/ScoreboardPreview';
import { Badge } from '../components/ui/Badge';
import { DEMO_FEATURED_MATCH } from '../data/demoMatch';
import { useLiveMatchPolling } from '../hooks/useLiveMatchPolling';
import { useConnectionStore } from '../store/useConnectionStore';

const UPCOMING_PILLARS = [
  {
    title: 'Live Match Centre',
    description: 'Ball-by-ball telemetry, wagon wheels, and WebSocket broadcast feeds.',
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
    description: 'Natural-language tactical insights powered by match context.',
    to: '/ask-the-match',
    icon: Bot,
  },
];

export function HomePage() {
  const status = useConnectionStore((state) => state.status);
  const liveState = useLiveMatchPolling('demo');

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
      {/* Broadcast Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-800/90 bg-gradient-to-br from-[#0d182d] via-[#091121] to-[#070c17] p-6 sm:p-10">
        <div className="max-w-3xl space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge variant="green">Milestone 3 · Live Polling</Badge>
            <Badge variant="slate">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              API Health: {status}
            </Badge>
          </div>
          <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl lg:text-5xl">
            Every Ball. Every Insight.{' '}
            <span className="bg-gradient-to-r from-emerald-400 to-yellow-300 bg-clip-text text-transparent">
              In Real Time.
            </span>
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
            Welcome to <span className="font-semibold text-white">Krikbuzz Live</span> — a
            sports-tech cricket match centre engineered for live telemetry, fan predictions, and
            AI-assisted match analysis.
          </p>
        </div>
      </section>

      {/* LIVE MATCHES Section (Real backend data via temporary 2s polling) */}
      <section aria-labelledby="live-matches-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]" />
            <h2
              id="live-matches-heading"
              className="text-lg font-extrabold tracking-wide text-white uppercase sm:text-xl"
            >
              Live Matches
            </h2>
          </div>
          <span className="text-xs font-medium text-slate-400">
            GET /api/matches · Temporary 2s polling (WebSockets next milestone)
          </span>
        </div>

        <LiveMatchPanel
          match={liveState.activeMatch}
          balls={liveState.balls}
          loading={liveState.loading}
          error={liveState.error}
          lastUpdatedAt={liveState.lastUpdatedAt}
        />
      </section>

      {/* Static Layout Placeholder + Roadmap Grid */}
      <div className="grid gap-8 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <ScoreboardPreview match={DEMO_FEATURED_MATCH} />
        </div>

        <aside className="space-y-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold tracking-wide text-white uppercase">
              Platform Modules
            </h2>
            <Badge variant="slate">Roadmap</Badge>
          </div>
          <div className="grid gap-3">
            {UPCOMING_PILLARS.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <Link
                  key={pillar.to}
                  to={pillar.to}
                  className="group flex items-start gap-3.5 rounded-xl border border-slate-800/90 bg-[#0b1324]/80 p-4 transition-all duration-200 hover:border-emerald-500/40 hover:bg-[#0f1a31]"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-800/90 text-emerald-400 transition-colors group-hover:bg-emerald-500/15 group-hover:text-emerald-300">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-white group-hover:text-emerald-300">
                      {pillar.title}
                    </h3>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                      {pillar.description}
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}
