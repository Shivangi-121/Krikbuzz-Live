import { ArrowLeft, Layers } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '../components/ui/Badge';

interface SectionPlaceholderPageProps {
  title: string;
  description: string;
  milestoneNote: string;
}

export function SectionPlaceholderPage({
  title,
  description,
  milestoneNote,
}: SectionPlaceholderPageProps) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8">
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-8 shadow-2xl">
        <div className="flex flex-wrap items-center gap-2.5">
          <Badge variant="yellow">Upcoming Milestone</Badge>
          <Badge variant="slate">Foundation Phase</Badge>
        </div>

        <div className="mt-5 flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Layers className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              {title}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-300 sm:text-base">
              {description}
            </p>
            <p className="mt-4 rounded-lg border border-slate-800 bg-slate-900/70 px-4 py-3 text-xs text-slate-400">
              {milestoneNote}
            </p>
          </div>
        </div>

        <div className="mt-8 border-t border-slate-800/80 pt-5">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-200 transition hover:border-emerald-500/50 hover:text-emerald-300"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Match Centre Home
          </Link>
        </div>
      </div>
    </div>
  );
}
