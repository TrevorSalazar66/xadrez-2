import {
  applyMove,
  createInitialGameState,
  evaluateTimeout,
  getTeamFaces,
  normalizeVictoryRules,
  offerOrAcceptDraw,
  resignPlayer,
} from '../src/engine/chessEngine';
import { calculateEloOutcomes } from '../src/engine/elo';
import type {
  Coord,
  GameState,
  PieceType,
  TeamMode,
  VictoryRules,
} from '../src/engine/types';
import {
  generateRandomHex,
  generateRoomKey6,
  hashPassword,
  verifyPassword,
} from './crypto';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

const MAX_GLOBAL_ACTIVE_MATCHES = 12;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 dias
const QUEUE_STALE_MS = 35_000;
const WAITING_ROOM_TTL_MS = 1000 * 60 * 15; // 15 min sem iniciar
const FINISHED_MATCH_TTL_MS = 120_000; // 2 min para visualizar resultado e replay pós-jogo

// Chat aceita apenas caracteres alfanuméricos (incluindo acentos), espaços e emojis
const CHAT_ALLOWED_REGEX = /^[\p{L}\p{N}\s\p{Extended_Pictographic}\uFE0F\u200D]+$/u;

interface AuthUser {
  id: string;
  username: string;
  email: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  games_played: number;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function errorJson(message: string, status = 400): Response {
  return json({ error: message }, status);
}

function parseRulesJson(raw: unknown): VictoryRules {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      return normalizeVictoryRules(JSON.parse(raw) as Partial<VictoryRules>);
    } catch {
      return normalizeVictoryRules(null);
    }
  }
  return normalizeVictoryRules(null);
}

async function parseBody<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

async function getAuthUser(req: Request, env: Env): Promise<AuthUser | null> {
  const header = req.headers.get('Authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;

  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.email, u.elo, u.wins, u.losses, u.draws, u.games_played
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > ?`
  )
    .bind(token, now)
    .first<AuthUser>();

  return row ?? null;
}

async function generateUniqueRoomKey(env: Env): Promise<string | null> {
  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = generateRoomKey6();
    const exists = await env.DB.prepare(
      `SELECT id FROM matches WHERE room_key = ? AND status IN ('waiting', 'playing')`
    )
      .bind(candidate)
      .first();
    if (!exists) return candidate;
  }
  return null;
}

async function cleanupStaleMatches(env: Env): Promise<void> {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM matches WHERE status = 'waiting' AND updated_at < ?`
    ).bind(now - WAITING_ROOM_TTL_MS),
    env.DB.prepare(
      `DELETE FROM matches WHERE status = 'finished' AND updated_at < ?`
    ).bind(now - FINISHED_MATCH_TTL_MS),
  ]);
}

async function getActiveMatchCount(env: Env): Promise<number> {
  await cleanupStaleMatches(env);
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM matches WHERE status IN ('waiting', 'playing')`
  ).first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

async function finalizeMatchAndApplyElo(
  env: Env,
  matchId: string,
  state: GameState
): Promise<void> {
  const now = Date.now();
  const winnerUserId =
    state.winnerSeat !== null ? state.players[state.winnerSeat]?.userId ?? null : null;

  // Transição atômica: garante que apenas UMA requisição concorrente aplique ELO/estatísticas
  // Preserva initialBoard e history nos 2 minutos finais para permitir replay pós-jogo
  const lock = await env.DB.prepare(
    `UPDATE matches
     SET status = 'finished',
         state_json = ?,
         winner_user_id = ?,
         result_summary = ?,
         updated_at = ?
     WHERE id = ? AND status = 'playing'`
  )
    .bind(
      JSON.stringify(state),
      winnerUserId,
      state.endReason ?? 'Partida encerrada',
      now,
      matchId
    )
    .run();

  if (!lock.meta.changes) {
    return;
  }

  const outcomes = calculateEloOutcomes(
    state.players,
    state.isDraw,
    32,
    state.teamMode,
    state.winnerTeam
  );

  const statements: D1PreparedStatement[] = [
    // Chat temporário: deletado automaticamente ao encerrar a partida!
    env.DB.prepare(`DELETE FROM match_chat WHERE match_id = ?`).bind(matchId),
    // Limpa partidas antigas já encerradas (> 2 min) para manter no banco apenas os dados do ranking
    env.DB.prepare(
      `DELETE FROM matches WHERE status = 'finished' AND updated_at < ?`
    ).bind(now - FINISHED_MATCH_TTL_MS),
  ];

  for (const o of outcomes) {
    const pState = state.players[o.seat];
    const winInc = o.result === 'win' ? 1 : 0;
    const lossInc = o.result === 'loss' ? 1 : 0;
    const drawInc = o.result === 'draw' ? 1 : 0;

    // Mapeia status 'timeout' para 'eliminated' no CHECK do banco se necessário
    const dbStatus = pState.status === 'timeout' ? 'eliminated' : pState.status;

    statements.push(
      env.DB.prepare(
        `UPDATE users
         SET elo = ?,
             wins = wins + ?,
             losses = losses + ?,
             draws = draws + ?,
             games_played = games_played + 1
         WHERE id = ?`
      ).bind(o.eloAfter, winInc, lossInc, drawInc, o.userId)
    );

    statements.push(
      env.DB.prepare(
        `UPDATE match_players
         SET player_status = ?,
             elimination_order = ?,
             elo_delta = ?
         WHERE match_id = ? AND user_id = ?`
      ).bind(dbStatus, pState.eliminationOrder, o.eloDelta, matchId, o.userId)
    );
  }

  await env.DB.batch(statements);
}

async function checkAndApplyTimeoutIfNeeded(
  env: Env,
  matchId: string,
  state: GameState
): Promise<GameState> {
  const { state: checked, timedOut } = evaluateTimeout(state, Date.now());
  if (!timedOut) return state;

  if (checked.status === 'finished') {
    await finalizeMatchAndApplyElo(env, matchId, checked);
  } else {
    await env.DB.prepare(
      `UPDATE matches SET state_json = ?, updated_at = ? WHERE id = ?`
    )
      .bind(JSON.stringify(checked), Date.now(), matchId)
      .run();
  }
  return checked;
}

async function getMatchDetails(env: Env, matchId: string, checkTimer = true) {
  const match = await env.DB.prepare(
    `SELECT m.*, u.username AS host_username
     FROM matches m
     JOIN users u ON u.id = m.host_user_id
     WHERE m.id = ?`
  )
    .bind(matchId)
    .first<Record<string, unknown>>();

  if (!match) return null;

  let parsedState: GameState | null = match.state_json
    ? (JSON.parse(match.state_json as string) as GameState)
    : null;

  if (checkTimer && match.status === 'playing' && parsedState) {
    const updatedState = await checkAndApplyTimeoutIfNeeded(env, matchId, parsedState);
    if (updatedState !== parsedState) {
      return getMatchDetails(env, matchId, false);
    }
  }

  const { results: players } = await env.DB.prepare(
    `SELECT mp.seat_index, mp.face_index, mp.player_status, mp.elimination_order,
            mp.elo_before, mp.elo_delta, mp.joined_at,
            u.id AS user_id, u.username, u.elo
     FROM match_players mp
     JOIN users u ON u.id = mp.user_id
     WHERE mp.match_id = ?
     ORDER BY mp.seat_index ASC`
  )
    .bind(matchId)
    .all<Record<string, unknown>>();

  return {
    id: match.id as string,
    roomKey: match.room_key as string,
    hostUserId: match.host_user_id as string,
    hostUsername: match.host_username as string,
    maxPlayers: match.max_players as number,
    teamMode: ((match.team_mode as string) || 'ffa') as TeamMode,
    timeLimitSeconds: Number(match.time_limit_seconds ?? 600),
    inactivityPercent: Number(match.inactivity_percent ?? 25),
    rules: parseRulesJson(match.rules_json),
    status: match.status as 'waiting' | 'playing' | 'finished',
    winnerUserId: (match.winner_user_id as string | null) ?? null,
    resultSummary: (match.result_summary as string | null) ?? null,
    createdAt: match.created_at as number,
    updatedAt: match.updated_at as number,
    serverNow: Date.now(),
    players: (players ?? []).map((p) => ({
      seat: p.seat_index as number,
      face: p.face_index as number,
      userId: p.user_id as string,
      username: p.username as string,
      elo: p.elo as number,
      eloBefore: p.elo_before as number,
      eloDelta: p.elo_delta as number,
      status: p.player_status as string,
    })),
    state: parsedState,
  };
}

/**
 * Tenta formar uma partida na fila de matchmaking com a mesma configuração e ELO mais similar possível.
 */
async function tryFormMatchFromQueue(
  env: Env,
  user: AuthUser,
  maxPlayers: number,
  teamMode: TeamMode,
  timeLimitSeconds: number,
  inactivityPercent: number,
  rules: VictoryRules
): Promise<string | null> {
  const now = Date.now();
  const rulesJson = JSON.stringify(rules);
  await env.DB.prepare(
    `DELETE FROM matchmaking_queue WHERE matched_match_id IS NULL AND last_ping_at < ?`
  )
    .bind(now - QUEUE_STALE_MS)
    .run();

  const selfEntry = await env.DB.prepare(
    `SELECT matched_match_id FROM matchmaking_queue WHERE user_id = ?`
  )
    .bind(user.id)
    .first<{ matched_match_id: string | null }>();

  if (selfEntry?.matched_match_id) {
    return selfEntry.matched_match_id;
  }

  const { results: candidates } = await env.DB.prepare(
    `SELECT user_id, username, elo
     FROM matchmaking_queue
     WHERE matched_match_id IS NULL
       AND max_players = ?
       AND team_mode = ?
       AND time_limit_seconds = ?
       AND inactivity_percent = ?
       AND rules_json = ?
     ORDER BY ABS(elo - ?) ASC, joined_at ASC
     LIMIT ?`
  )
    .bind(
      maxPlayers,
      teamMode,
      timeLimitSeconds,
      inactivityPercent,
      rulesJson,
      user.elo,
      maxPlayers
    )
    .all<{ user_id: string; username: string; elo: number }>();

  if (!candidates || candidates.length < maxPlayers) {
    return null;
  }

  const activeCount = await getActiveMatchCount(env);
  if (activeCount >= MAX_GLOBAL_ACTIVE_MATCHES) {
    return null;
  }

  const roomKey = await generateUniqueRoomKey(env);
  if (!roomKey) return null;

  const matchId = crypto.randomUUID();

  // Reserva atomicamente os candidatos na fila para evitar partidas duplicadas em concorrência
  const claimResults = await env.DB.batch(
    candidates.map((c) =>
      env.DB.prepare(
        `UPDATE matchmaking_queue
         SET matched_match_id = ?
         WHERE user_id = ? AND matched_match_id IS NULL`
      ).bind(matchId, c.user_id)
    )
  );
  const claimedCount = claimResults.reduce((acc, r) => acc + (r.meta.changes ?? 0), 0);
  if (claimedCount < maxPlayers) {
    await env.DB.prepare(
      `UPDATE matchmaking_queue SET matched_match_id = NULL WHERE matched_match_id = ?`
    )
      .bind(matchId)
      .run();
    const recheck = await env.DB.prepare(
      `SELECT matched_match_id FROM matchmaking_queue WHERE user_id = ?`
    )
      .bind(user.id)
      .first<{ matched_match_id: string | null }>();
    return recheck?.matched_match_id ?? null;
  }

  const faces = getTeamFaces(maxPlayers, teamMode);

  const playerInits = candidates.map((c, idx) => ({
    seat: idx,
    userId: c.user_id,
    username: c.username,
    elo: c.elo,
  }));

  const initialState = createInitialGameState(
    maxPlayers,
    playerInits,
    timeLimitSeconds,
    inactivityPercent,
    now,
    teamMode,
    rules
  );

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO matches (id, room_key, host_user_id, max_players, team_mode, time_limit_seconds, inactivity_percent, rules_json, status, state_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'playing', ?, ?, ?)`
    ).bind(
      matchId,
      roomKey,
      candidates[0].user_id,
      maxPlayers,
      teamMode,
      timeLimitSeconds,
      inactivityPercent,
      rulesJson,
      JSON.stringify(initialState),
      now,
      now
    ),
  ];

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    stmts.push(
      env.DB.prepare(
        `INSERT INTO match_players (match_id, user_id, seat_index, face_index, player_status, elo_before, elo_delta, joined_at)
         VALUES (?, ?, ?, ?, 'active', ?, 0, ?)`
      ).bind(matchId, c.user_id, i, faces[i], c.elo, now)
    );
  }

  await env.DB.batch(stmts);
  return matchId;
}

async function handleApi(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  // --- AUTH ---
  if (method === 'POST' && path === '/api/auth/register') {
    const body = await parseBody<{
      username?: string;
      email?: string;
      password?: string;
    }>(req);

    const username = body?.username?.trim() ?? '';
    const email = body?.email?.trim().toLowerCase() ?? '';
    const password = body?.password ?? '';

    if (username.length < 3 || username.length > 24 || !/^[a-zA-Z0-9_.-]+$/.test(username)) {
      return errorJson(
        'Nome de usuário deve ter entre 3 e 24 caracteres (letras, números, _, ., -).'
      );
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return errorJson('Informe um e-mail válido.');
    }
    if (password.length < 6) {
      return errorJson('A senha deve ter pelo menos 6 caracteres.');
    }

    const existing = await env.DB.prepare(
      `SELECT id FROM users WHERE username = ? OR email = ?`
    )
      .bind(username, email)
      .first();

    if (existing) {
      return errorJson('Nome de usuário ou e-mail já está em uso.', 409);
    }

    const userId = crypto.randomUUID();
    const { hash, salt } = await hashPassword(password);
    const now = Date.now();
    const token = generateRandomHex(32);

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO users (id, username, email, password_hash, password_salt, elo, wins, losses, draws, games_played, created_at)
         VALUES (?, ?, ?, ?, ?, 1200, 0, 0, 0, 0, ?)`
      ).bind(userId, username, email, hash, salt, now),
      env.DB.prepare(
        `INSERT INTO sessions (token, user_id, expires_at, created_at)
         VALUES (?, ?, ?, ?)`
      ).bind(token, userId, now + SESSION_TTL_MS, now),
    ]);

    return json(
      {
        token,
        user: {
          id: userId,
          username,
          email,
          elo: 1200,
          wins: 0,
          losses: 0,
          draws: 0,
          games_played: 0,
        },
      },
      201
    );
  }

  if (method === 'POST' && path === '/api/auth/login') {
    const body = await parseBody<{ identifier?: string; password?: string }>(req);
    const identifier = body?.identifier?.trim() ?? '';
    const password = body?.password ?? '';

    if (!identifier || !password) {
      return errorJson('Preencha usuário/e-mail e senha.');
    }

    const row = await env.DB.prepare(
      `SELECT id, username, email, password_hash, password_salt, elo, wins, losses, draws, games_played
       FROM users
       WHERE email = ? OR username = ?`
    )
      .bind(identifier.toLowerCase(), identifier)
      .first<AuthUser & { password_hash: string; password_salt: string }>();

    if (!row) return errorJson('Credenciais inválidas.', 401);

    const valid = await verifyPassword(password, row.password_hash, row.password_salt);
    if (!valid) return errorJson('Credenciais inválidas.', 401);

    const now = Date.now();
    const token = generateRandomHex(32);
    await env.DB.prepare(
      `INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
    )
      .bind(token, row.id, now + SESSION_TTL_MS, now)
      .run();

    return json({
      token,
      user: {
        id: row.id,
        username: row.username,
        email: row.email,
        elo: row.elo,
        wins: row.wins,
        losses: row.losses,
        draws: row.draws,
        games_played: row.games_played,
      },
    });
  }

  if (method === 'POST' && path === '/api/auth/logout') {
    const header = req.headers.get('Authorization');
    if (header?.startsWith('Bearer ')) {
      const token = header.slice(7).trim();
      await env.DB.prepare(`DELETE FROM sessions WHERE token = ?`).bind(token).run();
    }
    return json({ ok: true });
  }

  if (method === 'GET' && path === '/api/auth/me') {
    const user = await getAuthUser(req, env);
    if (!user) return errorJson('Não autenticado.', 401);
    return json({ user });
  }

  // --- RANKING ---
  if (method === 'GET' && path === '/api/ranking') {
    const { results } = await env.DB.prepare(
      `SELECT id, username, elo, wins, losses, draws, games_played, created_at
       FROM users
       ORDER BY elo DESC, wins DESC, games_played DESC, username ASC
       LIMIT 200`
    ).all<Record<string, unknown>>();

    const ranking = (results ?? []).map((u, idx) => ({
      rank: idx + 1,
      id: u.id,
      username: u.username,
      elo: u.elo,
      wins: u.wins,
      losses: u.losses,
      draws: u.draws,
      gamesPlayed: u.games_played,
      createdAt: u.created_at,
    }));

    return json({ ranking });
  }

  // --- MATCHMAKING ("Procurar Partida" por configuração + ELO similar) ---
  if (method === 'POST' && path === '/api/matchmaking/join') {
    const user = await getAuthUser(req, env);
    if (!user) return errorJson('Faça login para procurar partida.', 401);

    const body = await parseBody<{
      maxPlayers?: number;
      teamMode?: TeamMode;
      timeLimitSeconds?: number;
      inactivityPercent?: number;
      rules?: Partial<VictoryRules>;
    }>(req);

    const maxPlayers = Number(body?.maxPlayers ?? 2);
    const teamMode: TeamMode =
      body?.teamMode === 'teams' && (maxPlayers === 4 || maxPlayers === 6) ? 'teams' : 'ffa';
    const timeLimitSeconds = Number(body?.timeLimitSeconds ?? 600);
    const inactivityPercent = Number(body?.inactivityPercent ?? 25);
    const rules = normalizeVictoryRules(body?.rules);
    const rulesJson = JSON.stringify(rules);

    if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 6) {
      return errorJson('Escolha entre 2 e 6 jogadores.');
    }
    if (!Number.isInteger(timeLimitSeconds) || timeLimitSeconds < 60 || timeLimitSeconds > 3600) {
      return errorJson('Tempo máximo deve ser entre 1 e 60 minutos.');
    }
    if (!Number.isInteger(inactivityPercent) || inactivityPercent < 10 || inactivityPercent > 100) {
      return errorJson('Percentual de inatividade deve ser entre 10% e 100%.');
    }

    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO matchmaking_queue (user_id, username, elo, max_players, team_mode, time_limit_seconds, inactivity_percent, rules_json, joined_at, last_ping_at, matched_match_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(user_id) DO UPDATE SET
         username = excluded.username,
         elo = excluded.elo,
         max_players = excluded.max_players,
         team_mode = excluded.team_mode,
         time_limit_seconds = excluded.time_limit_seconds,
         inactivity_percent = excluded.inactivity_percent,
         rules_json = excluded.rules_json,
         joined_at = excluded.joined_at,
         last_ping_at = excluded.last_ping_at,
         matched_match_id = NULL`
    )
      .bind(
        user.id,
        user.username,
        user.elo,
        maxPlayers,
        teamMode,
        timeLimitSeconds,
        inactivityPercent,
        rulesJson,
        now,
        now
      )
      .run();

    const matchedMatchId = await tryFormMatchFromQueue(
      env,
      user,
      maxPlayers,
      teamMode,
      timeLimitSeconds,
      inactivityPercent,
      rules
    );

    if (matchedMatchId) {
      await env.DB.prepare(`DELETE FROM matchmaking_queue WHERE user_id = ?`)
        .bind(user.id)
        .run();
      return json({ inQueue: false, matchedMatchId });
    }

    const qCount = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM matchmaking_queue
       WHERE matched_match_id IS NULL AND max_players = ? AND team_mode = ? AND time_limit_seconds = ? AND inactivity_percent = ? AND rules_json = ?`
    )
      .bind(maxPlayers, teamMode, timeLimitSeconds, inactivityPercent, rulesJson)
      .first<{ cnt: number }>();

    return json({
      inQueue: true,
      matchedMatchId: null,
      queueCount: Number(qCount?.cnt ?? 1),
      config: { maxPlayers, teamMode, timeLimitSeconds, inactivityPercent, rules },
    });
  }

  if (method === 'GET' && path === '/api/matchmaking/status') {
    const user = await getAuthUser(req, env);
    if (!user) return errorJson('Não autenticado.', 401);

    const entry = await env.DB.prepare(
      `SELECT * FROM matchmaking_queue WHERE user_id = ?`
    )
      .bind(user.id)
      .first<Record<string, unknown>>();

    if (!entry) {
      return json({ inQueue: false, matchedMatchId: null, queueCount: 0 });
    }

    if (entry.matched_match_id) {
      const matchId = entry.matched_match_id as string;
      await env.DB.prepare(`DELETE FROM matchmaking_queue WHERE user_id = ?`)
        .bind(user.id)
        .run();
      return json({ inQueue: false, matchedMatchId: matchId, queueCount: 0 });
    }

    const now = Date.now();
    await env.DB.prepare(
      `UPDATE matchmaking_queue SET last_ping_at = ? WHERE user_id = ?`
    )
      .bind(now, user.id)
      .run();

    const maxPlayers = Number(entry.max_players);
    const teamMode = ((entry.team_mode as string) || 'ffa') as TeamMode;
    const timeLimitSeconds = Number(entry.time_limit_seconds);
    const inactivityPercent = Number(entry.inactivity_percent);
    const rules = parseRulesJson(entry.rules_json);
    const rulesJson = JSON.stringify(rules);

    const matchedMatchId = await tryFormMatchFromQueue(
      env,
      user,
      maxPlayers,
      teamMode,
      timeLimitSeconds,
      inactivityPercent,
      rules
    );

    if (matchedMatchId) {
      await env.DB.prepare(`DELETE FROM matchmaking_queue WHERE user_id = ?`)
        .bind(user.id)
        .run();
      return json({ inQueue: false, matchedMatchId, queueCount: 0 });
    }

    const qCount = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM matchmaking_queue
       WHERE matched_match_id IS NULL AND max_players = ? AND team_mode = ? AND time_limit_seconds = ? AND inactivity_percent = ? AND rules_json = ?`
    )
      .bind(maxPlayers, teamMode, timeLimitSeconds, inactivityPercent, rulesJson)
      .first<{ cnt: number }>();

    return json({
      inQueue: true,
      matchedMatchId: null,
      queueCount: Number(qCount?.cnt ?? 1),
      config: { maxPlayers, teamMode, timeLimitSeconds, inactivityPercent, rules },
    });
  }

  if (method === 'POST' && path === '/api/matchmaking/leave') {
    const user = await getAuthUser(req, env);
    if (!user) return errorJson('Não autenticado.', 401);
    await env.DB.prepare(`DELETE FROM matchmaking_queue WHERE user_id = ?`)
      .bind(user.id)
      .run();
    return json({ ok: true });
  }

  // --- PARTIDAS (LOBBY) ---
  if (method === 'GET' && path === '/api/matches') {
    const user = await getAuthUser(req, env);
    const activeCount = await getActiveMatchCount(env);

    const { results: matchRows } = await env.DB.prepare(
      `SELECT m.id, m.room_key, m.host_user_id, m.max_players, m.team_mode, m.time_limit_seconds, m.inactivity_percent, m.rules_json,
              m.status, m.created_at, m.updated_at,
              u.username AS host_username,
              (SELECT COUNT(*) FROM match_players mp WHERE mp.match_id = m.id) AS player_count,
              (SELECT COUNT(*) FROM match_players mp WHERE mp.match_id = m.id AND mp.user_id = ?) AS is_member
       FROM matches m
       JOIN users u ON u.id = m.host_user_id
       WHERE m.status IN ('waiting', 'playing')
       ORDER BY CASE WHEN m.status = 'waiting' THEN 0 ELSE 1 END, m.created_at DESC`
    )
      .bind(user?.id ?? '')
      .all<Record<string, unknown>>();

    return json({
      activeCount,
      maxGlobalMatches: MAX_GLOBAL_ACTIVE_MATCHES,
      matches: (matchRows ?? []).map((m) => ({
        id: m.id,
        roomKey: m.room_key,
        hostUserId: m.host_user_id,
        hostUsername: m.host_username,
        maxPlayers: m.max_players,
        teamMode: (m.team_mode as string) || 'ffa',
        timeLimitSeconds: Number(m.time_limit_seconds ?? 600),
        inactivityPercent: Number(m.inactivity_percent ?? 25),
        rules: parseRulesJson(m.rules_json),
        playerCount: m.player_count,
        status: m.status,
        isMember: Number(m.is_member) > 0,
        createdAt: m.created_at,
      })),
    });
  }

  // Criar partida (limite global de 12 + key única de 6 dígitos + config de tempo + equipes 2x2 / 3x3 + regras opcionais)
  if (method === 'POST' && path === '/api/matches') {
    const user = await getAuthUser(req, env);
    if (!user) return errorJson('Faça login para criar uma partida.', 401);

    const body = await parseBody<{
      maxPlayers?: number;
      teamMode?: TeamMode;
      timeLimitSeconds?: number;
      inactivityPercent?: number;
      rules?: Partial<VictoryRules>;
    }>(req);

    const maxPlayers = Number(body?.maxPlayers ?? 2);
    const teamMode: TeamMode =
      body?.teamMode === 'teams' && (maxPlayers === 4 || maxPlayers === 6) ? 'teams' : 'ffa';
    const timeLimitSeconds = Number(body?.timeLimitSeconds ?? 600);
    const inactivityPercent = Number(body?.inactivityPercent ?? 25);
    const rules = normalizeVictoryRules(body?.rules);
    const rulesJson = JSON.stringify(rules);

    if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 6) {
      return errorJson('Escolha entre 2 e 6 jogadores simultâneos.');
    }
    if (!Number.isInteger(timeLimitSeconds) || timeLimitSeconds < 60 || timeLimitSeconds > 3600) {
      return errorJson('Tempo máximo por jogador deve ser entre 1 e 60 minutos.');
    }
    if (!Number.isInteger(inactivityPercent) || inactivityPercent < 10 || inactivityPercent > 100) {
      return errorJson('Limite de inatividade deve ser entre 10% e 100%.');
    }

    const activeCount = await getActiveMatchCount(env);
    if (activeCount >= MAX_GLOBAL_ACTIVE_MATCHES) {
      return errorJson(
        `Limite global atingido: já existem ${MAX_GLOBAL_ACTIVE_MATCHES} partidas simultâneas ativas no servidor.`,
        409
      );
    }

    const roomKey = await generateUniqueRoomKey(env);
    if (!roomKey) {
      return errorJson('Não foi possível gerar uma chave única. Tente novamente.', 500);
    }

    const matchId = crypto.randomUUID();
    const now = Date.now();
    const faces = getTeamFaces(maxPlayers, teamMode);

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO matches (id, room_key, host_user_id, max_players, team_mode, time_limit_seconds, inactivity_percent, rules_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)`
      ).bind(
        matchId,
        roomKey,
        user.id,
        maxPlayers,
        teamMode,
        timeLimitSeconds,
        inactivityPercent,
        rulesJson,
        now,
        now
      ),
      env.DB.prepare(
        `INSERT INTO match_players (match_id, user_id, seat_index, face_index, player_status, elo_before, elo_delta, joined_at)
         VALUES (?, ?, 0, ?, 'active', ?, 0, ?)`
      ).bind(matchId, user.id, faces[0], user.elo, now),
    ]);

    const details = await getMatchDetails(env, matchId, false);
    return json({ match: details }, 201);
  }

  // Buscar / entrar rápido por Key de 6 dígitos
  if (method === 'GET' && path.startsWith('/api/matches/key/')) {
    const rawKey = decodeURIComponent(path.slice('/api/matches/key/'.length))
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(rawKey)) {
      return errorJson('A key deve ter exatamente 6 caracteres alfanuméricos.', 400);
    }

    const row = await env.DB.prepare(
      `SELECT id FROM matches WHERE room_key = ? AND status IN ('waiting', 'playing')`
    )
      .bind(rawKey)
      .first<{ id: string }>();

    if (!row) return errorJson('Nenhuma partida ativa encontrada com esta key.', 404);

    const details = await getMatchDetails(env, row.id);
    return json({ match: details });
  }

  if (method === 'POST' && path === '/api/matches/join-by-key') {
    const user = await getAuthUser(req, env);
    if (!user) return errorJson('Faça login para entrar numa partida.', 401);

    const body = await parseBody<{ roomKey?: string }>(req);
    const roomKey = body?.roomKey?.trim().toUpperCase() ?? '';
    if (!/^[A-Z0-9]{6}$/.test(roomKey)) {
      return errorJson('Digite uma key válida de 6 dígitos alfanuméricos.');
    }

    const row = await env.DB.prepare(
      `SELECT id FROM matches WHERE room_key = ? AND status IN ('waiting', 'playing')`
    )
      .bind(roomKey)
      .first<{ id: string }>();

    if (!row) return errorJson('Nenhuma partida aberta ou ativa encontrada com esta key.', 404);
    return joinMatch(env, row.id, user);
  }

  // Rotas /api/matches/:id/*
  const matchRoute = path.match(/^\/api\/matches\/([^/]+)(?:\/([^/]+))?$/);
  if (matchRoute) {
    const matchId = matchRoute[1];
    const action = matchRoute[2];

    if (method === 'GET' && !action) {
      const details = await getMatchDetails(env, matchId, true);
      if (!details) return errorJson('Partida não encontrada.', 404);
      return json({ match: details });
    }

    if (method === 'POST' && action === 'join') {
      const user = await getAuthUser(req, env);
      if (!user) return errorJson('Faça login para entrar na partida.', 401);
      return joinMatch(env, matchId, user);
    }

    if (method === 'POST' && action === 'leave') {
      const user = await getAuthUser(req, env);
      if (!user) return errorJson('Não autenticado.', 401);

      const match = await env.DB.prepare(`SELECT * FROM matches WHERE id = ?`)
        .bind(matchId)
        .first<Record<string, unknown>>();
      if (!match) return errorJson('Partida não encontrada.', 404);
      if (match.status !== 'waiting') {
        return errorJson('A partida já começou. Use desistir para sair.');
      }

      if (match.host_user_id === user.id) {
        await env.DB.batch([
          env.DB.prepare(`DELETE FROM match_chat WHERE match_id = ?`).bind(matchId),
          env.DB.prepare(`DELETE FROM matches WHERE id = ?`).bind(matchId),
        ]);
        return json({ ok: true, deleted: true });
      }

      await env.DB.prepare(
        `DELETE FROM match_players WHERE match_id = ? AND user_id = ?`
      )
        .bind(matchId, user.id)
        .run();

      const details = await getMatchDetails(env, matchId, false);
      return json({ ok: true, match: details });
    }

    if (method === 'POST' && action === 'move') {
      const user = await getAuthUser(req, env);
      if (!user) return errorJson('Faça login para jogar.', 401);

      const body = await parseBody<{
        from?: Coord;
        to?: Coord;
        promotion?: PieceType;
      }>(req);

      if (!body?.from || !body?.to) {
        return errorJson('Informe as coordenadas de origem e destino.');
      }

      const match = await env.DB.prepare(
        `SELECT id, status, state_json FROM matches WHERE id = ?`
      )
        .bind(matchId)
        .first<{ id: string; status: string; state_json: string | null }>();

      if (!match) return errorJson('Partida não encontrada.', 404);
      if (match.status !== 'playing' || !match.state_json) {
        return errorJson('A partida não está em andamento.');
      }

      let state = JSON.parse(match.state_json) as GameState;
      state = await checkAndApplyTimeoutIfNeeded(env, matchId, state);
      if (state.status !== 'playing') {
        const details = await getMatchDetails(env, matchId, false);
        return json({ match: details });
      }

      const currentPlayer = state.players[state.turnSeat];
      if (!currentPlayer || currentPlayer.userId !== user.id) {
        return errorJson('Ainda não é o seu turno.', 403);
      }

      let nextState: GameState;
      try {
        const res = applyMove(state, body.from, body.to, body.promotion, Date.now());
        nextState = res.state;
      } catch (err) {
        return errorJson(err instanceof Error ? err.message : 'Lance inválido.', 400);
      }

      if (nextState.status === 'finished') {
        await finalizeMatchAndApplyElo(env, matchId, nextState);
      } else {
        await env.DB.prepare(
          `UPDATE matches SET state_json = ?, updated_at = ? WHERE id = ?`
        )
          .bind(JSON.stringify(nextState), Date.now(), matchId)
          .run();
      }

      const details = await getMatchDetails(env, matchId, false);
      return json({ match: details });
    }

    // Botão de Empate (Propor / Aceitar Empate)
    if (method === 'POST' && action === 'draw') {
      const user = await getAuthUser(req, env);
      if (!user) return errorJson('Não autenticado.', 401);

      const match = await env.DB.prepare(
        `SELECT id, status, state_json FROM matches WHERE id = ?`
      )
        .bind(matchId)
        .first<{ id: string; status: string; state_json: string | null }>();

      if (!match || match.status !== 'playing' || !match.state_json) {
        return errorJson('Partida não está em andamento.');
      }

      let state = JSON.parse(match.state_json) as GameState;
      state = await checkAndApplyTimeoutIfNeeded(env, matchId, state);
      if (state.status !== 'playing') {
        const details = await getMatchDetails(env, matchId, false);
        return json({ match: details });
      }

      const myPlayer = state.players.find((p) => p.userId === user.id);
      if (!myPlayer) return errorJson('Você não faz parte desta partida.', 403);

      let nextState: GameState;
      try {
        nextState = offerOrAcceptDraw(state, myPlayer.seat);
      } catch (err) {
        return errorJson(err instanceof Error ? err.message : 'Erro ao propor empate.', 400);
      }

      if (nextState.status === 'finished') {
        await finalizeMatchAndApplyElo(env, matchId, nextState);
      } else {
        await env.DB.prepare(
          `UPDATE matches SET state_json = ?, updated_at = ? WHERE id = ?`
        )
          .bind(JSON.stringify(nextState), Date.now(), matchId)
          .run();
      }

      const details = await getMatchDetails(env, matchId, false);
      return json({ match: details });
    }

    if (method === 'POST' && action === 'resign') {
      const user = await getAuthUser(req, env);
      if (!user) return errorJson('Não autenticado.', 401);

      const match = await env.DB.prepare(
        `SELECT id, status, state_json FROM matches WHERE id = ?`
      )
        .bind(matchId)
        .first<{ id: string; status: string; state_json: string | null }>();

      if (!match || match.status !== 'playing' || !match.state_json) {
        return errorJson('Partida não está em andamento.');
      }

      const state = JSON.parse(match.state_json) as GameState;
      const myPlayer = state.players.find((p) => p.userId === user.id);
      if (!myPlayer) return errorJson('Você não faz parte desta partida.', 403);

      let nextState: GameState;
      try {
        nextState = resignPlayer(state, myPlayer.seat, Date.now());
      } catch (err) {
        return errorJson(err instanceof Error ? err.message : 'Erro ao desistir.', 400);
      }

      if (nextState.status === 'finished') {
        await finalizeMatchAndApplyElo(env, matchId, nextState);
      } else {
        await env.DB.prepare(
          `UPDATE matches SET state_json = ?, updated_at = ? WHERE id = ?`
        )
          .bind(JSON.stringify(nextState), Date.now(), matchId)
          .run();
      }

      const details = await getMatchDetails(env, matchId, false);
      return json({ match: details });
    }

    // --- CHAT TEMPORÁRIO DA PARTIDA (jogadores E espectadores podem ler e falar; deletado ao encerrar) ---
    if (action === 'chat' && (method === 'GET' || method === 'POST')) {
      const user = await getAuthUser(req, env);
      if (!user) return errorJson('Não autenticado.', 401);

      const match = await env.DB.prepare(`SELECT id, status FROM matches WHERE id = ?`)
        .bind(matchId)
        .first<{ id: string; status: string }>();
      if (!match) return errorJson('Partida não encontrada.', 404);

      if (match.status === 'finished') {
        return json({ messages: [], deleted: true });
      }

      if (method === 'GET') {
        const { results } = await env.DB.prepare(
          `SELECT mc.id, mc.user_id, mc.username, mc.message, mc.created_at,
                  (SELECT COUNT(*) FROM match_players mp WHERE mp.match_id = mc.match_id AND mp.user_id = mc.user_id) AS is_player
           FROM match_chat mc
           WHERE mc.match_id = ?
           ORDER BY mc.created_at ASC
           LIMIT 100`
        )
          .bind(matchId)
          .all<Record<string, unknown>>();

        return json({
          messages: (results ?? []).map((m) => ({
            id: m.id,
            userId: m.user_id,
            username: m.username,
            message: m.message,
            isSpectator: Number(m.is_player) === 0,
            createdAt: m.created_at,
          })),
        });
      }

      const body = await parseBody<{ message?: string }>(req);
      const text = (body?.message ?? '').trim();
      if (!text) return errorJson('Digite uma mensagem.');
      if (text.length > 200) return errorJson('Mensagem deve ter no máximo 200 caracteres.');
      if (!CHAT_ALLOWED_REGEX.test(text)) {
        return errorJson('O chat aceita apenas letras, números, espaços e emojis.');
      }

      const member = await env.DB.prepare(
        `SELECT user_id FROM match_players WHERE match_id = ? AND user_id = ?`
      )
        .bind(matchId, user.id)
        .first();

      const msgId = crypto.randomUUID();
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO match_chat (id, match_id, user_id, username, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
        .bind(msgId, matchId, user.id, user.username, text, now)
        .run();

      return json(
        {
          message: {
            id: msgId,
            userId: user.id,
            username: user.username,
            message: text,
            isSpectator: !member,
            createdAt: now,
          },
        },
        201
      );
    }
  }

  return errorJson('Rota API não encontrada.', 404);
}

async function joinMatch(
  env: Env,
  matchId: string,
  user: AuthUser
): Promise<Response> {
  const details = await getMatchDetails(env, matchId, false);
  if (!details) return errorJson('Partida não encontrada.', 404);

  if (details.players.some((p) => p.userId === user.id)) {
    return json({ match: details });
  }

  if (details.status !== 'waiting') {
    return errorJson('Esta partida já começou ou foi encerrada.', 409);
  }

  if (details.players.length >= details.maxPlayers) {
    return errorJson('Esta partida já está lotada.', 409);
  }

  const usedSeats = new Set(details.players.map((p) => p.seat));
  let nextSeat = 0;
  while (usedSeats.has(nextSeat)) nextSeat++;

  const faces = getTeamFaces(details.maxPlayers, details.teamMode);
  const now = Date.now();

  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO match_players (match_id, user_id, seat_index, face_index, player_status, elo_before, elo_delta, joined_at)
         VALUES (?, ?, ?, ?, 'active', ?, 0, ?)`
      ).bind(matchId, user.id, nextSeat, faces[nextSeat], user.elo, now),
      env.DB.prepare(`UPDATE matches SET updated_at = ? WHERE id = ?`).bind(now, matchId),
    ]);
  } catch {
    return errorJson('Esta vaga acabou de ser preenchida. Tente novamente.', 409);
  }

  const updated = await getMatchDetails(env, matchId, false);
  if (updated && updated.status === 'waiting' && updated.players.length >= updated.maxPlayers) {
    const initialState = createInitialGameState(
      updated.maxPlayers,
      updated.players.map((p) => ({
        seat: p.seat,
        userId: p.userId,
        username: p.username,
        elo: p.elo,
      })),
      updated.timeLimitSeconds,
      updated.inactivityPercent,
      now,
      updated.teamMode,
      updated.rules
    );

    await env.DB.prepare(
      `UPDATE matches SET status = 'playing', state_json = ?, updated_at = ? WHERE id = ? AND status = 'waiting'`
    )
      .bind(JSON.stringify(initialState), now, matchId)
      .run();

    const started = await getMatchDetails(env, matchId, false);
    return json({ match: started });
  }

  return json({ match: updated });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env);
      } catch (err) {
        console.error('API Error:', err);
        return errorJson('Erro interno no servidor.', 500);
      }
    }
    return env.ASSETS.fetch(request);
  },
};
