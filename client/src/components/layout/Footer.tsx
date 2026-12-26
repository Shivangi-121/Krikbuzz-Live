export function Footer() {
  return (
    <footer className="stadium-footer">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-6 text-xs text-slate-400 sm:flex-row sm:px-6 lg:px-8">
        <p>
          <span className="font-semibold text-white">KRIKBUZZ LIVE</span> — Live Cricket Stadium
          Match Centre
        </p>
        <p className="flex flex-wrap items-center justify-center gap-2">
          <span>
            Live scores{' '}
            <a
              href="https://sportscore.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-emerald-400 underline decoration-emerald-500/40 underline-offset-2 transition hover:text-emerald-300"
            >
              Powered by SportScore
            </a>
          </span>
          <span className="text-emerald-500/40">·</span>
          <span>Demo data labeled where shown</span>
        </p>
      </div>
    </footer>
  );
}
