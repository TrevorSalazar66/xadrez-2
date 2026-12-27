import assert from 'node:assert/strict';
import { coordKey, inBounds, sameCoord } from './cubeTopology';
import {
  applyMove,
  createInitialGameState,
  evaluateTimeout,
  getBoardAtPly,
  getInspectionMovesForSquare,
  getLegalMovesForSquare,
  isPlayerInCheck,
  offerOrAcceptDraw,
} from './chessEngine';
import { calculateEloOutcomes } from './elo';

// 0. Testar geometria do Cubo em Cruz 3D (14x14x14 sem os cantos 3x3)
assert.equal(inBounds({ x: 0, y: 0, z: 0 }), false, 'Canto (0,0,0) deve estar fora');
assert.equal(inBounds({ x: 1, y: 6, z: 1 }), false, 'Canto lateral (1,6,1) deve estar fora');
assert.equal(inBounds({ x: 6, y: 6, z: 6 }), true, 'Miolo central deve estar dentro');
assert.equal(inBounds({ x: 6, y: 6, z: 13 }), true, 'Braço Frente (z=13) deve estar dentro');
assert.equal(inBounds({ x: 13, y: 6, z: 6 }), true, 'Braço Direita (x=13) deve estar dentro');
assert.equal(inBounds({ x: 6, y: 13, z: 6 }), true, 'Braço Topo (y=13) deve estar dentro');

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

console.log('✓ Todos os testes do Cubo em Cruz 3D (14x14x14) passaram com sucesso!');
