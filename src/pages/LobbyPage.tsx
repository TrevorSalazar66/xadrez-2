import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Clock,
  Eye,
  KeyRound,
  Plus,
  RefreshCw,
  Users,
  Play,
  ArrowRight,
  Layers,
  Radar,
  X,
} from 'lucide-react';
import { api, type MatchSummary, type MatchmakingStatus } from '../api';
import { FACES } from '../engine/cubeTopology';
import { getTeamFaces } from '../engine/chessEngine';
import { DEFAULT_VICTORY_RULES, type TeamMode, type VictoryRules } from '../engine/types';

interface LobbyPageProps {
  onOpenMatch: (matchId: string) => void;
}

const TIME_OPTIONS = [
  { seconds: 180, label: '3 min' },
  { seconds: 300, label: '5 min' },
  { seconds: 600, label: '10 min' },
  { seconds: 900, label: '15 min' },
  { seconds: 1800, label: '30 min' },
];

const INACTIVITY_OPTIONS = [
  { pct: 15, label: '15%' },
  { pct: 25, label: '25%' },
  { pct: 50, label: '50%' },
  { pct: 100, label: '100%' },
];

const POINTS_MARGIN_OPTIONS = [5, 8, 10, 15];

export const LobbyPage: React.FC<LobbyPageProps> = ({ onOpenMatch }) => {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [activeCount, setActiveCount] = useState(0);
  const [maxGlobal, setMaxGlobal] = useState(12);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Busca rápida por key de 6 dígitos
  const [searchKey, setSearchKey] = useState('');
  const [keyLoading, setKeyLoading] = useState(false);

  // Modal de criação de partida
  const [showCreate, setShowCreate] = useState(false);
  const [maxPlayers, setMaxPlayers] = useState(2);
  const [teamMode, setTeamMode] = useState<TeamMode>('ffa');
  const [timeLimitSeconds, setTimeLimitSeconds] = useState(600);
  const [inactivityPercent, setInactivityPercent] = useState(25);
  const [createRules, setCreateRules] = useState<VictoryRules>({ ...DEFAULT_VICTORY_RULES });
  const [creating, setCreating] = useState(false);

  // Modal de "Procurar Partida" (matchmaking por configuração + ELO similar)
  const [showSearch, setShowSearch] = useState(false);
  const [mmPlayers, setMmPlayers] = useState(2);
  const [mmTeamMode, setMmTeamMode] = useState<TeamMode>('ffa');
  const [mmTime, setMmTime] = useState(600);
  const [mmInactivity, setMmInactivity] = useState(25);
  const [mmRules, setMmRules] = useState<VictoryRules>({ ...DEFAULT_VICTORY_RULES });
  const [mmStatus, setMmStatus] = useState<MatchmakingStatus | null>(null);
  const [mmBusy, setMmBusy] = useState(false);

  const loadMatches = useCallback(async () => {
    try {
      const data = await api.listMatches();
      setMatches(data.matches);
      setActiveCount(data.activeCount);
      setMaxGlobal(data.maxGlobalMatches);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar partidas.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMatches();
    const poll = () => {
      if (!document.hidden) loadMatches();
    };
    const timer = setInterval(poll, 4000);
    const onVisibility = () => {
      if (!document.hidden) loadMatches();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadMatches]);

  // Polling enquanto estiver na fila de matchmaking
  useEffect(() => {
    if (!mmStatus?.inQueue) return;
    const poll = setInterval(async () => {
      try {
        const res = await api.matchmakingStatus();
        setMmStatus(res);
        if (res.matchedMatchId) {
          setShowSearch(false);
          onOpenMatch(res.matchedMatchId);
        }
      } catch {
        // ignora erro temporário
      }
    }, 2000);
    return () => clearInterval(poll);
  }, [mmStatus?.inQueue, onOpenMatch]);

  const handleStartMatchmaking = async () => {
    setError(null);
    setMmBusy(true);
    try {
      const res = await api.joinMatchmaking(
        mmPlayers,
        mmTime,
        mmInactivity,
        mmTeamMode,
        mmRules
      );
      setMmStatus(res);
      if (res.matchedMatchId) {
        setShowSearch(false);
        onOpenMatch(res.matchedMatchId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao procurar partida.');
    } finally {
      setMmBusy(false);
    }
  };

  const handleCancelMatchmaking = async () => {
    try {
      await api.leaveMatchmaking();
    } catch {
      // ignora
    }
    setMmStatus(null);
  };

  const handleJoinByKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = searchKey.trim().toUpperCase();
    if (cleaned.length !== 6) {
      setError('A key da partida deve ter exatamente 6 dígitos alfanuméricos.');
      return;
    }
    setError(null);
    setKeyLoading(true);
    try {
      const res = await api.joinByKey(cleaned);
      onOpenMatch(res.match.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Partida não encontrada.');
    } finally {
      setKeyLoading(false);
    }
  };

  const handleCreateMatch = async () => {
    setError(null);
    setCreating(true);
    try {
      const res = await api.createMatch(
        maxPlayers,
        timeLimitSeconds,
        inactivityPercent,
        teamMode,
        createRules
      );
      setShowCreate(false);
      onOpenMatch(res.match.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar partida.');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinMatch = async (m: MatchSummary) => {
    setError(null);
    try {
      // Se já é membro OU partida está em andamento (modo espectador!), abre direto
      if (m.isMember || m.status === 'playing') {
        onOpenMatch(m.id);
        return;
      }
      const res = await api.joinMatch(m.id);
      onOpenMatch(res.match.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível entrar.');
      loadMatches();
    }
  };

  const previewFaces = getTeamFaces(maxPlayers, teamMode);
  const limitReached = activeCount >= maxGlobal;

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 space-y-6">
      {/* Banner se estiver procurando partida */}
      {mmStatus?.inQueue && (
        <div className="p-4 rounded-2xl bg-indigo-600/20 border border-indigo-400/50 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Radar className="w-6 h-6 text-indigo-300 animate-spin" />
            <div>
              <div className="text-sm font-bold text-white">
                Procurando adversários com ELO mais similar... ({mmStatus.queueCount}/
                {mmStatus.config?.maxPlayers ?? mmPlayers} na fila)
              </div>
              <div className="text-xs text-indigo-200">
                Configuração:{' '}
                {(mmStatus.config?.teamMode ?? mmTeamMode) === 'teams'
                  ? `Grupo ${(mmStatus.config?.maxPlayers ?? mmPlayers) / 2}×${
                      (mmStatus.config?.maxPlayers ?? mmPlayers) / 2
                    }`
                  : `Individual (${mmStatus.config?.maxPlayers ?? mmPlayers} jogadores)`}{' '}
                • {Math.round((mmStatus.config?.timeLimitSeconds ?? mmTime) / 60)} min •
                abandono {mmStatus.config?.inactivityPercent ?? mmInactivity}%
              </div>
            </div>
          </div>
          <button
            onClick={handleCancelMatchmaking}
            className="px-4 py-2 rounded-xl bg-rose-600/80 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <X className="w-4 h-4" />
            Cancelar Busca
          </button>
        </div>
      )}

      {/* Cabeçalho e ações principais */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Card Arena + Botões Criar Partida e Procurar Partida */}
        <div className="glass-panel rounded-2xl p-6 flex flex-col justify-between gap-4 lg:col-span-2">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-400/30 text-indigo-300 text-xs font-semibold mb-3">
              <Layers className="w-3.5 h-3.5" />
              Partidas simultâneas no servidor: {activeCount} / {maxGlobal}
            </div>
            <h2 className="text-2xl font-bold text-white">Cubo Espacial 3D (14×14×14)</h2>
            <p className="text-sm text-slate-400 mt-1">
              Cubo completo 14×14×14 para 2 a 6 jogadores (Individual ou Equipes 2×2 e 3×3), com cronômetro, anti-abandono e pareamento por ELO.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 sm:gap-3">
            <button
              onClick={() => {
                setError(null);
                setShowSearch(true);
              }}
              disabled={limitReached}
              className="w-full sm:w-auto px-5 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white font-semibold flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition"
            >
              <Radar className="w-5 h-5" />
              Procurar Partida (ELO)
            </button>
            <button
              onClick={() => {
                setError(null);
                setShowCreate(true);
              }}
              disabled={limitReached}
              className="w-full sm:w-auto px-5 py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 disabled:opacity-40 text-white font-semibold flex items-center justify-center gap-2 shadow-lg shadow-indigo-500/25 transition"
            >
              <Plus className="w-5 h-5" />
              {limitReached ? 'Limite de 12 Atingido' : 'Criar Partida'}
            </button>
          </div>
        </div>

        {/* Card Busca Rápida por Key de 6 Dígitos */}
        <form
          onSubmit={handleJoinByKey}
          className="glass-panel rounded-2xl p-6 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold uppercase tracking-wider mb-2">
              <KeyRound className="w-4 h-4" />
              Entrar Rápido por Key
            </div>
            <p className="text-xs text-slate-400 mb-3">
              Digite o código de 6 dígitos alfanuméricos da sala:
            </p>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              maxLength={6}
              value={searchKey}
              onChange={(e) =>
                setSearchKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
              }
              placeholder="EX: A7K9P2"
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-900/90 border border-slate-700 text-white font-mono tracking-widest text-center uppercase placeholder-slate-500 focus:outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={keyLoading || searchKey.length !== 6}
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold flex items-center gap-1 transition"
            >
              Ir
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-sm">
          {error}
        </div>
      )}

      {/* Lista de Partidas Abertas / Ativas */}
      <div className="glass-panel rounded-2xl p-6">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2.5">
            <Box className="w-5 h-5 text-indigo-400" />
            <h3 className="text-lg font-bold text-white">Partidas Abertas & Ativas</h3>
          </div>
          <button
            onClick={loadMatches}
            className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 transition"
            title="Atualizar lista"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="py-12 text-center text-slate-400 text-sm">
            Carregando partidas...
          </div>
        ) : matches.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-slate-400 text-sm">
              Nenhuma partida aberta no momento. Clique em <strong>Procurar Partida</strong> ou{' '}
              <strong>Criar Partida</strong>!
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {matches.map((m) => {
              const canJoin = m.status === 'waiting' && m.playerCount < m.maxPlayers;
              return (
                <div
                  key={m.id}
                  className="rounded-xl bg-slate-900/75 border border-slate-800 hover:border-indigo-500/50 p-4 flex flex-col justify-between gap-4 transition"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="px-2.5 py-1 rounded-md bg-slate-800 font-mono text-xs font-bold tracking-widest text-amber-300 border border-slate-700">
                        KEY: {m.roomKey}
                      </span>
                      <span
                        className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                          m.status === 'waiting'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                        }`}
                      >
                        {m.status === 'waiting' ? 'Aberta' : 'Em andamento'}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-white">
                      Host: <span className="text-indigo-300">{m.hostUsername}</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-1.5">
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {m.playerCount}/{m.maxPlayers}
                      </span>
                      {m.teamMode === 'teams' && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-200 font-semibold text-[10px]">
                          Grupo {m.maxPlayers / 2}×{m.maxPlayers / 2}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {Math.round(m.timeLimitSeconds / 60)}m • {m.inactivityPercent}%
                      </span>
                    </div>
                    {(m.rules?.kingOfTheHill ||
                      m.rules?.fiveChecks ||
                      m.rules?.pointsElimination) && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {m.rules.kingOfTheHill && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px] font-semibold">
                            👑 Rei do Centro
                          </span>
                        )}
                        {m.rules.fiveChecks && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-200 text-[10px] font-semibold">
                            ⚡ 5 Xeques
                          </span>
                        )}
                        {m.rules.pointsElimination && (
                          <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 text-[10px] font-semibold">
                            📊 Pontos ≥{m.rules.pointsMargin}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => handleJoinMatch(m)}
                    className={`w-full py-2.5 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition ${
                      m.isMember
                        ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                        : canJoin
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : 'bg-purple-600/80 hover:bg-purple-500 text-white'
                    }`}
                  >
                    {m.isMember ? (
                      <>
                        <Play className="w-4 h-4" />
                        Voltar para Partida
                      </>
                    ) : canJoin ? (
                      <>
                        <Play className="w-4 h-4" />
                        Entrar na Partida
                      </>
                    ) : (
                      <>
                        <Eye className="w-4 h-4" />
                        Assistir & Chat
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Criar Partida */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-2 sm:p-4">
          <div className="glass-panel rounded-3xl p-5 sm:p-6 max-w-md w-full max-h-[90dvh] overflow-y-auto shadow-2xl space-y-5">
            <div>
              <h3 className="text-xl font-bold text-white">Nova Partida Espacial 3D</h3>
              <p className="text-xs text-slate-400 mt-1">
                Configure jogadores, tempo máximo e limite de inatividade por turno.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                Modo de Jogo
              </label>
              <div className="grid grid-cols-3 gap-2 mb-3">
                <button
                  type="button"
                  onClick={() => setTeamMode('ffa')}
                  className={`py-2 rounded-xl text-xs font-bold border transition ${
                    teamMode === 'ffa'
                      ? 'bg-indigo-600 border-indigo-400 text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  Individual
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTeamMode('teams');
                    setMaxPlayers(4);
                  }}
                  className={`py-2 rounded-xl text-xs font-bold border transition ${
                    teamMode === 'teams' && maxPlayers === 4
                      ? 'bg-purple-600 border-purple-400 text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  Grupo 2×2
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTeamMode('teams');
                    setMaxPlayers(6);
                  }}
                  className={`py-2 rounded-xl text-xs font-bold border transition ${
                    teamMode === 'teams' && maxPlayers === 6
                      ? 'bg-purple-600 border-purple-400 text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  Grupo 3×3
                </button>
              </div>

              {teamMode === 'ffa' && (
                <>
                  <label className="block text-xs font-semibold text-slate-300 mb-2">
                    Jogadores simultâneos (2 a 6)
                  </label>
                  <div className="grid grid-cols-5 gap-2">
                    {[2, 3, 4, 5, 6].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setMaxPlayers(n)}
                        className={`py-2.5 rounded-xl font-bold border transition ${
                          maxPlayers === n
                            ? 'bg-indigo-600 border-indigo-400 text-white'
                            : 'bg-slate-900 border-slate-700 text-slate-300'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                Tempo máximo por jogador
              </label>
              <div className="grid grid-cols-5 gap-1.5">
                {TIME_OPTIONS.map((t) => (
                  <button
                    key={t.seconds}
                    type="button"
                    onClick={() => setTimeLimitSeconds(t.seconds)}
                    className={`py-2 rounded-lg text-xs font-semibold border transition ${
                      timeLimitSeconds === t.seconds
                        ? 'bg-indigo-600 border-indigo-400 text-white'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Exclusão por abandono (máx. gasto em 1 único turno)
              </label>
              <p className="text-[11px] text-slate-400 mb-2">
                Se um jogador gastar mais que {inactivityPercent}% (
                {Math.round((timeLimitSeconds * inactivityPercent) / 100)}s) no mesmo turno, é excluído automaticamente.
              </p>
              <div className="grid grid-cols-4 gap-2">
                {INACTIVITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.pct}
                    type="button"
                    onClick={() => setInactivityPercent(opt.pct)}
                    className={`py-2 rounded-lg text-xs font-semibold border transition ${
                      inactivityPercent === opt.pct
                        ? 'bg-amber-500 border-amber-300 text-slate-950 font-bold'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-2.5">
              <div className="text-xs font-semibold text-slate-200">
                Condições de Vitória Extras (Opcionais)
              </div>
              <div className="space-y-1.5 text-xs">
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createRules.kingOfTheHill}
                    onChange={(e) =>
                      setCreateRules((r) => ({ ...r, kingOfTheHill: e.target.checked }))
                    }
                    className="rounded border-slate-600 bg-slate-800 text-amber-500"
                  />
                  <span>👑 Rei do Centro (manter Rei no miolo 2×2×2 por 1 rodada)</span>
                </label>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createRules.fiveChecks}
                    onChange={(e) =>
                      setCreateRules((r) => ({ ...r, fiveChecks: e.target.checked }))
                    }
                    className="rounded border-slate-600 bg-slate-800 text-rose-500"
                  />
                  <span>⚡ 5 Xeques (vence quem aplicar 5 xeques)</span>
                </label>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createRules.pointsElimination}
                    onChange={(e) =>
                      setCreateRules((r) => ({ ...r, pointsElimination: e.target.checked }))
                    }
                    className="rounded border-slate-600 bg-slate-800 text-cyan-500"
                  />
                  <span>📊 Eliminação por Pontos (lanterna por 3 rodadas)</span>
                </label>
                {createRules.pointsElimination && (
                  <div className="pl-6 flex items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-slate-400">Diferença:</span>
                    {POINTS_MARGIN_OPTIONS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setCreateRules((r) => ({ ...r, pointsMargin: m }))}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                          createRules.pointsMargin === m
                            ? 'bg-cyan-600 border-cyan-400 text-white'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        +{m} pts
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <p className="text-[11px] text-orange-300/90 pt-1 border-t border-slate-800">
                🔥 Zona Segura (Colapso Dimensional) sempre ativa: fecha a cada 5 rodadas sem captura ou 15% do tempo.
              </p>
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
              <div className="text-[11px] font-semibold text-slate-400 mb-1.5">
                Zonas iniciais no cubo 3D:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {previewFaces.map((faceIdx, i) => {
                  const face = FACES[faceIdx];
                  return (
                    <span
                      key={faceIdx}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-800 text-[11px] text-slate-200"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: face.colorHex }}
                      />
                      J{i + 1}: {face.name}
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={creating}
                onClick={handleCreateMatch}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold"
              >
                {creating ? 'Criando...' : 'Gerar Sala & Key'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Procurar Partida (Matchmaking por Configuração + ELO Similar) */}
      {showSearch && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-2 sm:p-4">
          <div className="glass-panel rounded-3xl p-5 sm:p-6 max-w-md w-full max-h-[90dvh] overflow-y-auto shadow-2xl space-y-5">
            <div>
              <h3 className="text-xl font-bold text-white flex items-center gap-2">
                <Radar className="w-5 h-5 text-emerald-400" />
                Procurar Partida (ELO Similar)
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Escolha as configurações exatas desejadas. Pareamos você com jogadores buscando a mesma configuração e com o ELO mais próximo disponível.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                Modo de Jogo
              </label>
              <div className="grid grid-cols-3 gap-2 mb-3">
                <button
                  type="button"
                  onClick={() => setMmTeamMode('ffa')}
                  className={`py-2 rounded-xl text-xs font-bold border transition ${
                    mmTeamMode === 'ffa'
                      ? 'bg-emerald-600 border-emerald-400 text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  Individual
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMmTeamMode('teams');
                    setMmPlayers(4);
                  }}
                  className={`py-2 rounded-xl text-xs font-bold border transition ${
                    mmTeamMode === 'teams' && mmPlayers === 4
                      ? 'bg-purple-600 border-purple-400 text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  Grupo 2×2
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMmTeamMode('teams');
                    setMmPlayers(6);
                  }}
                  className={`py-2 rounded-xl text-xs font-bold border transition ${
                    mmTeamMode === 'teams' && mmPlayers === 6
                      ? 'bg-purple-600 border-purple-400 text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  Grupo 3×3
                </button>
              </div>

              {mmTeamMode === 'ffa' && (
                <>
                  <label className="block text-xs font-semibold text-slate-300 mb-2">
                    Jogadores simultâneos
                  </label>
                  <div className="grid grid-cols-5 gap-2">
                    {[2, 3, 4, 5, 6].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setMmPlayers(n)}
                        className={`py-2.5 rounded-xl font-bold border transition ${
                          mmPlayers === n
                            ? 'bg-emerald-600 border-emerald-400 text-white'
                            : 'bg-slate-900 border-slate-700 text-slate-300'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                Tempo máximo por jogador
              </label>
              <div className="grid grid-cols-5 gap-1.5">
                {TIME_OPTIONS.map((t) => (
                  <button
                    key={t.seconds}
                    type="button"
                    onClick={() => setMmTime(t.seconds)}
                    className={`py-2 rounded-lg text-xs font-semibold border transition ${
                      mmTime === t.seconds
                        ? 'bg-emerald-600 border-emerald-400 text-white'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                Limite de abandono por turno
              </label>
              <div className="grid grid-cols-4 gap-2">
                {INACTIVITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.pct}
                    type="button"
                    onClick={() => setMmInactivity(opt.pct)}
                    className={`py-2 rounded-lg text-xs font-semibold border transition ${
                      mmInactivity === opt.pct
                        ? 'bg-emerald-600 border-emerald-400 text-white'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-2">
              <div className="text-xs font-semibold text-slate-200">
                Condições Extras (Opcionais)
              </div>
              <div className="space-y-1.5 text-xs">
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mmRules.kingOfTheHill}
                    onChange={(e) =>
                      setMmRules((r) => ({ ...r, kingOfTheHill: e.target.checked }))
                    }
                    className="rounded border-slate-600 bg-slate-800 text-amber-500"
                  />
                  <span>👑 Rei do Centro</span>
                </label>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mmRules.fiveChecks}
                    onChange={(e) =>
                      setMmRules((r) => ({ ...r, fiveChecks: e.target.checked }))
                    }
                    className="rounded border-slate-600 bg-slate-800 text-rose-500"
                  />
                  <span>⚡ 5 Xeques</span>
                </label>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mmRules.pointsElimination}
                    onChange={(e) =>
                      setMmRules((r) => ({ ...r, pointsElimination: e.target.checked }))
                    }
                    className="rounded border-slate-600 bg-slate-800 text-cyan-500"
                  />
                  <span>📊 Eliminação por Pontos</span>
                </label>
                {mmRules.pointsElimination && (
                  <div className="pl-6 flex items-center gap-1.5 pt-1">
                    {POINTS_MARGIN_OPTIONS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMmRules((r) => ({ ...r, pointsMargin: m }))}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                          mmRules.pointsMargin === m
                            ? 'bg-emerald-600 border-emerald-400 text-white'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        +{m} pts
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowSearch(false)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold"
              >
                Fechar
              </button>
              <button
                type="button"
                disabled={mmBusy}
                onClick={handleStartMatchmaking}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold"
              >
                {mmBusy ? 'Buscando...' : 'Iniciar Busca'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
