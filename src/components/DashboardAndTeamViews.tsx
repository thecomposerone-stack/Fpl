// FPL EDGE — Dashboard, My Team, Explorer & Transfers Views
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  Check,
  ChevronLeft,
  Crown,
  Download,
  Filter,
  GitCompare,
  History,
  LayoutDashboard,
  Link2,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import type {
  BootstrapPayload,
  FormationString,
  ManagerBundle,
  OptimalSquadResult,
  Player,
  PositionCode,
  RankMode,
  RankThreatPlayer,
  TabId,
  TransferRecommendation,
} from '../types/fpl';
import {
  FORMATIONS,
  RANK_MODE_LABELS,
  calcFloorCeiling,
  calcHorizonXp,
  calcPlayerXp,
  calcPriceSignal,
  calcValueMetric,
  formatNumberCompact,
  getModeRankScore,
} from '../utils/fplEngine';
import { DualBarChart, LineTrendChart } from './Charts';
import { ClubKit } from './ClubKit';
import { DeadlineCountdown } from './DeadlineCountdown';
import { FormDots, InfoHint, posLabelAr } from './UxHelpers';

export function FdrBadge({ value }: { value: number }) {
  const f = Math.max(1, Math.min(5, Math.round(value)));
  return (
    <span
      title={`درجة صعوبة المباراة: ${f} من 5 (الأخضر أسهل والأحمر أصعب)`}
      className={`fdr-${f} inline-block px-1.5 py-0.5 rounded text-[10px] font-bold num leading-none whitespace-nowrap shrink-0`}
    >
      صعوبة {f}
    </span>
  );
}

export function RankThreatBanner({
  threats,
  onSelectPlayer,
  onSimulateThreatSwap,
}: {
  threats: RankThreatPlayer[];
  onSelectPlayer: (p: Player) => void;
  onSimulateThreatSwap: (outId: number, inId: number) => void;
}) {
  if (threats.length === 0) return null;

  return (
    <div className="surface-card p-3.5 sm:p-4 space-y-3 border-[var(--red)]/30 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert size={17} className="text-[var(--red)] shrink-0" />
          <div>
            <h3 className="font-bold text-sm text-white">
              رادار الخطر على ترتيبي · Rank Threat Radar (خارج فريقك)
            </h3>
            <p className="text-[11px] text-[var(--muted)]">
              أخطر اللاعبين غير الموجودين في تشكيلتك بناءً على الملكية الفعالة المقدرة (EO%) و xP المتوقع للجولة.
            </p>
          </div>
        </div>
        <span className="text-[11px] text-[var(--muted)] num">
          أعلى {threats.length} تهديدات
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {threats.map((t) => {
          const badgeCls =
            t.threatLevel === 'extreme'
              ? 'bg-[var(--red)]/15 text-[var(--red)] border-[var(--red)]/40'
              : t.threatLevel === 'high'
              ? 'bg-[var(--amber)]/15 text-[var(--amber)] border-[var(--amber)]/40'
              : 'bg-[var(--blue)]/15 text-[var(--blue)] border-[var(--blue)]/40';
          const badgeLbl =
            t.threatLevel === 'extreme'
              ? 'خطر شديد'
              : t.threatLevel === 'high'
              ? 'خطر مرتفع'
              : 'مراقبة';

          return (
            <div
              key={t.player.id}
              className="surface-sub p-3 flex flex-col justify-between gap-2 min-w-0 hover:border-[var(--accent)]/40 transition"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  onClick={() => onSelectPlayer(t.player)}
                  className="min-w-0 text-start group"
                >
                  <div className="flex items-center gap-1.5">
                    <ClubKit
                      club={t.player.club}
                      isGoalkeeper={t.player.pos === 'GKP'}
                      className="w-7 h-7 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-xs sm:text-sm text-white group-hover:text-[var(--accent)] truncate">
                        {t.player.webName}
                      </div>
                      <div className="text-[10.5px] text-[var(--muted)] truncate">
                        <span className="latin">{t.player.club}</span> · {posLabelAr(t.player.pos)} ·{' '}
                        <span dir="ltr" className="num bidi-isolate">
                          £{t.player.price.toFixed(1)}m
                        </span>
                      </div>
                    </div>
                  </div>
                </button>
                <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold shrink-0 ${badgeCls}`}>
                  {badgeLbl}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-[var(--muted)] inline-flex items-center justify-center">
                    الملكية الفعالة
                    <InfoHint
                      title="الملكية الفعالة (EO%)"
                      text="نسبة المدربين الذين يمتلكون اللاعب أو وضعوه قائداً، وهي تحدد مدى خطورته على ترتيبك."
                    />
                  </div>
                  <div className="num font-bold text-white">{t.effectiveOwnershipEst}%</div>
                </div>
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-[var(--muted)]">خسارة متوقعة</div>
                  <div className="num font-black text-[var(--red)]">-{t.rankRiskPts}</div>
                </div>
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-[var(--muted)]">المتوقع (1 / 3ج)</div>
                  <div dir="ltr" className="num font-bold text-[var(--accent)]">
                    {t.xpNext} / {t.xp3}
                  </div>
                </div>
              </div>

              {t.suggestedOut && (
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--line)] text-[11px]">
                  <span className="text-[var(--muted)] truncate">
                    بديل مقترح:{' '}
                    <b className="text-white">{t.suggestedOut.webName}</b>
                    {t.budgetGap > 0 ? (
                      <span className="text-[var(--amber)] num">
                        {' '}(نقص <span dir="ltr" className="bidi-isolate">£{t.budgetGap}m</span>)
                      </span>
                    ) : (
                      <span className="text-[var(--accent)]"> (ضمن الميزانية)</span>
                    )}
                  </span>
                  <button
                    onClick={() => onSimulateThreatSwap(t.suggestedOut!.id, t.player.id)}
                    className="btn-ghost px-2 py-1 text-[10.5px] text-[var(--accent)] font-bold shrink-0 whitespace-nowrap"
                  >
                    محاكاة
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function XpSparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const W = 96;
  const H = 30;
  const pad = 3;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);

  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (W - pad * 2);
    const y = pad + (1 - (v - min) / span) * (H - pad * 2);
    return { x, y };
  });
  const lineD = pts
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${H} L ${pts[0].x.toFixed(1)} ${H} Z`;
  const last = pts[pts.length - 1];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-20 h-7 sm:w-24 sm:h-8 shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="kpiSparkFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaD} fill="url(#kpiSparkFill)" />
      <path d={lineD} fill="none" stroke="#10B981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last.x} cy={last.y} r="2.7" fill="#10B981" stroke="#111827" strokeWidth="1.2" />
    </svg>
  );
}

export function DashboardView({
  bootstrap,
  manager,
  squadPlayers,
  optimalXi,
  topTransfers,
  rankThreats,
  rankMode,
  bank,
  freeTransfers,
  subTab,
  onSetSubTab,
  historySlot,
  onNavigate,
  onOpenTransferSim,
  onInspectEspnMatch,
  onOpenDataHealth,
  onSelectPlayer,
  onOpenConnectModal,
  onApplyOptimalPlan,
  onOpenUpsideDrawer,
}: {
  bootstrap: BootstrapPayload;
  manager: ManagerBundle | null;
  squadPlayers: Player[];
  optimalXi: OptimalSquadResult | null;
  topTransfers: TransferRecommendation[];
  rankThreats: RankThreatPlayer[];
  rankMode: RankMode;
  bank: number;
  freeTransfers: number;
  subTab: 'overview' | 'history';
  onSetSubTab: (t: 'overview' | 'history') => void;
  historySlot: React.ReactNode;
  onNavigate: (tab: TabId) => void;
  onOpenTransferSim: (outId: number, inId: number) => void;
  onInspectEspnMatch?: (espnEventId: string) => void;
  onOpenDataHealth: () => void;
  onSelectPlayer: (p: Player) => void;
  onOpenConnectModal: () => void;
  onApplyOptimalPlan?: () => void;
  onOpenUpsideDrawer?: () => void;
}) {
  const [level2Tab, setLevel2Tab] = useState<'captain' | 'fdr'>('captain');

  const bestTransfer = topTransfers[0] || null;
  const captain = optimalXi?.captain || bootstrap.players[0];

  const squadCost = squadPlayers.reduce((s, p) => s + p.price, 0);
  const completedEvents = bootstrap.events.filter((e) => e.finished && e.averageEntryScore > 0);
  const lastEv = completedEvents[completedEvents.length - 1];

  const injuredInSquad = squadPlayers.filter(
    (p) => p.chanceOfPlaying !== null && p.chanceOfPlaying < 100
  );
  const topRisers = useMemo(
    () =>
      [...bootstrap.players]
        .sort(
          (a, b) =>
            b.transfersInEvent - b.transfersOutEvent - (a.transfersInEvent - a.transfersOutEvent)
        )
        .slice(0, 3),
    [bootstrap.players]
  );

  // Top 2 captain candidates from real live data for Level 2 comparison
  const captainPair = useMemo(() => {
    const sorted = [...bootstrap.players]
      .filter((p) => p.minutes >= 90 && (p.chanceOfPlaying === null || p.chanceOfPlaying >= 50))
      .sort((a, b) => {
        const scoreA = a.prediction?.captainScore ?? calcPlayerXp(a, rankMode);
        const scoreB = b.prediction?.captainScore ?? calcPlayerXp(b, rankMode);
        return scoreB - scoreA;
      });
    return sorted.slice(0, 2);
  }, [bootstrap.players, rankMode]);

  // Real FDR Matrix for top 5 teams (by team strength + captain representation)
  const fdrMatrix = useMemo(() => {
    const capTeamIds = captainPair.map((p) => p.teamId);
    const rankedTeams = [...bootstrap.teams].sort((a, b) => {
      const aCap = capTeamIds.includes(a.id) ? 1 : 0;
      const bCap = capTeamIds.includes(b.id) ? 1 : 0;
      if (aCap !== bCap) return bCap - aCap;
      return b.strength - a.strength;
    });
    const selectedTeams = rankedTeams.slice(0, 5);
    const gws = Array.from({ length: 5 }, (_, i) => bootstrap.nextGw + i);

    const rows = selectedTeams.map((team) => {
      const teamFixtures = bootstrap.fixtures.filter(
        (f) => f.event !== null && gws.includes(f.event) && (f.teamH === team.id || f.teamA === team.id)
      );
      const cells = gws.map((gw) => {
        const fx = teamFixtures.find((f) => f.event === gw);
        if (!fx) return { gw, label: '—', fdr: 0, isHome: true };
        const isHome = fx.teamH === team.id;
        const opp = isHome ? fx.teamAShort : fx.teamHShort;
        const fdr = Math.max(1, Math.min(5, Math.round(isHome ? fx.difficultyH : fx.difficultyA)));
        return {
          gw,
          label: `${opp} (${isHome ? 'H' : 'A'})`,
          fdr,
          isHome,
        };
      });
      return { team, cells };
    });

    return { gws, rows };
  }, [bootstrap.teams, bootstrap.fixtures, bootstrap.nextGw, captainPair]);

  // Position expected points breakdown for desktop side rail
  const posBreakdown = useMemo(() => {
    const starters = optimalXi?.starters || squadPlayers.slice(0, 11);
    const groups: Array<{ key: PositionCode; label: string; xp: number }> = [
      { key: 'FWD', label: 'الهجوم', xp: 0 },
      { key: 'MID', label: 'الوسط', xp: 0 },
      { key: 'DEF', label: 'الدفاع', xp: 0 },
      { key: 'GKP', label: 'الحراسة', xp: 0 },
    ];
    for (const p of starters) {
      const g = groups.find((x) => x.key === p.pos);
      if (g) g.xp += calcPlayerXp(p, rankMode);
    }
    const maxXp = Math.max(1, ...groups.map((g) => g.xp));
    return groups.map((g) => ({ ...g, xp: Number(g.xp.toFixed(1)), pct: Math.round((g.xp / maxXp) * 100) }));
  }, [optimalXi, squadPlayers, rankMode]);

  // Sparkline points derived from real completed GW averages or manager history
  const sparkValues = useMemo(() => {
    if (manager && manager.history.length >= 2) {
      return manager.history.slice(-8).map((h) => h.points);
    }
    if (completedEvents.length >= 2) {
      return completedEvents.slice(-8).map((e) => e.averageEntryScore);
    }
    return [48, 52, 50, 56, 54, 61];
  }, [manager, completedEvents]);

  const xpDelta = useMemo(() => {
    if (!optimalXi) return 0;
    if (lastEv && lastEv.averageEntryScore > 0) {
      return Number((optimalXi.totalXp - lastEv.averageEntryScore).toFixed(1));
    }
    return 0;
  }, [optimalXi, lastEv]);

  const formattedDeadlineDate = bootstrap.nextDeadline
    ? new Date(bootstrap.nextDeadline).toLocaleDateString('ar-EG', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      })
    : 'قريباً';
  const formattedDeadlineTime = bootstrap.nextDeadline
    ? new Date(bootstrap.nextDeadline).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  if (subTab === 'history') {
    return (
      <div className="space-y-4">
        {historySlot}
      </div>
    );
  }

  const renderCaptainMetricRow = (
    label: string,
    valA: number,
    valB: number,
    format: (v: number) => string,
    maxRef: number,
    lowerIsBetter = false
  ) => {
    const aWins = lowerIsBetter ? valA < valB : valA > valB;
    const bWins = lowerIsBetter ? valB < valA : valB > valA;
    const pctA = Math.min(100, Math.max(8, Math.round((valA / Math.max(0.01, maxRef)) * 100)));
    const pctB = Math.min(100, Math.max(8, Math.round((valB / Math.max(0.01, maxRef)) * 100)));

    const colorA = lowerIsBetter
      ? valA >= 4
        ? '#F59E0B'
        : '#10B981'
      : aWins
      ? '#10B981'
      : '#64748B';
    const colorB = lowerIsBetter
      ? valB >= 4
        ? '#F59E0B'
        : '#10B981'
      : bWins
      ? '#10B981'
      : '#64748B';

    return (
      <div key={label} className="space-y-1.5 py-2 border-b border-white/[0.06] last:border-b-0">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-xs">
          <div className="flex items-center justify-end gap-2">
            <span
              dir="ltr"
              className={`num bidi-isolate font-bold tabular-nums ${
                aWins ? 'text-[#10B981]' : lowerIsBetter && valA >= 4 ? 'text-[#F59E0B]' : 'text-slate-200'
              }`}
            >
              {format(valA)}
            </span>
          </div>
          <span className="text-[11px] text-[var(--muted)] font-medium text-center whitespace-nowrap">
            {label}
          </span>
          <div className="flex items-center justify-start gap-2">
            <span
              dir="ltr"
              className={`num bidi-isolate font-bold tabular-nums ${
                bWins ? 'text-[#10B981]' : lowerIsBetter && valB >= 4 ? 'text-[#F59E0B]' : 'text-slate-200'
              }`}
            >
              {format(valB)}
            </span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2" dir="ltr">
          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden flex justify-end">
            <div
              className="h-full rounded-full"
              style={{ width: `${pctA}%`, backgroundColor: colorA }}
            />
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden flex justify-start">
            <div
              className="h-full rounded-full"
              style={{ width: `${pctB}%`, backgroundColor: colorB }}
            />
          </div>
        </div>
      </div>
    );
  };

  const capA = captainPair[0];
  const capB = captainPair[1];
  const previewStarters = optimalXi?.starters || squadPlayers.slice(0, 11);
  const previewRows = [
    previewStarters.filter((p) => p.pos === 'FWD'),
    previewStarters.filter((p) => p.pos === 'MID'),
    previewStarters.filter((p) => p.pos === 'DEF'),
    previewStarters.filter((p) => p.pos === 'GKP'),
  ].filter((r) => r.length > 0);

  return (
    <div className="space-y-3 text-start">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* Main Column (8 cols on desktop, full width on mobile) */}
        <div className="lg:col-span-8 space-y-3 min-w-0">
          {/* Hero Decision Card — Compact Single Focal Anchor, Single Primary CTA */}
          <section className="surface-card p-3.5 sm:p-4">
            <div className="flex flex-col gap-3">
              <div className="space-y-1 text-start">
                <h1 className="text-lg sm:text-2xl font-black text-white tracking-tight leading-snug">
                  قرار الجولة {bootstrap.nextGw}
                </h1>
                <p className="text-xs text-[var(--muted)] leading-relaxed max-w-2xl">
                  توصية المحرك:{' '}
                  <span className="text-slate-100 font-semibold">
                    خطة{' '}
                    <span dir="ltr" className="ltr-inline num">
                      {optimalXi?.formation ?? '3-4-3'}
                    </span>
                    {captain ? (
                      <>
                        {' '}· القائد{' '}
                        <span dir="ltr" className="ltr-inline latin text-white font-bold">
                          {captain.webName}
                        </span>
                      </>
                    ) : null}{' '}
                    · أسلوب {RANK_MODE_LABELS[rankMode].label}
                  </span>
                </p>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                {manager ? (
                  <button
                    type="button"
                    onClick={() => (onApplyOptimalPlan ? onApplyOptimalPlan() : onNavigate('team'))}
                    className="btn-accent px-5 text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <Check size={16} />
                    <span>تطبيق الخطة</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenConnectModal}
                    className="btn-accent px-5 text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <Link2 size={16} />
                    <span>ربط فريقي</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onNavigate('optimizer')}
                  className="btn-ghost px-4 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Sparkles size={15} />
                  <span>بناء التشكيلة المثالية</span>
                </button>

                {onOpenUpsideDrawer && (
                  <button
                    type="button"
                    onClick={onOpenUpsideDrawer}
                    className="min-h-[44px] px-3 text-xs font-semibold text-[var(--muted)] hover:text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap sm:ms-auto transition cursor-pointer"
                  >
                    <SlidersHorizontal size={14} className="text-[#10B981]" />
                    <span>محاكاة سقف النقاط</span>
                    <ChevronLeft size={14} />
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Level 1 Data Density — Compact 4-Card Swiss Grid */}
          <section aria-label="المؤشرات الأساسية" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {/* 1. Expected Points (xPts) + Sparkline */}
            <div className="surface-card p-3 min-w-0 flex flex-col justify-between gap-1.5 text-start">
              <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--muted)] font-medium">
                <span className="inline-flex items-center">
                  النقاط المتوقعة
                  <InfoHint
                    title="النقاط المتوقعة (xPts)"
                    text="مجموع النقاط المتوقع للتشكيلة الأساسية مع مضاعفة نقاط القائد."
                  />
                </span>
              </div>
              <div className="flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <div className="num font-black text-xl sm:text-2xl text-white tabular-nums leading-none text-start">
                    <span dir="ltr" className="ltr-inline">
                      {optimalXi ? optimalXi.totalXp.toFixed(1) : '—'}
                    </span>
                  </div>
                  {xpDelta !== 0 && (
                    <div
                      className={`num text-[11px] font-bold mt-1 tabular-nums text-start ${
                        xpDelta > 0 ? 'text-[#10B981]' : 'text-[#F59E0B]'
                      }`}
                    >
                      <span dir="ltr" className="ltr-inline">
                        {xpDelta > 0 ? `+${xpDelta}` : xpDelta}
                      </span>{' '}
                      عن المتوسط
                    </div>
                  )}
                </div>
                <XpSparkline values={sparkValues} />
              </div>
            </div>

            {/* 2. Previous Round Average & Highest Score (Reference Context) */}
            <div className="surface-card p-3 min-w-0 flex flex-col justify-between gap-1.5 text-start">
              <div className="text-[11px] text-[var(--muted)] font-medium">
                {manager ? 'إجمالي نقاطك' : 'متوسط الجولة السابقة'}
              </div>
              <div>
                <div className="font-black text-2xl text-white leading-none">
                  {manager ? (
                    <span dir="ltr" className="num bidi-isolate tabular-nums">
                      {manager.profile.overallPoints.toLocaleString()}
                    </span>
                  ) : lastEv && lastEv.averageEntryScore > 0 ? (
                    <>
                      <span dir="ltr" className="num bidi-isolate tabular-nums">
                        {lastEv.averageEntryScore}
                      </span>{' '}
                      <span className="text-xs font-semibold text-[var(--muted)]">نقطة</span>
                    </>
                  ) : (
                    '—'
                  )}
                </div>
                <div className="text-[11px] text-[var(--muted)] mt-1.5">
                  {manager ? (
                    <>
                      الترتيب:{' '}
                      <span dir="ltr" className="num bidi-isolate text-slate-200 font-bold">
                        #{manager.profile.overallRank ? formatNumberCompact(manager.profile.overallRank) : '—'}
                      </span>
                    </>
                  ) : lastEv && lastEv.highestScore > 0 ? (
                    <>
                      الأعلى:{' '}
                      <span dir="ltr" className="num bidi-isolate text-slate-200 font-bold">
                        {lastEv.highestScore}
                      </span>{' '}
                      نقطة
                    </>
                  ) : (
                    'الأعلى: قيد الانتظار'
                  )}
                </div>
              </div>
            </div>

            {/* 3. Merged Budget + Free Transfers */}
            <div className="surface-card p-3 min-w-0 flex flex-col justify-between gap-1.5 text-start">
              <div className="text-[11px] text-[var(--muted)] font-medium">
                الميزانية والانتقالات
              </div>
              <div>
                <div className="num font-black text-xl sm:text-2xl text-white tabular-nums leading-none text-start">
                  <span dir="ltr" className="ltr-inline">
                    £{(squadCost + bank).toFixed(1)}m
                  </span>
                </div>
                <div className="text-[11px] text-[var(--muted)] mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>
                    <span dir="ltr" className="ltr-inline num text-white font-bold">
                      {freeTransfers}
                    </span>{' '}
                    مجاني
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    البنك{' '}
                    <span dir="ltr" className="ltr-inline num text-slate-200 font-bold">
                      £{bank.toFixed(1)}m
                    </span>
                  </span>
                </div>
              </div>
            </div>

            {/* 4. Deadline Countdown */}
            <div className="surface-card p-3 min-w-0 flex flex-col justify-between gap-1.5 text-start">
              <div className="text-[11px] text-[var(--muted)] font-medium">
                الموعد النهائي
              </div>
              <div>
                <div className="font-bold text-sm sm:text-base text-white leading-tight text-start">
                  {formattedDeadlineDate}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <DeadlineCountdown deadline={bootstrap.nextDeadline} compact />
                  {formattedDeadlineTime && (
                    <span dir="ltr" className="num bidi-isolate text-[10.5px] text-[var(--muted)]">
                      {formattedDeadlineTime}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Level 2 Data Density — Labeled Dropdown Card (Captain Compare | FDR Matrix) */}
          <section className="surface-card overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]">
                <span className="whitespace-nowrap">عرض المقارنة:</span>
                <select
                  aria-label="عرض مقارنة القائد أو مصفوفة الصعوبة"
                  value={level2Tab}
                  onChange={(e) => setLevel2Tab(e.target.value as 'captain' | 'fdr')}
                  className="input-dark px-2.5 text-xs font-bold text-white"
                >
                  <option value="captain">مقارنة القائد والبديل</option>
                  <option value="fdr">مصفوفة صعوبة المباريات</option>
                </select>
              </label>

              <button
                type="button"
                onClick={() => onNavigate('players')}
                className="text-xs font-bold text-[#10B981] hover:underline min-h-[36px] px-1 whitespace-nowrap cursor-pointer"
              >
                عرض كل اللاعبين
              </button>
            </div>

            {level2Tab === 'captain' && capA && capB ? (
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 gap-3 pb-3 border-b border-white/[0.08]">
                  {[capA, capB].map((p, idx) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onSelectPlayer(p)}
                      className="flex items-center gap-2.5 text-start group min-w-0 cursor-pointer"
                    >
                      <ClubKit
                        club={p.club}
                        isGoalkeeper={p.pos === 'GKP'}
                        className="w-9 h-9 sm:w-10 sm:h-10 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-white group-hover:text-[#10B981] transition truncate">
                          <span dir="ltr" className="latin bidi-isolate">
                            {p.webName}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--muted)] flex items-center gap-1.5 flex-wrap">
                          <span dir="ltr" className="latin bidi-isolate">{p.club}</span>
                          <span aria-hidden="true">·</span>
                          <span>{idx === 0 ? 'القائد الأول' : 'البديل'}</span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>

                <div>
                  {renderCaptainMetricRow(
                    'النقاط المتوقعة (xPts)',
                    calcPlayerXp(capA, rankMode),
                    calcPlayerXp(capB, rankMode),
                    (v) => v.toFixed(1),
                    Math.max(8, calcPlayerXp(capA, rankMode), calcPlayerXp(capB, rankMode)) * 1.15
                  )}
                  {renderCaptainMetricRow(
                    'سقف النقاط (Upside)',
                    calcFloorCeiling(capA, rankMode).ceilingPts,
                    calcFloorCeiling(capB, rankMode).ceilingPts,
                    (v) => v.toFixed(1),
                    Math.max(14, calcFloorCeiling(capA, rankMode).ceilingPts, calcFloorCeiling(capB, rankMode).ceilingPts) * 1.1
                  )}
                  {renderCaptainMetricRow(
                    'نسبة الملكية',
                    capA.selectedByPercent,
                    capB.selectedByPercent,
                    (v) => `${v.toFixed(1)}%`,
                    100
                  )}
                  {renderCaptainMetricRow(
                    'الأهداف المتوقعة (xG)',
                    capA.xgPer90,
                    capB.xgPer90,
                    (v) => v.toFixed(2),
                    Math.max(0.8, capA.xgPer90, capB.xgPer90) * 1.15
                  )}
                  {renderCaptainMetricRow(
                    'التمريرات الحاسمة (xA)',
                    capA.xaPer90,
                    capB.xaPer90,
                    (v) => v.toFixed(2),
                    Math.max(0.5, capA.xaPer90, capB.xaPer90) * 1.15
                  )}
                  {renderCaptainMetricRow(
                    'صعوبة المباراة (FDR)',
                    Math.max(1, Math.min(5, Math.round(capA.nextFdr || 3))),
                    Math.max(1, Math.min(5, Math.round(capB.nextFdr || 3))),
                    (v) => `${v} / 5`,
                    5,
                    true
                  )}
                </div>
              </div>
            ) : (
              <div className="p-3 sm:p-4">
                <div className="table-wrap" dir="ltr">
                  <table>
                    <thead>
                      <tr>
                        <th className="text-start">النادي</th>
                        {fdrMatrix.gws.map((gw) => (
                          <th key={gw} className="text-center num">
                            <span dir="ltr" className="ltr-inline">GW{gw}</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {fdrMatrix.rows.map(({ team, cells }) => (
                        <tr key={team.id}>
                          <td className="font-bold text-white whitespace-nowrap latin">
                            {team.shortName}
                          </td>
                          {cells.map((c) => (
                            <td key={c.gw} className="text-center whitespace-nowrap">
                              {c.fdr > 0 ? (
                                <span
                                  className={`fdr-${c.fdr} inline-block px-2 py-1 rounded text-[11px] font-bold num tabular-nums`}
                                >
                                  {c.label} [{c.fdr}]
                                </span>
                              ) : (
                                <span className="text-[var(--muted)] text-xs">—</span>
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] text-[var(--muted)] mt-2.5 px-1">
                  مقياس الصعوبة من 1 (أسهل) إلى 5 (الأصعب). <span dir="ltr" className="latin bidi-isolate">(H)</span> ملعب الفريق · <span dir="ltr" className="latin bidi-isolate">(A)</span> خارج الديار.
                </p>
              </div>
            )}
          </section>

          {/* Compact Live Matches Strip & Alerts */}
          {bootstrap.espnMatches.length > 0 && (
            <section className="surface-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white">مباريات الدوري المباشرة</h2>
                <button
                  type="button"
                  onClick={onOpenDataHealth}
                  className="text-xs font-bold text-[#10B981] hover:underline min-h-[36px] px-1 whitespace-nowrap cursor-pointer"
                >
                  صحة البيانات
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {bootstrap.espnMatches.slice(0, 6).map((m) => {
                  const isScheduled = m.normalizedStatus === 'scheduled';
                  const isLive = m.normalizedStatus === 'live';
                  const isFinished = m.normalizedStatus === 'finished';
                  return (
                    <button
                      key={m.id || `${m.home}-${m.away}`}
                      type="button"
                      onClick={() =>
                        onInspectEspnMatch ? onInspectEspnMatch(m.espnEventId) : onOpenDataHealth()
                      }
                      className="surface-sub px-3 py-2.5 text-start hover:border-[#10B981]/40 transition space-y-1.5 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`font-bold ${
                            isLive
                              ? 'text-[#10B981]'
                              : isFinished
                              ? 'text-slate-300'
                              : 'text-[var(--muted)]'
                          }`}
                        >
                          {isLive ? 'مباشر' : isFinished ? 'انتهت' : 'مجدولة'}
                        </span>
                        <FormDots form={m.homeForm} compact />
                      </div>
                      <div
                        className="flex items-center justify-between gap-1 text-xs font-bold tabular-nums"
                        dir="ltr"
                      >
                        <span className="text-white truncate">{m.home}</span>
                        {isScheduled || m.homeScoreNum === null || m.awayScoreNum === null ? (
                          <span className="text-[11px] text-[var(--muted)] shrink-0">vs</span>
                        ) : (
                          <span className="text-[#10B981] font-black shrink-0">
                            {m.homeScore} - {m.awayScore}
                          </span>
                        )}
                        <span className="text-white truncate">{m.away}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Compact Action Alerts Strip */}
          <section className="surface-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 text-[#F59E0B] font-bold text-sm">
                <AlertTriangle size={16} />
                <span>تنبيهات الجاهزية والسوق</span>
              </div>
              {onOpenUpsideDrawer && (
                <button
                  type="button"
                  onClick={onOpenUpsideDrawer}
                  className="text-xs font-bold text-[var(--muted)] hover:text-white min-h-[36px] px-1 cursor-pointer"
                >
                  تحليل المخاطر
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="flex items-start gap-2">
                <span
                  className={`font-bold shrink-0 ${
                    injuredInSquad.length > 0 ? 'text-[#F59E0B]' : 'text-[#10B981]'
                  }`}
                >
                  الجاهزية:
                </span>
                <span className="text-slate-200 leading-relaxed">
                  {injuredInSquad.length > 0 ? (
                    <>
                      <span dir="ltr" className="latin bidi-isolate font-bold text-white">
                        {injuredInSquad[0].webName}
                      </span>{' '}
                      (
                      <span dir="ltr" className="num bidi-isolate">
                        {injuredInSquad[0].chanceOfPlaying}%
                      </span>
                      ) — {injuredInSquad[0].news || 'يحتاج متابعة'}
                    </>
                  ) : (
                    'جميع لاعبي التشكيلة الأساسية جاهزون بنسبة 100%.'
                  )}
                </span>
              </div>
              {topRisers[0] && (
                <div className="flex items-start gap-2">
                  <span className="text-[#10B981] font-bold shrink-0">السوق:</span>
                  <span className="text-slate-200 leading-relaxed">
                    أعلى طلب على{' '}
                    <span dir="ltr" className="latin bidi-isolate font-bold text-white">
                      {topRisers[0].webName}
                    </span>{' '}
                    (
                    <span dir="ltr" className="num bidi-isolate text-[#10B981] font-bold">
                      +{formatNumberCompact(topRisers[0].transfersInEvent - topRisers[0].transfersOutEvent)}
                    </span>
                    )
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Top Rank Threats (compact single-row cards) */}
          {rankThreats.length > 0 && (
            <RankThreatBanner
              threats={rankThreats.slice(0, 3)}
              onSelectPlayer={onSelectPlayer}
              onSimulateThreatSwap={onOpenTransferSim}
            />
          )}
        </div>

        {/* Desktop Right/End Side Rail (4 cols on lg+) */}
        <aside className="lg:col-span-4 space-y-4 min-w-0">
          {/* Pitch Formation Preview */}
          <section className="surface-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white">
                معاينة التشكيلة{' '}
                <span dir="ltr" className="num bidi-isolate text-[var(--muted)] font-semibold">
                  {optimalXi?.formation ?? '3-4-3'}
                </span>
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('team')}
                className="text-xs font-bold text-[#10B981] hover:underline min-h-[36px] px-1 cursor-pointer"
              >
                تعديل
              </button>
            </div>

            <div
              className="rounded-xl border border-white/[0.08] px-2 py-3 space-y-2.5"
              style={{
                background:
                  'linear-gradient(180deg, rgba(16,185,129,0.12) 0%, rgba(11,15,20,0.92) 100%)',
              }}
            >
              {previewRows.map((row, rIdx) => (
                <div key={rIdx} className="flex items-center justify-center gap-1.5 sm:gap-2">
                  {row.map((p) => {
                    const isCap = p.id === optimalXi?.captain?.id;
                    const isVice = p.id === optimalXi?.viceCaptain?.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSelectPlayer(p)}
                        className="flex flex-col items-center min-w-0 max-w-[64px] flex-1 group cursor-pointer"
                      >
                        <div className="relative">
                          <ClubKit
                            club={p.club}
                            isGoalkeeper={p.pos === 'GKP'}
                            className="w-8 h-8 sm:w-9 sm:h-9"
                          />
                          {(isCap || isVice) && (
                            <span
                              className={`absolute -top-1 -end-1 w-4 h-4 rounded-full text-[9px] font-black grid place-items-center ${
                                isCap
                                  ? 'bg-[#10B981] text-[#05140E]'
                                  : 'bg-slate-200 text-[#0B0F14]'
                              }`}
                            >
                              {isCap ? 'C' : 'V'}
                            </span>
                          )}
                        </div>
                        <span className="mt-1 w-full bg-[#0B0F14]/90 text-white text-[9.5px] font-bold px-1 py-0.5 rounded-t text-center truncate border border-white/[0.08] border-b-0">
                          <span dir="ltr" className="latin bidi-isolate">
                            {p.webName}
                          </span>
                        </span>
                        <span
                          dir="ltr"
                          className="w-full bg-[#131A22] text-[#10B981] text-[9px] font-bold py-0.5 rounded-b text-center num tabular-nums border border-white/[0.08] border-t-0"
                        >
                          {calcPlayerXp(p, rankMode).toFixed(1)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>

            {/* Expected points by position bars */}
            <div className="pt-2 space-y-2">
              <div className="text-xs font-bold text-white">توزيع النقاط حسب الخط</div>
              {posBreakdown.map((g) => (
                <div key={g.key} className="space-y-1">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="text-[var(--muted)]">{g.label}</span>
                    <span dir="ltr" className="num bidi-isolate font-bold text-[#10B981] tabular-nums">
                      {g.xp} xPts
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#10B981]"
                      style={{ width: `${g.pct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Best Transfer Suggestion Card */}
          <section className="surface-card p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <ArrowLeftRight size={16} className="text-[#10B981]" />
              <span>أفضل انتقال مقترح</span>
            </div>
            {bestTransfer ? (
              <>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectPlayer(bestTransfer.outPlayer)}
                    className="flex items-center gap-1.5 text-start min-w-0 cursor-pointer"
                  >
                    <ClubKit
                      club={bestTransfer.outPlayer.club}
                      isGoalkeeper={bestTransfer.outPlayer.pos === 'GKP'}
                      className="w-7 h-7 shrink-0"
                    />
                    <span dir="ltr" className="latin bidi-isolate text-slate-300 font-semibold truncate">
                      {bestTransfer.outPlayer.webName}
                    </span>
                  </button>
                  <span className="text-[var(--muted)] shrink-0">←</span>
                  <button
                    type="button"
                    onClick={() => onSelectPlayer(bestTransfer.inPlayer)}
                    className="flex items-center gap-1.5 text-end min-w-0 cursor-pointer"
                  >
                    <span dir="ltr" className="latin bidi-isolate text-[#10B981] font-bold truncate">
                      {bestTransfer.inPlayer.webName}
                    </span>
                    <ClubKit
                      club={bestTransfer.inPlayer.club}
                      isGoalkeeper={bestTransfer.inPlayer.pos === 'GKP'}
                      className="w-7 h-7 shrink-0"
                    />
                  </button>
                </div>
                <div className="text-xs text-[var(--muted)] leading-relaxed">
                  صافي التحسن المتوقع:{' '}
                  <span dir="ltr" className="num bidi-isolate font-bold text-[#10B981]">
                    +{bestTransfer.netXpHorizon}
                  </span>{' '}
                  · {bestTransfer.reasons[0]}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenTransferSim(bestTransfer.outPlayer.id, bestTransfer.inPlayer.id)
                  }
                  className="btn-ghost w-full px-3 text-xs font-bold"
                >
                  محاكاة الانتقال
                </button>
              </>
            ) : (
              <p className="text-xs text-[var(--muted)]">
                تشكيلتك متوازنة حالياً ضمن الميزانية المتاحة.
              </p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

export function MyTeamView({
  bootstrap,
  squadPlayers,
  starterIds,
  benchIds,
  captainId,
  viceCaptainId,
  formation,
  bank,
  freeTransfers,
  rankMode,
  manager,
  rankThreats,
  onSetFormation,
  onSwapPlayers,
  onSetCaptain,
  onSetViceCaptain,
  onSelectPlayer,
  onAutoOptimizeTeam,
  onResetDefaultSquad,
  onOpenConnectModal,
  onReplaceSquadPlayer,
  onSimulateThreatSwap,
  aiRecommendedSquad,
  onApplyAiRecommended,
}: {
  bootstrap: BootstrapPayload;
  squadPlayers: Player[];
  starterIds: number[];
  benchIds: number[];
  captainId: number;
  viceCaptainId: number;
  formation: FormationString;
  bank: number;
  freeTransfers: number;
  rankMode: RankMode;
  manager: ManagerBundle | null;
  rankThreats: RankThreatPlayer[];
  onSetFormation: (f: FormationString) => void;
  onSwapPlayers: (idA: number, idB: number) => void;
  onSetCaptain: (id: number) => void;
  onSetViceCaptain: (id: number) => void;
  onSelectPlayer: (p: Player) => void;
  onAutoOptimizeTeam: () => void;
  onResetDefaultSquad: () => void;
  onOpenConnectModal: () => void;
  onReplaceSquadPlayer: (outId: number, inId: number) => void;
  onSimulateThreatSwap: (outId: number, inId: number) => void;
  aiRecommendedSquad?: OptimalSquadResult | null;
  onApplyAiRecommended?: (res: OptimalSquadResult) => void;
}) {
  const [viewMode, setViewMode] = useState<'mine' | 'ai'>('mine');
  const [selectedSwapId, setSelectedSwapId] = useState<number | null>(null);
  const [actionPlayerId, setActionPlayerId] = useState<number | null>(null);
  const [editingSlotId, setEditingSlotId] = useState<number | null>(null);
  const [slotSearch, setSlotSearch] = useState('');
  const [tileViewMode, setTileViewMode] = useState<'price' | 'xp'>('price');

  const byId = useMemo(
    () => new Map(bootstrap.players.map((p) => [p.id, p])),
    [bootstrap.players]
  );

  const userStarterSet = useMemo(() => new Set([...starterIds, ...benchIds]), [starterIds, benchIds]);
  const isAiView = viewMode === 'ai' && Boolean(aiRecommendedSquad);

  const starters = useMemo(() => {
    if (isAiView && aiRecommendedSquad) return aiRecommendedSquad.starters;
    return starterIds.map((id) => byId.get(id)).filter((p): p is Player => Boolean(p));
  }, [isAiView, aiRecommendedSquad, starterIds, byId]);

  const bench = useMemo(() => {
    if (isAiView && aiRecommendedSquad) return aiRecommendedSquad.bench;
    return benchIds.map((id) => byId.get(id)).filter((p): p is Player => Boolean(p));
  }, [isAiView, aiRecommendedSquad, benchIds, byId]);

  const activeCaptainId = isAiView && aiRecommendedSquad ? aiRecommendedSquad.captain.id : captainId;
  const activeViceId = isAiView && aiRecommendedSquad ? aiRecommendedSquad.viceCaptain.id : viceCaptainId;
  const activeFormation = isAiView && aiRecommendedSquad ? aiRecommendedSquad.formation : formation;

  const gks = starters.filter((p) => p.pos === 'GKP');
  const defs = starters.filter((p) => p.pos === 'DEF');
  const mids = starters.filter((p) => p.pos === 'MID');
  const fwds = starters.filter((p) => p.pos === 'FWD');
  const rows = [gks, defs, mids, fwds].filter((r) => r.length > 0);

  const myStartersResolved = starterIds.map((id) => byId.get(id)).filter((p): p is Player => Boolean(p));
  const myTeamXpTotal = myStartersResolved.reduce(
    (s, p) => s + calcPlayerXp(p, rankMode) * (p.id === captainId ? 2 : 1),
    0
  );
  const aiTeamXpSingleGw = aiRecommendedSquad
    ? aiRecommendedSquad.starters.reduce(
        (s, p) => s + calcPlayerXp(p, rankMode) * (p.id === aiRecommendedSquad.captain.id ? 2 : 1),
        0
      )
    : 0;

  const squadCost = (isAiView && aiRecommendedSquad ? aiRecommendedSquad.totalCost : squadPlayers.reduce((s, p) => s + p.price, 0));
  const teamXpTotal = isAiView ? aiTeamXpSingleGw : myTeamXpTotal;

  const aiOverlapCount = useMemo(() => {
    if (!aiRecommendedSquad) return 0;
    const allAi = [...aiRecommendedSquad.starters, ...aiRecommendedSquad.bench];
    return allAi.filter((p) => userStarterSet.has(p.id)).length;
  }, [aiRecommendedSquad, userStarterSet]);

  const clubExposure = useMemo(() => {
    const map = new Map<string, number>();
    const list = isAiView && aiRecommendedSquad ? [...aiRecommendedSquad.starters, ...aiRecommendedSquad.bench] : squadPlayers;
    for (const p of list) {
      map.set(p.club, (map.get(p.club) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [squadPlayers, isAiView, aiRecommendedSquad]);

  const overClubLimit = clubExposure.filter(([, cnt]) => cnt > 3);

  const handleTileTap = (id: number) => {
    if (isAiView) {
      const p = byId.get(id);
      if (p) onSelectPlayer(p);
      return;
    }
    if (selectedSwapId !== null) {
      if (selectedSwapId === id) {
        setSelectedSwapId(null);
      } else {
        onSwapPlayers(selectedSwapId, id);
        setSelectedSwapId(null);
      }
      return;
    }
    setActionPlayerId(id);
  };

  const actionPlayer = actionPlayerId ? byId.get(actionPlayerId) || null : null;
  const actionIsStarter = actionPlayer ? starterIds.includes(actionPlayer.id) : false;

  const editingPlayer = editingSlotId ? byId.get(editingSlotId) || null : null;
  const squadIdSet = new Set(squadPlayers.map((p) => p.id));
  const replacementCandidates = useMemo(() => {
    if (!editingPlayer) return [];
    const q = slotSearch.trim().toLowerCase();
    return bootstrap.players
      .filter(
        (p) =>
          p.pos === editingPlayer.pos &&
          !squadIdSet.has(p.id) &&
          (!q ||
            p.webName.toLowerCase().includes(q) ||
            p.fullName.toLowerCase().includes(q) ||
            p.club.toLowerCase().includes(q))
      )
      .sort((a, b) => calcPlayerXp(b, rankMode) - calcPlayerXp(a, rankMode))
      .slice(0, 25);
  }, [editingPlayer, slotSearch, bootstrap.players, rankMode, squadPlayers]);

  const deadlineDate = bootstrap.nextDeadline ? new Date(bootstrap.nextDeadline) : null;
  const deadlineDayStr = deadlineDate
    ? deadlineDate.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
    : 'قريباً';
  const deadlineTimeStr = deadlineDate
    ? deadlineDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : '';

  const renderPlayerCard = (p: Player, benchLabel?: string) => {
    const isSelectedForSwap = !isAiView && selectedSwapId === p.id;
    const isCaptain = p.id === activeCaptainId;
    const isVice = p.id === activeViceId;
    const isNewInAi = isAiView && !userStarterSet.has(p.id);
    const xp = calcPlayerXp(p, rankMode);
    const delta = p.costChangeEvent || 0;
    const next3 = p.upcomingFixtures.slice(0, 3);
    const live = p.liveStatus;

    return (
      <button
        key={p.id}
        type="button"
        onClick={() => handleTileTap(p.id)}
        className={`group relative w-full min-w-0 flex flex-col items-center rounded-lg overflow-hidden transition select-none focus:outline-none ${
          isSelectedForSwap
            ? 'ring-2 ring-[var(--gold)] bg-black/55 scale-[1.02]'
            : isNewInAi
            ? 'ring-1 ring-[var(--accent)]/60 hover:bg-black/25'
            : 'hover:bg-black/25'
        }`}
      >
        {/* Top metadata row above jersey so badges (e.g. حارس / 1 / 2 / 3 / LIVE) never overlap the shirt */}
        <div className="w-full flex items-center justify-between px-1 pt-1 min-h-[16px] gap-1">
          <div className="flex items-center min-w-0">
            {live?.isLive ? (
              <span className="bg-[var(--accent)] text-[#04170F] text-[8.5px] font-black px-1 rounded num leading-tight whitespace-nowrap">
                LIVE {live.livePoints}
              </span>
            ) : isNewInAi ? (
              <span className="bg-[var(--accent)] text-[#04170F] text-[8.5px] font-black px-1 rounded latin leading-tight">
                IN
              </span>
            ) : (
              p.chanceOfPlaying !== null &&
              p.chanceOfPlaying < 100 && (
                <span className="bg-[var(--red)] text-white text-[8.5px] font-black px-1 rounded num leading-tight">
                  {p.chanceOfPlaying}%
                </span>
              )
            )}
          </div>
          {benchLabel && (
            <span className="bg-black/75 text-[var(--muted)] text-[8.5px] font-bold px-1.5 py-0.5 rounded leading-none whitespace-nowrap">
              {benchLabel}
            </span>
          )}
        </div>

        {/* Jersey area */}
        <div className="relative w-full flex items-center justify-center pb-0.5 min-h-[42px] sm:min-h-[56px]">
          <ClubKit
            club={p.club}
            isGoalkeeper={p.pos === 'GKP'}
            className="w-10 h-10 sm:w-13 sm:h-13 drop-shadow-[0_3px_6px_rgba(0,0,0,0.45)] transition-transform group-hover:scale-105"
          />

          {(isCaptain || isVice) && (
            <span
              className={`absolute bottom-0.5 left-1/2 -translate-x-1/2 w-5 h-5 sm:w-5.5 sm:h-5.5 rounded-full flex items-center justify-center border border-black/70 shadow-md ${
                isCaptain ? 'bg-[#111827] text-[var(--gold)]' : 'bg-[#E2E8F0] text-[#0F172A]'
              }`}
              title={isCaptain ? 'القائد (C)' : 'نائب القائد (VC)'}
            >
              {isCaptain ? (
                <Star size={11} className="fill-[var(--gold)] text-[var(--gold)]" />
              ) : (
                <span className="text-[8.5px] font-black leading-none">VC</span>
              )}
            </span>
          )}
        </div>

        {/* Dark High-Contrast Nameplate */}
        <div className="w-full bg-[#090F1D]/95 text-white font-bold text-[10px] sm:text-xs px-1 py-0.5 text-center truncate border-t border-white/10">
          {p.webName}
        </div>

        {/* Price / xP Strip */}
        <div className="w-full bg-[#151F33]/95 text-[9.5px] sm:text-[11px] px-1 py-0.5 text-center truncate num flex items-center justify-center gap-1">
          {tileViewMode === 'price' ? (
            <>
              <span className="font-bold text-white">£{p.price.toFixed(1)}m</span>
              {delta !== 0 ? (
                <span
                  className={`text-[9px] font-bold ${
                    delta > 0 ? 'text-[var(--accent)]' : 'text-[var(--red)]'
                  }`}
                >
                  {delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)}
                </span>
              ) : (
                <span className="hidden sm:inline text-[9px] text-[var(--muted)] latin">
                  {p.nextFixtureLabel}
                </span>
              )}
            </>
          ) : (
            <>
              <span className="font-black text-[var(--accent)]">xP {xp}</span>
              <span className="text-[9px] text-[var(--muted)] latin hidden sm:inline">
                {p.nextFixtureLabel}
              </span>
            </>
          )}
        </div>

        {/* 3-Match FDR Difficulty Strip */}
        <div className="w-full grid grid-cols-3 h-[3px] sm:h-1 bg-black/50">
          {[0, 1, 2].map((idx) => {
            const fx = next3[idx];
            const fdrVal = fx ? Math.max(1, Math.min(5, Math.round(fx.fdr))) : 3;
            return (
              <span
                key={idx}
                className={fx ? `fdr-${fdrVal} block h-full` : 'bg-white/15 block h-full'}
                title={fx ? `GW${fx.gw}: ${fx.opponentShort} (${fx.isHome ? 'H' : 'A'})` : undefined}
              />
            );
          })}
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-3.5">
      {/* Page Title & Instant Team Switcher (My Team vs AI Recommended Team) */}
      <div className="surface-card p-3 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-2xl font-black text-white truncate">
                {isAiView
                  ? `التشكيلة الموصى بها بالذكاء الاصطناعي · ${activeFormation}`
                  : manager
                  ? `${manager.profile.name} · ${activeFormation}`
                  : `فريقي النخبوي · ${activeFormation}`}
              </h1>
              <span className="text-xs font-bold text-[var(--accent)] num">
                الجولة {manager?.picksGw || bootstrap.nextGw}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-[var(--muted)] mt-0.5 truncate">
              {isAiView
                ? 'معاينة آمنة لتشكيلة الذكاء الاصطناعي المثالية دون المساس بلاعبي فريقك المحفوظ.'
                : manager
                ? `${manager.profile.playerName} · الترتيب #${
                    manager.profile.overallRank?.toLocaleString() ?? 'N/A'
                  } · ${manager.profile.overallPoints.toLocaleString()} pts`
                : 'اضغط على أي لاعب لتبديله، تعيين القائد، أو فتح سجل مبارياته الكامل.'}
            </p>
          </div>

          <div className="grid grid-cols-3 sm:flex sm:flex-wrap gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={onOpenConnectModal}
              className="btn-ghost px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <Link2 size={13} />
              <span>{manager ? 'تغيير ID' : 'ربط ID'}</span>
            </button>
            <button
              onClick={onAutoOptimizeTeam}
              className="btn-accent px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <Sparkles size={13} />
              <span>أفضل 11</span>
            </button>
            <button
              onClick={onResetDefaultSquad}
              className="btn-ghost px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <RefreshCw size={13} />
              <span>النخبة</span>
            </button>
          </div>
        </div>

        {/* Instant Non-Destructive Switcher Bar */}
        {aiRecommendedSquad && (
          <div className="pt-2.5 border-t border-[var(--line)] flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="flex w-full md:w-auto rounded-xl bg-[#0B1325] p-1 border border-[var(--line)] gap-1">
              <button
                onClick={() => {
                  setViewMode('mine');
                  setSelectedSwapId(null);
                }}
                className={`flex-1 md:flex-none px-3 py-2 rounded-lg text-xs font-bold transition text-center leading-tight ${
                  !isAiView
                    ? 'bg-[var(--accent)] text-[#04170F]'
                    : 'text-[var(--muted)] hover:text-white'
                }`}
              >
                <span className="block">فريقي</span>
                <span className="block text-[10px] font-semibold opacity-80">
                  <span dir="ltr" className="bidi-isolate num">{myTeamXpTotal.toFixed(1)}</span> نقطة متوقعة
                </span>
              </button>
              <button
                onClick={() => {
                  setViewMode('ai');
                  setSelectedSwapId(null);
                }}
                className={`flex-1 md:flex-none px-3 py-2 rounded-lg text-xs font-bold transition text-center leading-tight ${
                  isAiView
                    ? 'bg-[var(--gold)] text-[#171102]'
                    : 'text-[var(--muted)] hover:text-white'
                }`}
              >
                <span className="flex items-center justify-center gap-1">
                  <Sparkles size={12} />
                  اقتراح الذكاء الاصطناعي
                </span>
                <span className="block text-[10px] font-semibold opacity-80">
                  <span dir="ltr" className="bidi-isolate num">{aiTeamXpSingleGw.toFixed(1)}</span> نقطة متوقعة
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[var(--muted)] num">
                فارق النقاط المتوقعة:{' '}
                <b
                  className={
                    aiTeamXpSingleGw - myTeamXpTotal >= 0
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--red)]'
                  }
                >
                  {aiTeamXpSingleGw - myTeamXpTotal >= 0 ? '+' : ''}
                  {(aiTeamXpSingleGw - myTeamXpTotal).toFixed(1)}
                </b>{' '}
                · تطابق <b className="text-white">{aiOverlapCount}/15</b>
              </span>
              {isAiView && onApplyAiRecommended && (
                <button
                  onClick={() => {
                    onApplyAiRecommended(aiRecommendedSquad);
                    setViewMode('mine');
                  }}
                  className="btn-accent px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Check size={14} />
                  اعتماد تشكيلة الذكاء الاصطناعي كفريقي
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Recovery Guard if squad has <15 players */}
      {!isAiView && squadPlayers.length < 15 && (
        <div className="surface-card p-3 border-[var(--amber)]/50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[var(--amber)] font-bold">
            تنبيه: عدد اللاعبين المحملين {squadPlayers.length}/15 فقط — استعد التشكيلة الكاملة أو أعد الاستيراد.
          </span>
          <button onClick={onResetDefaultSquad} className="btn-accent px-3 py-1.5 text-xs">
            استعادة 15 لاعباً
          </button>
        </div>
      )}

      {/* Formation & Tile Mode Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        {!isAiView ? (
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(FORMATIONS) as FormationString[]).map((fmt) => (
              <button
                key={fmt}
                onClick={() => onSetFormation(fmt)}
                className={`btn-ghost px-3 min-h-[38px] text-xs num ${
                  formation === fmt ? 'active' : ''
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-xs text-[var(--gold)] font-bold">
            التشكيلة المقترحة: <span className="num">{activeFormation}</span> · القائد:{' '}
            {aiRecommendedSquad?.captain.webName} · اضغط على أي لاعب لعرض تفاصيله
          </div>
        )}

        <div className="grid grid-cols-2 sm:flex items-center gap-1.5 w-full sm:w-auto shrink-0">
          <button
            onClick={() => setTileViewMode('price')}
            className={`btn-ghost px-2.5 min-h-[38px] text-[11px] text-center ${
              tileViewMode === 'price' ? 'active' : ''
            }`}
          >
            السعر والصعوبة
          </button>
          <button
            onClick={() => setTileViewMode('xp')}
            className={`btn-ghost px-2.5 min-h-[38px] text-[11px] text-center ${
              tileViewMode === 'xp' ? 'active' : ''
            }`}
          >
            النقاط المتوقعة والصعوبة
          </button>
        </div>
      </div>

      {/* Active Swap Banner */}
      {!isAiView && selectedSwapId !== null && (
        <div className="surface-card px-3.5 py-2.5 border-[var(--gold)]/60 bg-[var(--gold)]/10 flex items-center justify-between gap-2 text-xs">
          <span className="text-[var(--gold)] font-bold">
            وضع التبديل: اختر اللاعب الآخر لإتمام التبديل مع{' '}
            <span className="text-white">{byId.get(selectedSwapId)?.webName}</span>
          </span>
          <button
            onClick={() => setSelectedSwapId(null)}
            className="btn-ghost px-2.5 py-1 text-[11px] text-white shrink-0"
          >
            إلغاء
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_300px] gap-4">
        {/* Pitch + Bench + Screenshot Summary Footer */}
        <div className="min-w-0 space-y-2.5">
          <div className="pitch px-1.5 py-3 sm:p-5 min-h-[430px] sm:min-h-[520px] flex flex-col justify-between gap-2.5 sm:gap-3.5">
            {/* Subtle Penalty Box Line Accent */}
            <div className="pointer-events-none absolute top-[10px] left-1/2 -translate-x-1/2 w-[38%] h-10 sm:h-14 border border-t-0 border-white/20 rounded-b-lg" />
            <div className="pointer-events-none absolute bottom-[10px] left-1/2 -translate-x-1/2 w-[38%] h-10 sm:h-14 border border-b-0 border-white/20 rounded-t-lg" />

            {rows.map((row, rIdx) => (
              <div
                key={rIdx}
                className="relative z-10 grid w-full max-w-[660px] mx-auto gap-1 sm:gap-2.5 items-start"
                style={{
                  gridTemplateColumns: `repeat(${Math.max(row.length, 1)}, minmax(0, 1fr))`,
                }}
              >
                {row.map((p) => renderPlayerCard(p))}
              </div>
            ))}
          </div>

          {/* 4-Column Integrated Bench */}
          <div className="surface-card p-2.5 sm:p-3.5">
            <div className="flex items-center justify-between mb-2 px-1">
              <span className="text-xs font-bold text-[var(--muted)]">
                دكة البدلاء (الترتيب 1 ← 3)
              </span>
              <span className="text-[11px] text-[var(--muted)] num">
                {bench.length} لاعبين احتياط
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1 sm:gap-2.5 max-w-[660px] mx-auto">
              {bench.map((p, idx) =>
                renderPlayerCard(p, idx === 0 ? 'حارس' : `${idx}`)
              )}
            </div>
          </div>

          {/* Team Summary Bar */}
          <div className="surface-card p-3.5 sm:p-4 grid grid-cols-2 gap-3 items-center">
            <div className="space-y-1.5 text-xs sm:text-sm divide-y divide-[var(--line)]">
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[var(--muted)]">الانتقالات المجانية:</span>
                <b className="num text-white">{freeTransfers}</b>
              </div>
              <div className="flex items-center justify-between pt-1.5">
                <span className="text-[var(--muted)]">النقاط المتوقعة للتشكيلة:</span>
                <b className="num text-[var(--accent)]">{teamXpTotal.toFixed(1)} نقطة</b>
              </div>
              <div className="flex items-center justify-between pt-1.5">
                <span className="text-[var(--muted)]">الميزانية المتبقية (البنك):</span>
                <b dir="ltr" className="num text-[var(--gold)]">£{bank.toFixed(1)}m</b>
              </div>
            </div>

            <div className="text-center border-s border-[var(--line)] ps-3 space-y-0.5">
              <div className="text-xs sm:text-sm font-black text-white num">
                آخر موعد للجولة {bootstrap.nextGw}
              </div>
              <div className="text-xs sm:text-sm text-[var(--muted)] num">{deadlineDayStr}</div>
              {deadlineTimeStr && (
                <div className="text-xs sm:text-sm text-white font-bold num">{deadlineTimeStr}</div>
              )}
            </div>
          </div>
        </div>

        {/* Right Telemetry Rail */}
        <aside className="space-y-3 min-w-0">
          <div className="surface-card p-4">
            <h3 className="font-bold text-sm">الميزانية والقيمة · Budget</h3>
            <div className="flex justify-between text-xs mt-2.5">
              <span className="text-[var(--muted)]">قيمة اللاعبين</span>
              <b className="num">£{squadCost.toFixed(1)}m</b>
            </div>
            <div className="flex justify-between text-xs mt-1">
              <span className="text-[var(--muted)]">البنك المتاح</span>
              <b className="num text-[var(--accent)]">£{bank.toFixed(1)}m</b>
            </div>
            <div className="h-2 bg-white/10 rounded-full mt-2.5 overflow-hidden">
              <div
                className="h-full bg-[var(--accent)]"
                style={{ width: `${Math.min(100, (squadCost / 105) * 100)}%` }}
              />
            </div>
            <div className="flex justify-between text-xs mt-3 pt-2.5 border-t border-[var(--line)]">
              <span className="text-[var(--muted)]">xP الأساسيين + C</span>
              <b className="num text-base text-[var(--accent)]">{teamXpTotal.toFixed(1)}</b>
            </div>
            <div className="flex justify-between text-xs mt-1">
              <span className="text-[var(--muted)]">الانتقالات المجانية</span>
              <b className="num text-white">{freeTransfers} FT</b>
            </div>
          </div>

          <div className="surface-card p-4">
            <h3 className="font-bold text-sm mb-2">التعرض للأندية · Club Exposure</h3>
            {overClubLimit.length > 0 && (
              <p className="text-xs text-[var(--red)] font-bold mb-2">
                تنبيه: تجاوزت حد 3 لاعبين لنادي {overClubLimit.map(([c]) => c).join('، ')}
              </p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-1 gap-1.5 text-xs">
              {clubExposure.map(([club, cnt]) => (
                <div key={club} className="flex items-center justify-between surface-sub px-2.5 py-1.5">
                  <span className="latin font-semibold">{club}</span>
                  <span
                    className={`num font-bold ${
                      cnt > 3
                        ? 'text-[var(--red)]'
                        : cnt === 3
                        ? 'text-[var(--gold)]'
                        : 'text-[var(--muted)]'
                    }`}
                  >
                    {cnt} / 3
                  </span>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {/* Rank Threat Radar directly inside My Team */}
      <RankThreatBanner
        threats={rankThreats}
        onSelectPlayer={onSelectPlayer}
        onSimulateThreatSwap={onSimulateThreatSwap}
      />

      {/* Touch-Friendly Player Action Sheet */}
      {actionPlayer && (
        <div
          className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setActionPlayerId(null)}
        >
          <div
            className="w-full sm:max-w-md surface-menu rounded-t-2xl sm:rounded-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-[var(--line)]">
              <div className="flex items-center gap-3 min-w-0">
                <ClubKit
                  club={actionPlayer.club}
                  isGoalkeeper={actionPlayer.pos === 'GKP'}
                  className="w-11 h-11 shrink-0"
                />
                <div className="min-w-0">
                  <h4 className="font-black text-base text-white truncate">{actionPlayer.webName}</h4>
                  <div className="text-xs text-[var(--muted)] truncate">
                    <span className="latin">{actionPlayer.club}</span> · {posLabelAr(actionPlayer.pos)} ·{' '}
                    <span dir="ltr" className="num bidi-isolate">
                      £{actionPlayer.price.toFixed(1)}m
                    </span>{' '}
                    · النقاط المتوقعة{' '}
                    <span className="num text-[var(--accent)] font-bold">
                      {calcPlayerXp(actionPlayer, rankMode)}
                    </span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => setActionPlayerId(null)}
                className="btn-ghost w-9 h-9 grid place-items-center shrink-0"
                aria-label="إغلاق"
              >
                <X size={16} />
              </button>
            </div>

            {actionPlayer.upcomingFixtures.length > 0 && (
              <div className="flex flex-wrap gap-1.5" dir="ltr">
                {actionPlayer.upcomingFixtures.slice(0, 4).map((fx, i) => (
                  <span key={i} className={`fdr-${fx.fdr} px-2 py-0.5 rounded text-[11px] font-bold num`}>
                    ج{fx.gw}: {fx.opponentShort} ({fx.isHome ? 'أرض' : 'خارج'})
                  </span>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2">
              <button
                onClick={() => {
                  setSelectedSwapId(actionPlayer.id);
                  setActionPlayerId(null);
                }}
                className="btn-accent w-full min-h-[44px] px-4 text-xs sm:text-sm flex items-center justify-center gap-2"
              >
                <ArrowLeftRight size={15} />
                تبديل المركز (ملعب ↔ دكة)
              </button>

              {actionIsStarter && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => {
                      onSetCaptain(actionPlayer.id);
                      setActionPlayerId(null);
                    }}
                    className={`btn-ghost min-h-[44px] px-3 text-xs font-bold flex items-center justify-center gap-1.5 ${
                      actionPlayer.id === captainId ? 'active' : ''
                    }`}
                  >
                    <Crown size={14} />
                    تعيين كقائد (C)
                  </button>
                  <button
                    onClick={() => {
                      onSetViceCaptain(actionPlayer.id);
                      setActionPlayerId(null);
                    }}
                    className={`btn-ghost min-h-[44px] px-3 text-xs font-bold flex items-center justify-center gap-1.5 ${
                      actionPlayer.id === viceCaptainId ? 'active' : ''
                    }`}
                  >
                    <Star size={14} />
                    نائب القائد (VC)
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setEditingSlotId(actionPlayer.id);
                    setActionPlayerId(null);
                  }}
                  className="btn-ghost min-h-[44px] px-3 text-xs font-bold"
                >
                  استبدال من السوق
                </button>
                <button
                  onClick={() => {
                    onSelectPlayer(actionPlayer);
                    setActionPlayerId(null);
                  }}
                  className="btn-ghost min-h-[44px] px-3 text-xs font-bold"
                >
                  تحليل اللاعب الكامل
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Inline Manual Player Slot Replacement Modal */}
      {editingPlayer && (
        <div
          className="fixed inset-0 z-[75] bg-black/80 flex items-center justify-center p-3"
          onClick={() => setEditingSlotId(null)}
        >
          <div
            className="w-full max-w-md max-h-[90vh] flex flex-col surface-menu rounded-2xl p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-bold text-sm truncate">
                استبدال {editingPlayer.webName} ({posLabelAr(editingPlayer.pos)} ·{' '}
                <span dir="ltr" className="num bidi-isolate">£{editingPlayer.price.toFixed(1)}m</span>)
              </h4>
              <button
                onClick={() => setEditingSlotId(null)}
                className="btn-ghost w-8 h-8 grid place-items-center shrink-0"
                aria-label="إغلاق"
              >
                <X size={15} />
              </button>
            </div>
            <div className="relative mt-2.5">
              <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
              <input
                type="text"
                value={slotSearch}
                onChange={(e) => setSlotSearch(e.target.value)}
                placeholder="ابحث بالاسم أو النادي..."
                className="input-dark w-full pr-9 pl-3 py-2 text-xs"
              />
            </div>
            <div className="mt-3 flex-1 overflow-y-auto divide-y divide-[var(--line)]">
              {replacementCandidates.map((cand) => (
                <button
                  key={cand.id}
                  onClick={() => {
                    onReplaceSquadPlayer(editingPlayer.id, cand.id);
                    setEditingSlotId(null);
                    setSlotSearch('');
                  }}
                  className="w-full py-2.5 px-1 flex items-center justify-between text-start hover:bg-white/[0.04]"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{cand.webName}</div>
                    <div className="text-[11px] text-[var(--muted)] truncate">
                      <span className="latin">{cand.club}</span> ·{' '}
                      <span dir="ltr" className="num bidi-isolate">£{cand.price.toFixed(1)}m</span> ·{' '}
                      <span dir="ltr" className="latin bidi-isolate">{cand.nextFixtureLabel}</span>
                    </div>
                  </div>
                  <div className="num text-xs font-bold text-[var(--accent)] shrink-0 ms-2">
                    المتوقعة {calcPlayerXp(cand, rankMode)}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function PlayerExplorerView({
  bootstrap,
  rankMode,
  watchlist,
  compareIds,
  subTab,
  onSetSubTab,
  compareSlot,
  onToggleWatchlist,
  onAddCompare,
  onSelectPlayer,
}: {
  bootstrap: BootstrapPayload;
  rankMode: RankMode;
  watchlist: number[];
  compareIds: number[];
  subTab: 'explorer' | 'compare';
  onSetSubTab: (t: 'explorer' | 'compare') => void;
  compareSlot: React.ReactNode;
  onToggleWatchlist: (id: number) => void;
  onAddCompare: (id: number) => void;
  onSelectPlayer: (p: Player) => void;
}) {
  const [query, setQuery] = useState('');
  const [posFilter, setPosFilter] = useState<'ALL' | PositionCode>('ALL');
  const [maxPrice, setMaxPrice] = useState(16.0);
  const [onlyWatchlist, setOnlyWatchlist] = useState(false);
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [sortBy, setSortBy] = useState<'xp' | 'xp3' | 'points' | 'xgi90' | 'form' | 'value' | 'price'>('xp');
  const [page, setPage] = useState(1);

  const PAGE_SIZE = 30;
  const watchSet = new Set(watchlist);
  const compareSet = new Set(compareIds);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return bootstrap.players
      .filter((p) => {
        if (posFilter !== 'ALL' && p.pos !== posFilter) return false;
        if (p.price > maxPrice) return false;
        if (onlyWatchlist && !watchSet.has(p.id)) return false;
        if (onlyDiff && p.selectedByPercent >= 15) return false;
        if (
          q &&
          !p.webName.toLowerCase().includes(q) &&
          !p.fullName.toLowerCase().includes(q) &&
          !p.club.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'xp') return getModeRankScore(b, rankMode, 1) - getModeRankScore(a, rankMode, 1);
        if (sortBy === 'xp3') return getModeRankScore(b, rankMode, 3) - getModeRankScore(a, rankMode, 3);
        if (sortBy === 'points') return b.totalPoints - a.totalPoints;
        if (sortBy === 'xgi90') return b.xgiPer90 - a.xgiPer90;
        if (sortBy === 'form') return b.form - a.form;
        if (sortBy === 'value') return Number(calcValueMetric(b)) - Number(calcValueMetric(a));
        return b.price - a.price;
      });
  }, [bootstrap.players, query, posFilter, maxPrice, onlyWatchlist, onlyDiff, sortBy, rankMode, watchlist]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const exportCsv = () => {
    const header = 'Name,Club,Pos,Price,Own%,TotalPts,Form,xGI90,xP_Next,xP_3GW,NextFix\n';
    const rows = filtered
      .slice(0, 150)
      .map((p) =>
        [
          `"${p.fullName}"`,
          p.club,
          p.pos,
          p.price.toFixed(1),
          p.selectedByPercent.toFixed(1),
          p.totalPoints,
          p.form.toFixed(1),
          p.xgiPer90.toFixed(2),
          calcPlayerXp(p, rankMode),
          calcHorizonXp(p, rankMode, 3),
          `"${p.nextFixtureLabel}"`,
        ].join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fpl-edge-players-gw${bootstrap.nextGw}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Sub-Tabs via Labeled Dropdown: Explorer vs Comparison */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]">
          <Users size={14} className="text-[#10B981] shrink-0" />
          <span className="whitespace-nowrap">قسم اللاعبين:</span>
          <select
            aria-label="قسم اللاعبين"
            value={subTab}
            onChange={(e) => onSetSubTab(e.target.value as 'explorer' | 'compare')}
            className="input-dark px-3 text-xs font-bold text-white min-w-[190px]"
          >
            <option value="explorer">مستكشف اللاعبين ({bootstrap.players.length})</option>
            <option value="compare">مقارنة اللاعبين ({compareIds.length}/4)</option>
          </select>
        </label>

        {subTab === 'explorer' && (
          <button
            onClick={exportCsv}
            className="btn-ghost px-3 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download size={14} />
            تصدير ملف البيانات
          </button>
        )}
      </div>

      {subTab === 'compare' ? (
        compareSlot
      ) : (
        <>
          <div>
            <h1 className="text-lg sm:text-2xl font-black">مستكشف اللاعبين · Player Analysis</h1>
            <p className="text-xs text-[var(--muted)]">
              اضغط على أي لاعب لفتح إحصائياته التفصيلية لكل مباراة في الموسم (Opta &amp; FotMob) أو أضفه للمقارنة.
            </p>
          </div>

      {/* Filter Bar */}
      <div className="surface-card p-3 sm:p-4 space-y-3">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="relative">
            <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="ابحث عن لاعب أو نادي (ARS, Haaland...)"
              className="input-dark w-full pr-9 pl-3 py-2 text-xs"
            />
          </div>

          <div className="flex gap-1">
            {(['ALL', 'GKP', 'DEF', 'MID', 'FWD'] as const).map((pos) => (
              <button
                key={pos}
                onClick={() => {
                  setPosFilter(pos);
                  setPage(1);
                }}
                className={`btn-ghost flex-1 py-2 text-xs whitespace-nowrap ${posFilter === pos ? 'active' : ''}`}
              >
                {pos === 'ALL' ? 'الكل' : posLabelAr(pos)}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 px-1">
            <Filter size={14} className="text-[var(--muted)] shrink-0" />
            <span className="text-xs text-[var(--muted)] whitespace-nowrap">
              السعر ≤ <b dir="ltr" className="num text-white bidi-isolate">£{maxPrice.toFixed(1)}m</b>
            </span>
            <input
              type="range"
              min={4.0}
              max={16.0}
              step={0.5}
              value={maxPrice}
              onChange={(e) => {
                setMaxPrice(Number(e.target.value));
                setPage(1);
              }}
              className="w-full accent-[#00E68C]"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="input-dark px-3 py-2 text-xs"
          >
            <option value="xp">ترتيب حسب: النقاط المتوقعة (xP) القادمة</option>
            <option value="xp3">ترتيب حسب: النقاط المتوقعة لـ 3 جولات</option>
            <option value="points">ترتيب حسب: إجمالي النقاط</option>
            <option value="xgi90">ترتيب حسب: المساهمات المتوقعة / 90 د</option>
            <option value="form">ترتيب حسب: المستوى الحالي</option>
            <option value="value">ترتيب حسب: القيمة مقابل السعر</option>
            <option value="price">ترتيب حسب: السعر</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => {
                setOnlyDiff((v) => !v);
                setPage(1);
              }}
              className={`btn-ghost px-3 py-1.5 ${onlyDiff ? 'active' : ''}`}
            >
              خيارات قليلة الملكية (&lt;15%)
            </button>
            <button
              onClick={() => {
                setOnlyWatchlist((v) => !v);
                setPage(1);
              }}
              className={`btn-ghost px-3 py-1.5 inline-flex items-center gap-1 ${
                onlyWatchlist ? 'active' : ''
              }`}
            >
              <Star size={13} />
              المتابعة ({watchlist.length})
            </button>
          </div>
          <span className="text-[var(--muted)] num">
            عرض {visible.length} من أصل {filtered.length}
          </span>
        </div>
      </div>

      {/* Mobile Card List (<=md) */}
      <div className="md:hidden space-y-2">
        {visible.length === 0 ? (
          <div className="surface-card p-6 text-center text-xs text-[var(--muted)]">
            لا توجد نتائج مطابقة للفلاتر الحالية.
          </div>
        ) : (
          visible.map((p) => {
            const watched = watchSet.has(p.id);
            const xp = calcPlayerXp(p, rankMode);
            const xp3 = calcHorizonXp(p, rankMode, 3);
            return (
              <div
                key={p.id}
                className="surface-card p-3 flex items-center justify-between gap-2.5"
              >
                <button
                  onClick={() => onToggleWatchlist(p.id)}
                  aria-label="متابعة"
                  className="p-2 shrink-0"
                >
                  <Star
                    size={16}
                    className={
                      watched ? 'text-[var(--gold)] fill-[var(--gold)]' : 'text-[var(--muted)]'
                    }
                  />
                </button>

                <button
                  onClick={() => onSelectPlayer(p)}
                  className="flex-1 min-w-0 flex items-center gap-2.5 text-start"
                >
                  <ClubKit
                    club={p.club}
                    isGoalkeeper={p.pos === 'GKP'}
                    className="w-9 h-9 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-sm text-white truncate">{p.webName}</span>
                      {p.chanceOfPlaying !== null && p.chanceOfPlaying < 100 && (
                        <span className="text-[10px] text-[var(--red)] num font-bold shrink-0">
                          ({p.chanceOfPlaying}%)
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--muted)] flex items-center gap-x-1.5 flex-wrap">
                      <span className="whitespace-nowrap"><span className="latin">{p.club}</span> · {posLabelAr(p.pos)}</span>
                      <span dir="ltr" className="bidi-isolate num whitespace-nowrap">£{p.price.toFixed(1)}m</span>
                    </div>
                    <div className="text-[10.5px] text-[var(--muted)] mt-0.5 flex items-center gap-x-2 flex-wrap">
                      <span className="whitespace-nowrap">
                        الملكية <span dir="ltr" className="bidi-isolate num">{p.selectedByPercent.toFixed(1)}%</span>
                      </span>
                      <span className="whitespace-nowrap">
                        الخطورة <span dir="ltr" className="bidi-isolate num">{p.xgiPer90.toFixed(2)}</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-1 flex-nowrap">
                      <FdrBadge value={p.nextFdr} />
                      <span dir="ltr" className="latin text-[10px] text-[var(--muted)] bidi-isolate whitespace-nowrap">{p.nextFixtureLabel}</span>
                    </div>
                  </div>
                </button>

                <button
                  onClick={() => onSelectPlayer(p)}
                  className="text-end shrink-0 ps-1"
                >
                  <div className="font-black text-sm text-[var(--accent)] whitespace-nowrap">
                    متوقع <span dir="ltr" className="bidi-isolate num">{xp}</span>
                  </div>
                  <div className="text-[11px] text-[var(--gold)] whitespace-nowrap">
                    3 جولات <span dir="ltr" className="bidi-isolate num">{xp3}</span>
                  </div>
                  <div className="text-[10px] text-[var(--muted)] whitespace-nowrap">
                    <span dir="ltr" className="bidi-isolate num">{p.totalPoints}</span> نقطة
                  </div>
                </button>
              </div>
            );
          })
        )}

        <div className="surface-card p-3 flex items-center justify-between text-xs">
          <button
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="btn-ghost px-3 py-2 disabled:opacity-40"
          >
            السابق
          </button>
          <span className="num text-[var(--muted)]">
            صفحة {safePage} من {totalPages}
          </span>
          <button
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="btn-ghost px-3 py-2 disabled:opacity-40"
          >
            التالي
          </button>
        </div>
      </div>

      {/* Desktop Data Table (>=md) */}
      <div className="hidden md:block surface-card overflow-hidden">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>☆</th>
                <th className="sticky start-0 bg-[#0D1424] z-10">اللاعب</th>
                <th>النادي</th>
                <th>المركز</th>
                <th>السعر</th>
                <th>الملكية</th>
                <th>المباراة</th>
                <th>النقاط المتوقعة (xP)</th>
                <th>متوقع 3 جولات</th>
                <th>خطورة/90د</th>
                <th>المستوى</th>
                <th>النقاط</th>
                <th>القيمة</th>
                <th>مقارنة</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => {
                const watched = watchSet.has(p.id);
                const compared = compareSet.has(p.id);
                return (
                  <tr key={p.id}>
                    <td>
                      <button
                        onClick={() => onToggleWatchlist(p.id)}
                        aria-label="متابعة"
                        className="p-1"
                      >
                        <Star
                          size={14}
                          className={
                            watched
                              ? 'text-[var(--gold)] fill-[var(--gold)]'
                              : 'text-[var(--muted)]'
                          }
                        />
                      </button>
                    </td>
                    <td className="sticky start-0 bg-[#0D1424] z-10">
                      <button
                        onClick={() => onSelectPlayer(p)}
                        className="text-start font-bold text-white hover:text-[var(--accent)] whitespace-nowrap"
                      >
                        {p.webName}
                        {p.chanceOfPlaying !== null && p.chanceOfPlaying < 100 && (
                          <span className="text-[10px] text-[var(--red)] ms-1 num">
                            ({p.chanceOfPlaying}%)
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="latin text-[var(--muted)]">{p.club}</td>
                    <td className="font-bold whitespace-nowrap">
                      {posLabelAr(p.pos)}{' '}
                      <span className="latin text-[10px] text-[var(--muted)] font-normal">({p.pos})</span>
                    </td>
                    <td dir="ltr" className="num">£{p.price.toFixed(1)}m</td>
                    <td className="num text-[var(--muted)]">{p.selectedByPercent.toFixed(1)}%</td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <FdrBadge value={p.nextFdr} />
                        <span dir="ltr" className="latin text-xs bidi-isolate">{p.nextFixtureLabel}</span>
                      </div>
                    </td>
                    <td className="num font-black text-[var(--accent)]">
                      {calcPlayerXp(p, rankMode)}
                    </td>
                    <td className="num text-[var(--gold)] font-bold">
                      {calcHorizonXp(p, rankMode, 3)}
                    </td>
                    <td className="num">{p.xgiPer90.toFixed(2)}</td>
                    <td className="num">{p.form.toFixed(1)}</td>
                    <td className="num font-bold">{p.totalPoints}</td>
                    <td className="num text-[var(--muted)]">{calcValueMetric(p)}</td>
                    <td>
                      <button
                        onClick={() => onAddCompare(p.id)}
                        disabled={compared}
                        className={`btn-ghost px-2 py-1 text-[10px] whitespace-nowrap ${
                          compared ? 'active opacity-70' : ''
                        }`}
                      >
                        {compared ? 'مضاف ✓' : '+ مقارنة'}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={14} className="text-center py-8 text-[var(--muted)]">
                    لا توجد نتائج مطابقة للفلاتر الحالية.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="p-3 border-t border-[var(--line)] flex items-center justify-between text-xs">
          <button
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="btn-ghost px-3 py-1.5 disabled:opacity-40"
          >
            السابق
          </button>
          <span className="num text-[var(--muted)]">
            صفحة {safePage} من {totalPages}
          </span>
          <button
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="btn-ghost px-3 py-1.5 disabled:opacity-40"
          >
            التالي
          </button>
        </div>
      </div>
        </>
      )}
    </div>
  );
}

export function TransfersView({
  bootstrap,
  squadPlayers,
  bank,
  freeTransfers,
  rankMode,
  simOutId,
  simInId,
  onSetSimOut,
  onSetSimIn,
  onSetFreeTransfers,
  onApplyTransfer,
  onSelectPlayer,
}: {
  bootstrap: BootstrapPayload;
  squadPlayers: Player[];
  bank: number;
  freeTransfers: number;
  rankMode: RankMode;
  simOutId: number | null;
  simInId: number | null;
  onSetSimOut: (id: number) => void;
  onSetSimIn: (id: number) => void;
  onSetFreeTransfers: (ft: number) => void;
  onApplyTransfer: (outId: number, inId: number) => void;
  onSelectPlayer: (p: Player) => void;
}) {
  const [horizon, setHorizon] = useState<1 | 3 | 5>(3);

  const outPlayer =
    squadPlayers.find((p) => p.id === simOutId) || squadPlayers[0] || bootstrap.players[0];

  const squadIds = new Set(squadPlayers.map((p) => p.id));
  const eligibleIn = useMemo(() => {
    if (!outPlayer) return [];
    const maxBudget = Number((outPlayer.price + bank).toFixed(1));
    return bootstrap.players
      .filter((p) => p.pos === outPlayer.pos && !squadIds.has(p.id) && p.price <= maxBudget + 0.001)
      .sort((a, b) => calcHorizonXp(b, rankMode, horizon) - calcHorizonXp(a, rankMode, horizon))
      .slice(0, 60);
  }, [outPlayer, bank, bootstrap.players, rankMode, horizon, squadPlayers]);

  const inPlayer = outPlayer
    ? eligibleIn.find((p) => p.id === simInId && p.pos === outPlayer.pos) ||
      eligibleIn[0] ||
      null
    : null;

  const isSamePosition = Boolean(outPlayer && inPlayer && outPlayer.pos === inPlayer.pos);
  const outXp = outPlayer ? calcHorizonXp(outPlayer, rankMode, horizon) : 0;
  const inXp = inPlayer ? calcHorizonXp(inPlayer, rankMode, horizon) : 0;
  const hitCost = freeTransfers >= 1 ? 0 : 4;
  const netGain = Number((inXp - outXp - hitCost).toFixed(1));
  const newBank =
    outPlayer && inPlayer ? Number((bank + outPlayer.price - inPlayer.price).toFixed(1)) : bank;

  const priceMovers = useMemo(() => {
    const sorted = [...bootstrap.players].sort(
      (a, b) => b.transfersInEvent - b.transfersOutEvent - (a.transfersInEvent - a.transfersOutEvent)
    );
    return {
      risers: sorted.slice(0, 5),
      fallers: sorted.slice(-5).reverse(),
    };
  }, [bootstrap.players]);

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-start">
        <div className="min-w-0">
          <h1 className="text-base sm:text-xl font-black text-white">مخطط ومحاكي الانتقالات</h1>
          <p className="text-xs text-[var(--muted)]">
            اختبر أثر الانتقال داخل نفس المركز فقط خلال {horizon} {horizon === 1 ? 'جولة' : 'جولات'} مع حساب خصم الـ <span dir="ltr" className="ltr-inline num">-4</span>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--muted)]">
            <span>المدة:</span>
            <select
              aria-label="مدة المحاكاة"
              value={horizon}
              onChange={(e) => setHorizon(Number(e.target.value) as 1 | 3 | 5)}
              className="input-dark px-2.5 text-xs font-bold text-white"
            >
              <option value={1}>جولة واحدة</option>
              <option value={3}>3 جولات</option>
              <option value={5}>5 جولات</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--muted)]">
            <span>المجانية:</span>
            <select
              aria-label="عدد الانتقالات المجانية"
              value={freeTransfers}
              onChange={(e) => onSetFreeTransfers(Number(e.target.value))}
              className="input-dark px-2.5 text-xs font-bold text-white num"
            >
              {[0, 1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n} انتقال
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Simulator */}
      <div className="surface-card p-3 sm:p-4">
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-2.5 items-start">
          <div className="min-w-0 text-start">
            <label className="text-[11px] font-bold text-[var(--muted)] block mb-1">
              بيع لاعب من فريقك (خروج)
            </label>
            <select
              value={outPlayer?.id ?? ''}
              onChange={(e) => {
                const nextOutId = Number(e.target.value);
                onSetSimOut(nextOutId);
                const nextOut = squadPlayers.find((p) => p.id === nextOutId);
                if (nextOut) {
                  const maxB = Number((nextOut.price + bank).toFixed(1));
                  const nextBestIn = bootstrap.players
                    .filter((p) => p.pos === nextOut.pos && !squadIds.has(p.id) && p.price <= maxB + 0.001)
                    .sort((a, b) => calcHorizonXp(b, rankMode, horizon) - calcHorizonXp(a, rankMode, horizon))[0];
                  onSetSimIn(nextBestIn?.id ?? null);
                }
              }}
              className="input-dark w-full px-3 text-xs sm:text-sm"
            >
              {squadPlayers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.webName} ({p.club} · {posLabelAr(p.pos)} · £{p.price.toFixed(1)}m · متوقع {calcHorizonXp(p, rankMode, horizon)})
                </option>
              ))}
            </select>
            {outPlayer && (
              <div className="flex flex-wrap items-center gap-1 mt-1.5" dir="ltr">
                {outPlayer.upcomingFixtures.slice(0, horizon).map((fx, i) => (
                  <span key={i} className={`fdr-${fx.fdr} px-1.5 py-0.5 rounded text-[10px] font-bold`}>
                    {fx.opponentShort}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="text-center text-[var(--muted)] font-black text-base -rotate-90 md:rotate-0 md:mt-7 leading-none">
            ←
          </div>

          <div className="min-w-0 text-start">
            <label className="text-[11px] font-bold text-[var(--muted)] flex items-center justify-between gap-2 mb-1">
              <span>شراء بديل ضمن الميزانية (دخول)</span>
              {outPlayer && (
                <span className="text-[#10B981]">نفس المركز: {posLabelAr(outPlayer.pos)}</span>
              )}
            </label>
            <select
              value={inPlayer?.id ?? ''}
              onChange={(e) => onSetSimIn(Number(e.target.value))}
              disabled={eligibleIn.length === 0}
              className="input-dark w-full px-3 text-xs sm:text-sm disabled:opacity-60"
            >
              {eligibleIn.length === 0 ? (
                <option value="">لا يوجد بديل بنفس المركز ضمن الميزانية</option>
              ) : (
                eligibleIn.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.webName} ({p.club} · {posLabelAr(p.pos)} · £{p.price.toFixed(1)}m · متوقع {calcHorizonXp(p, rankMode, horizon)})
                  </option>
                ))
              )}
            </select>
            {inPlayer && (
              <div className="flex flex-wrap items-center gap-1 mt-1.5" dir="ltr">
                {inPlayer.upcomingFixtures.slice(0, horizon).map((fx, i) => (
                  <span key={i} className={`fdr-${fx.fdr} px-1.5 py-0.5 rounded text-[10px] font-bold`}>
                    {fx.opponentShort}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Impact Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
          <div className="surface-sub p-3 min-w-0">
            <div className="text-[11px] text-[var(--muted)]">صافي النقاط المتوقعة ({horizon} {horizon === 1 ? 'جولة' : 'جولات'})</div>
            <div
              dir="ltr"
              className={`num font-black text-lg sm:text-xl mt-0.5 text-start ${
                netGain > 0 ? 'text-[var(--accent)]' : 'text-[var(--red)]'
              }`}
            >
              {netGain >= 0 ? `+${netGain}` : netGain}
            </div>
          </div>
          <div className="surface-sub p-3 min-w-0">
            <div className="text-[11px] text-[var(--muted)]">التكلفة / الخصم</div>
            <div className="num font-black text-lg sm:text-xl text-white mt-0.5">
              {hitCost === 0 ? 'مجاني (0)' : '-4 نقاط'}
            </div>
          </div>
          <div className="surface-sub p-3 min-w-0">
            <div className="text-[11px] text-[var(--muted)]">البنك بعد الصفقة</div>
            <div
              dir="ltr"
              className={`num font-black text-lg sm:text-xl mt-0.5 text-start ${
                newBank >= 0 ? 'text-[var(--gold)]' : 'text-[var(--red)]'
              }`}
            >
              £{newBank.toFixed(1)}m
            </div>
          </div>
          <div className="surface-sub p-2.5 flex items-center justify-center min-w-0">
            <button
              disabled={!outPlayer || !inPlayer || !isSamePosition || newBank < -0.01}
              onClick={() => outPlayer && inPlayer && isSamePosition && onApplyTransfer(outPlayer.id, inPlayer.id)}
              className="btn-accent px-3 text-xs w-full inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Check size={15} />
              تطبيق على فريقي
            </button>
          </div>
        </div>
      </div>

      {/* Price Radar + Schedule Alerts */}
      <div className="grid lg:grid-cols-2 gap-3">
        <div className="surface-card p-4 min-w-0">
          <h3 className="font-bold text-sm mb-3">رادار تغيّر الأسعار الحي</h3>
          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-[var(--accent)] font-bold mb-1.5">أعلى طلب شراء (مرشح للارتفاع)</div>
              <div className="space-y-1.5">
                {priceMovers.risers.map((p) => {
                  const sig = calcPriceSignal(p);
                  return (
                    <button
                      key={p.id}
                      onClick={() => onSelectPlayer(p)}
                      className="surface-sub w-full p-2 flex items-center justify-between text-start hover:border-[var(--accent)]/40"
                    >
                      <span className="font-bold">
                        {p.webName}{' '}
                        <span dir="ltr" className="text-[var(--muted)] latin bidi-isolate">£{p.price.toFixed(1)}</span>
                      </span>
                      <span dir="ltr" className="num text-[var(--accent)] font-bold">
                        +{formatNumberCompact(sig.netTransfers)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[var(--red)] font-bold mb-1.5">أعلى ضغط بيع (مرشح للهبوط)</div>
              <div className="space-y-1.5">
                {priceMovers.fallers.map((p) => {
                  const sig = calcPriceSignal(p);
                  return (
                    <button
                      key={p.id}
                      onClick={() => onSelectPlayer(p)}
                      className="surface-sub w-full p-2 flex items-center justify-between text-start hover:border-[var(--red)]/40"
                    >
                      <span className="font-bold">
                        {p.webName}{' '}
                        <span dir="ltr" className="text-[var(--muted)] latin bidi-isolate">£{p.price.toFixed(1)}</span>
                      </span>
                      <span dir="ltr" className="num text-[var(--red)] font-bold">
                        {formatNumberCompact(sig.netTransfers)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="surface-card p-4">
          <h3 className="font-bold text-sm mb-3 flex items-center gap-1.5">
            <Award size={16} className="text-[var(--gold)]" />
            تخطيط الرقائق والجولات الخاصة
          </h3>
          {bootstrap.scheduleAlerts.length > 0 ? (
            <div className="space-y-2 text-xs">
              {bootstrap.scheduleAlerts.slice(0, 4).map((al, i) => (
                <div key={i} className="surface-sub p-2.5 flex items-center justify-between">
                  <span className="font-bold">
                    الجولة {al.gw} · {al.type === 'DGW' ? 'جولة مزدوجة (مباراتان)' : 'جولة فارغة (بلا مباراة)'}
                  </span>
                  <span className="latin text-[var(--muted)]">{al.teams.join(', ')}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2 text-xs text-[var(--muted)] leading-6">
              <div className="surface-sub p-2.5">
                <b className="text-white">Wildcard:</b> فعّلها عند تزامن تأرجح 4+ أندية في الجدول أو
                إصابات متعددة (قبل فترات الدبل).
              </div>
              <div className="surface-sub p-2.5">
                <b className="text-white">Bench Boost / Triple Captain:</b> احتفظ بهما لأكبر Double
                Gameweek مسجلة في النصف الثاني من الموسم.
              </div>
              <div className="surface-sub p-2.5">
                <b className="text-white">Free Hit:</b> مثالية لجولات الكأس الفارغة (BGW) حين تغيب
                6+ أندية كبرى.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
