import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MainLayout } from './components/layout/MainLayout';
import { useBackendHealth } from './hooks/useBackendHealth';
import { HomePage } from './pages/HomePage';
import { MatchCentrePage } from './pages/MatchCentrePage';
import { SectionPlaceholderPage } from './pages/SectionPlaceholderPage';

export function App() {
  useBackendHealth();

  return (
    <BrowserRouter>
      <MainLayout>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/matches/:id" element={<MatchCentrePage />} />
          <Route
            path="/matches"
            element={
              <SectionPlaceholderPage
                title="Matches"
                description="Full live match schedules, real-time ball-by-ball commentary, and interactive scorecards."
                milestoneNote="Scheduled for upcoming phases alongside PostgreSQL persistence, match simulation, and WebSocket broadcasting."
              />
            }
          />
          <Route
            path="/leaderboard"
            element={
              <SectionPlaceholderPage
                title="Leaderboard"
                description="Track top match predictors, streak multipliers, and global cricket fan rankings."
                milestoneNote="Scheduled for upcoming phases once user authentication and live prediction scoring are implemented."
              />
            }
          />
          <Route
            path="/fan-zone"
            element={
              <SectionPlaceholderPage
                title="Fan Zone"
                description="Real-time matchday chat rooms, community polls, and live supporter reactions."
                milestoneNote="Scheduled for upcoming phases alongside Socket.IO room broadcasting and Redis pub/sub."
              />
            }
          />
          <Route
            path="/ask-the-match"
            element={
              <SectionPlaceholderPage
                title="Ask the Match"
                description="AI-powered tactical Q&A grounded in live match state, player matchups, and historical context."
                milestoneNote="Scheduled for upcoming phases with Gemini API integration."
              />
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </MainLayout>
    </BrowserRouter>
  );
}

export default App;
