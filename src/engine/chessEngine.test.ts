import assert from 'node:assert/strict';
import { coordKey, inBounds, sameCoord } from './cubeTopology';
import {
  applyMove,
  createInitialGameState,
  evaluateTimeout,
  getAttackedSquaresForPiece,
  getBoardAtPly,
  getInspectionMovesForSquare,
  getKingEscapeSquares,
  getLegalMovesForSquare,
  isPlayerInCheck,
  offerOrAcceptDraw,
} from './chessEngine';
import { calculateEloOutcomes } from './elo';

// 0. Testar geometria do Cubo Espacial Completo 3D (14x14x14 com cantos expandidos)
assert.equal(inBounds({ x: -1, y: 0, z: 0 }), false, 'Fora do limite negativo');
assert.equal(inBounds({ x: 14, y: 6, z: 6 }), false, 'Fora do limite superior');
assert.equal(inBounds({ x: 0, y: 0, z: 0 }), true, 'Canto (0,0,0) expandido deve estar dentro');
assert.equal(inBounds({ x: 1, y: 6, z: 1 }), true, 'Canto lateral (1,6,1) expandido deve estar dentro');
assert.equal(inBounds({ x: 13, y: 13, z: 13 }), true, 'Canto oposto (13,13,13) deve estar dentro');
assert.equal(inBounds({ x: 6, y: 6, z: 6 }), true, 'Centro deve estar dentro');

// 1. Testar estado inicial em Cruz 3D para 2..6 FFA e 2x2 / 3x3 equipes
for (let n = 2; n <= 6; n++) {
  const players = Array.from({ length: n }, (_, i) => ({
    seat: i,
    userId: `u${i}`,
    username: `Player${i}`,
    elo: 1200,
  }));
  const st = createInitialGameState(n, players, 600, 25, 1000, 'ffa');
  assert.equal(Object.keys(st.board).length, n * 16, `Sobreposição em n=${n}`);
  for (const p of st.players) {
    assert.equal(
      isPlayerInCheck(st.board, st.players, p.seat),
      false,
      `Jogador ${p.seat} começou em xeque em n=${n}`
    );
  }
}

for (const n of [4, 6]) {
  const players = Array.from({ length: n }, (_, i) => ({
    seat: i,
    userId: `u${i}`,
    username: `T${i}`,
    elo: 1200,
  }));
  const st = createInitialGameState(n, players, 600, 25, 1000, 'teams');
  assert.equal(st.teamMode, 'teams');
  assert.equal(st.players.filter((p) => p.team === 0).length, n / 2);
  assert.equal(st.players.filter((p) => p.team === 1).length, n / 2);
}

// 2. Testar peão no Cubo em Cruz 3D:
//    Jogador 0 (Frente z=13, avança -Z): peão em (5, 6, 12)
//    Jogador 1 (Trás z=0, avança +Z): peão em (5, 6, 1)
const st2 = createInitialGameState(
  2,
  [
    { seat: 0, userId: 'u0', username: 'Alice', elo: 1200 },
    { seat: 1, userId: 'u1', username: 'Bob', elo: 1200 },
  ],
  600,
  25,
  10_000
);

const enemyInspect = getInspectionMovesForSquare(st2, { x: 5, y: 6, z: 1 });
assert.equal(enemyInspect.length, 2, 'Deve mostrar range de peça inimiga fora do turno');

const pawnPos = { x: 5, y: 6, z: 12 };
const { state: afterFwd } = applyMove(st2, pawnPos, { x: 5, y: 6, z: 10 }, undefined, 15_000);
const { state: afterP1 } = applyMove(
  afterFwd,
  { x: 5, y: 6, z: 1 },
  { x: 5, y: 6, z: 2 },
  undefined,
  20_000
);

// Peão inimigo na diagonal TRASEIRA (6,6,11) vs diagonal DIANTEIRA (6,6,9)
const customTest = {
  ...afterP1,
  board: {
    ...afterP1.board,
    [coordKey({ x: 6, y: 6, z: 11 })]: {
      id: 'enemy_back',
      type: 'P' as const,
      owner: 1,
      hasMoved: true,
      pawnForward: { x: 0, y: 0, z: 1 },
    },
    [coordKey({ x: 6, y: 6, z: 9 })]: {
      id: 'enemy_front',
      type: 'P' as const,
      owner: 1,
      hasMoved: true,
      pawnForward: { x: 0, y: 0, z: 1 },
    },
  },
};
const capMoves = getLegalMovesForSquare(customTest, { x: 5, y: 6, z: 10 });
assert.ok(
  capMoves.some((m) => sameCoord(m.to, { x: 6, y: 6, z: 9 }) && m.captures),
  'Peão DEVE capturar na diagonal à frente'
);
assert.ok(
  !capMoves.some((m) => sameCoord(m.to, { x: 6, y: 6, z: 11 })),
  'Peão NÃO pode capturar na diagonal para trás'
);
assert.ok(
  capMoves.some((m) => sameCoord(m.to, { x: 5, y: 6, z: 11 }) && !m.captures),
  'Peão pode recuar 1 casa vazia para trás'
);

// 3. Testar replay (getBoardAtPly)
const ply0 = getBoardAtPly(afterP1, 0);
assert.ok(ply0[coordKey(pawnPos)]?.type === 'P');
const ply1 = getBoardAtPly(afterP1, 1);
assert.ok(ply1[coordKey({ x: 5, y: 6, z: 10 })]?.type === 'P');

// 4. Testar exclusão por inatividade + empate + ELO
const { state: timedOutState, timedOut } = evaluateTimeout(afterP1, 20_000 + 151_000);
assert.equal(timedOut, true);
assert.equal(timedOutState.status, 'finished');

const draw2 = offerOrAcceptDraw(offerOrAcceptDraw(afterP1, 0), 1);
assert.equal(draw2.isDraw, true);

const eloWin = calculateEloOutcomes(timedOutState.players, false);
assert.equal(eloWin[0].eloDelta, -16);
assert.equal(eloWin[1].eloDelta, 16);

// 5. Testar promoção de peão na parede oposta (Seat 0 promove em z=0)
const promoState = {
  ...st2,
  board: {
    [coordKey({ x: 6, y: 6, z: 13 })]: { id: 'k0', type: 'K' as const, owner: 0, hasMoved: false },
    [coordKey({ x: 10, y: 6, z: 0 })]: { id: 'k1', type: 'K' as const, owner: 1, hasMoved: false },
    [coordKey({ x: 5, y: 6, z: 1 })]: {
      id: 'p0',
      type: 'P' as const,
      owner: 0,
      hasMoved: true,
      pawnForward: { x: 0, y: 0, z: -1 },
    },
  },
};
const { state: afterPromo } = applyMove(
  promoState,
  { x: 5, y: 6, z: 1 },
  { x: 5, y: 6, z: 0 },
  'Q',
  25_000
);
assert.equal(afterPromo.board[coordKey({ x: 5, y: 6, z: 0 })]?.type, 'Q', 'Peão deve promover para Rainha');
assert.equal(afterPromo.board[coordKey({ x: 5, y: 6, z: 0 })]?.pawnForward, undefined);

// 6. Testar xeque-mate real (2 jogadores) no canto expandido (0,0,0)
const mateSetup = {
  ...st2,
  board: {
    [coordKey({ x: 10, y: 10, z: 13 })]: { id: 'k0', type: 'K' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 0, y: 0, z: 0 })]: { id: 'k1', type: 'K' as const, owner: 1, hasMoved: true },
    [coordKey({ x: 1, y: 1, z: 2 })]: { id: 'q0', type: 'Q' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 1, y: 1, z: 5 })]: { id: 'r0', type: 'R' as const, owner: 0, hasMoved: true },
  },
};
const { state: afterMate, move: mateMove } = applyMove(
  mateSetup,
  { x: 1, y: 1, z: 2 },
  { x: 1, y: 1, z: 1 },
  undefined,
  30_000
);
assert.equal(afterMate.status, 'finished', 'Xeque-mate deve encerrar a partida 1v1');
assert.equal(afterMate.winnerSeat, 0);
assert.equal(mateMove.isCheckmate, true);

// 7. Testar afogamento (stalemate) em 2 jogadores no canto expandido (0,0,0)
const staleSetup = {
  ...st2,
  board: {
    [coordKey({ x: 10, y: 10, z: 13 })]: { id: 'k0', type: 'K' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 0, y: 0, z: 0 })]: { id: 'k1', type: 'K' as const, owner: 1, hasMoved: true },
    [coordKey({ x: 1, y: 2, z: 0 })]: { id: 'ra', type: 'R' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 2, y: 1, z: 0 })]: { id: 'rb', type: 'R' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 0, y: 2, z: 1 })]: { id: 'rc', type: 'R' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 1, y: 3, z: 1 })]: { id: 'rd', type: 'R' as const, owner: 0, hasMoved: true },
  },
};
const { state: afterStale } = applyMove(
  staleSetup,
  { x: 1, y: 3, z: 1 },
  { x: 1, y: 2, z: 1 },
  undefined,
  35_000
);
assert.equal(afterStale.status, 'finished');
assert.equal(afterStale.isDraw, true, 'Afogamento em 1v1 deve resultar em empate');

// 8. Testar eliminação em partida de 3 jogadores (remove peças do eliminado e continua)
const st3 = createInitialGameState(
  3,
  [
    { seat: 0, userId: 'u0', username: 'A', elo: 1200 },
    { seat: 1, userId: 'u1', username: 'B', elo: 1200 },
    { seat: 2, userId: 'u2', username: 'C', elo: 1200 },
  ],
  600,
  25,
  10_000
);
const elimSetup = {
  ...st3,
  board: {
    [coordKey({ x: 10, y: 10, z: 13 })]: { id: 'k0', type: 'K' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 0, y: 0, z: 0 })]: { id: 'k1', type: 'K' as const, owner: 1, hasMoved: true },
    [coordKey({ x: 13, y: 6, z: 6 })]: { id: 'k2', type: 'K' as const, owner: 2, hasMoved: true },
    [coordKey({ x: 1, y: 1, z: 2 })]: { id: 'q0', type: 'Q' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 1, y: 1, z: 5 })]: { id: 'r0', type: 'R' as const, owner: 0, hasMoved: true },
  },
};
const { state: afterElim } = applyMove(
  elimSetup,
  { x: 1, y: 1, z: 2 },
  { x: 1, y: 1, z: 1 },
  undefined,
  40_000
);
assert.equal(afterElim.status, 'playing', 'Partida de 3 jogadores continua após 1 eliminação');
assert.equal(afterElim.players[1].status, 'eliminated');
assert.equal(afterElim.turnSeat, 2, 'Turno deve passar para o jogador 2');
assert.equal(afterElim.board[coordKey({ x: 0, y: 0, z: 0 })], undefined, 'Peças do eliminado devem ser removidas');

// 9. Testar preview de casas atacadas na nova posição (peão e rainha)
const pawnAttacks = getAttackedSquaresForPiece(customTest, { x: 5, y: 6, z: 10 });
assert.equal(pawnAttacks.length, 4, 'Peão deve mostrar as 4 diagonais à frente que ataca');
assert.ok(
  pawnAttacks.some((a) => sameCoord(a.coord, { x: 6, y: 6, z: 9 }) && a.threatensEnemy),
  'Preview de ataque do peão deve destacar inimigo ameaçado na diagonal à frente'
);
const queenAttacks = getAttackedSquaresForPiece(afterMate, { x: 1, y: 1, z: 1 });
assert.ok(
  queenAttacks.some((a) => sameCoord(a.coord, { x: 0, y: 0, z: 0 }) && a.threatensEnemy),
  'Preview de ataque da rainha deve destacar rei inimigo no canto expandido'
);

// 10. Testar ELO em modo equipes 2x2
const stTeams = createInitialGameState(
  4,
  [
    { seat: 0, userId: 't0', username: 'A1', elo: 1200 },
    { seat: 1, userId: 't1', username: 'B1', elo: 1200 },
    { seat: 2, userId: 't2', username: 'A2', elo: 1200 },
    { seat: 3, userId: 't3', username: 'B2', elo: 1200 },
  ],
  600,
  25,
  10_000,
  'teams'
);
const teamElo = calculateEloOutcomes(stTeams.players, false, 32, 'teams', 0);
assert.equal(teamElo[0].eloDelta, 16);
assert.equal(teamElo[2].eloDelta, 16);
assert.equal(teamElo[1].eloDelta, -16);
assert.equal(teamElo[3].eloDelta, -16);

// 11. Testar Auxílio Visual de Rede de Mate (getKingEscapeSquares)
const escapeAfterMate = getKingEscapeSquares(afterMate, 1);
assert.ok(escapeAfterMate && escapeAfterMate.free.length === 0, 'Em xeque-mate, Rei deve ter 0 casas de fuga');

// 12. Testar Colapso Dimensional por tempo (15% do tempo máximo) + morte de peça fora da zona segura
const shrinkTimeBase = createInitialGameState(
  2,
  [
    { seat: 0, userId: 'u0', username: 'A', elo: 1200 },
    { seat: 1, userId: 'u1', username: 'B', elo: 1200 },
  ],
  600,
  100, // sem timeout de turno para isolar o teste de zona segura
  10_000
);
// Coloca ambos os Reis no centro seguro (6,6,6) e (7,7,7), e uma Torre de Seat 0 na borda (0,0,0)
const shrinkSetup = {
  ...shrinkTimeBase,
  board: {
    [coordKey({ x: 6, y: 6, z: 6 })]: { id: 'k0', type: 'K' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 7, y: 7, z: 7 })]: { id: 'k1', type: 'K' as const, owner: 1, hasMoved: true },
    [coordKey({ x: 0, y: 0, z: 0 })]: { id: 'r_edge', type: 'R' as const, owner: 0, hasMoved: true },
  },
};
// 15% de 600s = 90s -> após 91s deve fechar para nível 1 (1..12) e matar a Torre em (0,0,0)
const { state: shrunkByTime, timedOut: shrunkFlag } = evaluateTimeout(shrinkSetup, 10_000 + 91_000);
assert.equal(shrunkFlag, true);
assert.equal(shrunkByTime.shrinkLevel, 1, 'Zona segura deve fechar após 15% do tempo');
assert.equal(shrunkByTime.board[coordKey({ x: 0, y: 0, z: 0 })], undefined, 'Peça fora da zona segura deve morrer');

// 13. Testar Colapso Dimensional após 5 rodadas sem captura (com aviso na 4ª rodada)
let droughtState = {
  ...shrinkSetup,
  board: {
    [coordKey({ x: 6, y: 6, z: 6 })]: { id: 'k0', type: 'K' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 8, y: 8, z: 8 })]: { id: 'k1', type: 'K' as const, owner: 1, hasMoved: true },
    [coordKey({ x: 0, y: 0, z: 0 })]: { id: 'r_edge', type: 'R' as const, owner: 0, hasMoved: true },
  },
};
let t = 11_000;
for (let round = 0; round < 5; round++) {
  const k0From = round % 2 === 0 ? { x: 6, y: 6, z: 6 } : { x: 6, y: 6, z: 7 };
  const k0To = round % 2 === 0 ? { x: 6, y: 6, z: 7 } : { x: 6, y: 6, z: 6 };
  const k1From = round % 2 === 0 ? { x: 8, y: 8, z: 8 } : { x: 8, y: 8, z: 9 };
  const k1To = round % 2 === 0 ? { x: 8, y: 8, z: 9 } : { x: 8, y: 8, z: 8 };
  droughtState = applyMove(droughtState, k0From, k0To, undefined, (t += 1000)).state;
  droughtState = applyMove(droughtState, k1From, k1To, undefined, (t += 1000)).state;
  if (round === 3) {
    assert.equal(droughtState.shrinkWarning, true, 'Na 4ª rodada sem captura deve aparecer aviso visual');
  }
}
assert.equal(droughtState.shrinkLevel, 1, 'Na 5ª rodada sem captura deve fechar a zona segura');
assert.equal(droughtState.board[coordKey({ x: 0, y: 0, z: 0 })], undefined, 'Peça na borda deve morrer no fechamento por 5 rodadas');

// 14. Testar Rei do Centro (sobreviver 1 rodada no miolo 2x2x2 sem xeque)
const kothBase = createInitialGameState(
  2,
  [
    { seat: 0, userId: 'u0', username: 'A', elo: 1200 },
    { seat: 1, userId: 'u1', username: 'B', elo: 1200 },
  ],
  600,
  100,
  10_000,
  'ffa',
  { kingOfTheHill: true }
);
const kothSetup = {
  ...kothBase,
  board: {
    [coordKey({ x: 6, y: 6, z: 5 })]: { id: 'k0', type: 'K' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 10, y: 10, z: 10 })]: { id: 'k1', type: 'K' as const, owner: 1, hasMoved: true },
  },
};
const kothStep1 = applyMove(kothSetup, { x: 6, y: 6, z: 5 }, { x: 6, y: 6, z: 6 }, undefined, 12_000).state;
assert.equal(kothStep1.status, 'playing', 'Entrar no centro ainda exige sobreviver 1 rodada');
const kothStep2 = applyMove(kothStep1, { x: 10, y: 10, z: 10 }, { x: 10, y: 10, z: 9 }, undefined, 14_000).state;
assert.equal(kothStep2.status, 'finished', 'Manter o Rei no centro por 1 rodada sem xeque deve vencer');
assert.equal(kothStep2.winnerSeat, 0);

// 15. Testar 5 Xeques
const fiveChkBase = createInitialGameState(
  2,
  [
    { seat: 0, userId: 'u0', username: 'A', elo: 1200 },
    { seat: 1, userId: 'u1', username: 'B', elo: 1200 },
  ],
  600,
  100,
  10_000,
  'ffa',
  { fiveChecks: true }
);
const fiveChkSetup = {
  ...fiveChkBase,
  checksGiven: { 0: 4 },
  board: {
    [coordKey({ x: 10, y: 10, z: 10 })]: { id: 'k0', type: 'K' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 5, y: 5, z: 5 })]: { id: 'k1', type: 'K' as const, owner: 1, hasMoved: true },
    [coordKey({ x: 5, y: 5, z: 8 })]: { id: 'r0', type: 'R' as const, owner: 0, hasMoved: true },
  },
};
// Move a torre para (5,5,7) dando o 5º xeque
const after5thCheck = applyMove(fiveChkSetup, { x: 5, y: 5, z: 8 }, { x: 5, y: 5, z: 7 }, undefined, 12_000).state;
assert.equal(after5thCheck.status, 'finished', '5º xeque deve encerrar a partida com vitória');
assert.equal(after5thCheck.winnerSeat, 0);

// 16. Testar Eliminação por Pontos (lanterna por 3 rodadas seguidas com déficit >= 8 pts)
const ptsBase = createInitialGameState(
  2,
  [
    { seat: 0, userId: 'u0', username: 'A', elo: 1200 },
    { seat: 1, userId: 'u1', username: 'B', elo: 1200 },
  ],
  600,
  100,
  10_000,
  'ffa',
  { pointsElimination: true, pointsMargin: 8 }
);
let ptsState = {
  ...ptsBase,
  board: {
    [coordKey({ x: 6, y: 6, z: 6 })]: { id: 'k0', type: 'K' as const, owner: 0, hasMoved: true },
    [coordKey({ x: 6, y: 8, z: 6 })]: { id: 'q0', type: 'Q' as const, owner: 0, hasMoved: true }, // 9 pts vs 0 pts
    [coordKey({ x: 10, y: 10, z: 10 })]: { id: 'k1', type: 'K' as const, owner: 1, hasMoved: true },
  },
};
let pt = 11_000;
for (let r = 0; r < 3; r++) {
  const k0f = r % 2 === 0 ? { x: 6, y: 6, z: 6 } : { x: 6, y: 6, z: 7 };
  const k0t = r % 2 === 0 ? { x: 6, y: 6, z: 7 } : { x: 6, y: 6, z: 6 };
  const k1f = r % 2 === 0 ? { x: 10, y: 10, z: 10 } : { x: 10, y: 10, z: 9 };
  const k1t = r % 2 === 0 ? { x: 10, y: 10, z: 9 } : { x: 10, y: 10, z: 10 };
  ptsState = applyMove(ptsState, k0f, k0t, undefined, (pt += 1000)).state;
  ptsState = applyMove(ptsState, k1f, k1t, undefined, (pt += 1000)).state;
}
assert.equal(ptsState.status, 'finished', 'Ficar 3 rodadas seguidas com déficit >= 8 pts deve eliminar o lanterna');
assert.equal(ptsState.winnerSeat, 0);

console.log('✓ Todos os testes do Cubo Espacial 3D completo (14x14x14) passaram com sucesso!');
