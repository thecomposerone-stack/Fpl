import React, { useEffect, useMemo, useState } from 'react';
import { Flame, Plus, Search, X } from 'lucide-react';
import type { BootstrapPayload, Player, PositionCode, RankMode } from '../types/fpl';
import { calcPlayerXp } from '../utils/fplEngine';
import { apiFetch } from '../utils/apiClient';
import { posLabelAr } from './UxHelpers';

interface BreakoutEntry {
  playerId: number;
  breakoutScore: number;
  surgeMultiplier: number;
  expectedXp: number;
  pHaul10Plus?: number;
  archetypeLabel?: string;
}

interface BreakoutPayloadLite {
  topBreakouts?: BreakoutEntry[];
}

export function ScoutView({
  bootstrap,
  squadIds,
  rankMode,
  initialPosFilter,
  onSelectPlayer,
  onAddToTeam,
}: {
  bootstrap: BootstrapPayload;
  squadIds: number[];
  rankMode: RankMode;
  initialPosFilter?: PositionCode | 'ALL';
  onSelectPlayer: (p: Player) => void;
  onAddToTeam: (playerId: number) => void;
}) {
  const [search, setSearch] = useState('');
  const [posFilter, setPosFilter] = useState<PositionCode | 'ALL'>(initialPosFilter || 'ALL');
  const [maxPrice, setMaxPrice] = useState<number>(16);
  const [availFilter, setAvailFilter] = useState<'ALL' | 'READY' | 'RISING' | 'VALUE'>('ALL');
  const [breakoutMap, setBreakoutMap] = useState<Map<number, BreakoutEntry>>(new Map());
  const [loadingBreakouts, setLoadingBreakouts] = useState(true);

  useEffect(() => {
    if (initialPosFilter) setPosFilter(initialPosFilter);
  }, [initialPosFilter]);

  useEffect(() => {
    let cancelled = false;
    setLoadingBreakouts(true);
    apiFetch('/api/fpl/breakout')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: BreakoutPayloadLite | null) => {
        if (cancelled || !data?.topBreakouts) return;
        const map = new Map<number, BreakoutEntry>();
        for (const item of data.topBreakouts) {
          map.set(item.playerId, item);
        }
        setBreakoutMap(map);
      })
      .catch(() => {
        // Unified list still works smoothly with bootstrap players
      })
      .finally(() => {
        if (!cancelled) setLoadingBreakouts(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const squadSet = useMemo(() => new Set(squadIds), [squadIds]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = bootstrap.players
      .filter((p) => {
        if (posFilter !== 'ALL' && p.pos !== posFilter) return false;
        if (p.price > maxPrice) return false;
        const bo = breakoutMap.get(p.id);
        if (availFilter === 'READY') {
          if (p.status !== 'a' && (p.chanceOfPlaying === null || p.chanceOfPlaying < 75)) {
            return false;
          }
        } else if (availFilter === 'RISING') {
          if (!bo && p.transfersInEvent <= p.transfersOutEvent) return false;
        } else if (availFilter === 'VALUE') {
          const val = p.price > 0 ? calcPlayerXp(p, rankMode) / p.price : 0;
          if (val < 0.45 && !bo) return false;
        }
        if (q) {
          const hay = `${p.webName} ${p.fullName} ${p.club}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((p) => {
        const xp = calcPlayerXp(p, rankMode);
        const valueScore = p.price > 0 ? xp / p.price : 0;
        const breakout = breakoutMap.get(p.id) || null;
        const netTransfers = p.transfersInEvent - p.transfersOutEvent;
        const compositeScore =
          (breakout ? breakout.breakoutScore * 0.65 : 0) +
          xp * 8 +
          valueScore * 20 +
          (netTransfers > 20000 ? 6 : 0);
        return {
          player: p,
          xp,
          valueScore,
          breakout,
          netTransfers,
          inSquad: squadSet.has(p.id),
          compositeScore,
        };
      });

    if (availFilter === 'VALUE') {
      list.sort((a, b) => b.valueScore - a.valueScore);
    } else if (availFilter === 'RISING') {
      list.sort(
        (a, b) =>
          (b.breakout?.breakoutScore ?? 0) - (a.breakout?.breakoutScore ?? 0) ||
          b.netTransfers - a.netTransfers
      );
    } else {
      list.sort((a, b) => b.compositeScore - a.compositeScore);
    }

    return list.slice(0, 60);
  }, [bootstrap.players, posFilter, maxPrice, availFilter, search, breakoutMap, rankMode, squadSet]);

  return (
    <div className="space-y-4 pb-6" dir="rtl">
      {/* Search + Compact Filters */}
      <section className="surface-card p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-base sm:text-lg font-black text-white">استكشاف اللاعبين</h1>
            <p className="text-[11.5px] text-[var(--muted)]">
              قائمة موحدة تدمج الصاعدين، مؤشر الانفجار، وأفضل قيمة مقابل السعر
            </p>
          </div>
          <span className="text-xs text-[var(--muted)] tabular-nums">
            {rows.length} لاعب{loadingBreakouts ? ' · جارٍ دمج مؤشر الانفجار...' : ''}
          </span>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search
            size={16}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--muted)] pointer-events-none"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث بالاسم أو النادي (مثال: Haaland، ARS)..."
            className="input-dark w-full pr-9 pl-9 py-2.5 text-sm min-h-[44px]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="مسح البحث"
              className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 grid place-items-center text-[var(--muted)] hover:text-white cursor-pointer"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* 3 Mandatory Filters: PositionCode, Price, Availability/Lens */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="text-[11.5px] text-[var(--muted)] space-y-1">
            <span>المركز</span>
            <select
              aria-label="تصفية حسب المركز"
              value={posFilter}
              onChange={(e) => setPosFilter(e.target.value as PositionCode | 'ALL')}
              className="input-dark w-full px-3 min-h-[44px] text-xs font-bold text-white"
            >
              <option value="ALL">كل المراكز</option>
              <option value="GKP">حارس مرمى (GKP)</option>
              <option value="DEF">مدافع (DEF)</option>
              <option value="MID">خط وسط (MID)</option>
              <option value="FWD">مهاجم (FWD)</option>
            </select>
          </label>

          <label className="text-[11.5px] text-[var(--muted)] space-y-1">
            <span>
              السعر الأقصى:{' '}
              <span dir="ltr" className="num bidi-isolate text-white font-bold">
                £{maxPrice.toFixed(1)}m
              </span>
            </span>
            <select
              aria-label="السعر الأقصى"
              value={String(maxPrice)}
              onChange={(e) => setMaxPrice(Number(e.target.value))}
              className="input-dark w-full px-3 min-h-[44px] text-xs font-bold text-white"
            >
              <option value="16">الكل (حتى £16.0m)</option>
              <option value="12">حتى £12.0m</option>
              <option value="9">حتى £9.0m</option>
              <option value="7">حتى £7.0m</option>
              <option value="5.5">اقتصادي (حتى £5.5m)</option>
            </select>
          </label>

          <label className="text-[11.5px] text-[var(--muted)] space-y-1">
            <span>الجاهزية والأولوية</span>
            <select
              aria-label="تصفية حسب الجاهزية والأولوية"
              value={availFilter}
              onChange={(e) =>
                setAvailFilter(e.target.value as 'ALL' | 'READY' | 'RISING' | 'VALUE')
              }
              className="input-dark w-full px-3 min-h-[44px] text-xs font-bold text-white"
            >
              <option value="ALL">الكل (مرتب بالانفجار والقيمة)</option>
              <option value="READY">جاهز 100% فقط</option>
              <option value="RISING">الصاعدون والمرشحون للانفجار</option>
              <option value="VALUE">أفضل قيمة (xP / السعر)</option>
            </select>
          </label>
        </div>
      </section>

      {/* Unified Player List */}
      <section className="surface-card overflow-hidden divide-y divide-white/[0.06]">
        {rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--muted)]">
            لا يوجد لاعبون يطابقون معايير البحث الحالية.
          </div>
        ) : (
          rows.map(({ player, xp, valueScore, breakout, inSquad }) => {
            const nextFx = player.upcomingFixtures[0];
            const isFlagged =
              player.chanceOfPlaying !== null && player.chanceOfPlaying < 75;
            return (
              <div
                key={player.id}
                className="flex items-center justify-between gap-3 px-3.5 sm:px-4 py-3 hover:bg-white/[0.025] transition"
              >
                <button
                  type="button"
                  onClick={() => onSelectPlayer(player)}
                  className="flex-1 min-w-0 text-start cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      dir="ltr"
                      className="latin bidi-isolate font-black text-sm text-white truncate"
                    >
                      {player.webName}
                    </span>
                    {breakout && (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#F59E0B] shrink-0"
                        title={breakout.archetypeLabel || 'مرشح للانفجار'}
                      >
                        <Flame size={12} />
                        <span className="num tabular-nums">
                          {Math.round(breakout.breakoutScore)}
                        </span>
                      </span>
                    )}
                    {isFlagged && (
                      <span className="text-[10.5px] font-bold text-[#EF4444] shrink-0">
                        {player.chanceOfPlaying}%
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px] text-[var(--muted)] mt-0.5 truncate">
                    <span dir="ltr" className="latin bidi-isolate text-slate-300">
                      {player.club}
                    </span>
                    <span className="mx-1 text-white/20">·</span>
                    <span>{posLabelAr(player.pos)}</span>
                    <span className="mx-1 text-white/20">·</span>
                    <span dir="ltr" className="num bidi-isolate text-slate-200 font-bold">
                      £{player.price.toFixed(1)}m
                    </span>
                    {nextFx && (
                      <>
                        <span className="mx-1 text-white/20">·</span>
                        <span
                          dir="ltr"
                          className={`fdr-${nextFx.fdr} inline-block rounded px-1.5 py-0.5 text-[10px] font-bold latin leading-none`}
                        >
                          {nextFx.opponentShort} ({nextFx.isHome ? 'H' : 'A'})
                        </span>
                      </>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-end leading-tight">
                    <div
                      dir="ltr"
                      className="num bidi-isolate text-sm font-black text-[#10B981] tabular-nums"
                    >
                      {xp.toFixed(1)} xP
                    </div>
                    <div
                      dir="ltr"
                      className="num bidi-isolate text-[10.5px] text-[var(--muted)] tabular-nums"
                    >
                      قيمة {valueScore.toFixed(2)}
                    </div>
                  </div>

                  {inSquad ? (
                    <span className="text-[11px] font-bold text-[var(--muted)] min-w-[60px] text-center">
                      بفريقك
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onAddToTeam(player.id)}
                      className="btn-ghost min-h-[40px] min-w-[64px] px-2.5 text-[11.5px] font-bold text-[#10B981] border-[#10B981]/35 hover:bg-[#10B981]/10 inline-flex items-center justify-center gap-1"
                    >
                      <Plus size={13} />
                      <span>إضافة</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
