import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ChevronLeft,
  Crown,
  ExternalLink,
  Flame,
  Newspaper,
  Sparkles,
  Target,
  UserCheck,
  UserX,
  Users,
  Wand2,
} from 'lucide-react';
import type {
  BootstrapPayload,
  OptimalSquadResult,
  Player,
  RankMode,
  TransferRecommendation,
} from '../types/fpl';
import { calcPlayerXp } from '../utils/fplEngine';
import { apiFetch } from '../utils/apiClient';
import { DeadlineCountdown } from './DeadlineCountdown';
import type { EngineSection } from './IntelligenceCenterPanel';

const ENGINE_CARDS: Array<{
  id: EngineSection;
  num: number;
  title: string;
  desc: string;
  accent: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'optimizer',
    num: 1,
    title: 'محسّن التشكيلة',
    desc: 'خطة 3 جولات ضمن الميزانية',
    accent: 'text-[#10B981]',
    icon: <Wand2 size={15} />,
  },
  {
    id: 'matches',
    num: 2,
    title: 'احتمالات المباريات',
    desc: 'الفوز والـ xG والكلين شيت',
    accent: 'text-[#60A5FA]',
    icon: <Target size={15} />,
  },
  {
    id: 'live',
    num: 3,
    title: 'المركز الحي',
    desc: 'نتائج ونقاط الجولة المباشرة',
    accent: 'text-[#F59E0B]',
    icon: <Activity size={15} />,
  },
  {
    id: 'rivals',
    num: 4,
    title: 'المنافسون والدوري',
    desc: 'تحليل الدوري والملكية الفعلية',
    accent: 'text-[#A78BFA]',
    icon: <Users size={15} />,
  },
  {
    id: 'breakout',
    num: 5,
    title: 'كاشف التوهّج',
    desc: 'مرشحو الانفجار الهجومي',
    accent: 'text-[#FB923C]',
    icon: <Flame size={15} />,
  },
  {
    id: 'news',
    num: 6,
    title: 'أخبار الجاهزية',
    desc: 'إصابات وغيابات موثقة بالمصدر',
    accent: 'text-[#F87171]',
    icon: <Newspaper size={15} />,
  },
];

interface SeasonLeaderboardRow {
  key?: string;
  label?: string;
  avgSeasonPts?: number;
  avgGwPts?: number;
  avgCaptainBonusPts?: number;
  avgTransfers?: number;
  avgHitsCost?: number;
}

interface SeasonReportLite {
  seasonsEvaluated?: string[];
  totalEvaluatedGws?: number;
  leaderboard?: SeasonLeaderboardRow[];
  monteCarloSensitivity?: {
    conservative?: { mean?: number; q05?: number; q95?: number };
    baseline?: { mean?: number; q05?: number; q95?: number };
    aggressive?: { mean?: number; q05?: number; q95?: number };
  };
}

export function TodayView({
  bootstrap,
  squadPlayers,
  starterIds,
  captainId,
  bank,
  freeTransfers,
  rankMode,
  optimalXi,
  topTransfers,
  hasLinkedEntry,
  fplConnected,
  onSelectPlayer,
  onSetCaptain,
  onGoToTeam,
  onGoToScout,
  onGoToFixtures,
  onConnectFplAccount,
  onApplyTransfersInFpl,
  onOpenEngine,
}: {
  bootstrap: BootstrapPayload;
  squadPlayers: Player[];
  starterIds: number[];
  captainId: number;
  bank: number;
  freeTransfers: number;
  rankMode: RankMode;
  optimalXi: OptimalSquadResult | null;
  topTransfers: TransferRecommendation[];
  hasLinkedEntry: boolean;
  fplConnected: boolean;
  onSelectPlayer: (p: Player) => void;
  onSetCaptain: (playerId: number) => void;
  onGoToTeam: (triggerCompare?: boolean) => void;
  onGoToScout: (queryOrFilter?: string) => void;
  onGoToFixtures: () => void;
  onConnectFplAccount: () => void;
  onApplyTransfersInFpl: () => void;
  onOpenEngine?: (engine: EngineSection) => void;
}) {
  const [seasonReport, setSeasonReport] = useState<SeasonReportLite | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/season-decision/report')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: SeasonReportLite | null) => {
        if (!cancelled && data) setSeasonReport(data);
      })
      .catch(() => {
        // Silent fallback — card renders basic chip readiness without blocking /today
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const targetEvent = useMemo(() => {
    return (
      bootstrap.events.find((e) => e.isNext) ||
      bootstrap.events.find((e) => e.isCurrent) ||
      bootstrap.events[0] ||
      null
    );
  }, [bootstrap.events]);

  const starters = useMemo(() => {
    const map = new Map(squadPlayers.map((p) => [p.id, p]));
    return starterIds.map((id) => map.get(id)).filter((p): p is Player => Boolean(p));
  }, [squadPlayers, starterIds]);

  const teamXp = useMemo(() => {
    let total = 0;
    for (const p of starters) {
      const mult = p.id === captainId ? 2 : 1;
      total += calcPlayerXp(p, rankMode) * mult;
    }
    return Number(total.toFixed(1));
  }, [starters, captainId, rankMode]);

  const optimizedXp = optimalXi ? Number(optimalXi.totalXp.toFixed(1)) : null;
  const xpGainPotential =
    optimizedXp !== null ? Number((optimizedXp - teamXp).toFixed(1)) : 0;

  // Side-by-side Card 1: Best Captain
  const bestCaptain = useMemo(() => {
    if (optimalXi?.captain) return optimalXi.captain;
    const sorted = [...starters].sort(
      (a, b) => calcPlayerXp(b, rankMode) - calcPlayerXp(a, rankMode)
    );
    return sorted[0] || null;
  }, [optimalXi, starters, rankMode]);

  const bestCaptainXp = bestCaptain ? calcPlayerXp(bestCaptain, rankMode) : 0;
  const isCurrentCaptainBest = bestCaptain ? bestCaptain.id === captainId : false;

  // Top Transfer Decision
  const topTransfer = topTransfers[0] || null;

  // Side-by-side Card 2: Top Alert (Injury / DGW)
  const alertDecision = useMemo(() => {
    const flagged = squadPlayers
      .filter(
        (p) =>
          (p.chanceOfPlaying !== null && p.chanceOfPlaying < 75) ||
          p.status === 'i' ||
          p.status === 'd' ||
          p.status === 's' ||
          p.status === 'u'
      )
      .sort((a, b) => {
        const aStarter = starterIds.includes(a.id) ? 0 : 1;
        const bStarter = starterIds.includes(b.id) ? 0 : 1;
        if (aStarter !== bStarter) return aStarter - bStarter;
        return (a.chanceOfPlaying ?? 50) - (b.chanceOfPlaying ?? 50);
      });

    if (flagged.length > 0) {
      const p = flagged[0];
      return {
        kind: 'injury' as const,
        player: p,
        title: `إصابة: ${p.webName}`,
        subtitle:
          p.news?.trim() ||
          (p.chanceOfPlaying !== null
            ? `جاهزية ${p.chanceOfPlaying}% · راجع بديلاً`
            : 'حالة غير مؤكدة قبل الإغلاق'),
        actionLabel: 'بحث بديل',
      };
    }

    const nextGw = targetEvent?.id ?? bootstrap.currentGw;
    const counts = new Map<number, number>();
    for (const f of bootstrap.fixtures) {
      if (f.event === nextGw) {
        counts.set(f.teamH, (counts.get(f.teamH) || 0) + 1);
        counts.set(f.teamA, (counts.get(f.teamA) || 0) + 1);
      }
    }
    const dgwTeamIds = Array.from(counts.entries())
      .filter(([, c]) => c >= 2)
      .map(([teamId]) => teamId);

    if (dgwTeamIds.length > 0) {
      const dgwTeams = dgwTeamIds
        .map((id) => bootstrap.teams.find((t) => t.id === id)?.shortName)
        .filter(Boolean)
        .join(' · ');
      return {
        kind: 'dgw' as const,
        player: null,
        title: `جولة مزدوجة GW${nextGw}`,
        subtitle: `فرق تلعب مباراتين: ${dgwTeams}`,
        actionLabel: 'فحص الجولة',
      };
    }

    const squadTop = [...squadPlayers].sort(
      (a, b) => calcPlayerXp(b, rankMode) - calcPlayerXp(a, rankMode)
    )[0];
    return {
      kind: 'clear' as const,
      player: squadTop || null,
      title: 'الفريق جاهز بالكامل',
      subtitle: squadTop
        ? `لا إصابات حرجة · الأعلى: ${squadTop.webName}`
        : 'لا توجد تنبيهات حرجة الآن',
      actionLabel: 'فحص الجولة',
    };
  }, [squadPlayers, starterIds, bootstrap.fixtures, bootstrap.teams, bootstrap.currentGw, targetEvent, rankMode]);

  // DoctorFPL-style Ranked Cards (top 3 high-xP standout picks)
  const topStandouts = useMemo(() => {
    return [...bootstrap.players]
      .sort((a, b) => calcPlayerXp(b, rankMode) - calcPlayerXp(a, rankMode))
      .slice(0, 3)
      .map((p) => ({
        player: p,
        xp: calcPlayerXp(p, rankMode),
        nextFx: p.upcomingFixtures[0] || null,
      }));
  }, [bootstrap.players, rankMode]);

  const bestStrategy = useMemo(() => {
    const rows = seasonReport?.leaderboard || [];
    if (rows.length === 0) return null;
    return rows.slice().sort((a, b) => (b.avgSeasonPts ?? 0) - (a.avgSeasonPts ?? 0))[0] || null;
  }, [seasonReport]);

  const mcBaseline =
    seasonReport?.monteCarloSensitivity?.baseline ||
    seasonReport?.monteCarloSensitivity?.conservative ||
    null;

  return (
    <div className="space-y-2.5" dir="rtl">
      {/* 1. Top Hero Card: Deadline + Expected Points + FPL Connection State */}
      <section className="surface-card hero-card p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--muted)]">
            <span dir="ltr" className="num bidi-isolate text-white font-black text-sm">
              GW{targetEvent?.id ?? bootstrap.currentGw}
            </span>
            <span className="text-white/25">·</span>
            <span
              className={`inline-flex items-center gap-1 font-bold ${
                fplConnected ? 'text-[#10B981]' : 'text-[var(--muted)]'
              }`}
            >
              {fplConnected ? <UserCheck size={13} /> : <UserX size={13} />}
              <span>{fplConnected ? 'متصل بحساب FPL' : hasLinkedEntry ? 'فريقك مربوط' : 'غير متصل'}</span>
            </span>
          </div>
          <div className="text-sm sm:text-base font-black">
            <DeadlineCountdown deadline={targetEvent?.deadlineTime} />
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2.5">
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-[var(--muted)]">
              النقاط المتوقعة لتشكيلتك
            </div>
            <div className="flex items-baseline gap-2.5">
              <span
                dir="ltr"
                className="num bidi-isolate text-4xl font-black text-white tabular-nums tracking-tight leading-none"
              >
                {teamXp.toFixed(1)}
              </span>
              <span className="text-base font-black text-[#10B981]">xP</span>
              {xpGainPotential > 0.2 && (
                <span className="text-xs font-black text-[#F59E0B] tabular-nums" dir="ltr">
                  (+{xpGainPotential.toFixed(1)})
                </span>
              )}
            </div>
            <div className="text-xs text-[var(--muted)] pt-0.5">
              البنك:{' '}
              <span dir="ltr" className="num bidi-isolate text-slate-100 font-bold">
                £{bank.toFixed(1)}m
              </span>
              <span className="mx-2 text-white/20">/</span>
              التبديلات المجانية:{' '}
              <span className="num text-slate-100 font-bold">{freeTransfers}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => onGoToTeam(true)}
              className="btn-accent flex-1 sm:flex-none px-5 text-sm font-black inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Wand2 size={15} />
              <span>تحسين التشكيلة</span>
            </button>
            {!fplConnected && !hasLinkedEntry && (
            <button
              type="button"
              onClick={onConnectFplAccount}
              className="btn-ghost flex-1 sm:flex-none px-4 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <ExternalLink size={14} className="text-[#10B981]" />
              <span>دخول بحساب FPL</span>
            </button>
            )}
          </div>
        </div>
      </section>

      {/* 2. Row of 2 Side-by-Side Cards: Best Captain / Top Alert */}
      <section className="grid grid-cols-2 gap-2">
        {/* Card A: Best Captain */}
        <article className="surface-card p-3 flex flex-col justify-between gap-2 min-w-0">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#F59E0B]">
              <Crown size={15} className="shrink-0" />
              <span>أفضل كابتن</span>
            </div>
            {bestCaptain ? (
              <button
                type="button"
                onClick={() => onSelectPlayer(bestCaptain)}
                className="text-start w-full group cursor-pointer space-y-1"
              >
                <div
                  dir="ltr"
                  className="latin bidi-isolate text-lg sm:text-xl font-black text-white group-hover:text-[#10B981] transition truncate"
                >
                  {bestCaptain.webName}
                </div>
                <div
                  dir="ltr"
                  className="num bidi-isolate text-lg sm:text-2xl font-black text-[#10B981] tabular-nums leading-tight"
                >
                  {(bestCaptainXp * 2).toFixed(1)}{' '}
                  <span className="text-[11px] font-bold text-[var(--muted)]">xP ×2</span>
                </div>
                {bestCaptain.upcomingFixtures[0] && (
                  <div className="pt-1">
                    <span
                      dir="ltr"
                      className={`fdr-${bestCaptain.upcomingFixtures[0].fdr} inline-block rounded-md px-2 py-0.5 text-[10.5px] font-bold latin`}
                    >
                      {bestCaptain.upcomingFixtures[0].opponentShort} (
                      {bestCaptain.upcomingFixtures[0].isHome ? 'H' : 'A'})
                    </span>
                  </div>
                )}
              </button>
            ) : (
              <p className="text-xs text-[var(--muted)]">غير متاح حالياً</p>
            )}
          </div>

          {bestCaptain && (
            <div className="pt-2.5 border-t border-white/[0.07]">
              {isCurrentCaptainBest ? (
                <span className="text-[11.5px] font-bold text-[#10B981]">
                  معيّن كقائد حالياً
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onSetCaptain(bestCaptain.id)}
                  className="text-xs font-bold text-[#F59E0B] hover:underline min-h-[36px] inline-flex items-center cursor-pointer"
                >
                  تعيين الآن
                </button>
              )}
            </div>
          )}
        </article>

        {/* Card B: Top Alert (Injury / DGW / Readiness) */}
        <article className="surface-card p-3 flex flex-col justify-between gap-2 min-w-0">
          <div className="space-y-2">
            <div
              className={`flex items-center gap-1.5 text-xs font-bold ${
                alertDecision.kind === 'injury'
                  ? 'text-[#F87171]'
                  : alertDecision.kind === 'dgw'
                  ? 'text-[#60A5FA]'
                  : 'text-[#10B981]'
              }`}
            >
              <AlertTriangle size={15} className="shrink-0" />
              <span>
                {alertDecision.kind === 'injury'
                  ? 'تنبيه جاهزية'
                  : alertDecision.kind === 'dgw'
                  ? 'جولة مزدوجة'
                  : 'أبرز تنبيه'}
              </span>
            </div>
            <div className="space-y-1">
              <div className="text-base sm:text-lg font-black text-white leading-snug line-clamp-2">
                {alertDecision.title}
              </div>
              <p className="text-[11.5px] sm:text-xs text-[var(--muted)] leading-relaxed line-clamp-2">
                {alertDecision.subtitle}
              </p>
            </div>
          </div>

          <div className="pt-2.5 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={() =>
                alertDecision.kind === 'injury' && alertDecision.player
                  ? onGoToScout(alertDecision.player.pos)
                  : onGoToFixtures()
              }
              className={`text-xs font-bold hover:underline min-h-[36px] inline-flex items-center gap-1 cursor-pointer ${
                alertDecision.kind === 'injury' ? 'text-[#F87171]' : 'text-[#60A5FA]'
              }`}
            >
              <span>{alertDecision.actionLabel}</span>
              <ChevronLeft size={14} />
            </button>
          </div>
        </article>
      </section>

      {/* 3. Compact Decision List (Top Transfer + Quick FPL Action) */}
      <section className="surface-card overflow-hidden divide-y divide-white/[0.07]">
        <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold text-[var(--muted)]">قائمة القرارات المختصرة</h2>
          <button
            type="button"
            onClick={onApplyTransfersInFpl}
            className="text-xs font-bold text-[#10B981] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <span>تطبيق التبديلات في FPL</span>
            <ExternalLink size={12} />
          </button>
        </div>

        {/* Row 1: Top Transfer */}
        <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#10B981]/12 border border-[#10B981]/30 grid place-items-center text-[#10B981] shrink-0">
              <ArrowLeftRight size={16} />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-[var(--muted)]">أبرز تبديل مقترح</div>
              {topTransfer ? (
                <div className="text-sm sm:text-base font-black text-white truncate" dir="ltr">
                  <span className="text-[#F87171]">{topTransfer.outPlayer.webName}</span>
                  <span className="mx-1.5 text-[var(--muted)]">→</span>
                  <span className="text-[#10B981]">{topTransfer.inPlayer.webName}</span>
                </div>
              ) : (
                <div className="text-sm font-bold text-slate-200">التشكيلة متوازنة الآن</div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {topTransfer && (
              <span
                dir="ltr"
                className="num bidi-isolate text-sm font-black text-[#10B981] tabular-nums"
              >
                {topTransfer.netXpHorizon >= 0 ? '+' : ''}
                {topTransfer.netXpHorizon.toFixed(1)} xP
              </span>
            )}
            <button
              type="button"
              onClick={() => onGoToTeam(true)}
              className="btn-ghost px-3 min-h-[38px] text-xs font-bold"
            >
              مقارنة
            </button>
          </div>
        </div>

      </section>

      {/* 3b. The 6 Analytical Engines Quick Hub */}
      {onOpenEngine && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-black text-white">الميزات التحليلية الـ 6</h2>
            <button
              type="button"
              onClick={() => onOpenEngine('optimizer')}
              className="text-[11px] font-bold text-[#10B981] hover:underline cursor-pointer"
            >
              فتح الكل
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {ENGINE_CARDS.map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => onOpenEngine(card.id)}
                className="surface-card p-3 text-start hover:border-[#10B981]/45 transition cursor-pointer flex flex-col gap-1.5 min-w-0"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className={`${card.accent} inline-flex items-center gap-1.5`}>
                    {card.icon}
                    <span className="text-[10.5px] font-black num bg-white/[0.07] px-1.5 py-0.5 rounded-md">
                      {card.num}
                    </span>
                  </span>
                  <ChevronLeft size={14} className="text-[var(--muted)] shrink-0" />
                </div>
                <div className="text-xs font-black text-white truncate">{card.title}</div>
                <div className="text-[10.5px] text-[var(--muted)] leading-snug line-clamp-1">
                  {card.desc}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 4. DoctorFPL-inspired Ranked Cards & Compact Chips/Season Strategy */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-bold text-[var(--muted)]">الأعلى تصنيفاً هذه الجولة</h2>
          <button
            type="button"
            onClick={() => onGoToScout()}
            className="text-xs font-bold text-[#10B981] hover:underline cursor-pointer"
          >
            عرض الكل
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5">
          {topStandouts.map(({ player, xp, nextFx }, idx) => (
            <button
              key={player.id}
              type="button"
              onClick={() => onSelectPlayer(player)}
              className="surface-card p-3 sm:p-4 text-start hover:border-[#10B981]/45 transition cursor-pointer flex flex-col justify-between gap-2 min-w-0"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10.5px] font-black text-[#F59E0B] num">#{idx + 1}</span>
                <span dir="ltr" className="text-[10.5px] text-[var(--muted)] latin font-bold">
                  {player.club}
                </span>
              </div>
              <div
                dir="ltr"
                className="latin bidi-isolate text-xs sm:text-sm font-black text-white truncate"
              >
                {player.webName}
              </div>
              <div className="flex items-end justify-between gap-1">
                <span
                  dir="ltr"
                  className="num bidi-isolate text-base sm:text-lg font-black text-[#10B981] tabular-nums leading-none"
                >
                  {xp.toFixed(1)}
                </span>
                {nextFx && (
                  <span
                    dir="ltr"
                    className={`fdr-${nextFx.fdr} rounded px-1.5 py-0.5 text-[9.5px] font-bold latin leading-none`}
                  >
                    {nextFx.opponentShort}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>

        {/* Compact Chips & Season Strategy Card */}
        <details className="surface-card p-3 space-y-2">
          <summary className="flex flex-wrap items-center justify-between gap-2 cursor-pointer">
            <div className="flex items-center gap-2">
              <Sparkles size={15} className="text-[#10B981] shrink-0" />
              <h3 className="text-sm font-black text-white">بطاقة الرقائق وخطة الموسم</h3>
            </div>
            {seasonReport?.totalEvaluatedGws && (
              <span className="text-[11px] text-[var(--muted)] tabular-nums">
                {seasonReport.totalEvaluatedGws} جولة · {seasonReport.seasonsEvaluated?.length ?? 6} مواسم
              </span>
            )}
          </summary>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-2">
            <div className="surface-sub p-3 space-y-1">
              <div className="text-[var(--muted)]">أفضل استراتيجية</div>
              <div className="font-bold text-white truncate">
                {bestStrategy?.label || 'FPL EDGE + Tactical (h=2)'}
              </div>
              {bestStrategy?.avgSeasonPts && (
                <div className="text-[11px] text-[#10B981] tabular-nums">
                  متوسط {Math.round(bestStrategy.avgSeasonPts)} نقطة/موسم
                </div>
              )}
            </div>

            <div className="surface-sub p-3 space-y-1">
              <div className="text-[var(--muted)]">نطاق نهاية الموسم</div>
              {mcBaseline?.q05 && mcBaseline?.q95 ? (
                <>
                  <div className="font-bold text-white tabular-nums" dir="ltr">
                    {Math.round(mcBaseline.q05)} – {Math.round(mcBaseline.q95)} pts
                  </div>
                  <div className="text-[11px] text-[var(--muted)] tabular-nums">
                    متوسط {mcBaseline.mean ? Math.round(mcBaseline.mean) : '—'}
                  </div>
                </>
              ) : (
                <div className="font-bold text-slate-200">حافظ على التبديلات للـ DGW</div>
              )}
            </div>

            <div className="surface-sub p-3 space-y-1">
              <div className="text-[var(--muted)]">توصية الرقائق</div>
              <div className="font-bold text-slate-100">
                {alertDecision.kind === 'dgw'
                  ? 'راقب Triple Captain / Bench Boost'
                  : 'احتفظ بالرقائق لـ DGW/BGW'}
              </div>
              <div className="text-[11px] text-[var(--muted)]">
                خصم مثالي: {bestStrategy?.avgHitsCost ?? 0} نقطة/موسم
              </div>
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}
