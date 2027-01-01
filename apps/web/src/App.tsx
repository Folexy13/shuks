import React, { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { getStoredSession, type AuthSession } from './lib/api';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { PassengerPage } from './pages/PassengerPage';
import { DriverPage } from './pages/DriverPage';
import { CommandCenterPage } from './pages/CommandCenterPage';
import { LiveSharePage } from './pages/LiveSharePage';

export function App() {
  const [session, setSession] = useState<AuthSession | null>(() => getStoredSession());

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/auth" element={<AuthPage onAuthChange={setSession} />} />
        <Route
          path="/ride"
          element={<PassengerPage session={session} onLogout={() => setSession(null)} />}
        />
        <Route
          path="/driver"
          element={<DriverPage session={session} onLogout={() => setSession(null)} />}
        />
        <Route
          path="/ops"
          element={<CommandCenterPage session={session} onLogout={() => setSession(null)} />}
        />
        <Route path="/share/:token" element={<LiveSharePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
