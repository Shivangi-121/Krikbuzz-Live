import type { ReactNode } from 'react';
import { Footer } from './Footer';
import { Navbar } from './Navbar';

interface MainLayoutProps {
  children: ReactNode;
}

export function MainLayout({ children }: MainLayoutProps) {
  return (
    <div className="stadium-viewport flex min-h-screen flex-col text-slate-100">
      {/* Layer 1: Full-viewport stadium photograph + atmospheric dark-green overlay */}
      <div className="stadium-bg-layer" aria-hidden="true" />
      <div className="stadium-overlay-layer floodlight-glow" aria-hidden="true" />

      {/* Layer 2 & 3: Glassmorphic application chrome + high-contrast cricket content */}
      <Navbar />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
