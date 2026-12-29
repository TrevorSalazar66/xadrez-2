export type FaceIndex = 0 | 1 | 2 | 3 | 4 | 5;

export type PieceType = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';

export type TeamMode = 'ffa' | 'teams';

export interface VictoryRules {
  kingOfTheHill: boolean;
  fiveChecks: boolean;
  pointsElimination: boolean;
  pointsMargin: number; // Diferença mínima de pontos para eliminar o lanterna (ex: 5, 8, 10, 15)
}

export const DEFAULT_VICTORY_RULES: VictoryRules = {
  kingOfTheHill: false,
  fiveChecks: false,
  pointsElimination: false,
  pointsMargin: 8,
};

/**
 * Coordenada volumétrica dentro do Cubo Espacial 3D completo 14x14x14 (0..13 em cada eixo).
 */
export interface Coord {
  x: number; // 0..13
  y: number; // 0..13
  z: number; // 0..13
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Piece {
  id: string;
  type: PieceType;
  owner: number; // seat index (0..maxPlayers-1)
  hasMoved: boolean;
  // Direção principal de avanço do peão para dentro do cubo (ex: {x:0, y:0, z:1})
  pawnForward?: Vec3;
}

export interface PlayerState {
  seat: number;
  userId: string;
  username: string;
  elo: number;
  face: FaceIndex;
  team: 0 | 1 | null; // null em 'ffa'; 0 = Equipe Alfa, 1 = Equipe Ômega em 'teams' (2x2 ou 3x3)
  colorName: string;
  colorHex: string;
  accentHex: string;
  status: 'active' | 'eliminated' | 'resigned' | 'timeout' | 'winner' | 'draw';
  eliminationOrder: number | null;
  timeRemainingMs: number;
}

export interface MoveRecord {
  ply: number;
  seat: number;
  pieceType: PieceType;
  from: Coord;
  to: Coord;
  captured?: { type: PieceType; owner: number };
  promotion?: PieceType;
  isCheck?: boolean;
  isCheckmate?: boolean;
  eliminatedSeats?: number[];
  notation: string;
}

export interface GameState {
  maxPlayers: number;
  teamMode: TeamMode;
  timeLimitSeconds: number;
  inactivityPercent: number;
  matchStartedAt: number;
  turnStartedAt: number;
  rules: VictoryRules;
  // Colapso Dimensional / Zona Segura (obrigatório em todas as partidas)
  shrinkLevel: number; // 0 = 14x14x14 (0..13), 1 = 12x12x12 (1..12), ..., 5 = 4x4x4 (5..8)
  shrinkWarning: boolean;
  shrinkWarningReason: string | null;
  pliesWithoutCapture: number;
  timeShrinksApplied: number;
  // Rastreamento das condições complementares de vitória
  checksGiven: Record<number, number>; // seat -> total de xeques aplicados
  kothHolders: number[]; // seats com o Rei no miolo central 2x2x2 aguardando sobreviver 1 rodada
  bottomStreak: Record<number, number>; // seat -> rodadas seguidas na última posição com déficit >= pointsMargin
  players: PlayerState[];
  initialBoard: Record<string, Piece>; // Snapshot leve para replay de jogadas passadas
  board: Record<string, Piece>; // key = `${x}:${y}:${z}`
  turnSeat: number;
  turnNumber: number;
  halfMoveClock: number;
  drawOffers: number[];
  status: 'playing' | 'finished';
  winnerSeat: number | null;
  winnerTeam: 0 | 1 | null;
  isDraw: boolean;
  endReason: string | null;
  inCheckSeats: number[];
  lastMove: MoveRecord | null;
  history: MoveRecord[];
}

export interface LegalMove {
  from: Coord;
  to: Coord;
  promotion?: PieceType;
  captures?: boolean;
}
