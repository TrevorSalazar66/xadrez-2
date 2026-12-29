-- Regras de vitória complementares opcionais (Rei do Centro, 5 Xeques, Eliminação por Pontos)
ALTER TABLE matches ADD COLUMN rules_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE matchmaking_queue ADD COLUMN rules_json TEXT NOT NULL DEFAULT '{}';
