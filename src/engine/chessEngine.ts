import {
  CORE_MIN,
  FACES,
  GRID_SIZE,
  coordKey,
  formatCoordNotation,
  getFacesForPlayerCount,
  inBounds,
  parseCoordKey,
  sameCoord,
} from './cubeTopology';
import type {
  Coord,
  GameState,
  LegalMove,
  MoveRecord,
  Piece,
  PieceType,
  PlayerState,
  TeamMode,
  Vec3,
} from './types';

// 6 direções ortogonais 3D (Torre / Rainha / Rei)
const ORTHO_3D: Vec3[] = [
  { x: 1, y: 0, z: 0 },
  { x: -1, y: 0, z: 0 },
  { x: 0, y: 1, z: 0 },
  { x: 0, y: -1, z: 0 },
  { x: 0, y: 0, z: 1 },
  { x: 0, y: 0, z: -1 },
];

// 12 diagonais de plano + 8 diagonais espaciais (triagonais) = 20 direções diagonais 3D
const DIAG_3D: Vec3[] = (() => {
  const dirs: Vec3[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        const nonZero = (dx !== 0 ? 1 : 0) + (dy !== 0 ? 1 : 0) + (dz !== 0 ? 1 : 0);
        if (nonZero === 2 || nonZero === 3) {
          dirs.push({ x: dx, y: dy, z: dz });
        }
      }
    }
  }
  return dirs;
})();

const ALL_26_DIRS: Vec3[] = [...ORTHO_3D, ...DIAG_3D];

// 24 saltos em L no espaço 3D (permutações de ±2, ±1, 0)
const KNIGHT_3D: Vec3[] = (() => {
  const offsets: Vec3[] = [];
  const vals = [-2, -1, 0, 1, 2];
  for (const x of vals) {
    for (const y of vals) {
      for (const z of vals) {
        const abs = [Math.abs(x), Math.abs(y), Math.abs(z)].sort((a, b) => a - b);
        if (abs[0] === 0 && abs[1] === 1 && abs[2] === 2) {
          offsets.push({ x, y, z });
        }
      }
    }
  }
  return offsets;
})();

// Linha única clássica de 8 peças no centro da parede de cada jogador (T C B D R B C T)
const BACK_RANK: PieceType[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];

export interface PlayerInitInfo {
  seat: number;
  userId: string;
  username: string;
  elo: number;
}

export function areAllies(
  players: PlayerState[],
  seatA: number,
  seatB: number
): boolean {
  if (seatA === seatB) return true;
  const a = players[seatA];
  const b = players[seatB];
  if (!a || !b) return false;
  return a.team !== null && b.team !== null && a.team === b.team;
}

export function getTeamFaces(maxPlayers: number, teamMode: TeamMode) {
  if (teamMode === 'teams' && maxPlayers === 4) {
    // 2x2: Time A (assentos 0, 2 -> Frente/Trás) vs Time B (assentos 1, 3 -> Direita/Esquerda)
    return [2, 4, 3, 5] as const;
  }
  if (teamMode === 'teams' && maxPlayers === 6) {
    // 3x3: Time A (0, 2, 4 -> Frente, Direita, Topo) vs Time B (1, 3, 5 -> Trás, Esquerda, Base)
    return [2, 3, 4, 5, 0, 1] as const;
  }
  return getFacesForPlayerCount(maxPlayers);
}

export function createInitialGameState(
  maxPlayers: number,
  playerInfos: PlayerInitInfo[],
  timeLimitSeconds = 600,
  inactivityPercent = 25,
  now = Date.now(),
  teamMode: TeamMode = 'ffa'
): GameState {
  const effectiveTeamMode: TeamMode =
    teamMode === 'teams' && (maxPlayers === 4 || maxPlayers === 6) ? 'teams' : 'ffa';
  const faces = getTeamFaces(maxPlayers, effectiveTeamMode);
  const sorted = [...playerInfos].sort((a, b) => a.seat - b.seat);
  const timeMs = timeLimitSeconds * 1000;

  const players: PlayerState[] = sorted.map((p, idx) => {
    const faceIndex = faces[idx];
    const face = FACES[faceIndex];
    const team: 0 | 1 | null = effectiveTeamMode === 'teams' ? ((idx % 2) as 0 | 1) : null;
    return {
      seat: idx,
      userId: p.userId,
      username: p.username,
      elo: p.elo,
      face: faceIndex,
      team,
      colorName: face.colorName,
      colorHex: face.colorHex,
      accentHex: face.accentHex,
      status: 'active',
      eliminationOrder: null,
      timeRemainingMs: timeMs,
    };
  });

  const board: Record<string, Piece> = {};

  for (const player of players) {
    const zone = FACES[player.face];
    const placeAt = (lineIdx: number, depth: number): Coord => {
      const coord: Coord = { x: 0, y: 0, z: 0 };
      coord[zone.lineAxis] = CORE_MIN + lineIdx; // 3..10 (8 casas dentro do braço!)
      coord[zone.centerAxis] = zone.centerCoord;
      coord[zone.wallAxis] = zone.wallCoord + zone.inward[zone.wallAxis] * depth;
      return coord;
    };

    for (let i = 0; i < 8; i++) {
      const type = BACK_RANK[i];
      const backCoord = placeAt(i, 0);
      board[coordKey(backCoord)] = {
        id: `p${player.seat}_${type}_${i}`,
        type,
        owner: player.seat,
        hasMoved: false,
      };

      const pawnCoord = placeAt(i, 1);
      board[coordKey(pawnCoord)] = {
        id: `p${player.seat}_P_${i}`,
        type: 'P',
        owner: player.seat,
        hasMoved: false,
        pawnForward: { ...zone.inward },
      };
    }
  }

  return {
    maxPlayers,
    teamMode: effectiveTeamMode,
    timeLimitSeconds,
    inactivityPercent,
    turnStartedAt: now,
    players,
    initialBoard: cloneBoard(board),
    board,
    turnSeat: 0,
    turnNumber: 1,
    halfMoveClock: 0,
    drawOffers: [],
    status: 'playing',
    winnerSeat: null,
    winnerTeam: null,
    isDraw: false,
    endReason: null,
    inCheckSeats: [],
    lastMove: null,
    history: [],
  };
}

function cloneBoard(board: Record<string, Piece>): Record<string, Piece> {
  const next: Record<string, Piece> = {};
  for (const [k, p] of Object.entries(board)) {
    next[k] = {
      ...p,
      pawnForward: p.pawnForward ? { ...p.pawnForward } : undefined,
    };
  }
  return next;
}

/**
 * Captura do Peão no espaço 3D:
 * APENAS 1 casa na diagonal À FRENTE (+fwd ± eixo perpendicular).
 * (O peão pode recuar 1 casa vazia para trás, mas NUNCA captura para trás nem em linha reta!)
 */
function getPawnCaptureDirs(fwd: Vec3): Vec3[] {
  const perps: Vec3[] = [];
  if (fwd.x === 0) perps.push({ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 });
  if (fwd.y === 0) perps.push({ x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 });
  if (fwd.z === 0) perps.push({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 });

  return perps.map((p) => ({
    x: fwd.x + p.x,
    y: fwd.y + p.y,
    z: fwd.z + p.z,
  }));
}

function isPromotionSquare(coord: Coord, ownerSeat: number, players: PlayerState[]): boolean {
  const zone = FACES[players[ownerSeat].face];
  return coord[zone.wallAxis] === zone.promoCoord;
}

/**
 * Verifica se a casa 3D `target` está sendo atacada por qualquer peça inimiga ativa
 * (respeitando equipes: aliados do mesmo time não se atacam!).
 */
export function isSquareAttacked(
  board: Record<string, Piece>,
  players: PlayerState[],
  target: Coord,
  defenderSeat: number
): boolean {
  const activeEnemies = new Set(
    players
      .filter((p) => p.status === 'active' && !areAllies(players, p.seat, defenderSeat))
      .map((p) => p.seat)
  );

  // 1. Raios ortogonais 3D (Torre, Rainha, Rei a distância 1)
  for (const d of ORTHO_3D) {
    for (let step = 1; step < GRID_SIZE; step++) {
      const c: Coord = {
        x: target.x + d.x * step,
        y: target.y + d.y * step,
        z: target.z + d.z * step,
      };
      if (!inBounds(c)) break;
      const piece = board[coordKey(c)];
      if (piece) {
        if (activeEnemies.has(piece.owner)) {
          if (piece.type === 'R' || piece.type === 'Q') return true;
          if (step === 1 && piece.type === 'K') return true;
        }
        break;
      }
    }
  }

  // 2. Raios diagonais 3D (Bispo, Rainha, Rei a distância 1)
  for (const d of DIAG_3D) {
    for (let step = 1; step < GRID_SIZE; step++) {
      const c: Coord = {
        x: target.x + d.x * step,
        y: target.y + d.y * step,
        z: target.z + d.z * step,
      };
      if (!inBounds(c)) break;
      const piece = board[coordKey(c)];
      if (piece) {
        if (activeEnemies.has(piece.owner)) {
          if (piece.type === 'B' || piece.type === 'Q') return true;
          if (step === 1 && piece.type === 'K') return true;
        }
        break;
      }
    }
  }

  // 3. Saltos de Cavalo 3D
  for (const d of KNIGHT_3D) {
    const c: Coord = {
      x: target.x + d.x,
      y: target.y + d.y,
      z: target.z + d.z,
    };
    if (!inBounds(c)) continue;
    const piece = board[coordKey(c)];
    if (piece && piece.type === 'N' && activeEnemies.has(piece.owner)) {
      return true;
    }
  }

  // 4. Ataques de Peão 3D (apenas diagonais à frente do peão inimigo!)
  for (const d of DIAG_3D) {
    const nonZero = (d.x !== 0 ? 1 : 0) + (d.y !== 0 ? 1 : 0) + (d.z !== 0 ? 1 : 0);
    if (nonZero !== 2) continue;
    const c: Coord = {
      x: target.x + d.x,
      y: target.y + d.y,
      z: target.z + d.z,
    };
    if (!inBounds(c)) continue;
    const piece = board[coordKey(c)];
    if (piece && piece.type === 'P' && activeEnemies.has(piece.owner)) {
      const fwd = piece.pawnForward ?? FACES[players[piece.owner].face].inward;
      for (const cd of getPawnCaptureDirs(fwd)) {
        if (c.x + cd.x === target.x && c.y + cd.y === target.y && c.z + cd.z === target.z) {
          return true;
        }
      }
    }
  }

  return false;
}

export function findKingSquare(
  board: Record<string, Piece>,
  seat: number
): Coord | null {
  for (const [key, piece] of Object.entries(board)) {
    if (piece.owner === seat && piece.type === 'K') {
      return parseCoordKey(key);
    }
  }
  return null;
}

export function isPlayerInCheck(
  board: Record<string, Piece>,
  players: PlayerState[],
  seat: number
): boolean {
  const kingSq = findKingSquare(board, seat);
  if (!kingSq) return false;
  return isSquareAttacked(board, players, kingSq, seat);
}

function generatePseudoLegalMoves(
  state: GameState,
  from: Coord,
  piece: Piece
): LegalMove[] {
  const moves: LegalMove[] = [];
  const board = state.board;
  const promoTypes: PieceType[] = ['Q', 'R', 'B', 'N'];

  if (piece.type === 'P') {
    const fwd = piece.pawnForward ?? FACES[state.players[piece.owner].face].inward;

    // 1 casa para frente (sem captura)
    const step1: Coord = {
      x: from.x + fwd.x,
      y: from.y + fwd.y,
      z: from.z + fwd.z,
    };
    if (inBounds(step1) && !board[coordKey(step1)]) {
      if (isPromotionSquare(step1, piece.owner, state.players)) {
        for (const pt of promoTypes) moves.push({ from, to: step1, promotion: pt });
      } else {
        moves.push({ from, to: step1 });
      }

      // 2 casas para frente no primeiro movimento (sem captura)
      if (!piece.hasMoved) {
        const step2: Coord = {
          x: step1.x + fwd.x,
          y: step1.y + fwd.y,
          z: step1.z + fwd.z,
        };
        if (inBounds(step2) && !board[coordKey(step2)]) {
          moves.push({ from, to: step2 });
        }
      }
    }

    // 1 casa para trás (apenas para casa vazia, sem captura!)
    const back1: Coord = {
      x: from.x - fwd.x,
      y: from.y - fwd.y,
      z: from.z - fwd.z,
    };
    if (inBounds(back1) && !board[coordKey(back1)]) {
      moves.push({ from, to: back1 });
    }

    // Captura EXCLUSIVAMENTE nas 4 diagonais À FRENTE contra peças inimigas
    for (const cd of getPawnCaptureDirs(fwd)) {
      const dest: Coord = {
        x: from.x + cd.x,
        y: from.y + cd.y,
        z: from.z + cd.z,
      };
      if (!inBounds(dest)) continue;
      const target = board[coordKey(dest)];
      if (target && !areAllies(state.players, target.owner, piece.owner)) {
        if (isPromotionSquare(dest, piece.owner, state.players)) {
          for (const pt of promoTypes) {
            moves.push({ from, to: dest, promotion: pt, captures: true });
          }
        } else {
          moves.push({ from, to: dest, captures: true });
        }
      }
    }

    return moves;
  }

  if (piece.type === 'N') {
    for (const d of KNIGHT_3D) {
      const dest: Coord = { x: from.x + d.x, y: from.y + d.y, z: from.z + d.z };
      if (!inBounds(dest)) continue;
      const target = board[coordKey(dest)];
      if (!target) moves.push({ from, to: dest });
      else if (!areAllies(state.players, target.owner, piece.owner)) {
        moves.push({ from, to: dest, captures: true });
      }
    }
    return moves;
  }

  if (piece.type === 'K') {
    for (const d of ALL_26_DIRS) {
      const dest: Coord = { x: from.x + d.x, y: from.y + d.y, z: from.z + d.z };
      if (!inBounds(dest)) continue;
      const target = board[coordKey(dest)];
      if (!target) moves.push({ from, to: dest });
      else if (!areAllies(state.players, target.owner, piece.owner)) {
        moves.push({ from, to: dest, captures: true });
      }
    }
    return moves;
  }

  const slideDirs =
    piece.type === 'R' ? ORTHO_3D : piece.type === 'B' ? DIAG_3D : ALL_26_DIRS;

  for (const d of slideDirs) {
    for (let step = 1; step < GRID_SIZE; step++) {
      const dest: Coord = {
        x: from.x + d.x * step,
        y: from.y + d.y * step,
        z: from.z + d.z * step,
      };
      if (!inBounds(dest)) break;
      const target = board[coordKey(dest)];
      if (!target) {
        moves.push({ from, to: dest });
      } else {
        if (!areAllies(state.players, target.owner, piece.owner)) {
          moves.push({ from, to: dest, captures: true });
        }
        break;
      }
    }
  }

  return moves;
}

function simulateBoardMove(state: GameState, move: LegalMove): Record<string, Piece> {
  const nextBoard = cloneBoard(state.board);
  const fromKey = coordKey(move.from);
  const toKey = coordKey(move.to);
  const piece = nextBoard[fromKey];
  if (!piece) return nextBoard;

  delete nextBoard[fromKey];
  nextBoard[toKey] = {
    ...piece,
    type: move.promotion ?? piece.type,
    hasMoved: true,
  };
  return nextBoard;
}

/**
 * Lances legais para jogar no turno atual (apenas peças do jogador da vez).
 */
export function getLegalMovesForSquare(state: GameState, from: Coord): LegalMove[] {
  if (state.status !== 'playing') return [];
  const piece = state.board[coordKey(from)];
  if (!piece || piece.owner !== state.turnSeat) return [];

  const pseudo = generatePseudoLegalMoves(state, from, piece);
  return pseudo.filter((move) => {
    const nextBoard = simulateBoardMove(state, move);
    return !isPlayerInCheck(nextBoard, state.players, piece.owner);
  });
}

export interface AttackedSquare {
  coord: Coord;
  threatensEnemy: boolean;
}

/**
 * Retorna todas as casas que a peça em `from` está atacando/ameaçando no tabuleiro fornecido.
 * Usado para pré-visualização antes de confirmar a jogada:
 * - Peão: as 4 diagonais à frente (onde ele captura/ameaça), mesmo se vazias.
 * - Demais peças (T, B, D, C, R): todas as casas alcançáveis até o primeiro bloqueio (incluindo inimigos, excluindo aliados).
 */
export function getAttackedSquaresForPiece(
  state: GameState,
  from: Coord,
  customBoard?: Record<string, Piece>
): AttackedSquare[] {
  const board = customBoard ?? state.board;
  const piece = board[coordKey(from)];
  if (!piece) return [];

  const attacked: AttackedSquare[] = [];

  if (piece.type === 'P') {
    const fwd = piece.pawnForward ?? FACES[state.players[piece.owner].face].inward;
    for (const cd of getPawnCaptureDirs(fwd)) {
      const dest: Coord = { x: from.x + cd.x, y: from.y + cd.y, z: from.z + cd.z };
      if (!inBounds(dest)) continue;
      const target = board[coordKey(dest)];
      if (target && areAllies(state.players, target.owner, piece.owner)) continue;
      attacked.push({ coord: dest, threatensEnemy: Boolean(target) });
    }
    return attacked;
  }

  if (piece.type === 'N') {
    for (const d of KNIGHT_3D) {
      const dest: Coord = { x: from.x + d.x, y: from.y + d.y, z: from.z + d.z };
      if (!inBounds(dest)) continue;
      const target = board[coordKey(dest)];
      if (target && areAllies(state.players, target.owner, piece.owner)) continue;
      attacked.push({ coord: dest, threatensEnemy: Boolean(target) });
    }
    return attacked;
  }

  if (piece.type === 'K') {
    for (const d of ALL_26_DIRS) {
      const dest: Coord = { x: from.x + d.x, y: from.y + d.y, z: from.z + d.z };
      if (!inBounds(dest)) continue;
      const target = board[coordKey(dest)];
      if (target && areAllies(state.players, target.owner, piece.owner)) continue;
      attacked.push({ coord: dest, threatensEnemy: Boolean(target) });
    }
    return attacked;
  }

  const slideDirs =
    piece.type === 'R' ? ORTHO_3D : piece.type === 'B' ? DIAG_3D : ALL_26_DIRS;

  for (const d of slideDirs) {
    for (let step = 1; step < GRID_SIZE; step++) {
      const dest: Coord = {
        x: from.x + d.x * step,
        y: from.y + d.y * step,
        z: from.z + d.z * step,
      };
      if (!inBounds(dest)) break;
      const target = board[coordKey(dest)];
      if (!target) {
        attacked.push({ coord: dest, threatensEnemy: false });
      } else {
        if (!areAllies(state.players, target.owner, piece.owner)) {
          attacked.push({ coord: dest, threatensEnemy: true });
        }
        break;
      }
    }
  }

  return attacked;
}

/**
 * Inspeção de alcance (Range) de QUALQUER peça no tabuleiro (aliada ou inimiga),
 * mesmo fora do turno dela ou por espectadores!
 */
export function getInspectionMovesForSquare(
  state: GameState,
  from: Coord,
  customBoard?: Record<string, Piece>
): LegalMove[] {
  const board = customBoard ?? state.board;
  const piece = board[coordKey(from)];
  if (!piece) return [];

  const tempState: GameState = { ...state, board };
  const pseudo = generatePseudoLegalMoves(tempState, from, piece);
  return pseudo.filter((move) => {
    const nextBoard = simulateBoardMove(tempState, move);
    return !isPlayerInCheck(nextBoard, state.players, piece.owner);
  });
}

/**
 * Reconstrói o tabuleiro em qualquer jogada passada `ply` (0 = início, history.length = atual)
 * para o recurso de replay / avançar de volta ao tempo atual!
 */
export function getBoardAtPly(state: GameState, ply: number): Record<string, Piece> {
  if (ply >= state.history.length || !state.initialBoard) {
    return state.board;
  }
  const board = cloneBoard(state.initialBoard);
  const targetPly = Math.max(0, Math.min(ply, state.history.length));

  for (let i = 0; i < targetPly; i++) {
    const mv = state.history[i];
    const fromKey = coordKey(mv.from);
    const toKey = coordKey(mv.to);
    const piece = board[fromKey];
    if (piece) {
      delete board[fromKey];
      const moved: Piece = {
        ...piece,
        type: mv.promotion ?? piece.type,
        hasMoved: true,
      };
      if (mv.promotion) delete moved.pawnForward;
      board[toKey] = moved;
    }
    if (mv.eliminatedSeats && state.maxPlayers > 2) {
      for (const seat of mv.eliminatedSeats) {
        removePlayerPieces(board, seat);
      }
    }
  }
  return board;
}

export function getAllLegalMovesForSeat(state: GameState, seat: number): LegalMove[] {
  const tempState: GameState = { ...state, turnSeat: seat };
  const all: LegalMove[] = [];
  for (const [key, piece] of Object.entries(state.board)) {
    if (piece.owner !== seat) continue;
    all.push(...getLegalMovesForSquare(tempState, parseCoordKey(key)));
  }
  return all;
}

function getNextActiveSeat(players: PlayerState[], currentSeat: number): number {
  const n = players.length;
  for (let offset = 1; offset <= n; offset++) {
    const candidate = (currentSeat + offset) % n;
    if (players[candidate].status === 'active') return candidate;
  }
  return currentSeat;
}

function removePlayerPieces(board: Record<string, Piece>, seat: number): void {
  for (const [k, p] of Object.entries(board)) {
    if (p.owner === seat) delete board[k];
  }
}

function getNextEliminationOrder(players: PlayerState[]): number {
  return (
    players.map((p) => p.eliminationOrder ?? 0).reduce((a, b) => Math.max(a, b), 0) + 1
  );
}

function checkWinnerState(
  players: PlayerState[],
  teamMode: TeamMode
): { finished: boolean; winnerSeat: number | null; winnerTeam: 0 | 1 | null; reason: string | null } {
  const remaining = players.filter((p) => p.status === 'active');

  if (teamMode === 'teams') {
    const remainingTeams = new Set(remaining.map((p) => p.team));
    if (remainingTeams.size === 1) {
      const winTeam = Array.from(remainingTeams)[0] as 0 | 1;
      for (const p of players) {
        if (p.team === winTeam) p.status = 'winner';
      }
      const teamName = winTeam === 0 ? 'Equipe Alfa' : 'Equipe Ômega';
      return {
        finished: true,
        winnerSeat: remaining[0].seat,
        winnerTeam: winTeam,
        reason: `Vitória da ${teamName}!`,
      };
    }
    return { finished: false, winnerSeat: null, winnerTeam: null, reason: null };
  }

  if (remaining.length === 1) {
    remaining[0].status = 'winner';
    return {
      finished: true,
      winnerSeat: remaining[0].seat,
      winnerTeam: null,
      reason: `Xeque-mate! ${remaining[0].username} venceu a partida.`,
    };
  }
  return { finished: false, winnerSeat: null, winnerTeam: null, reason: null };
}

export function evaluateTimeout(
  state: GameState,
  now = Date.now()
): { state: GameState; timedOut: boolean } {
  if (state.status !== 'playing') return { state, timedOut: false };

  const current = state.players[state.turnSeat];
  if (!current || current.status !== 'active') return { state, timedOut: false };

  const elapsed = Math.max(0, now - state.turnStartedAt);
  const inactivityLimitMs =
    (state.timeLimitSeconds * 1000 * state.inactivityPercent) / 100;
  const remainingAfterElapsed = current.timeRemainingMs - elapsed;

  if (elapsed < inactivityLimitMs && remainingAfterElapsed > 0) {
    return { state, timedOut: false };
  }

  const reasonLabel =
    remainingAfterElapsed <= 0
      ? `tempo total esgotado`
      : `abandono/inatividade (>${state.inactivityPercent}% do tempo em um turno)`;

  const nextBoard = cloneBoard(state.board);
  const nextPlayers = state.players.map((p) => ({ ...p }));
  const target = nextPlayers[state.turnSeat];
  target.status = 'timeout';
  target.timeRemainingMs = Math.max(0, remainingAfterElapsed);
  target.eliminationOrder = getNextEliminationOrder(nextPlayers);

  if (state.maxPlayers > 2) {
    removePlayerPieces(nextBoard, state.turnSeat);
  }

  const winCheck = checkWinnerState(nextPlayers, state.teamMode);
  const turnSeat = winCheck.finished
    ? state.turnSeat
    : getNextActiveSeat(nextPlayers, state.turnSeat);

  const inCheckSeats: number[] = [];
  for (const p of nextPlayers) {
    if (p.status === 'active' && isPlayerInCheck(nextBoard, nextPlayers, p.seat)) {
      inCheckSeats.push(p.seat);
    }
  }

  return {
    timedOut: true,
    state: {
      ...state,
      board: nextBoard,
      players: nextPlayers,
      turnSeat,
      turnStartedAt: now,
      drawOffers: state.drawOffers.filter((s) => s !== target.seat),
      inCheckSeats,
      status: winCheck.finished ? 'finished' : 'playing',
      winnerSeat: winCheck.winnerSeat,
      winnerTeam: winCheck.winnerTeam,
      endReason: winCheck.finished
        ? `${target.username} foi excluído por ${reasonLabel}. ${winCheck.reason}`
        : null,
    },
  };
}

export function applyMove(
  state: GameState,
  from: Coord,
  to: Coord,
  promotion?: PieceType,
  now = Date.now()
): { state: GameState; move: MoveRecord } {
  if (state.status !== 'playing') {
    throw new Error('A partida já foi encerrada.');
  }

  const legalMoves = getLegalMovesForSquare(state, from);
  const chosen = legalMoves.find(
    (m) =>
      sameCoord(m.to, to) &&
      (m.promotion ? m.promotion === (promotion ?? 'Q') : !promotion)
  );

  if (!chosen) {
    throw new Error('Lance inválido pelas regras do xadrez espacial 3D.');
  }

  const nextBoard = cloneBoard(state.board);
  const nextPlayers: PlayerState[] = state.players.map((p) => ({ ...p }));

  const elapsed = Math.max(0, now - state.turnStartedAt);
  nextPlayers[state.turnSeat].timeRemainingMs = Math.max(
    0,
    nextPlayers[state.turnSeat].timeRemainingMs - elapsed
  );

  const fromKey = coordKey(from);
  const toKey = coordKey(to);
  const movingPiece = nextBoard[fromKey];

  let captured: { type: PieceType; owner: number } | undefined;
  if (nextBoard[toKey]) {
    captured = { type: nextBoard[toKey].type, owner: nextBoard[toKey].owner };
  }

  delete nextBoard[fromKey];
  const updatedPiece: Piece = {
    ...movingPiece,
    type: chosen.promotion ?? movingPiece.type,
    hasMoved: true,
  };
  if (chosen.promotion) {
    delete updatedPiece.pawnForward;
  }
  nextBoard[toKey] = updatedPiece;

  const halfMoveClock =
    movingPiece.type === 'P' || captured ? 0 : state.halfMoveClock + 1;

  let nextState: GameState = {
    ...state,
    players: nextPlayers,
    board: nextBoard,
    halfMoveClock,
    drawOffers: [],
    turnStartedAt: now,
    turnNumber: state.turnNumber + 1,
    inCheckSeats: [],
  };

  const eliminatedSeats: number[] = [];
  let nextTurn = getNextActiveSeat(nextPlayers, state.turnSeat);
  let safetyCounter = 0;

  while (safetyCounter < nextPlayers.length) {
    safetyCounter++;
    const winNow = checkWinnerState(nextPlayers, state.teamMode);
    if (winNow.finished) {
      nextState.status = 'finished';
      nextState.winnerSeat = winNow.winnerSeat;
      nextState.winnerTeam = winNow.winnerTeam;
      nextState.endReason = winNow.reason;
      break;
    }

    const candidate = nextPlayers[nextTurn];
    if (candidate.status !== 'active') {
      nextTurn = getNextActiveSeat(nextPlayers, nextTurn);
      continue;
    }

    const candidateMoves = getAllLegalMovesForSeat(
      { ...nextState, turnSeat: nextTurn },
      nextTurn
    );
    if (candidateMoves.length > 0) break;

    const inCheck = isPlayerInCheck(nextBoard, nextPlayers, nextTurn);
    if (inCheck) {
      candidate.status = 'eliminated';
      candidate.eliminationOrder = getNextEliminationOrder(nextPlayers);
      eliminatedSeats.push(nextTurn);
      if (state.maxPlayers > 2) {
        removePlayerPieces(nextBoard, nextTurn);
      }
      nextTurn = getNextActiveSeat(nextPlayers, nextTurn);
    } else {
      const activePlayers = nextPlayers.filter((p) => p.status === 'active');
      if (activePlayers.length === 2 && state.teamMode === 'ffa') {
        nextState.status = 'finished';
        nextState.isDraw = true;
        nextState.endReason = `Empate por afogamento (${candidate.username} sem lances legais).`;
        for (const p of nextPlayers) {
          if (p.status === 'active') p.status = 'draw';
        }
        break;
      } else {
        candidate.status = 'eliminated';
        candidate.eliminationOrder = getNextEliminationOrder(nextPlayers);
        eliminatedSeats.push(nextTurn);
        removePlayerPieces(nextBoard, nextTurn);
        nextTurn = getNextActiveSeat(nextPlayers, nextTurn);
      }
    }
  }

  const winFinal = checkWinnerState(nextPlayers, state.teamMode);
  if (nextState.status !== 'finished' && winFinal.finished) {
    nextState.status = 'finished';
    nextState.winnerSeat = winFinal.winnerSeat;
    nextState.winnerTeam = winFinal.winnerTeam;
    nextState.endReason = winFinal.reason;
  } else if (nextState.status !== 'finished' && halfMoveClock >= 50 * state.maxPlayers) {
    nextState.status = 'finished';
    nextState.isDraw = true;
    nextState.endReason = 'Empate pela regra dos 50 lances sem captura ou movimento de peão.';
    for (const p of nextPlayers) {
      if (p.status === 'active') p.status = 'draw';
    }
  }

  const inCheckSeats: number[] = [];
  for (const p of nextPlayers) {
    if (p.status === 'active' && isPlayerInCheck(nextBoard, nextPlayers, p.seat)) {
      inCheckSeats.push(p.seat);
    }
  }

  const isCheck = inCheckSeats.length > 0;
  const isCheckmate = eliminatedSeats.length > 0;
  const prefix = movingPiece.type === 'P' ? '' : movingPiece.type;
  const capSym = captured ? 'x' : '-';
  const promoSym = chosen.promotion ? `=${chosen.promotion}` : '';
  let notation = `${prefix}${formatCoordNotation(from)}${capSym}${formatCoordNotation(to)}${promoSym}`;
  if (isCheckmate) notation += '#';
  else if (isCheck) notation += '+';

  const moveRecord: MoveRecord = {
    ply: state.history.length + 1,
    seat: state.turnSeat,
    pieceType: movingPiece.type,
    from,
    to,
    captured,
    promotion: chosen.promotion,
    isCheck,
    isCheckmate,
    eliminatedSeats: eliminatedSeats.length > 0 ? eliminatedSeats : undefined,
    notation,
  };

  nextState = {
    ...nextState,
    turnSeat: nextTurn,
    inCheckSeats,
    lastMove: moveRecord,
    history: [...state.history, moveRecord],
  };

  return { state: nextState, move: moveRecord };
}

export function offerOrAcceptDraw(state: GameState, seat: number): GameState {
  if (state.status !== 'playing') {
    throw new Error('A partida já foi encerrada.');
  }
  const player = state.players[seat];
  if (!player || player.status !== 'active') {
    throw new Error('Apenas jogadores ativos podem propor ou aceitar empate.');
  }

  const offers = new Set(state.drawOffers);
  offers.add(seat);

  const activeSeats = state.players
    .filter((p) => p.status === 'active')
    .map((p) => p.seat);
  const allAgreed = activeSeats.every((s) => offers.has(s));

  if (allAgreed) {
    const nextPlayers = state.players.map((p) =>
      p.status === 'active' ? { ...p, status: 'draw' as const } : { ...p }
    );
    return {
      ...state,
      players: nextPlayers,
      drawOffers: Array.from(offers),
      status: 'finished',
      isDraw: true,
      winnerSeat: null,
      winnerTeam: null,
      endReason: 'Empate por acordo mútuo entre os jogadores.',
    };
  }

  return {
    ...state,
    drawOffers: Array.from(offers),
  };
}

export function resignPlayer(state: GameState, seat: number, now = Date.now()): GameState {
  if (state.status !== 'playing') {
    throw new Error('A partida já foi encerrada.');
  }

  const nextBoard = cloneBoard(state.board);
  const nextPlayers = state.players.map((p) => ({ ...p }));
  const player = nextPlayers[seat];

  if (!player || player.status !== 'active') {
    throw new Error('Jogador não está ativo nesta partida.');
  }

  player.status = 'resigned';
  player.eliminationOrder = getNextEliminationOrder(nextPlayers);

  if (state.maxPlayers > 2) {
    removePlayerPieces(nextBoard, seat);
  }

  const winCheck = checkWinnerState(nextPlayers, state.teamMode);
  const turnSeat = winCheck.finished
    ? state.turnSeat
    : state.turnSeat === seat
    ? getNextActiveSeat(nextPlayers, seat)
    : state.turnSeat;

  return {
    ...state,
    board: nextBoard,
    players: nextPlayers,
    turnSeat,
    turnStartedAt: now,
    drawOffers: state.drawOffers.filter((s) => s !== seat),
    status: winCheck.finished ? 'finished' : 'playing',
    winnerSeat: winCheck.winnerSeat,
    winnerTeam: winCheck.winnerTeam,
    endReason: winCheck.finished ? `${player.username} desistiu. ${winCheck.reason}` : null,
  };
}
