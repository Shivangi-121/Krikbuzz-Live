import { LogOut, Menu, Radio, Search, User, X } from 'lucide-react';
import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuthStore } from '../../store/useAuthStore';
import { ConnectionStatus } from '../ui/ConnectionStatus';

interface NavItem {
  label: string;
  to: string;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Home', to: '/' },
  { label: 'Live Matches', to: '/matches' },
  { label: 'Leaderboard', to: '/leaderboard' },
  { label: 'Fan Zone', to: '/fan-zone' },
  { label: 'Ask the Match', to: '/ask-the-match' },
];

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user, openAuthModal, logout } = useAuthStore();

  return (
    <header className="stadium-nav sticky top-0 z-40">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        {/* Brand Logo */}
        <NavLink
          to="/"
          className="group flex shrink-0 items-center gap-2.5 focus:outline-none"
          onClick={() => setMobileOpen(false)}
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-green-600 text-slate-950 shadow-lg shadow-emerald-500/30 transition-transform duration-200 group-hover:scale-105">
            <Radio className="h-5 w-5 stroke-[2.5]" />
          </div>
          <div className="flex flex-col leading-none">
            <span className="text-base font-black tracking-tight text-white sm:text-lg">
              KRIKBUZZ <span className="text-emerald-400">LIVE</span>
            </span>
            <span className="text-[10px] font-semibold tracking-[0.22em] text-emerald-300/80 uppercase">
              Stadium Centre
            </span>
          </div>
        </NavLink>

        {/* Desktop Navigation */}
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.label}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `rounded-lg px-3 py-2 text-sm font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  isActive
                    ? 'bg-emerald-500/20 text-emerald-200 shadow-[inset_0_0_0_1px_rgba(74,222,128,0.35)]'
                    : 'text-slate-200/85 hover:bg-emerald-500/10 hover:text-white'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        {/* Right Controls */}
        <div className="flex items-center gap-2.5">
          <div className="hidden sm:block">
            <ConnectionStatus />
          </div>

          <NavLink
            to="/matches"
            aria-label="Search matches"
            className="hidden h-9 w-9 items-center justify-center rounded-full border border-emerald-400/20 bg-black/30 text-slate-200 transition hover:border-emerald-400/50 hover:text-emerald-300 md:inline-flex"
          >
            <Search className="h-4 w-4" />
          </NavLink>

          {user ? (
            <div className="hidden items-center gap-2 md:flex">
              <span className="max-w-[120px] truncate rounded-full border border-emerald-400/25 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200">
                {user.name}
              </span>
              <button
                type="button"
                onClick={logout}
                aria-label="Log out"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-emerald-400/20 bg-black/30 text-slate-200 transition hover:border-rose-400/50 hover:text-rose-300"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="hidden items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/25 md:inline-flex"
            >
              <User className="h-3.5 w-3.5" />
              Sign In
            </button>
          )}

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-emerald-400/20 bg-black/40 text-slate-100 transition hover:border-emerald-400/50 hover:text-emerald-300 lg:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="border-t border-emerald-400/15 bg-[#030c08]/95 px-4 py-4 backdrop-blur-xl lg:hidden">
          <nav className="flex flex-col gap-1.5" aria-label="Mobile navigation">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.label}
                to={item.to}
                end={item.to === '/'}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `rounded-lg px-3.5 py-2.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    isActive
                      ? 'border border-emerald-400/35 bg-emerald-500/20 text-emerald-200'
                      : 'text-slate-200 hover:bg-emerald-500/10 hover:text-white'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-emerald-400/15 pt-3">
            {user ? (
              <button
                type="button"
                onClick={() => {
                  logout();
                  setMobileOpen(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/35 px-3 py-1.5 text-xs font-semibold text-rose-200"
              >
                <LogOut className="h-3.5 w-3.5" />
                Log Out ({user.name})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  openAuthModal('login');
                  setMobileOpen(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950"
              >
                <User className="h-3.5 w-3.5" />
                Sign In
              </button>
            )}
            <ConnectionStatus />
          </div>
        </div>
      )}
    </header>
  );
}
