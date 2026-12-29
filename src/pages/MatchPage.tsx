import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  Flag,
  Handshake,
  KeyRound,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldAlert,
  SkipBack,
  SkipForward,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { api, type ChatMessage, type MatchDetails } from '../api';
import { CubeChess3D, type PendingMove } from '../components/CubeChess3D';
import { FACES, GRID_SIZE, coordKey, formatCoordNotation } from '../engine/cubeTopology';
import {
  getBoardAtPly,
  getKingEscapeSquares,
  getPlayerMaterialPoints,
  getTeamFaces,
} from '../engine/chessEngine';
import type { FaceIndex, Piece, PieceType } from '../engine/types';

interface MatchPageProps {
  matchId: string;
  currentUserId: string;
  onBack: () => void;
  onUserStatsChanged: () => void;
}

const CHAT_FILTER_REGEX = /^[\p{L}\p{N}\s\p{Extended_Pictographic}\uFE0F\u200D]*$/u;
const QUICK_EMOJIS = ['👋', '🔥', '♟️', '👑', '🤝', '😮', '😄', '👏'];
const CAPTURE_ORDER: PieceType[] = ['Q', 'R', 'B', 'N', 'P'];
const PIECE_ICON: Record<PieceType, string> = {
  K: '♔',
  Q: '♕',
  R: '♖',
  B: '♗',
  N: '♘',
  P: '♙',
};

function formatClock(ms: number): string {
  const clamped = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const MatchPage: React.FC<MatchPageProps> = ({
  matchId,
  currentUserId,
  onBack,
  onUserStatsChanged,
}) => {
  const [match, setMatch] = useState<MatchDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [focusFace, setFocusFace] = useState<{ face: FaceIndex; nonce: number } | null>(
    null
  );
  const [busy, setBusy] = useState(false);

  // Confirmação de jogada (1 jogada por turno)
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);

  // Replay de jogadas passadas (null = tempo atual ao vivo)
  const [viewPly, setViewPly] = useState<number | null>(null);

  // Cronômetro ao vivo sincronizado com o relógio do servidor
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Chat temporário + controle da gaveta mobile
  const [sideTab, setSideTab] = useState<'info' | 'chat'>('info');
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [sendingChat, setSendingChat] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const loadMatch = useCallback(async () => {
    try {
      const res = await api.getMatch(matchId);
      setMatch(res.match);
      if (res.match.serverNow) {
        setServerOffsetMs(res.match.serverNow - Date.now());
      }
      if (res.match.status === 'finished') {
        setChatMessages([]);
        setPendingMove(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar partida.');
    }
  }, [matchId]);

  const loadChat = useCallback(async () => {
    try {
      const res = await api.getChat(matchId);
      setChatMessages(res.messages);
    } catch {
      // ignora se já terminou
    }
  }, [matchId]);

  const isFinished = match?.status === 'finished';

  useEffect(() => {
    loadMatch();
    loadChat();
  }, [loadMatch, loadChat]);

  useEffect(() => {
    if (isFinished) return;
    const poll = () => {
      if (document.hidden) return;
      loadMatch();
      loadChat();
    };
    const timer = setInterval(poll, 2000);
    const onVisibility = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isFinished, loadMatch, loadChat]);

  useEffect(() => {
    if (isFinished) return;
    const tick = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(tick);
  }, [isFinished]);

  useEffect(() => {
    if (sideTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages.length, sideTab]);

  // Limpa jogada pendente se o turno mudar no servidor
  useEffect(() => {
    setPendingMove(null);
  }, [match?.state?.turnNumber, match?.state?.turnSeat]);

  const copyKey = () => {
    if (!match) return;
    navigator.clipboard.writeText(match.roomKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleConfirmMove = async () => {
    if (!match || !pendingMove || busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.makeMove(
        match.id,
        pendingMove.from,
        pendingMove.to,
        pendingMove.promotion
      );
      setPendingMove(null);
      setViewPly(null);
      setMatch(res.match);
      if (res.match.status === 'finished') onUserStatsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lance inválido.');
    } finally {
      setBusy(false);
    }
  };

  const handleOfferDraw = async () => {
    if (!match) return;
    setError(null);
    try {
      const res = await api.offerDraw(match.id);
      setMatch(res.match);
      if (res.match.status === 'finished') onUserStatsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao propor empate.');
    }
  };

  const handleLeave = async () => {
    if (!match) return;
    try {
      await api.leaveMatch(match.id);
      onBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível sair.');
    }
  };

  const handleResign = async () => {
    if (!match || !confirm('Tem certeza que deseja desistir desta partida?')) return;
    try {
      const res = await api.resignMatch(match.id);
      setMatch(res.match);
      onUserStatsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao desistir.');
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!match || sendingChat) return;
    const text = chatInput.trim();
    if (!text) return;
    if (!CHAT_FILTER_REGEX.test(text)) {
      setChatError('Apenas letras, números, espaços e emojis são permitidos.');
      return;
    }
    setChatError(null);
    setSendingChat(true);
    try {
      const res = await api.sendChat(match.id, text);
      setChatMessages((prev) => [...prev, res.message]);
      setChatInput('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Erro ao enviar mensagem.');
    } finally {
      setSendingChat(false);
    }
  };

  // Peças capturadas por cada jogador (computado do histórico da partida)
  const capturedBySeat = useMemo(() => {
    const map: Record<number, Record<PieceType, number>> = {};
    if (!match?.state) return map;
    for (const mv of match.state.history) {
      if (!mv.captured) continue;
      if (!map[mv.seat]) {
        map[mv.seat] = { K: 0, Q: 0, R: 0, B: 0, N: 0, P: 0 };
      }
      map[mv.seat][mv.captured.type] = (map[mv.seat][mv.captured.type] ?? 0) + 1;
    }
    return map;
  }, [match?.state?.history]);

  // Tabuleiro exibido: suporta replay de jogadas passadas E pré-visualização da jogada pendente!
  const displayBoard = useMemo<Record<string, Piece>>(() => {
    const st = match?.state;
    if (!st) return {};
    if (viewPly !== null && viewPly < st.history.length) {
      return getBoardAtPly(st, viewPly);
    }
    if (!pendingMove) return st.board;

    const preview: Record<string, Piece> = { ...st.board };
    const fromKey = coordKey(pendingMove.from);
    const toKey = coordKey(pendingMove.to);
    const moving = preview[fromKey];
    if (moving) {
      delete preview[fromKey];
      preview[toKey] = {
        ...moving,
        type: pendingMove.promotion ?? moving.type,
        hasMoved: true,
      };
    }
    return preview;
  }, [match?.state, viewPly, pendingMove]);

  if (!match) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 text-center text-slate-400">
        {error ? (
          <div className="space-y-4">
            <p className="text-rose-300">{error}</p>
            <button onClick={onBack} className="px-4 py-2 rounded-xl bg-slate-800 text-white">
              Voltar ao Lobby
            </button>
          </div>
        ) : (
          'Carregando sala...'
        )}
      </div>
    );
  }

  // SALA DE ESPERA
  if (match.status === 'waiting') {
    const faceOrder = getTeamFaces(match.maxPlayers, match.teamMode);
    const isHost = match.hostUserId === currentUserId;

    return (
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white transition"
        >
          <ArrowLeft className="w-4 h-4" />
          Voltar ao Lobby
        </button>

        <div className="glass-panel rounded-3xl p-6 sm:p-8 text-center space-y-6">
          <div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-xs font-semibold mb-3">
              <KeyRound className="w-3.5 h-3.5" />
              Aguardando ({match.players.length}/{match.maxPlayers})
              {match.teamMode === 'teams' &&
                ` • Grupo ${match.maxPlayers / 2}×${match.maxPlayers / 2}`}
            </span>
            <h2 className="text-2xl font-bold text-white">Compartilhe a Key da Partida</h2>
            <p className="text-xs text-slate-400 mt-1">
              Relógio: {Math.round(match.timeLimitSeconds / 60)} min • Abandono:{' '}
              {match.inactivityPercent}% por turno • Zona Segura ativa
            </p>
            {(match.rules?.kingOfTheHill ||
              match.rules?.fiveChecks ||
              match.rules?.pointsElimination) && (
              <div className="flex flex-wrap justify-center gap-1.5 mt-2">
                {match.rules.kingOfTheHill && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 text-[11px] font-semibold">
                    👑 Rei do Centro
                  </span>
                )}
                {match.rules.fiveChecks && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-200 text-[11px] font-semibold">
                    ⚡ 5 Xeques
                  </span>
                )}
                {match.rules.pointsElimination && (
                  <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200 text-[11px] font-semibold">
                    📊 Pontos ≥{match.rules.pointsMargin}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="inline-flex items-center gap-3 px-6 py-4 rounded-2xl bg-slate-900 border border-slate-700">
            <span className="font-mono text-3xl font-extrabold tracking-[0.28em] text-amber-300">
              {match.roomKey}
            </span>
            <button
              onClick={copyKey}
              className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
              title="Copiar Key"
            >
              {copied ? <Check className="w-5 h-5 text-emerald-400" /> : <Copy className="w-5 h-5" />}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left pt-2">
            {faceOrder.map((faceIdx, seatIdx) => {
              const face = FACES[faceIdx];
              const occupant = match.players.find((p) => p.seat === seatIdx);
              const teamLabel =
                match.teamMode === 'teams'
                  ? seatIdx % 2 === 0
                    ? 'Equipe Alfa'
                    : 'Equipe Ômega'
                  : null;
              return (
                <div
                  key={seatIdx}
                  className={`p-3.5 rounded-xl border flex items-center justify-between ${
                    occupant
                      ? 'bg-slate-900/90 border-indigo-500/40'
                      : 'bg-slate-900/40 border-slate-800 border-dashed'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="w-4 h-4 rounded-full border border-white/20 shrink-0"
                      style={{ backgroundColor: face.colorHex }}
                    />
                    <div>
                      <div className="text-sm font-semibold text-white flex items-center gap-1.5">
                        {occupant ? occupant.username : 'Vaga aberta...'}
                        {teamLabel && (
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                              seatIdx % 2 === 0
                                ? 'bg-sky-500/20 text-sky-300'
                                : 'bg-fuchsia-500/20 text-fuchsia-300'
                            }`}
                          >
                            {teamLabel}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400">
                        Zona {face.name} ({face.colorName})
                      </div>
                    </div>
                  </div>
                  {occupant && (
                    <span className="text-xs font-mono text-indigo-300">
                      {occupant.elo} ELO
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="pt-2">
            <button
              onClick={handleLeave}
              className="px-5 py-2.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 text-sm font-semibold transition"
            >
              {isHost ? 'Cancelar e Fechar Sala' : 'Sair da Sala'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // PARTIDA ESPACIAL 3D EM ANDAMENTO OU FINALIZADA
  const state = match.state!;
  const myPlayer = state.players.find((p) => p.userId === currentUserId) ?? null;
  const mySeat = myPlayer?.seat ?? null;
  const isSpectator = myPlayer === null;
  const activePlayer = state.players[state.turnSeat];
  const isMyTurn = state.status === 'playing' && mySeat === state.turnSeat;

  const totalPlies = state.history.length;
  const currentPly = viewPly === null ? totalPlies : Math.min(viewPly, totalPlies);
  const isReplayMode = viewPly !== null && viewPly < totalPlies;

  const syncedNow = nowMs + serverOffsetMs;
  const turnElapsedMs =
    state.status === 'playing' ? Math.max(0, syncedNow - state.turnStartedAt) : 0;
  const inactivityLimitMs =
    (state.timeLimitSeconds * 1000 * state.inactivityPercent) / 100;
  const turnPctUsed = Math.min(100, (turnElapsedMs / Math.max(1, inactivityLimitMs)) * 100);
  const turnRemainingMs = Math.max(0, inactivityLimitMs - turnElapsedMs);

  const activePlayersCount = state.players.filter((p) => p.status === 'active').length;
  const myDrawOffered = mySeat !== null && state.drawOffers.includes(mySeat);
  const myCaptures = mySeat !== null ? capturedBySeat[mySeat] : undefined;

  return (
    <div className="h-[calc(100dvh-56px)] sm:h-[calc(100dvh-64px)] flex flex-col lg:flex-row overflow-hidden relative">
      {/* Área do Cubo Espacial 8x8x8 */}
      <div className="relative flex-1 min-h-0 bg-gradient-to-b from-[#0b1224] to-[#060912]">
        {/* Barra flutuante superior */}
        <div className="absolute top-2 sm:top-3 left-2 sm:left-3 right-2 sm:right-3 z-20 flex items-start justify-between gap-2 pointer-events-none">
          <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto flex-wrap">
            <button
              onClick={onBack}
              className="px-2.5 sm:px-3 py-1.5 rounded-xl glass-panel text-xs font-semibold text-slate-200 hover:text-white flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Lobby</span>
            </button>
            <button
              onClick={copyKey}
              className="px-2.5 sm:px-3 py-1.5 rounded-xl glass-panel text-[11px] sm:text-xs font-mono font-bold text-amber-300 flex items-center gap-1"
            >
              {match.roomKey}
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            {isSpectator && (
              <span className="px-2.5 py-1.5 rounded-xl bg-purple-600/30 border border-purple-400/50 text-purple-200 text-[11px] font-bold flex items-center gap-1">
                <Eye className="w-3.5 h-3.5" />
                Espectador
              </span>
            )}
            <span
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-bold border ${
                state.shrinkWarning
                  ? 'bg-rose-600/30 border-rose-400 text-rose-200 animate-pulse'
                  : (state.shrinkLevel ?? 0) > 0
                  ? 'bg-orange-500/20 border-orange-400/50 text-orange-200'
                  : 'glass-panel text-slate-300'
              }`}
              title="Tamanho atual da Zona Segura do cubo"
            >
              Zona {GRID_SIZE - (state.shrinkLevel ?? 0) * 2}³
            </span>
          </div>

          <div className="pointer-events-auto flex flex-col items-end gap-1 max-w-[60%] sm:max-w-none">
            {state.status === 'finished' ? (
              <div className="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] sm:text-xs font-bold flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{state.endReason}</span>
              </div>
            ) : (
              <>
                <div
                  className={`px-3 py-1.5 rounded-xl glass-panel text-[11px] sm:text-xs font-bold flex items-center gap-1.5 ${
                    isMyTurn
                      ? 'border-emerald-400/60 text-emerald-300'
                      : 'text-slate-200'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: activePlayer?.colorHex }}
                  />
                  <span className="truncate">
                    {isMyTurn ? 'SEU TURNO' : activePlayer?.username}
                  </span>
                  <span className="font-mono text-amber-300 shrink-0">
                    {formatClock(turnRemainingMs)}
                  </span>
                </div>
                <div className="w-36 sm:w-52 h-1.5 rounded-full bg-slate-900/90 overflow-hidden border border-slate-700/70">
                  <div
                    className={`h-full transition-all duration-200 ${
                      turnPctUsed > 75
                        ? 'bg-rose-500'
                        : turnPctUsed > 45
                        ? 'bg-amber-400'
                        : 'bg-emerald-400'
                    }`}
                    style={{ width: `${Math.max(2, 100 - turnPctUsed)}%` }}
                  />
                </div>
              </>
            )}
          </div>
        </div>

        {/* Banner de Confirmação de Jogada (1 jogada por turno antes de passar a vez) */}
        {pendingMove && isMyTurn && !isReplayMode && (
          <div className="absolute bottom-14 sm:bottom-16 left-1/2 -translate-x-1/2 z-30 glass-panel border-emerald-400/60 rounded-2xl px-3.5 py-2.5 shadow-2xl flex items-center gap-2.5 max-w-[94%]">
            <div className="text-xs text-slate-200 font-mono hidden sm:block">
              {formatCoordNotation(pendingMove.from)} → {formatCoordNotation(pendingMove.to)}
            </div>
            <button
              onClick={() => setPendingMove(null)}
              disabled={busy}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Desfazer
            </button>
            <button
              onClick={handleConfirmMove}
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-500/30"
            >
              <Check className="w-4 h-4" />
              {busy ? 'Enviando...' : 'Confirmar Jogada'}
            </button>
          </div>
        )}

        {/* Banner de Modo Replay (vendo jogada passada) */}
        {isReplayMode && (
          <div className="absolute bottom-14 sm:bottom-16 left-1/2 -translate-x-1/2 z-30 glass-panel border-cyan-400/50 rounded-2xl px-3.5 py-2 shadow-2xl flex items-center gap-2.5">
            <span className="text-xs font-semibold text-cyan-200">
              Replay: jogada #{currentPly} / {totalPlies}
            </span>
            <button
              onClick={() => setViewPly(null)}
              className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold"
            >
              Voltar ao Vivo
            </button>
          </div>
        )}

        {/* Resumo rápido das minhas capturas flutuante no canto inferior esquerdo (desktop) */}
        {myCaptures && CAPTURE_ORDER.some((t) => (myCaptures[t] ?? 0) > 0) && (
          <div className="hidden sm:flex absolute left-3 bottom-16 z-20 items-center gap-2 px-3 py-1.5 rounded-xl glass-panel text-xs">
            <span className="text-slate-400 text-[11px]">Capturadas:</span>
            {CAPTURE_ORDER.map((t) =>
              (myCaptures[t] ?? 0) > 0 ? (
                <span key={t} className="font-mono text-amber-300 font-bold">
                  {PIECE_ICON[t]}×{myCaptures[t]}
                </span>
              ) : null
            )}
          </div>
        )}

        {/* Barra de câmera rápida nas 6 paredes */}
        <div className="absolute bottom-2 sm:bottom-3 left-2 right-2 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-20 flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl glass-panel overflow-x-auto no-scrollbar sm:max-w-[95%]">
          <span className="hidden sm:flex text-[11px] text-slate-400 items-center gap-1 mr-1 shrink-0">
            <Eye className="w-3.5 h-3.5" />
            Visão:
          </span>
          {myPlayer && (
            <button
              onClick={() => setFocusFace({ face: myPlayer.face, nonce: Date.now() })}
              className="px-2.5 py-1.5 sm:py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shrink-0 transition"
            >
              Minha Zona
            </button>
          )}
          {FACES.map((f) => (
            <button
              key={f.index}
              onClick={() => setFocusFace({ face: f.index, nonce: Date.now() })}
              className="px-2.5 py-1.5 sm:py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 shrink-0 transition"
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: f.colorHex }}
              />
              {f.name.split(' ')[0]}
            </button>
          ))}
        </div>

        {/* Alerta de Zona Segura fechando em breve */}
        {state.status === 'playing' && state.shrinkWarning && !error && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-xl bg-rose-600/90 border border-rose-300/60 text-white text-[11px] sm:text-xs font-bold shadow-lg animate-pulse max-w-[90%] text-center">
            ⚠️ {state.shrinkWarningReason ?? 'Zona segura fechando em breve!'}
          </div>
        )}

        {error && (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-xl bg-rose-600/90 text-white text-xs font-semibold shadow-lg max-w-[90%] text-center">
            {error}
          </div>
        )}

        <CubeChess3D
          state={state}
          displayBoard={displayBoard}
          mySeat={mySeat}
          isReplayMode={isReplayMode}
          pendingMove={pendingMove}
          focusFaceTrigger={focusFace}
          onSelectMove={(mv) => setPendingMove(mv)}
        />
      </div>

      {/* Barra inferior compacta exclusiva para Mobile Android */}
      <div className="lg:hidden border-t border-slate-800 bg-slate-950/95 px-3 py-2 pb-safe flex items-center justify-between gap-2 z-30">
        <button
          onClick={() => {
            setSideTab('info');
            setMobileSheetOpen((open) => (sideTab === 'info' ? !open : true));
          }}
          className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
            mobileSheetOpen && sideTab === 'info'
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-900 border border-slate-800 text-slate-200'
          }`}
        >
          <Users className="w-4 h-4" />
          Jogadores & Replay
        </button>
        <button
          onClick={() => {
            setSideTab('chat');
            setMobileSheetOpen((open) => (sideTab === 'chat' ? !open : true));
          }}
          className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
            mobileSheetOpen && sideTab === 'chat'
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-900 border border-slate-800 text-slate-200'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          Chat ({chatMessages.length})
        </button>
      </div>

      {/* Painel Lateral (Desktop fixo | Mobile Bottom-Sheet expansível) */}
      <aside
        className={`${
          mobileSheetOpen
            ? 'fixed inset-x-0 bottom-[56px] h-[60dvh] z-30 rounded-t-3xl shadow-2xl border-t border-indigo-500/30 flex'
            : 'hidden lg:flex'
        } lg:static lg:h-auto lg:w-80 xl:w-96 lg:rounded-none lg:border-t-0 lg:border-l border-slate-800 bg-slate-950/95 backdrop-blur-xl flex-col`}
      >
        <div className="flex items-center border-b border-slate-800">
          <div className="grid grid-cols-2 flex-1">
            <button
              onClick={() => setSideTab('info')}
              className={`py-3 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 border-b-2 transition ${
                sideTab === 'info'
                  ? 'border-indigo-500 text-white bg-slate-900/50'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Partida
            </button>
            <button
              onClick={() => setSideTab('chat')}
              className={`py-3 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 border-b-2 transition ${
                sideTab === 'chat'
                  ? 'border-indigo-500 text-white bg-slate-900/50'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Chat ({chatMessages.length})
            </button>
          </div>
          <button
            onClick={() => setMobileSheetOpen(false)}
            className="lg:hidden px-3 py-3 text-slate-400 hover:text-white"
            aria-label="Fechar painel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {sideTab === 'info' ? (
          <>
            {/* Ações da Partida (Empate + Desistir) */}
            {state.status === 'playing' && myPlayer?.status === 'active' && (
              <div className="p-3 border-b border-slate-800 flex gap-2">
                <button
                  onClick={handleOfferDraw}
                  disabled={myDrawOffered}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition ${
                    myDrawOffered
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : state.drawOffers.length > 0
                      ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white animate-pulse'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  }`}
                >
                  <Handshake className="w-3.5 h-3.5" />
                  {myDrawOffered
                    ? `Empate (${state.drawOffers.length}/${activePlayersCount})`
                    : state.drawOffers.length > 0
                    ? `Aceitar Empate (${state.drawOffers.length}/${activePlayersCount})`
                    : 'Propor Empate'}
                </button>
                <button
                  onClick={handleResign}
                  className="py-2 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1 transition"
                >
                  <Flag className="w-3.5 h-3.5" />
                  Desistir
                </button>
              </div>
            )}

            {/* Controles de Replay (Ver jogadas passadas e avançar de volta ao tempo atual) */}
            {totalPlies > 0 && (
              <div className="px-3 py-2.5 border-b border-slate-800 bg-slate-900/50 flex items-center justify-between gap-1">
                <button
                  onClick={() => setViewPly(0)}
                  disabled={currentPly === 0}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200"
                  title="Início da partida"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setViewPly(Math.max(0, currentPly - 1))}
                  disabled={currentPly === 0}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200"
                  title="Jogada anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-[11px] font-mono text-slate-300">
                  Lance {currentPly}/{totalPlies}
                </span>
                <button
                  onClick={() =>
                    setViewPly(currentPly + 1 >= totalPlies ? null : currentPly + 1)
                  }
                  disabled={!isReplayMode}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200"
                  title="Próxima jogada"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setViewPly(null)}
                  disabled={!isReplayMode}
                  className="px-2 py-1.5 rounded-lg bg-cyan-600/80 hover:bg-cyan-500 disabled:opacity-35 text-white text-[11px] font-bold flex items-center gap-1"
                  title="Voltar ao tempo atual"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  Atual
                </button>
              </div>
            )}

            {/* Lista de jogadores + Cronômetros + Ícones de Peças Capturadas */}
            <div className="p-3 sm:p-4 border-b border-slate-800 space-y-2 overflow-y-auto max-h-64">
              {state.players.map((p) => {
                const isTurn = state.status === 'playing' && state.turnSeat === p.seat;
                const inCheck = state.inCheckSeats.includes(p.seat);
                const mpInfo = match.players.find((mp) => mp.userId === p.userId);
                const liveRemaining = isTurn
                  ? Math.max(0, p.timeRemainingMs - turnElapsedMs)
                  : p.timeRemainingMs;
                const caps = capturedBySeat[p.seat];
                const hasCaps = caps && CAPTURE_ORDER.some((t) => (caps[t] ?? 0) > 0);
                const matPoints = getPlayerMaterialPoints(displayBoard, p.seat);
                const checksCount = state.checksGiven?.[p.seat] ?? 0;
                const bottomCount = state.bottomStreak?.[p.seat] ?? 0;
                const inCenter = state.rules?.kingOfTheHill && state.kothHolders?.includes(p.seat);
                const escapeCount = inCheck
                  ? getKingEscapeSquares(state, p.seat, displayBoard)?.free.length ?? 0
                  : null;

                return (
                  <div
                    key={p.seat}
                    onClick={() => setFocusFace({ face: p.face, nonce: Date.now() })}
                    className={`p-2.5 rounded-xl border cursor-pointer transition space-y-1.5 ${
                      isTurn
                        ? 'bg-indigo-600/20 border-indigo-400/60'
                        : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                    } ${
                      p.status === 'eliminated' ||
                      p.status === 'resigned' ||
                      p.status === 'timeout'
                        ? 'opacity-50'
                        : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-white/25 shrink-0"
                          style={{ backgroundColor: p.colorHex }}
                        />
                        <div className="truncate">
                          <div className="text-xs sm:text-sm font-semibold text-white truncate flex items-center gap-1.5">
                            {p.username}
                            {p.team !== null && (
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                  p.team === 0
                                    ? 'bg-sky-500/20 text-sky-300'
                                    : 'bg-fuchsia-500/20 text-fuchsia-300'
                                }`}
                              >
                                {p.team === 0 ? 'Alfa' : 'Ômega'}
                              </span>
                            )}
                            {inCheck && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-300 font-bold">
                                <ShieldAlert className="w-3 h-3" />
                                XEQUE{escapeCount !== null ? ` • ${escapeCount} fuga${escapeCount === 1 ? '' : 's'}` : ''}
                              </span>
                            )}
                            {inCenter && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 font-bold">
                                👑 Centro
                              </span>
                            )}
                            {state.rules?.fiveChecks && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-200 font-mono font-bold">
                                ⚡{checksCount}/5
                              </span>
                            )}
                            {state.rules?.pointsElimination && bottomCount > 0 && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 font-bold">
                                ⚠️ {bottomCount}/3
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {FACES[p.face].name} • {matPoints} pts •{' '}
                            {p.status === 'winner'
                              ? 'Vencedor'
                              : p.status === 'eliminated'
                              ? 'Xeque-mate'
                              : p.status === 'timeout'
                              ? 'Excluído (tempo)'
                              : p.status === 'resigned'
                              ? 'Desistiu'
                              : p.status === 'draw'
                              ? 'Empate'
                              : `${p.elo} ELO`}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`text-xs font-mono font-bold flex items-center gap-1 justify-end ${
                            liveRemaining < 30_000
                              ? 'text-rose-400'
                              : isTurn
                              ? 'text-amber-300'
                              : 'text-slate-300'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {formatClock(liveRemaining)}
                        </div>
                        {state.status === 'finished' && mpInfo && (
                          <div
                            className={`text-[11px] font-mono font-bold ${
                              mpInfo.eloDelta > 0
                                ? 'text-emerald-400'
                                : mpInfo.eloDelta < 0
                                ? 'text-rose-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {mpInfo.eloDelta >= 0 ? `+${mpInfo.eloDelta}` : mpInfo.eloDelta} ELO
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Ícones de peças inimigas capturadas */}
                    {hasCaps && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800/80 text-[11px]">
                        {CAPTURE_ORDER.map((t) =>
                          (caps[t] ?? 0) > 0 ? (
                            <span
                              key={t}
                              className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 font-mono"
                            >
                              {PIECE_ICON[t]}×{caps[t]}
                            </span>
                          ) : null
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Histórico de lances clicável para pular direto para qualquer jogada */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                Histórico ({totalPlies}) — toque para ver replay
              </h4>
              {totalPlies === 0 ? (
                <p className="text-xs text-slate-500">
                  Toque em qualquer peça (sua ou inimiga) para ver o alcance no cubo 3D. No seu turno, escolha o destino e toque em Confirmar Jogada.
                </p>
              ) : (
                <div className="space-y-1">
                  {[...state.history].reverse().map((mv) => {
                    const pl = state.players[mv.seat];
                    const isViewingThis = currentPly === mv.ply;
                    return (
                      <button
                        key={mv.ply}
                        type="button"
                        onClick={() => setViewPly(mv.ply === totalPlies ? null : mv.ply)}
                        className={`w-full flex items-center justify-between text-xs py-1.5 px-2.5 rounded-lg transition ${
                          isViewingThis
                            ? 'bg-cyan-600/25 border border-cyan-500/40'
                            : 'bg-slate-900/60 hover:bg-slate-800/80'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-slate-500 font-mono w-6 text-left">#{mv.ply}</span>
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: pl?.colorHex }}
                          />
                          <span className="text-slate-300">{pl?.username}</span>
                        </div>
                        <span className="font-mono font-semibold text-indigo-300">
                          {mv.notation}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          /* ABA DE CHAT TEMPORÁRIO (Jogadores + Espectadores) */
          <div className="flex-1 flex flex-col min-h-0">
            <div className="px-3 py-2 bg-slate-900/70 border-b border-slate-800 text-[11px] text-slate-400">
              Chat temporário (jogadores e espectadores • alfanuméricos e emojis • deletado ao encerrar).
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {state.status === 'finished' ? (
                <p className="text-xs text-slate-500 text-center py-6">
                  Partida encerrada — o chat temporário foi deletado.
                </p>
              ) : chatMessages.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">
                  Nenhuma mensagem ainda. Mande um oi 👋
                </p>
              ) : (
                chatMessages.map((msg) => {
                  const isMe = msg.userId === currentUserId;
                  return (
                    <div
                      key={msg.id}
                      className={`p-2.5 rounded-xl text-xs ${
                        isMe
                          ? 'bg-indigo-600/25 border border-indigo-500/30 ml-6'
                          : 'bg-slate-900 border border-slate-800 mr-6'
                      }`}
                    >
                      <div className="font-bold text-indigo-300 mb-0.5 flex items-center gap-1.5">
                        {msg.username}
                        {msg.isSpectator && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 font-semibold">
                            Espectador
                          </span>
                        )}
                      </div>
                      <div className="text-slate-100 break-words">{msg.message}</div>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            {state.status === 'playing' && (
              <div className="p-3 border-t border-slate-800 space-y-2">
                <div className="flex flex-wrap gap-1">
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setChatInput((prev) => `${prev}${em}`)}
                      className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-sm"
                    >
                      {em}
                    </button>
                  ))}
                </div>
                {chatError && <div className="text-[11px] text-rose-400">{chatError}</div>}
                <form onSubmit={handleSendChat} className="flex gap-2">
                  <input
                    type="text"
                    maxLength={200}
                    value={chatInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '' || CHAT_FILTER_REGEX.test(val)) {
                        setChatInput(val);
                        setChatError(null);
                      } else {
                        setChatError('Apenas alfanuméricos e emojis.');
                      }
                    }}
                    placeholder={
                      isSpectator
                        ? 'Comente como espectador...'
                        : 'Digite letras, números ou emojis...'
                    }
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={sendingChat || !chatInput.trim()}
                    className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
