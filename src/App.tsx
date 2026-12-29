import React, { useCallback, useEffect, useState } from 'react';
import { Box, LogOut, Trophy, Swords } from 'lucide-react';
import { api, getToken, setToken, type UserProfile } from './api';
import { AuthPage } from './pages/AuthPage';
import { LobbyPage } from './pages/LobbyPage';
import { RankingPage } from './pages/RankingPage';
import { MatchPage } from './pages/MatchPage';

type View = 'lobby' | 'ranking' | 'match';

function parseRouteFromUrl(): { view: View; matchId: string | null } {
  const params = new URLSearchParams(window.location.search);
  const matchId = params.get('match');
  if (matchId) return { view: 'match', matchId };
  if (params.get('view') === 'ranking') return { view: 'ranking', matchId: null };
  return { view: 'lobby', matchId: null };
}

export default function App() {
  const initialRoute = parseRouteFromUrl();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [view, setView] = useState<View>(initialRoute.view);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(initialRoute.matchId);

  const navigate = useCallback((nextView: View, matchId: string | null = null) => {
    setView(nextView);
    setActiveMatchId(matchId);
    const url = new URL(window.location.href);
    url.searchParams.delete('match');
    url.searchParams.delete('view');
    if (nextView === 'match' && matchId) {
      url.searchParams.set('match', matchId);
    } else if (nextView === 'ranking') {
      url.searchParams.set('view', 'ranking');
    }
    window.history.pushState(null, '', url.toString());
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const route = parseRouteFromUrl();
      setView(route.view);
      setActiveMatchId(route.matchId);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const refreshMe = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setUser(null);
      setCheckingAuth(false);
      return;
    }
    try {
      const res = await api.me();
      setUser(res.user);
    } catch {
      setToken(null);
      setUser(null);
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignora erro de rede ao sair
    }
    setToken(null);
    setUser(null);
    navigate('lobby', null);
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">
        Carregando Cubo Xadrez 3D...
      </div>
    );
  }

  if (!user) {
    return <AuthPage onAuthenticated={(u) => setUser(u)} />;
  }

  return (
    <div className="min-h-[100dvh] flex flex-col">
      {/* Navbar responsiva para Android mobile e desktop */}
      <header className="h-14 sm:h-16 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-7xl mx-auto h-full px-3 sm:px-4 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-6 min-w-0">
            <button
              onClick={() => navigate('lobby')}
              className="flex items-center gap-2 text-white font-extrabold tracking-tight shrink-0"
            >
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center">
                <Box className="w-4 h-4 text-white" />
              </div>
              <span className="hidden md:inline">Cubo Xadrez 3D</span>
            </button>

            <nav className="flex items-center gap-1">
              <button
                onClick={() => navigate('lobby')}
                className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition ${
                  view === 'lobby'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Swords className="w-4 h-4" />
                <span>Partidas</span>
              </button>
              <button
                onClick={() => navigate('ranking')}
                className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition ${
                  view === 'ranking'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Trophy className="w-4 h-4" />
                <span>Ranking</span>
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="text-right">
              <div className="text-xs sm:text-sm font-semibold text-white leading-tight max-w-[96px] sm:max-w-none truncate">
                {user.username}
              </div>
              <div className="text-[11px] sm:text-xs font-mono text-indigo-300">
                {user.elo} ELO
                <span className="hidden sm:inline">
                  {' '}• {user.wins}V {user.draws}E {user.losses}D
                </span>
              </div>
            </div>
            <button
              onClick={handleLogout}
              className="p-2 rounded-lg bg-slate-800/80 hover:bg-rose-600/30 text-slate-300 hover:text-rose-200 transition"
              title="Sair da conta"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Conteúdo */}
      <main className="flex-1">
        {view === 'match' && activeMatchId ? (
          <MatchPage
            matchId={activeMatchId}
            currentUserId={user.id}
            onBack={() => {
              navigate('lobby');
              refreshMe();
            }}
            onUserStatsChanged={refreshMe}
          />
        ) : view === 'ranking' ? (
          <RankingPage currentUserId={user.id} />
        ) : (
          <LobbyPage
            onOpenMatch={(id) => navigate('match', id)}
          />
        )}
      </main>
    </div>
  );
}
