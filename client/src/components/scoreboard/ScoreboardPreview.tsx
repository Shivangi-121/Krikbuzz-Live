import { Activity } from 'lucide-react';
import type { DemoMatch } from '../../types/match';
import { Badge } from '../ui/Badge';

interface ScoreboardPreviewProps {
  match: DemoMatch;
}

export function ScoreboardPreview({ match }: ScoreboardPreviewProps) {
  return (
    <section className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-6 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">Scoreboard Preview</h3>
            <p className="text-xs text-slate-400">
              Static placeholder layout for the upcoming live match centre
            </p>
          </div>
        </div>
        <Badge variant="yellow">DEMO DATA</Badge>
      </div>

      {/* Batters Table */}
      <div className="mt-5 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-800 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              <th className="pb-2.5 pr-4">Batter</th>
              <th className="px-2 pb-2.5 text-right">R</th>
              <th className="px-2 pb-2.5 text-right">B</th>
              <th className="px-2 pb-2.5 text-right">4s</th>
              <th className="px-2 pb-2.5 text-right">6s</th>
              <th className="pl-2 pb-2.5 text-right">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
            {match.batters.map((batter) => (
              <tr key={batter.name} className="transition-colors hover:bg-slate-800/30">
                <td className="py-3 pr-4 font-sans font-semibold text-slate-100">
                  {batter.name}
                  {batter.isStriker && (
                    <span className="ml-1.5 text-emerald-400" title="On strike">
                      *
                    </span>
                  )}
                </td>
                <td className="px-2 py-3 text-right font-bold text-white">{batter.runs}</td>
                <td className="px-2 py-3 text-right text-slate-400">{batter.balls}</td>
                <td className="px-2 py-3 text-right text-slate-300">{batter.fours}</td>
                <td className="px-2 py-3 text-right text-slate-300">{batter.sixes}</td>
                <td className="pl-2 py-3 text-right text-emerald-300">{batter.strikeRate}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Current Bowler */}
      <div className="mt-5 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Current Bowler
            </p>
            <p className="mt-0.5 text-sm font-bold text-white">{match.bowler.name}</p>
          </div>
          <div className="flex items-center gap-5 font-mono text-xs tabular-nums">
            <div>
              <span className="block text-slate-500">O</span>
              <span className="font-semibold text-slate-200">{match.bowler.overs}</span>
            </div>
            <div>
              <span className="block text-slate-500">M</span>
              <span className="font-semibold text-slate-200">{match.bowler.maidens}</span>
            </div>
            <div>
              <span className="block text-slate-500">R</span>
              <span className="font-semibold text-slate-200">{match.bowler.runs}</span>
            </div>
            <div>
              <span className="block text-slate-500">W</span>
              <span className="font-bold text-yellow-300">{match.bowler.wickets}</span>
            </div>
            <div>
              <span className="block text-slate-500">ECON</span>
              <span className="font-semibold text-emerald-300">{match.bowler.economy}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
