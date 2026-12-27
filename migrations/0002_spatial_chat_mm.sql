-- Configurações de tempo da partida
ALTER TABLE matches ADD COLUMN time_limit_seconds INTEGER NOT NULL DEFAULT 600;
ALTER TABLE matches ADD COLUMN inactivity_percent INTEGER NOT NULL DEFAULT 25;

-- Chat temporário da partida (deletado automaticamente ao encerrar a partida)
CREATE TABLE IF NOT EXISTS match_chat (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_match_chat_match ON match_chat(match_id, created_at ASC);

-- Fila de matchmaking ("Procurar Partida" por configuração idêntica + ELO mais similar)
CREATE TABLE IF NOT EXISTS matchmaking_queue (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  elo INTEGER NOT NULL,
  max_players INTEGER NOT NULL CHECK (max_players BETWEEN 2 AND 6),
  time_limit_seconds INTEGER NOT NULL,
  inactivity_percent INTEGER NOT NULL,
  joined_at INTEGER NOT NULL,
  last_ping_at INTEGER NOT NULL,
  matched_match_id TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mm_config
  ON matchmaking_queue(max_players, time_limit_seconds, inactivity_percent, elo);
