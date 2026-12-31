import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Shield } from 'lucide-react';
import type { BootstrapPayload } from '../types/fpl';
import { apiFetch } from '../utils/apiClient';
import { FdrBadge } from './DashboardAndTeamViews';

interface OraclePredictionItem {
  prediction?: {
    gw: number;
    homeTeamId: string;
    awayTeamId: string;
    homeTeamName: string;
    awayTeamName: string;
    matchDateIso?: string;
    predictedScore?: { homeGoals: number; awayGoals: number };
    probs1X2?: { h: number; d: number; a: number };
    confidence?: number;
    topScorelines?: Array<{ homeGoals: number; awayGoals: number; prob: number }>;
  };
}

interface OracleOverviewLite {
  upcomingPredictions?: OraclePredictionItem[];
}

function estimateCsProbFromScorelines(
  topScorelines: Array<{ homeGoals: number; awayGoals: number; prob: number }> | undefined,
  side: 'home' | 'away',
  winProb: number,
  drawProb: number
): number {
  if (topScorelines && topScorelines.length > 0) {
    let csMass = 0;
    let totalMass = 0;
    for (const s of topScorelines) {
      totalMass += s.prob;
      if (side === 'home' ? s.awayGoals === 0 : s.homeGoals === 0) {
        csMass += s.prob;
      }
    }
    if (totalMass > 0.25) {
      return Math.round(Math.min(72, Math.max(8, (csMass / totalMass) * 58)));
    }
  }
  return Math.round(Math.min(62, Math.max(10, (winProb * 0.48 + drawProb * 0.34) * 100)));
}

export function FixturesView({
  bootstrap,
}: {
  bootstrap: BootstrapPayload;
}) {
  const [oraclePreds, setOraclePreds] = useState<OraclePredictionItem[]>([]);
  const [loadingOracle, setLoadingOracle] = useState(true);

  const nextGw = useMemo(() => {
    const ev =
      bootstrap.events.find((e) => e.isNext) ||
      bootstrap.events.find((e) => e.isCurrent) ||
      bootstrap.events[0];
    return ev?.id ?? bootstrap.currentGw;
  }, [bootstrap.events, bootstrap.currentGw]);

  useEffect(() => {
    let cancelled = false;
    setLoadingOracle(true);
    apiFetch('/api/oracle/overview')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: OracleOverviewLite | null) => {
        if (!cancelled && Array.isArray(data?.upcomingPredictions)) {
          setOraclePreds(data.upcomingPredictions);
        }
      })
      .catch(() => {
        // Fallback smoothly to bootstrap fixture difficulties
      })
      .finally(() => {
        if (!cancelled) setLoadingOracle(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const teamById = useMemo(
    () => new Map(bootstrap.teams.map((t) => [t.id, t])),
    [bootstrap.teams]
  );

  // Lookup Oracle predictions by (homeShort__awayShort)
  const oracleMap = useMemo(() => {
    const m = new Map<string, NonNullable<OraclePredictionItem['prediction']>>();
    for (const item of oraclePreds) {
      const p = item.prediction;
      if (p) {
        m.set(`${p.homeTeamId.toUpperCase()}__${p.awayTeamId.toUpperCase()}`, p);
      }
    }
    return m;
  }, [oraclePreds]);

  const gwMatches = useMemo(() => {
    return bootstrap.fixtures
      .filter((f) => f.event === nextGw)
      .sort((a, b) => (a.kickoffTime || '').localeCompare(b.kickoffTime || ''))
      .map((f) => {
        const home = teamById.get(f.teamH);
        const away = teamById.get(f.teamA);
        const homeShort = home?.shortName || 'HOM';
        const awayShort = away?.shortName || 'AWY';
        const pred = oracleMap.get(`${homeShort.toUpperCase()}__${awayShort.toUpperCase()}`);

        // Fallback probabilities derived strictly from fixture FDR when Oracle has no match row
        const diffEdge = (f.difficultyA - f.difficultyH) * 0.08;
        const hProb = pred?.probs1X2?.h ?? Math.min(0.75, Math.max(0.15, 0.44 + diffEdge));
        const dProb = pred?.probs1X2?.d ?? 0.26;
        const aProb = pred?.probs1X2?.a ?? Math.max(0.1, 1 - hProb - dProb);

        const homeCsPct = estimateCsProbFromScorelines(pred?.topScorelines, 'home', hProb, dProb);
        const awayCsPct = estimateCsProbFromScorelines(pred?.topScorelines, 'away', aProb, dProb);

        return {
          fixture: f,
          homeShort,
          awayShort,
          homeName: home?.name || homeShort,
          awayName: away?.name || awayShort,
          hPct: Math.round(hProb * 100),
          dPct: Math.round(dProb * 100),
          aPct: Math.round(aProb * 100),
          homeCsPct,
          awayCsPct,
          scoreline: pred?.predictedScore
            ? `${pred.predictedScore.homeGoals}-${pred.predictedScore.awayGoals}`
            : null,
          hasOracle: Boolean(pred),
        };
      });
  }, [bootstrap.fixtures, nextGw, teamById, oracleMap]);

  // Strictly next 5 Gameweeks for FDR matrix
  const fdrGws = useMemo(() => {
    const start = nextGw;
    return [start, start + 1, start + 2, start + 3, start + 4];
  }, [nextGw]);

  const fdrMatrix = useMemo(() => {
    return bootstrap.teams
      .map((team) => {
        let sum = 0;
        let count = 0;
        const cells = fdrGws.map((gw) => {
          const teamMatches = bootstrap.fixtures.filter(
            (f) => f.event === gw && (f.teamH === team.id || f.teamA === team.id)
          );
          const labels = teamMatches.map((m) => {
            const isHome = m.teamH === team.id;
            const opp = teamById.get(isHome ? m.teamA : m.teamH);
            const fdr = isHome ? m.difficultyH : m.difficultyA;
            sum += fdr;
            count += 1;
            return {
              text: `${opp?.shortName || '?'} (${isHome ? 'H' : 'A'})`,
              fdr,
            };
          });
          return { gw, labels };
        });
        return {
          team,
          cells,
          avgFdr: count > 0 ? sum / count : 3,
        };
      })
      .sort((a, b) => a.avgFdr - b.avgFdr);
  }, [bootstrap.teams, bootstrap.fixtures, fdrGws, teamById]);

  return (
    <div className="space-y-4 pb-6" dir="rtl">
      {/* GW Matches + Win & Clean Sheet Probabilities */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <CalendarDays size={16} className="text-[#10B981] shrink-0" />
            <h1 className="text-base sm:text-lg font-black text-white">
              مباريات الجولة{' '}
              <span dir="ltr" className="num bidi-isolate">
                GW{nextGw}
              </span>
            </h1>
          </div>
          <span className="text-[11px] text-[var(--muted)]">
            {loadingOracle ? 'جارٍ جلب احتمالات الفوز...' : 'احتمالات الفوز والكلين شيت'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {gwMatches.map((m) => (
            <article
              key={m.fixture.id}
              className="surface-card p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-black text-sm text-white" dir="ltr">
                  <span className="latin">{m.homeShort}</span>
                  <span className="text-xs font-bold text-[#F59E0B] tabular-nums">
                    {m.scoreline || 'vs'}
                  </span>
                  <span className="latin">{m.awayShort}</span>
                </div>
                <span className="text-[10.5px] text-[var(--muted)] num" dir="ltr">
                  {m.fixture.kickoffTime
                    ? new Date(m.fixture.kickoffTime).toLocaleDateString('en-GB', {
                        weekday: 'short',
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'TBD'}
                </span>
              </div>

              {/* 1X2 Probability Bar */}
              <div className="space-y-1">
                <div className="flex h-2 rounded-full overflow-hidden bg-white/[0.06]" dir="ltr">
                  <div style={{ width: `${m.hPct}%` }} className="bg-[#10B981]" />
                  <div style={{ width: `${m.dPct}%` }} className="bg-slate-500/70" />
                  <div style={{ width: `${m.aPct}%` }} className="bg-[#4EA8FF]" />
                </div>
                <div className="flex items-center justify-between text-[11px] tabular-nums" dir="ltr">
                  <span className="text-[#10B981] font-bold">H {m.hPct}%</span>
                  <span className="text-[var(--muted)]">D {m.dPct}%</span>
                  <span className="text-[#4EA8FF] font-bold">A {m.aPct}%</span>
                </div>
              </div>

              {/* Clean Sheet Probabilities */}
              <div className="flex items-center justify-between gap-2 text-[11px] pt-1.5 border-t border-white/[0.06]">
                <span className="inline-flex items-center gap-1 text-[var(--muted)]">
                  <Shield size={12} className="text-[#10B981]" />
                  <span>كلين شيت {m.homeShort}:</span>
                  <span dir="ltr" className="num font-bold text-slate-200 tabular-nums">
                    {m.homeCsPct}%
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--muted)]">
                  <span>{m.awayShort}:</span>
                  <span dir="ltr" className="num font-bold text-slate-200 tabular-nums">
                    {m.awayCsPct}%
                  </span>
                </span>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* FDR Matrix — STRICTLY 5 Upcoming Gameweeks ONLY */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="text-sm font-black text-white">
            جدول صعوبة المباريات (FDR) — 5 جولات قادمة فقط
          </h2>
          <span className="text-[11px] text-[var(--muted)]">مرتب من الأسهل للأصعب</span>
        </div>

        <div className="surface-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[540px]">
              <thead>
                <tr className="border-b border-white/[0.08] text-[var(--muted)]">
                  <th className="text-start py-2.5 px-3 sticky right-0 bg-[#131A22] z-10 font-bold">
                    الفريق
                  </th>
                  {fdrGws.map((gw) => (
                    <th key={gw} className="py-2.5 px-2 text-center font-bold">
                      <span dir="ltr" className="num bidi-isolate">
                        GW{gw}
                      </span>
                    </th>
                  ))}
                  <th className="py-2.5 px-2.5 text-center font-bold">المعدل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {fdrMatrix.map(({ team, cells, avgFdr }) => (
                  <tr key={team.id} className="hover:bg-white/[0.02]">
                    <td className="py-2 px-3 sticky right-0 bg-[#131A22] z-10 font-black text-white whitespace-nowrap">
                      <span dir="ltr" className="latin bidi-isolate">
                        {team.shortName}
                      </span>
                    </td>
                    {cells.map((cell) => (
                      <td key={cell.gw} className="p-1.5 text-center align-middle">
                        {cell.labels.length === 0 ? (
                          <span className="text-[10.5px] text-[var(--muted)]">—</span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {cell.labels.map((lbl, idx) => (
                              <div
                                key={idx}
                                className={`fdr-${lbl.fdr} rounded-md px-1.5 py-1 text-[10.5px] font-bold whitespace-nowrap`}
                                dir="ltr"
                              >
                                {lbl.text}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    ))}
                    <td className="py-2 px-2.5 text-center">
                      <FdrBadge value={Math.round(avgFdr)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
