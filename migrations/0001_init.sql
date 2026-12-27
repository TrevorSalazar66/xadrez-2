-- Tabela de usuários cadastrados e estatísticas de ranking (ELO padrão do xadrez)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  elo INTEGER NOT NULL DEFAULT 1200,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  games_played INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_elo ON users(elo DESC, wins DESC);

-- Sessões de autenticação
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Partidas (limite global de 12 partidas simultâneas com status IN ('waiting', 'playing'))
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  room_key TEXT NOT NULL,
  host_user_id TEXT NOT NULL,
  max_players INTEGER NOT NULL CHECK (max_players BETWEEN 2 AND 6),
  status TEXT NOT NULL CHECK (status IN ('waiting', 'playing', 'finished')),
  state_json TEXT,
  winner_user_id TEXT,
  result_summary TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_user_id) REFERENCES users(id)
);

-- Garante unicidade da room_key de 6 dígitos apenas para partidas abertas/ativas simultâneas
CREATE UNIQUE INDEX IF NOT EXISTS idx_matches_active_key
  ON matches(room_key)
  WHERE status IN ('waiting', 'playing');

CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status, created_at DESC);

-- Jogadores vinculados a cada partida
CREATE TABLE IF NOT EXISTS match_players (
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  seat_index INTEGER NOT NULL CHECK (seat_index BETWEEN 0 AND 5),
  face_index INTEGER NOT NULL CHECK (face_index BETWEEN 0 AND 5),
  player_status TEXT NOT NULL DEFAULT 'active' CHECK (player_status IN ('active', 'eliminated', 'resigned', 'winner', 'draw')),
  elimination_order INTEGER,
  elo_before INTEGER NOT NULL DEFAULT 1200,
  elo_delta INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, user_id),
  UNIQUE (match_id, seat_index),
  FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
