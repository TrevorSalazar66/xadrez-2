-- Suporte a partidas em grupo (ffa | teams: 2x2 e 3x3)
ALTER TABLE matches ADD COLUMN team_mode TEXT NOT NULL DEFAULT 'ffa';
ALTER TABLE matchmaking_queue ADD COLUMN team_mode TEXT NOT NULL DEFAULT 'ffa';
