import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthModal } from './components/auth/AuthModal';
import { MainLayout } from './components/layout/MainLayout';
import { useBackendHealth } from './hooks/useBackendHealth';
import { AskTheMatchPage } from './pages/AskTheMatchPage';
import { DemoBroadcastPage } from './pages/DemoBroadcastPage';
import { FanZonePage } from './pages/FanZonePage';
import { HomePage } from './pages/HomePage';
import { LeaderboardPage } from './pages/LeaderboardPage';
import { MatchCentrePage } from './pages/MatchCentrePage';

export function App() {
  useBackendHealth();

  return (
    <BrowserRouter>
      <MainLayout>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/matches/:id" element={<MatchCentrePage />} />
          <Route path="/demo-broadcast" element={<DemoBroadcastPage />} />
          <Route path="/matches" element={<DemoBroadcastPage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route path="/fan-zone" element={<FanZonePage />} />
          <Route path="/ask-the-match" element={<AskTheMatchPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </MainLayout>
      <AuthModal />
    </BrowserRouter>
  );
}

export default App;
