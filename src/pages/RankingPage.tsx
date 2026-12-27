import React, { useEffect, useState } from 'react';
import { Trophy, Search, Medal } from 'lucide-react';
import { api, type RankingEntry } from '../api';

interface RankingPageProps {
  currentUserId: string;
}

export const RankingPage: React.FC<RankingPageProps> = ({ currentUserId }) => {
  const [ranking, setRanking] = useState<RankingEntry[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .ranking()
      .then((res) => setRanking(res.ranking))
      .finally(() => setLoading(false));
  }, []);

  const filtered = ranking.filter((r) =>
    r.username.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center">
            <Trophy className="w-6 h-6 text-amber-400" />
          </div>
          <div>
            <h2 className="text-2xl font-bold text-white">Ranking Global (ELO)</h2>
            <p className="text-sm text-slate-400">
              Pontuação oficial do xadrez (ELO inicial 1200, K=32) de todos os jogadores cadastrados.
            </p>
          </div>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar jogador..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-slate-900/90 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-slate-400 text-sm">
            Carregando ranking...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-slate-400 text-sm">
            Nenhum jogador encontrado.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] sm:text-xs uppercase tracking-wider text-slate-400 bg-slate-900/60">
                  <th className="py-3 px-3 sm:px-5">#</th>
                  <th className="py-3 px-3 sm:px-5">Jogador</th>
                  <th className="py-3 px-3 sm:px-5 text-right">ELO</th>
                  <th className="py-3 px-3 sm:px-5 text-right sm:hidden">V/E/D</th>
                  <th className="hidden sm:table-cell py-3.5 px-5 text-right">Vitórias</th>
                  <th className="hidden sm:table-cell py-3.5 px-5 text-right">Empates</th>
                  <th className="hidden sm:table-cell py-3.5 px-5 text-right">Derrotas</th>
                  <th className="hidden md:table-cell py-3.5 px-5 text-right">Partidas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs sm:text-sm">
                {filtered.map((entry) => {
                  const isMe = entry.id === currentUserId;
                  return (
                    <tr
                      key={entry.id}
                      className={`transition ${
                        isMe ? 'bg-indigo-500/15' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 px-3 sm:px-5 font-bold">
                        {entry.rank <= 3 ? (
                          <span
                            className={`inline-flex items-center gap-1 ${
                              entry.rank === 1
                                ? 'text-amber-400'
                                : entry.rank === 2
                                ? 'text-slate-300'
                                : 'text-amber-600'
                            }`}
                          >
                            <Medal className="w-4 h-4" />
                            {entry.rank}º
                          </span>
                        ) : (
                          <span className="text-slate-400">{entry.rank}º</span>
                        )}
                      </td>
                      <td className="py-3 px-3 sm:px-5 font-semibold text-white max-w-[130px] sm:max-w-none truncate">
                        {entry.username}
                        {isMe && (
                          <span className="ml-1.5 text-[10px] sm:text-xs px-1.5 py-0.5 rounded-full bg-indigo-500/30 text-indigo-200">
                            Você
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 sm:px-5 text-right font-mono font-bold text-indigo-300">
                        {entry.elo}
                      </td>
                      <td className="py-3 px-3 sm:hidden text-right font-mono text-[11px] whitespace-nowrap">
                        <span className="text-emerald-400">{entry.wins}</span>/
                        <span className="text-slate-300">{entry.draws}</span>/
                        <span className="text-rose-400">{entry.losses}</span>
                      </td>
                      <td className="hidden sm:table-cell py-3.5 px-5 text-right text-emerald-400 font-medium">
                        {entry.wins}
                      </td>
                      <td className="hidden sm:table-cell py-3.5 px-5 text-right text-slate-300">
                        {entry.draws}
                      </td>
                      <td className="hidden sm:table-cell py-3.5 px-5 text-right text-rose-400">
                        {entry.losses}
                      </td>
                      <td className="hidden md:table-cell py-3.5 px-5 text-right text-slate-400">
                        {entry.gamesPlayed}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
