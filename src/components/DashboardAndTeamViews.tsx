// FPL EDGE — Dashboard, My Team, Explorer & Transfers Views
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  Check,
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
}) {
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

  const topXpPlayers = useMemo(
    () =>
      [...bootstrap.players]
        .filter((p) => p.minutes >= 90)
        .sort((a, b) => getModeRankScore(b, rankMode, 1) - getModeRankScore(a, rankMode, 1))
        .slice(0, 3),
    [bootstrap.players, rankMode]
  );

  const captainXp = captain ? calcPlayerXp(captain, rankMode) : 0;
  const captainRange = captain ? calcFloorCeiling(captain, rankMode) : { floor: 0, ceiling: 0, ceilingPts: 0 };

  return (
    <div className="space-y-4">
      {/* Page Sub-Tabs (Overview + Season History) */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => onSetSubTab('overview')}
          className={`btn-ghost px-3.5 min-h-[38px] text-xs inline-flex items-center gap-1.5 ${
            subTab === 'overview' ? 'active' : ''
          }`}
        >
          <LayoutDashboard size={14} />
          لوحة القرار والقيادة
        </button>
        <button
          onClick={() => onSetSubTab('history')}
          className={`btn-ghost px-3.5 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            subTab === 'history' ? 'active' : ''
          }`}
        >
          <History size={14} />
          سجل المواسم والرقائق
        </button>
      </div>

      {subTab === 'history' ? (
        historySlot
      ) : (
        <>
          {/* Manager / Benchmark Banner */}
          <div className="surface-card p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] sm:text-xs text-[var(--muted)] truncate">
            {manager
              ? `${manager.profile.name} · ${manager.profile.playerName} · رقم الفريق #${manager.profile.id}`
              : `الموسم ${bootstrap.seasonLabel} · الحالية: الجولة ${bootstrap.currentGw} · القادمة: الجولة ${bootstrap.nextGw}`}
          </div>
          <h1 className="text-lg sm:text-2xl font-black mt-0.5 leading-snug">
            {manager
              ? `لوحة القيادة · الترتيب العالمي #${manager.profile.overallRank?.toLocaleString() ?? 'غير متوفر'}`
              : 'لوحة القيادة الرئيسية · قرار الجولة'}
          </h1>
          <p className="text-xs text-[var(--muted)] mt-0.5">
            الهدف: تعظيم النقاط المتوقعة عبر أسلوب{' '}
            <span className="text-[var(--accent)] font-bold">{RANK_MODE_LABELS[rankMode].label}</span>
          </p>
        </div>
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={onOpenConnectModal}
            className="btn-accent px-4 py-2.5 sm:py-2 text-xs sm:text-sm inline-flex items-center justify-center gap-1.5"
          >
            <Link2 size={15} />
            {manager ? 'تغيير حساب فانتازي' : 'ربط فريقي (رقم الفريق)'}
          </button>
          <button
            onClick={() => onNavigate('optimizer')}
            className="btn-ghost px-4 py-2.5 sm:py-2 text-xs sm:text-sm inline-flex items-center justify-center gap-1.5"
          >
            <Sparkles size={15} />
            بناء التشكيلة المثالية
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="surface-card p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-[var(--muted)] truncate">
            {manager ? 'إجمالي نقاطك' : `متوسط الجولة ${lastEv?.id ?? bootstrap.currentGw}`}
          </div>
          <div className="num font-black text-xl sm:text-2xl text-white mt-1 truncate">
            {manager
              ? manager.profile.overallPoints.toLocaleString()
              : lastEv && lastEv.averageEntryScore > 0
              ? `${lastEv.averageEntryScore} نقطة`
              : 'قيد الانتظار'}
          </div>
          <div className="text-[11px] sm:text-xs text-[var(--muted)] mt-1 truncate">
            {manager
              ? `الجولة ${manager.profile.currentGw}: ${manager.profile.eventPoints} نقطة`
              : lastEv && lastEv.highestScore > 0
              ? `الأعلى في الجولة: ${lastEv.highestScore} نقطة`
              : 'الأعلى في الجولة: قيد الانتظار'}
          </div>
        </div>

        <div className="surface-card p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-[var(--muted)] truncate inline-flex items-center">
            النقاط المتوقعة (الجولة {bootstrap.nextGw})
            <InfoHint
              title="النقاط المتوقعة (xP)"
              text="إجمالي النقاط المتوقعة لأفضل 11 لاعباً مع القائد في الجولة القادمة."
            />
          </div>
          <div className="num font-black text-xl sm:text-2xl text-[var(--accent)] mt-1">
            {optimalXi ? optimalXi.totalXp : '—'}
          </div>
          <div className="text-[11px] sm:text-xs text-[var(--muted)] mt-1 truncate">
            خطة <span dir="ltr" className="num bidi-isolate">{optimalXi?.formation ?? '3-4-3'}</span> · القائد {captain?.webName}
          </div>
        </div>

        <div className="surface-card p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-[var(--muted)] truncate">الميزانية والانتقالات المجانية</div>
          <div dir="ltr" className="num font-black text-xl sm:text-2xl text-[var(--gold)] mt-1 text-start">
            £{(squadCost + bank).toFixed(1)}m
          </div>
          <div className="text-[11px] sm:text-xs text-[var(--muted)] mt-1 truncate">
            البنك <span dir="ltr" className="num bidi-isolate">£{bank.toFixed(1)}m</span> ·{' '}
            <span className="num text-white font-bold">{freeTransfers} انتقال مجاني</span>
          </div>
        </div>

        <div className="surface-card p-3 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-xs text-[var(--muted)] truncate">الموعد النهائي القادم</div>
          <div className="num font-black text-lg sm:text-xl text-white mt-1">
            الجولة {bootstrap.nextGw} القادمة
          </div>
          <div className="text-[11px] sm:text-xs text-[var(--muted)] mt-1 num truncate">
            {bootstrap.nextDeadline
              ? new Date(bootstrap.nextDeadline).toLocaleString('en-GB', {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : 'مجدول قريباً'}
          </div>
        </div>
      </div>

      {/* Live ESPN Scoreboard Strip (Clean Match Cards without raw event IDs or misleading 99% confidence) */}
      {bootstrap.espnMatches.length > 0 && (
        <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-white">
                مباريات الدوري الإنجليزي الممتاز
              </h3>
              <div className="text-[11px] text-[var(--muted)] mt-0.5 flex flex-wrap items-center gap-2">
                <span>تحقق مباشر للنتائج وسلسلة آخر 5 مباريات لكل فريق</span>
                <span className="hidden sm:inline">·</span>
                <span className="inline-flex items-center gap-1.5 text-[10.5px]">
                  <span className="w-2 h-2 rounded-full bg-[#00E68C] inline-block" /> فوز
                  <span className="w-2 h-2 rounded-full bg-[#F59E0B] inline-block ms-1" /> تعادل
                  <span className="w-2 h-2 rounded-full bg-[#FF5C72] inline-block ms-1" /> خسارة
                </span>
              </div>
            </div>
            <button
              onClick={onOpenDataHealth}
              className="btn-ghost px-3 py-1.5 text-xs text-[var(--accent)] font-bold whitespace-nowrap shrink-0"
            >
              صحة البيانات والمصادر
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {bootstrap.espnMatches.map((m) => {
              const isScheduled = m.normalizedStatus === 'scheduled';
              const isLive = m.normalizedStatus === 'live';
              const isFinished = m.normalizedStatus === 'finished';
              const kickoffLabel = m.date
                ? new Date(m.date).toLocaleString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';

              return (
                <button
                  key={m.id || `${m.home}-${m.away}`}
                  onClick={() =>
                    onInspectEspnMatch ? onInspectEspnMatch(m.espnEventId) : onOpenDataHealth()
                  }
                  className={`surface-sub px-3 py-2.5 text-start hover:border-[var(--accent)]/50 transition space-y-2 ${
                    m.hasDiscrepancy ? 'border-[var(--amber)]/50' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span
                      className={`font-bold ${
                        isLive
                          ? 'text-[var(--accent)]'
                          : isFinished
                          ? 'text-slate-300'
                          : m.normalizedStatus === 'postponed' || m.normalizedStatus === 'cancelled'
                          ? 'text-[var(--red)]'
                          : 'text-[#4EA8FF]'
                      }`}
                    >
                      {isLive
                        ? 'مباشر الآن'
                        : isFinished
                        ? 'انتهت'
                        : isScheduled
                        ? 'قبل الانطلاق'
                        : m.status}
                    </span>
                    <span dir="ltr" className="num text-[10px] text-[var(--muted)]">
                      {kickoffLabel}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1 text-xs font-bold num" dir="ltr">
                    <span className="text-white truncate">{m.home}</span>
                    {isScheduled || m.homeScoreNum === null || m.awayScoreNum === null ? (
                      <span className="text-[10.5px] font-bold text-[#4EA8FF] shrink-0 px-1.5 py-0.5 rounded bg-[#4EA8FF]/10">
                        vs
                      </span>
                    ) : (
                      <span className="text-[var(--accent)] font-black shrink-0">
                        {m.homeScore} - {m.awayScore}
                      </span>
                    )}
                    <span className="text-white truncate">{m.away}</span>
                  </div>

                  {(m.homeForm || m.awayForm || isScheduled) && (
                    <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-white/[0.06] text-[10px] text-[var(--muted)]">
                      <FormDots form={m.homeForm} compact />
                      <span className="text-[10px] text-[var(--muted)] truncate">
                        {isScheduled
                          ? 'قيد الانتظار'
                          : `تطابق ${Math.round(m.fusionConfidence * 100)}%`}
                      </span>
                      <FormDots form={m.awayForm} compact />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Charts + Action Trio */}
      <div className="grid lg:grid-cols-2 gap-3">
        <div className="surface-card p-3.5 sm:p-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="font-bold text-sm">
              {manager && manager.history.length > 0
                ? 'مسار ترتيبك العالمي · Overall Rank'
                : 'متوسط النقاط وأعلى نتيجة لكل جولة'}
            </h3>
            <span className="text-xs text-[var(--muted)]">
              {manager && manager.history.length > 0 ? 'كلما انخفض المنحنى صعدت' : 'الجولة 1 ← الحالي'}
            </span>
          </div>
          {manager && manager.history.length > 0 ? (
            <LineTrendChart
              invertY
              data={manager.history.map((h) => ({
                label: `ج${h.event}`,
                value: h.overallRank || 0,
                subLabel: `${h.points} نقطة`,
              }))}
              valueFormatter={(v) => `#${formatNumberCompact(v)}`}
            />
          ) : (
            <DualBarChart
              data={completedEvents.map((e) => ({
                label: `ج${e.id}`,
                primary: e.averageEntryScore,
                secondary: e.highestScore,
              }))}
            />
          )}
        </div>

        <div className="surface-card p-3.5 sm:p-4 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h3 className="font-bold text-sm inline-flex items-center">
              أقوى اللاعبين المتوقعين — الجولة {bootstrap.nextGw} القادمة
              <InfoHint
                title="قراءة مؤشرات الترشيح"
                text="النقاط المتوقعة (xP): مجموع النقاط المتوقع للجولة. احتمال 5+: فرصة إحراز 5 نقاط فأكثر. الكابتن: درجة قيادة الفريق. الثبات: استقرار دقائق اللعب والأداء."
              />
            </h3>
            <button
              onClick={() => onNavigate('players')}
              className="text-xs text-[var(--accent)] font-bold hover:underline shrink-0"
            >
              عرض الكل
            </button>
          </div>
          <div className="divide-y divide-[var(--line)]">
            {topXpPlayers.map((p) => {
              const xp = calcPlayerXp(p, rankMode);
              const rng = calcFloorCeiling(p, rankMode);
              return (
                <button
                  key={p.id}
                  onClick={() => onSelectPlayer(p)}
                  className="w-full py-2.5 flex items-center justify-between gap-2 text-start hover:bg-white/[0.02] px-1 rounded transition"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-white truncate">
                      {p.webName}{' '}
                      <span className="text-xs text-[var(--muted)] font-normal">
                        <span className="latin">{p.club}</span> · {posLabelAr(p.pos)} ·{' '}
                        <span dir="ltr" className="num bidi-isolate">
                          £{p.price.toFixed(1)}m
                        </span>
                      </span>
                    </div>
                    <div className="text-xs text-[var(--muted)] mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span dir="ltr" className="latin bidi-isolate">{p.nextFixtureLabel}</span>
                      <span>· ملكية <span className="num">{p.selectedByPercent.toFixed(1)}%</span></span>
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="num font-black text-sm sm:text-base text-[var(--accent)]">
                      النقاط المتوقعة: {xp}
                    </div>
                    <div className="text-[10.5px] text-[var(--muted)] num">
                      {p.prediction
                        ? `احتمال 5+: ${Math.round(p.prediction.monteCarlo.p5Plus * 100)}% · الكابتن: ${p.prediction.captainScore.toFixed(1)} · الثبات: ${Math.round(p.prediction.reliabilityScore)}%`
                        : `نطاق ${rng.floor}–${rng.ceiling}`}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Decision Cards: Best Transfer + Captain + Live Alerts */}
      <div className="grid md:grid-cols-3 gap-3">
        <div className="surface-card p-4 border-[var(--gold)]/35">
          <div className="flex items-center gap-2 text-[var(--gold)] font-black text-sm">
            <ArrowLeftRight size={17} />
            أفضل انتقال مقترح لفريقك
          </div>
          {bestTransfer ? (
            <>
              <p className="mt-2.5 font-bold text-sm">
                {bestTransfer.outPlayer.webName}{' '}
                <span className="text-[var(--muted)] mx-1">←</span>{' '}
                <span className="text-[var(--accent)]">{bestTransfer.inPlayer.webName}</span>
              </p>
              <p className="text-xs text-[var(--muted)] mt-1 leading-5">
                صافي النقاط المتوقعة خلال 3 جولات:{' '}
                <b dir="ltr" className="num text-[var(--accent)] bidi-isolate">
                  +{bestTransfer.netXpHorizon}
                </b>{' '}
                · {bestTransfer.reasons[0]}
              </p>
              <button
                onClick={() => {
                  onOpenTransferSim(bestTransfer.outPlayer.id, bestTransfer.inPlayer.id);
                }}
                className="btn-accent px-3 py-2 text-xs mt-3 w-full"
              >
                محاكاة وتطبيق الانتقال
              </button>
            </>
          ) : (
            <p className="text-xs text-[var(--muted)] mt-2">
              تشكيلتك الحالية مثالية تقريباً ضمن الميزانية المتاحة.
            </p>
          )}
        </div>

        <div className="surface-card p-4 border-[var(--accent)]/35">
          <div className="flex items-center gap-2 text-[var(--accent)] font-black text-sm">
            <Crown size={17} />
            توصية القائد (الكابتن)
          </div>
          {captain && (
            <>
              <p className="mt-2.5 font-bold text-sm">
                {captain.webName}{' '}
                <span dir="ltr" className="text-xs text-[var(--muted)] latin bidi-isolate">
                  {captain.nextFixtureLabel}
                </span>
              </p>
              <p className="text-xs text-[var(--muted)] mt-1 leading-5">
                النقاط المتوقعة (xP): <b className="num text-white">{captainXp}</b> (مضاعف{' '}
                <b className="num text-[var(--accent)]">{(captainXp * 2).toFixed(1)}</b>) · السقف{' '}
                <span className="num text-[var(--gold)] font-bold">{captainRange.ceilingPts}</span>
                {captain.prediction && (
                  <>
                    {' '}· نقاط الكابتن المتوقعة:{' '}
                    <b className="num text-white">{captain.prediction.captainScore.toFixed(1)}</b>
                  </>
                )}
              </p>
              {captain.prediction?.tacticalMatchup && (
                <p className="text-[11px] text-[var(--muted)] mt-1 truncate">
                  {captain.prediction.tacticalMatchup.styleSummary}
                </p>
              )}
              <button
                onClick={() => onNavigate('team')}
                className="btn-ghost px-3 py-2 text-xs mt-3 w-full"
              >
                تعديل القائد في فريقي
              </button>
            </>
          )}
        </div>

        <div className="surface-card p-4">
          <div className="flex items-center gap-2 text-[var(--amber)] font-black text-sm">
            <AlertTriangle size={17} />
            تنبيهات حية
          </div>
          <ul className="text-xs mt-2.5 space-y-2 leading-5">
            {injuredInSquad.length > 0 ? (
              <li className="flex gap-2">
                <span className="text-[var(--red)] font-bold shrink-0">جاهزية</span>
                <span>
                  {injuredInSquad[0].webName} ({injuredInSquad[0].chanceOfPlaying}%){' '}
                  {injuredInSquad[0].news || 'يحتاج متابعة قبل الموعد'}
                </span>
              </li>
            ) : (
              <li className="flex gap-2">
                <span className="text-[var(--accent)] font-bold shrink-0">جاهزية</span>
                <span>جميع لاعبي تشكيلتك الأساسية بحالة 100% متاحة</span>
              </li>
            )}
            {topRisers[0] && (
              <li className="flex gap-2">
                <span className="text-[var(--gold)] font-bold shrink-0">سوق</span>
                <span>
                  أعلى طلب: {topRisers[0].webName} (
                  <span dir="ltr" className="num bidi-isolate">
                    +{formatNumberCompact(topRisers[0].transfersInEvent - topRisers[0].transfersOutEvent)}
                  </span>{' '}
                  انتقال)
                </span>
              </li>
            )}
            {bootstrap.scheduleAlerts.length > 0 ? (
              <li className="flex gap-2">
                <span className="text-[var(--blue)] font-bold shrink-0">
                  الجولة {bootstrap.scheduleAlerts[0].gw}
                </span>
                <span>
                  {bootstrap.scheduleAlerts[0].type === 'DGW' ? 'جولة مزدوجة:' : 'جولة فارغة:'}{' '}
                  {bootstrap.scheduleAlerts[0].teams.slice(0, 4).join('، ')}
                </span>
              </li>
            ) : (
              <li className="flex gap-2">
                <span className="text-[var(--blue)] font-bold shrink-0">جدول</span>
                <span>لا توجد جولات مزدوجة أو فارغة في الجولات العشر القادمة</span>
              </li>
            )}
          </ul>
        </div>
      </div>

      {/* Rank Threat Radar (Top 3) */}
      <RankThreatBanner
        threats={rankThreats.slice(0, 3)}
        onSelectPlayer={onSelectPlayer}
        onSimulateThreatSwap={onOpenTransferSim}
      />

      {/* Transparent Engine Explanation */}
      <div className="surface-card p-4">
        <h3 className="font-bold text-sm flex items-center gap-2">
          <TrendingUp size={17} className="text-[var(--accent)]" />
          منهجية التوقع الاحتمالي (10,000 Monte Carlo + Dixon-Coles) — شفافة 100%
        </h3>
        <p className="text-xs sm:text-sm text-[var(--muted)] mt-2 leading-6">
          <span className="latin text-white font-semibold">
            Final xP = E[App] + E[Goals] + E[Assists] + P(60+ &amp; CS=0)·CS_Pts + E[Bonus(BPS)] + E[DefCon(≥10/12)] + E[Saves] − E[Deductions]
          </span>{' '}
          عبر نموذج <span className="latin">Dixon-Coles</span> لقوة الأندية وتقليص بايزي للأداء مع 10,000 محاكاة مترابطة لكل لاعب
          {bootstrap.ensembleWeights
            ? `، ومعايرة بدمج متعلّم خارج العينة (${bootstrap.ensembleWeights.wRawModel.toFixed(2)}×Model + ${bootstrap.ensembleWeights.wOfficialEp.toFixed(2)}×ep_next).`
            : '.'}
        </p>
      </div>
        </>
      )}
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
        {/* Top corner metadata (bench slot, live pts, AI IN indicator, or injury %) */}
        <div className="relative w-full flex items-center justify-center pt-1 pb-0.5 min-h-[46px] sm:min-h-[60px]">
          {benchLabel && (
            <span className="absolute top-0.5 right-0.5 bg-black/70 text-[var(--muted)] text-[9px] font-bold px-1 rounded num">
              {benchLabel}
            </span>
          )}
          {live?.isLive ? (
            <span className="absolute top-0.5 left-0.5 bg-[var(--accent)] text-[#04170F] text-[9px] font-black px-1 rounded num leading-tight">
              LIVE {live.livePoints}
            </span>
          ) : isNewInAi ? (
            <span className="absolute top-0.5 left-0.5 bg-[var(--accent)] text-[#04170F] text-[8.5px] font-black px-1 rounded latin leading-tight">
              IN
            </span>
          ) : (
            p.chanceOfPlaying !== null &&
            p.chanceOfPlaying < 100 && (
              <span className="absolute top-0.5 left-0.5 bg-[var(--red)] text-white text-[9px] font-black px-1 rounded num leading-tight">
                {p.chanceOfPlaying}%
              </span>
            )
          )}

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
              <span className="font-black text-[var(--accent)]">متوقع {xp}</span>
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
              <span className="text-[var(--muted)]">نقاط الأساسيين + الكابتن</span>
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
      {/* Sub-Tabs: Explorer vs Comparison */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => onSetSubTab('explorer')}
            className={`btn-ghost px-3.5 min-h-[38px] text-xs inline-flex items-center gap-1.5 ${
              subTab === 'explorer' ? 'active' : ''
            }`}
          >
            <Users size={14} />
            مستكشف اللاعبين ({bootstrap.players.length})
          </button>
          <button
            onClick={() => onSetSubTab('compare')}
            className={`btn-ghost px-3.5 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              subTab === 'compare' ? 'active' : ''
            }`}
          >
            <GitCompare size={14} />
            مقارنة اللاعبين ({compareIds.length}/4)
          </button>
        </div>

        {subTab === 'explorer' && (
          <button
            onClick={exportCsv}
            className="btn-ghost px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download size={14} />
            تصدير CSV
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

  const inPlayer =
    eligibleIn.find((p) => p.id === simInId) ||
    bootstrap.players.find((p) => p.id === simInId) ||
    eligibleIn[0];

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
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-lg sm:text-2xl font-black">مخطط ومحاكي الانتقالات · Transfer Planner</h1>
          <p className="text-xs text-[var(--muted)]">
            اختبر أثر الانتقال على {horizon} جولات، واحسب قيمة خصم الـ -4 ونبض أسعار السوق الحية.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1">
            {([1, 3, 5] as const).map((h) => (
              <button
                key={h}
                onClick={() => setHorizon(h)}
                className={`btn-ghost px-3 py-1.5 text-xs num whitespace-nowrap ${horizon === h ? 'active' : ''}`}
              >
                {h} {h === 1 ? 'جولة' : 'جولات'}
              </button>
            ))}
          </div>
          <select
            value={freeTransfers}
            onChange={(e) => onSetFreeTransfers(Number(e.target.value))}
            className="input-dark px-2.5 py-1.5 text-xs num"
          >
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} انتقال مجاني
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Simulator */}
      <div className="surface-card p-3.5 sm:p-4">
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-center">
          <div className="min-w-0">
            <label className="text-xs text-[var(--muted)] block mb-1">بيع لاعب من فريقك (خروج)</label>
            <select
              value={outPlayer?.id ?? ''}
              onChange={(e) => onSetSimOut(Number(e.target.value))}
              className="input-dark w-full px-3 py-2 text-xs sm:text-sm"
            >
              {squadPlayers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.webName} ({p.club} · {posLabelAr(p.pos)} · £{p.price.toFixed(1)}m · المتوقع{' '}
                  {calcHorizonXp(p, rankMode, horizon)})
                </option>
              ))}
            </select>
            {outPlayer && (
              <div className="flex flex-wrap gap-1 mt-2" dir="ltr">
                {outPlayer.upcomingFixtures.slice(0, horizon).map((fx, i) => (
                  <span key={i} className={`fdr-${fx.fdr} px-1.5 py-0.5 rounded text-[10px] font-bold`}>
                    {fx.opponentShort}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="text-center text-[var(--muted)] font-black text-lg -rotate-90 md:rotate-0 leading-none py-0.5">
            ←
          </div>

          <div className="min-w-0">
            <label className="text-xs text-[var(--muted)] block mb-1">
              شراء بديل متاح ضمن الميزانية (دخول)
            </label>
            <select
              value={inPlayer?.id ?? ''}
              onChange={(e) => onSetSimIn(Number(e.target.value))}
              className="input-dark w-full px-3 py-2 text-xs sm:text-sm"
            >
              {eligibleIn.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.webName} ({p.club} · £{p.price.toFixed(1)}m · المتوقع{' '}
                  {calcHorizonXp(p, rankMode, horizon)})
                </option>
              ))}
            </select>
            {inPlayer && (
              <div className="flex flex-wrap gap-1 mt-2" dir="ltr">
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
          <div className="surface-sub p-3 flex items-center justify-center min-w-0">
            <button
              disabled={!outPlayer || !inPlayer || newBank < -0.01}
              onClick={() => outPlayer && inPlayer && onApplyTransfer(outPlayer.id, inPlayer.id)}
              className="btn-accent px-3 py-2.5 text-xs w-full inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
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
