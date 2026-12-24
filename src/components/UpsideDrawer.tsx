import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, TrendingUp, X, History } from 'lucide-react';
import type {
  BootstrapPayload,
  ManagerBundle,
  OptimalSquadResult,
  Player,
  RankMode,
} from '../types/fpl';
import { calcFloorCeiling, calcPlayerXp, formatNumberCompact } from '../utils/fplEngine';

type ScenarioKey = 'floor' | 'expected' | 'upside';

export function UpsideDrawer({
  open,
  onClose,
  bootstrap,
  manager,
  squadPlayers,
  optimalXi,
  rankMode,
  syncingSources,
  onSync,
  onOpenHistory,
  onSelectPlayer,
}: {
  open: boolean;
  onClose: () => void;
  bootstrap: BootstrapPayload;
  manager: ManagerBundle | null;
  squadPlayers: Player[];
  optimalXi: OptimalSquadResult | null;
  rankMode: RankMode;
  syncingSources: boolean;
  onSync: () => void;
  onOpenHistory: () => void;
  onSelectPlayer: (p: Player) => void;
}) {
  const [scenario, setScenario] = useState<ScenarioKey>('expected');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const simulation = useMemo(() => {
    const starters = optimalXi?.starters || squadPlayers.slice(0, 11);
    const captainId = optimalXi?.captain?.id || starters[0]?.id || 0;

    let floorTotal = 0;
    let expectedTotal = 0;
    let upsideTotal = 0;
    let varianceSum = 0;

    for (const p of starters) {
      const mult = p.id === captainId ? 2 : 1;
      const xp = calcPlayerXp(p, rankMode);
      const rng = calcFloorCeiling(p, rankMode);
      const std = p.prediction?.monteCarlo?.stdDev ?? Math.max(1.5, (rng.ceiling - rng.floor) / 2.6);
      floorTotal += rng.floor * mult;
      expectedTotal += xp * mult;
      upsideTotal += rng.ceilingPts * mult;
      varianceSum += Math.pow(std * mult, 2);
    }

    const sd = Math.max(4, Math.sqrt(varianceSum));
    const mean = Math.max(10, expectedTotal);
    const floor = Math.max(8, Math.min(mean - 4, floorTotal));
    const upside = Math.max(mean + 6, upsideTotal);

    const activeVal =
      scenario === 'floor' ? floor : scenario === 'upside' ? upside : mean;

    const minX = Math.max(0, Math.floor(mean - sd * 2.4));
    const maxX = Math.ceil(mean + sd * 2.6);
    const steps = 40;
    const pts: Array<{ x: number; y: number; score: number }> = [];
    let maxY = 0;

    for (let i = 0; i <= steps; i++) {
      const score = minX + ((maxX - minX) * i) / steps;
      const z = (score - mean) / sd;
      // Right-skewed lognormal-like density shape matching FPL haul tails
      const skew = z > 0 ? 0.85 : 1.15;
      const density = Math.exp(-0.5 * Math.pow(z * skew, 2));
      if (density > maxY) maxY = density;
      pts.push({ x: i / steps, y: density, score });
    }

    const normalized = pts.map((pt) => ({
      ...pt,
      y: maxY > 0 ? pt.y / maxY : 0,
    }));

    const markerRatio =
      maxX > minX ? Math.max(0.05, Math.min(0.95, (activeVal - minX) / (maxX - minX))) : 0.5;
    const expectedRatio =
      maxX > minX ? Math.max(0.05, Math.min(0.95, (mean - minX) / (maxX - minX))) : 0.5;

    const captainPlayer = starters.find((p) => p.id === captainId) || starters[0] || null;
    const p5Plus = captainPlayer?.prediction?.monteCarlo?.p5Plus ?? null;

    return {
      floor: Number(floor.toFixed(1)),
      expected: Number(mean.toFixed(1)),
      upside: Number(upside.toFixed(1)),
      activeVal: Number(activeVal.toFixed(1)),
      curve: normalized,
      markerRatio,
      expectedRatio,
      captainName: captainPlayer?.webName || '—',
      captainP5Plus: p5Plus !== null ? Math.round(p5Plus * 100) : null,
    };
  }, [optimalXi, squadPlayers, rankMode, scenario]);

  const riskRows = useMemo(() => {
    const pool = (optimalXi?.starters || squadPlayers).slice().sort((a, b) => {
      return calcPlayerXp(b, rankMode) - calcPlayerXp(a, rankMode);
    });
    return pool.slice(0, 4).map((p) => {
      const ownership = p.selectedByPercent;
      const xp = calcPlayerXp(p, rankMode);
      const isSafe = ownership >= 35;
      const isMid = ownership >= 15 && ownership < 35;
      return {
        player: p,
        ownership,
        xp,
        riskLabel: isSafe
          ? 'مخاطرة منخفضة'
          : isMid
          ? 'فارق متوسط'
          : 'فارق هجومي',
        barColor: isSafe ? '#10B981' : isMid ? '#34D399' : '#F59E0B',
        fillPct: Math.min(100, Math.max(12, Math.round(ownership))),
      };
    });
  }, [optimalXi, squadPlayers, rankMode]);

  const completedEvents = useMemo(
    () =>
      bootstrap.events
        .filter((e) => e.finished && e.averageEntryScore > 0)
        .slice(-5)
        .reverse(),
    [bootstrap.events]
  );

  const avgOwnershipRisk = useMemo(() => {
    if (riskRows.length === 0) return 0;
    const diffCount = riskRows.filter((r) => r.ownership < 20).length;
    return Math.round((diffCount / riskRows.length) * 100);
  }, [riskRows]);

  if (!open) return null;

  // Build SVG path for distribution curve
  const W = 520;
  const H = 165;
  const padX = 24;
  const padTop = 26;
  const padBot = 24;
  const innerW = W - padX * 2;
  const innerH = H - padTop - padBot;

  const linePath = simulation.curve
    .map((pt, i) => {
      const px = padX + pt.x * innerW;
      const py = padTop + (1 - pt.y) * innerH;
      return `${i === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`;
    })
    .join(' ');
  const areaPath = `${linePath} L ${(padX + innerW).toFixed(1)} ${(padTop + innerH).toFixed(1)} L ${padX.toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`;

  const activeX = padX + simulation.markerRatio * innerW;
  const activeIdx = Math.min(
    simulation.curve.length - 1,
    Math.max(0, Math.round(simulation.markerRatio * (simulation.curve.length - 1)))
  );
  const activeY = padTop + (1 - (simulation.curve[activeIdx]?.y ?? 0.5)) * innerH;

  const meanX = padX + simulation.expectedRatio * innerW;
  const meanIdx = Math.min(
    simulation.curve.length - 1,
    Math.max(0, Math.round(simulation.expectedRatio * (simulation.curve.length - 1)))
  );
  const meanY = padTop + (1 - (simulation.curve[meanIdx]?.y ?? 0.6)) * innerH;

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upside-drawer-title"
    >
      {/* Solid dark scrim */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/75 z-[70]"
      />

      {/* Drawer / Bottom Sheet Container */}
      <div className="relative z-[75] w-full sm:max-w-2xl max-h-[90vh] bg-[#111827] border-t sm:border border-white/[0.1] rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden">
        {/* Mobile drag handle indicator */}
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden" aria-hidden="true">
          <div className="w-10 h-1 rounded-full bg-white/20" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="upside-drawer-title" className="text-base sm:text-lg font-black text-white leading-snug">
              محاكاة سقف النقاط والتحليلات العميقة
            </h2>
            <p className="text-xs text-[var(--muted)] mt-0.5">
              تحليل المخاطر، التوزيع الاحتمالي، والسجل التاريخي للجولات
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق لوحة المحاكاة"
            className="btn-ghost min-w-[44px] min-h-[44px] grid place-items-center shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-5 flex-1">
          {/* 1. Upside Simulation */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp size={16} className="text-[#10B981] shrink-0" />
                <h3 className="text-sm font-bold text-white">محاكاة النقاط المتوقعة</h3>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0B0F14] border border-white/[0.08]">
                {(
                  [
                    { key: 'floor', label: 'الحد الأدنى' },
                    { key: 'expected', label: 'المتوقع' },
                    { key: 'upside', label: 'السقف الأقصى' },
                  ] as const
                ).map((tab) => {
                  const active = scenario === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setScenario(tab.key)}
                      className={`px-3 min-h-[36px] sm:min-h-[34px] rounded-lg text-[11.5px] font-bold whitespace-nowrap transition cursor-pointer ${
                        active
                          ? 'bg-[#10B981] text-[#05140E]'
                          : 'text-[var(--muted)] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-[#131A22] border border-white/[0.08] rounded-xl p-3.5 space-y-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="py-1.5 border-e border-white/[0.08]">
                  <div className="text-[11px] text-[var(--muted)]">الحد الأدنى</div>
                  <div dir="ltr" className="num font-bold text-base sm:text-lg text-slate-200 mt-0.5 tabular-nums">
                    {simulation.floor}
                  </div>
                </div>
                <div className="py-1.5 border-e border-white/[0.08]">
                  <div className="text-[11px] text-[var(--muted)]">المتوقع (xPts)</div>
                  <div dir="ltr" className="num font-black text-base sm:text-lg text-[#10B981] mt-0.5 tabular-nums">
                    {simulation.expected}
                  </div>
                </div>
                <div className="py-1.5">
                  <div className="text-[11px] text-[var(--muted)]">السقف الأقصى</div>
                  <div dir="ltr" className="num font-bold text-base sm:text-lg text-[#F59E0B] mt-0.5 tabular-nums">
                    {simulation.upside}
                  </div>
                </div>
              </div>

              {/* Distribution Curve SVG */}
              <div dir="ltr" className="w-full">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto overflow-visible">
                  <defs>
                    <linearGradient id="upsideAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
                      <stop offset="100%" stopColor="#10B981" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                  <line
                    x1={padX}
                    y1={padTop + innerH}
                    x2={padX + innerW}
                    y2={padTop + innerH}
                    stroke="rgba(255,255,255,0.1)"
                  />
                  <path d={areaPath} fill="url(#upsideAreaGrad)" />
                  <path d={linePath} fill="none" stroke="#10B981" strokeWidth="2.5" strokeLinecap="round" />

                  {/* Expected marker reference */}
                  {scenario !== 'expected' && (
                    <g>
                      <line
                        x1={meanX}
                        y1={meanY}
                        x2={meanX}
                        y2={padTop + innerH}
                        stroke="rgba(255,255,255,0.28)"
                        strokeDasharray="3 3"
                      />
                      <circle cx={meanX} cy={meanY} r="4" fill="#9BA6B8" stroke="#111827" strokeWidth="1.5" />
                    </g>
                  )}

                  {/* Active scenario marker */}
                  <line
                    x1={activeX}
                    y1={activeY}
                    x2={activeX}
                    y2={padTop + innerH}
                    stroke={scenario === 'upside' ? '#F59E0B' : '#10B981'}
                    strokeDasharray="4 3"
                  />
                  <circle
                    cx={activeX}
                    cy={activeY}
                    r="5.5"
                    fill={scenario === 'upside' ? '#F59E0B' : '#10B981'}
                    stroke="#111827"
                    strokeWidth="2"
                  />
                  <text
                    x={Math.min(W - 60, Math.max(60, activeX))}
                    y={Math.max(14, activeY - 12)}
                    textAnchor="middle"
                    fill={scenario === 'upside' ? '#FCD34D' : '#34D399'}
                    fontSize="12"
                    fontWeight="700"
                    className="num"
                  >
                    {simulation.activeVal} pts
                  </text>
                  <text x={padX} y={H - 5} textAnchor="start" fill="#9BA6B8" fontSize="10" className="num">
                    {simulation.floor}
                  </text>
                  <text x={padX + innerW / 2} y={H - 5} textAnchor="middle" fill="#9BA6B8" fontSize="10" className="num">
                    xPts {simulation.expected}
                  </text>
                  <text x={padX + innerW} y={H - 5} textAnchor="end" fill="#9BA6B8" fontSize="10" className="num">
                    {simulation.upside}
                  </text>
                </svg>
              </div>

              {simulation.captainP5Plus !== null && (
                <div className="text-xs text-[var(--muted)] pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    احتمال تسجيل{' '}
                    <span dir="ltr" className="num bidi-isolate text-white font-bold">
                      5+
                    </span>{' '}
                    نقاط للقائد{' '}
                    <span dir="ltr" className="latin bidi-isolate text-white font-bold">
                      {simulation.captainName}
                    </span>
                  </span>
                  <span dir="ltr" className="num bidi-isolate font-bold text-[#10B981]">
                    {simulation.captainP5Plus}%
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* 2. Season History & Rank Log */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History size={16} className="text-[var(--muted)] shrink-0" />
                <h3 className="text-sm font-bold text-white">
                  {manager && manager.history.length > 0
                    ? 'سجل الجولات والترتيب العام'
                    : 'السجل المرجعي لآخر الجولات'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenHistory();
                }}
                className="text-xs font-bold text-[#10B981] hover:underline whitespace-nowrap min-h-[36px] px-1 cursor-pointer"
              >
                عرض السجل الكامل
              </button>
            </div>

            <div className="bg-[#131A22] border border-white/[0.08] rounded-xl overflow-hidden">
              <div className="table-wrap">
                {manager && manager.history.length > 0 ? (
                  <table>
                    <thead>
                      <tr>
                        <th>الجولة</th>
                        <th>نقاط الجولة</th>
                        <th>الإجمالي</th>
                        <th>الترتيب العام</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...manager.history]
                        .slice(-5)
                        .reverse()
                        .map((h) => (
                          <tr key={h.event}>
                            <td className="font-bold text-white whitespace-nowrap">
                              <span dir="ltr" className="num bidi-isolate">
                                GW{h.event}
                              </span>
                            </td>
                            <td className="num font-bold text-[#10B981]">{h.points}</td>
                            <td className="num text-slate-200">{h.totalPoints.toLocaleString()}</td>
                            <td className="num text-[var(--muted)]">
                              {h.overallRank ? `#${formatNumberCompact(h.overallRank)}` : '—'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                ) : (
                  <table>
                    <thead>
                      <tr>
                        <th>الجولة</th>
                        <th>متوسط الدوري</th>
                        <th>أعلى نقاط</th>
                        <th>الفارق</th>
                      </tr>
                    </thead>
                    <tbody>
                      {completedEvents.map((ev) => (
                        <tr key={ev.id}>
                          <td className="font-bold text-white whitespace-nowrap">
                            <span dir="ltr" className="num bidi-isolate">
                              GW{ev.id}
                            </span>
                          </td>
                          <td className="num text-slate-200">{ev.averageEntryScore}</td>
                          <td className="num text-[#10B981] font-bold">{ev.highestScore}</td>
                          <td className="num text-[var(--muted)]">
                            +{Math.max(0, ev.highestScore - ev.averageEntryScore)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </section>

          {/* 3. Risk & Differential Breakdown */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">توزيع المخاطر وفرص التفوق</h3>
              <span className="text-xs text-[var(--muted)]">
                نسبة الفوارق الهجومية:{' '}
                <span dir="ltr" className="num bidi-isolate font-bold text-[#F59E0B]">
                  {avgOwnershipRisk}%
                </span>
              </span>
            </div>

            <div className="bg-[#131A22] border border-white/[0.08] rounded-xl p-3.5 space-y-3">
              {riskRows.map((row) => (
                <button
                  key={row.player.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectPlayer(row.player);
                  }}
                  className="w-full text-start space-y-1.5 group cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-white group-hover:text-[#10B981] transition truncate">
                      <span dir="ltr" className="latin bidi-isolate">
                        {row.player.webName}
                      </span>{' '}
                      <span className="text-[var(--muted)] font-normal">
                        ({row.riskLabel})
                      </span>
                    </span>
                    <span className="text-[11px] text-[var(--muted)] whitespace-nowrap shrink-0">
                      <span dir="ltr" className="num bidi-isolate text-slate-200 font-bold">
                        {row.ownership.toFixed(1)}%
                      </span>{' '}
                      ملكية ·{' '}
                      <span dir="ltr" className="num bidi-isolate text-[#10B981] font-bold">
                        {row.xp} xPts
                      </span>
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{
                        width: `${row.fillPct}%`,
                        backgroundColor: row.barColor,
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3 border-t border-white/[0.08] bg-[#0B0F14] flex items-center gap-2.5">
          <button
            type="button"
            onClick={onSync}
            disabled={syncingSources}
            className="btn-accent flex-1 px-4 text-xs sm:text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <RefreshCw size={15} className={syncingSources ? 'animate-spin' : ''} />
            <span>{syncingSources ? 'جارٍ التحديث...' : 'تحديث المحاكاة'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost px-5 text-xs sm:text-sm font-bold whitespace-nowrap"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
}
