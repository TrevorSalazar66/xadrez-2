import type { PlayerState, TeamMode } from './types';

export interface EloOutcome {
  userId: string;
  seat: number;
  eloBefore: number;
  eloDelta: number;
  eloAfter: number;
  result: 'win' | 'loss' | 'draw';
}

/**
 * Calcula a variação de pontuação ELO oficial do xadrez (K = 32).
 * - Modo Equipes (2x2 ou 3x3): compara média ELO da Equipe Alfa vs Equipe Ômega.
 * - Modo Individual (2 a 6): fórmula ELO clássica 1v1 ou por pares normalizada por 1/(N-1).
 */
export function calculateEloOutcomes(
  players: PlayerState[],
  isDraw: boolean,
  kFactor = 32,
  teamMode: TeamMode = 'ffa',
  winnerTeam: 0 | 1 | null = null
): EloOutcome[] {
  const n = players.length;
  if (n < 2) return [];

  if (teamMode === 'teams') {
    const team0 = players.filter((p) => p.team === 0);
    const team1 = players.filter((p) => p.team === 1);
    const avg0 = team0.reduce((s, p) => s + p.elo, 0) / Math.max(1, team0.length);
    const avg1 = team1.reduce((s, p) => s + p.elo, 0) / Math.max(1, team1.length);

    return players.map((p) => {
      const oppAvg = p.team === 0 ? avg1 : avg0;
      const expected = 1 / (1 + Math.pow(10, (oppAvg - p.elo) / 400));
      let actual = 0.5;
      let result: 'win' | 'loss' | 'draw' = 'draw';
      if (!isDraw && winnerTeam !== null) {
        if (p.team === winnerTeam) {
          actual = 1;
          result = 'win';
        } else {
          actual = 0;
          result = 'loss';
        }
      }
      const delta = Math.round(kFactor * (actual - expected));
      const eloAfter = Math.max(100, p.elo + delta);
      return {
        userId: p.userId,
        seat: p.seat,
        eloBefore: p.elo,
        eloDelta: eloAfter - p.elo,
        eloAfter,
        result,
      };
    });
  }

  const getRank = (p: PlayerState): number => {
    if (isDraw && (p.status === 'draw' || p.status === 'active')) return 1000;
    if (p.status === 'winner') return 1000;
    if (p.status === 'active') return 900;
    return p.eliminationOrder ?? 0;
  };

  return players.map((p) => {
    const rankP = getRank(p);
    let totalScore = 0;
    let totalExpected = 0;

    for (const q of players) {
      if (q.seat === p.seat) continue;
      const rankQ = getRank(q);

      const expected = 1 / (1 + Math.pow(10, (q.elo - p.elo) / 400));
      let actual = 0.5;
      if (rankP > rankQ) actual = 1;
      else if (rankP < rankQ) actual = 0;

      totalScore += actual;
      totalExpected += expected;
    }

    const delta = Math.round((kFactor / (n - 1)) * (totalScore - totalExpected));
    const eloAfter = Math.max(100, p.elo + delta);

    let result: 'win' | 'loss' | 'draw' = 'loss';
    if (isDraw && p.status === 'draw') result = 'draw';
    else if (p.status === 'winner') result = 'win';

    return {
      userId: p.userId,
      seat: p.seat,
      eloBefore: p.elo,
      eloDelta: eloAfter - p.elo,
      eloAfter,
      result,
    };
  });
}
