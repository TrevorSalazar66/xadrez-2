import type { Coord, GameState, PieceType, TeamMode, VictoryRules } from './engine/types';

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  games_played: number;
}

export interface RankingEntry {
  rank: number;
  id: string;
  username: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  gamesPlayed: number;
  createdAt: number;
}

export interface MatchSummary {
  id: string;
  roomKey: string;
  hostUserId: string;
  hostUsername: string;
  maxPlayers: number;
  teamMode: TeamMode;
  timeLimitSeconds: number;
  inactivityPercent: number;
  rules: VictoryRules;
  playerCount: number;
  status: 'waiting' | 'playing' | 'finished';
  isMember: boolean;
  createdAt: number;
}

export interface MatchPlayerInfo {
  seat: number;
  face: number;
  userId: string;
  username: string;
  elo: number;
  eloBefore: number;
  eloDelta: number;
  status: string;
}

export interface MatchDetails {
  id: string;
  roomKey: string;
  hostUserId: string;
  hostUsername: string;
  maxPlayers: number;
  teamMode: TeamMode;
  timeLimitSeconds: number;
  inactivityPercent: number;
  rules: VictoryRules;
  status: 'waiting' | 'playing' | 'finished';
  winnerUserId: string | null;
  resultSummary: string | null;
  createdAt: number;
  updatedAt: number;
  serverNow: number;
  players: MatchPlayerInfo[];
  state: GameState | null;
}

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  message: string;
  isSpectator?: boolean;
  createdAt: number;
}

export interface MatchmakingStatus {
  inQueue: boolean;
  matchedMatchId: string | null;
  queueCount: number;
  config?: {
    maxPlayers: number;
    teamMode: TeamMode;
    timeLimitSeconds: number;
    inactivityPercent: number;
    rules?: VictoryRules;
  };
}

const TOKEN_KEY = 'cubo_xadrez_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erro HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  register(username: string, email: string, password: string) {
    return request<{ token: string; user: UserProfile }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, email, password }),
    });
  },
  login(identifier: string, password: string) {
    return request<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    });
  },
  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  me() {
    return request<{ user: UserProfile }>('/api/auth/me');
  },
  ranking() {
    return request<{ ranking: RankingEntry[] }>('/api/ranking');
  },
  listMatches() {
    return request<{
      activeCount: number;
      maxGlobalMatches: number;
      matches: MatchSummary[];
    }>('/api/matches');
  },
  createMatch(
    maxPlayers: number,
    timeLimitSeconds: number,
    inactivityPercent: number,
    teamMode: TeamMode = 'ffa',
    rules?: Partial<VictoryRules>
  ) {
    return request<{ match: MatchDetails }>('/api/matches', {
      method: 'POST',
      body: JSON.stringify({
        maxPlayers,
        timeLimitSeconds,
        inactivityPercent,
        teamMode,
        rules,
      }),
    });
  },
  getMatch(id: string) {
    return request<{ match: MatchDetails }>(`/api/matches/${id}`);
  },
  joinMatch(id: string) {
    return request<{ match: MatchDetails }>(`/api/matches/${id}/join`, {
      method: 'POST',
    });
  },
  joinByKey(roomKey: string) {
    return request<{ match: MatchDetails }>('/api/matches/join-by-key', {
      method: 'POST',
      body: JSON.stringify({ roomKey }),
    });
  },
  leaveMatch(id: string) {
    return request<{ ok: boolean; deleted?: boolean }>(`/api/matches/${id}/leave`, {
      method: 'POST',
    });
  },
  makeMove(id: string, from: Coord, to: Coord, promotion?: PieceType) {
    return request<{ match: MatchDetails }>(`/api/matches/${id}/move`, {
      method: 'POST',
      body: JSON.stringify({ from, to, promotion }),
    });
  },
  offerDraw(id: string) {
    return request<{ match: MatchDetails }>(`/api/matches/${id}/draw`, {
      method: 'POST',
    });
  },
  resignMatch(id: string) {
    return request<{ match: MatchDetails }>(`/api/matches/${id}/resign`, {
      method: 'POST',
    });
  },
  getChat(id: string) {
    return request<{ messages: ChatMessage[]; deleted?: boolean }>(
      `/api/matches/${id}/chat`
    );
  },
  sendChat(id: string, message: string) {
    return request<{ message: ChatMessage }>(`/api/matches/${id}/chat`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    });
  },
  joinMatchmaking(
    maxPlayers: number,
    timeLimitSeconds: number,
    inactivityPercent: number,
    teamMode: TeamMode = 'ffa',
    rules?: Partial<VictoryRules>
  ) {
    return request<MatchmakingStatus>('/api/matchmaking/join', {
      method: 'POST',
      body: JSON.stringify({
        maxPlayers,
        timeLimitSeconds,
        inactivityPercent,
        teamMode,
        rules,
      }),
    });
  },
  matchmakingStatus() {
    return request<MatchmakingStatus>('/api/matchmaking/status');
  },
  leaveMatchmaking() {
    return request<{ ok: boolean }>('/api/matchmaking/leave', { method: 'POST' });
  },
};
