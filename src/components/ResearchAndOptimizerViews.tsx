// FPL EDGE — Comparison, Optimizer, Analytics & Account Connection Views
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Check,
  Cpu,
  Crown,
  Database,
  FlaskConical,
  Link2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import type {
  BootstrapPayload,
  ManagerBundle,
  OptimalSquadResult,
  Player,
  PlayerSummaryResponse,
  PositionCode,
  RankMode,
  SquadUpgradePlan,
} from '../types/fpl';
import { apiFetch } from '../utils/apiClient';
import {
  RANK_MODE_LABELS,
  analyzeSquadWeakLinks,
  buildOptimalWildcardSquad,
  buildSquadUpgradePlans,
  calcHorizonXp,
  calcPlayerXp,
  calcValueMetric,
  formatNumberCompact,
  getModeRankScore,
  solveOptimalXI,
} from '../utils/fplEngine';
import {
  ComparisonRadarChart,
  DualBarChart,
  LineTrendChart,
  PlayerHeatmapPitch,
  XgXaScatterChart,
} from './Charts';
import { FdrBadge } from './DashboardAndTeamViews';
import { FormDots, posLabelAr } from './UxHelpers';

export function ComparisonView({
  bootstrap,
  compareIds,
  rankMode,
  onAddCompare,
  onRemoveCompare,
  onSelectPlayer,
}: {
  bootstrap: BootstrapPayload;
  compareIds: number[];
  rankMode: RankMode;
  onAddCompare: (id: number) => void;
  onRemoveCompare: (id: number) => void;
  onSelectPlayer: (p: Player) => void;
}) {
  const [per90, setPer90] = useState(true);
  const [pickQuery, setPickQuery] = useState('');

  const byId = useMemo(
    () => new Map(bootstrap.players.map((p) => [p.id, p])),
    [bootstrap.players]
  );

  const selected = compareIds
    .map((id) => byId.get(id))
    .filter((p): p is Player => Boolean(p));

  const searchResults = useMemo(() => {
    const q = pickQuery.trim().toLowerCase();
    if (!q) return [];
    return bootstrap.players
      .filter(
        (p) =>
          !compareIds.includes(p.id) &&
          (p.webName.toLowerCase().includes(q) ||
            p.fullName.toLowerCase().includes(q) ||
            p.club.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [pickQuery, bootstrap.players, compareIds]);

  const xpList = selected.map((p) => calcPlayerXp(p, rankMode));

  const metricRows: Array<{
    label: string;
    better: 'high' | 'low';
    values: number[];
    format: (v: number) => string;
  }> = [
    {
      label: 'xP الجولة القادمة',
      better: 'high',
      values: selected.map((p) => calcPlayerXp(p, rankMode)),
      format: (v) => v.toFixed(1),
    },
    {
      label: 'xP لـ 3 جولات',
      better: 'high',
      values: selected.map((p) => calcHorizonXp(p, rankMode, 3)),
      format: (v) => v.toFixed(1),
    },
    {
      label: per90 ? 'xG / 90' : 'xG الإجمالي',
      better: 'high',
      values: selected.map((p) => (per90 ? p.xgPer90 : p.xg)),
      format: (v) => v.toFixed(2),
    },
    {
      label: per90 ? 'xA / 90' : 'xA الإجمالي',
      better: 'high',
      values: selected.map((p) => (per90 ? p.xaPer90 : p.xa)),
      format: (v) => v.toFixed(2),
    },
    {
      label: per90 ? 'xGI / 90' : 'xGI الإجمالي',
      better: 'high',
      values: selected.map((p) => (per90 ? p.xgiPer90 : p.xgi)),
      format: (v) => v.toFixed(2),
    },
    {
      label: 'ICT Index',
      better: 'high',
      values: selected.map((p) => p.ictIndex),
      format: (v) => v.toFixed(1),
    },
    {
      label: 'الفورمة · Form',
      better: 'high',
      values: selected.map((p) => p.form),
      format: (v) => v.toFixed(1),
    },
    {
      label: 'إجمالي النقاط',
      better: 'high',
      values: selected.map((p) => p.totalPoints),
      format: (v) => String(v),
    },
    {
      label: 'السعر',
      better: 'low',
      values: selected.map((p) => p.price),
      format: (v) => `£${v.toFixed(1)}m`,
    },
    {
      label: 'متوسط FDR القادم',
      better: 'low',
      values: selected.map((p) => p.avgFdr5),
      format: (v) => v.toFixed(2),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-black">مقارنة اللاعبين · Player Comparison</h2>
          <p className="text-xs text-[var(--muted)]">
            قارن حتى 4 لاعبين جنباً إلى جنب مع التبديل بين الأرقام الكلية و Per 90.
          </p>
        </div>
        <div className="flex gap-1.5">
          <button
            onClick={() => setPer90(true)}
            className={`btn-ghost px-3 py-1.5 text-xs ${per90 ? 'active' : ''}`}
          >
            Per 90
          </button>
          <button
            onClick={() => setPer90(false)}
            className={`btn-ghost px-3 py-1.5 text-xs ${!per90 ? 'active' : ''}`}
          >
            الإجمالي
          </button>
        </div>
      </div>

      {/* Add Player Search */}
      {selected.length < 4 && (
        <div className="surface-card p-3">
          <div className="relative max-w-md">
            <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
            <input
              type="text"
              value={pickQuery}
              onChange={(e) => setPickQuery(e.target.value)}
              placeholder="أضف لاعباً للمقارنة (مثال: Saka, Salah, Palmer, Haaland)..."
              className="input-dark w-full pr-9 pl-3 py-2 text-xs"
            />
          </div>
          {searchResults.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {searchResults.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    onAddCompare(p.id);
                    setPickQuery('');
                  }}
                  className="btn-ghost px-2.5 py-1 text-xs inline-flex items-center gap-1"
                >
                  <Plus size={12} />
                  {p.webName} ({p.club} · £{p.price.toFixed(1)})
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {selected.length === 0 ? (
        <div className="surface-card p-8 text-center text-sm text-[var(--muted)]">
          اختر لاعبين من شريط البحث أعلاه أو من مستكشف اللاعبين لبدء المقارنة.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_330px] gap-4">
          <div className="surface-card overflow-hidden min-w-0">
            {/* Mobile Comparison Cards (Zero Horizontal Scroll) */}
            <div className="md:hidden divide-y divide-[var(--line)]">
              {metricRows.map((row) => {
                const bestVal =
                  row.better === 'high' ? Math.max(...row.values) : Math.min(...row.values);
                return (
                  <div key={row.label} className="p-3 space-y-2">
                    <div className="text-xs font-bold text-[var(--muted)]">{row.label}</div>
                    <div className="grid grid-cols-2 gap-2">
                      {selected.map((p, idx) => {
                        const val = row.values[idx];
                        const isBest = selected.length > 1 && val === bestVal;
                        return (
                          <div
                            key={p.id}
                            className="surface-sub px-2.5 py-2 flex items-center justify-between gap-2"
                          >
                            <button
                              onClick={() => onSelectPlayer(p)}
                              className="text-xs font-bold text-white truncate"
                            >
                              {p.webName}
                            </button>
                            <span
                              className={`num text-xs font-extrabold shrink-0 ${
                                isBest ? 'text-[var(--accent)]' : 'text-slate-200'
                              }`}
                            >
                              {row.format(val)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>المقياس</th>
                    {selected.map((p) => (
                      <th key={p.id}>
                        <div className="flex items-center justify-between gap-2">
                          <button
                            onClick={() => onSelectPlayer(p)}
                            className="text-white font-black hover:text-[var(--accent)]"
                          >
                            {p.webName}
                          </button>
                          <button
                            onClick={() => onRemoveCompare(p.id)}
                            className="text-[var(--muted)] hover:text-[var(--red)]"
                            aria-label="إزالة"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                        <div className="text-[10px] text-[var(--muted)] latin font-normal">
                          {p.club} · {p.pos} · {p.selectedByPercent.toFixed(1)}%
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {metricRows.map((row) => {
                    const bestVal =
                      row.better === 'high' ? Math.max(...row.values) : Math.min(...row.values);
                    return (
                      <tr key={row.label}>
                        <td className="text-[var(--muted)] font-semibold">{row.label}</td>
                        {row.values.map((val, idx) => {
                          const isBest = selected.length > 1 && val === bestVal;
                          return (
                            <td
                              key={selected[idx].id}
                              className={`num font-bold ${
                                isBest ? 'text-[var(--accent)]' : 'text-white'
                              }`}
                            >
                              {row.format(val)}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="surface-card p-4 flex flex-col justify-center min-w-0">
            <h3 className="font-bold text-sm text-center mb-2">رادار الأداء · Radar</h3>
            <ComparisonRadarChart players={selected} xpList={xpList} />
          </div>
        </div>
      )}
    </div>
  );
}

export function OptimizerView({
  bootstrap,
  squadPlayers,
  starterIds,
  bank,
  freeTransfers,
  rankMode,
  subTab,
  onSetSubTab,
  onSetFreeTransfers,
  transfersSlot,
  onApplyOptimalLineup,
  onApplyUpgradePlan,
  onApplyWildcardSquad,
  onSelectPlayer,
}: {
  bootstrap: BootstrapPayload;
  squadPlayers: Player[];
  starterIds: number[];
  bank: number;
  freeTransfers: number;
  rankMode: RankMode;
  subTab: 'upgrades' | 'transfers' | 'wildcard';
  onSetSubTab: (t: 'upgrades' | 'transfers' | 'wildcard') => void;
  onSetFreeTransfers: (ft: number) => void;
  transfersSlot: React.ReactNode;
  onApplyOptimalLineup: (res: OptimalSquadResult) => void;
  onApplyUpgradePlan: (plan: SquadUpgradePlan) => void;
  onApplyWildcardSquad: (res: OptimalSquadResult, budget: number) => void;
  onSelectPlayer: (p: Player) => void;
}) {
  const squadCost = squadPlayers.reduce((s, p) => s + p.price, 0);
  const [upgradeHorizon, setUpgradeHorizon] = useState<1 | 3 | 5>(3);
  const [wcBudget, setWcBudget] = useState<number>(
    Number(Math.max(100.0, squadCost + bank).toFixed(1))
  );
  const [wcHorizon, setWcHorizon] = useState<1 | 3 | 5>(3);
  const [wcMode, setWcMode] = useState<RankMode>(rankMode);
  const [wcResult, setWcResult] = useState<OptimalSquadResult | null>(() =>
    buildOptimalWildcardSquad(bootstrap.players, 100.0, rankMode, 3)
  );

  const currentBestXi = useMemo(
    () => solveOptimalXI(squadPlayers, rankMode, 1),
    [squadPlayers, rankMode]
  );

  const weakLinks = useMemo(
    () => analyzeSquadWeakLinks(squadPlayers, starterIds, rankMode),
    [squadPlayers, starterIds, rankMode]
  );

  const upgradeAnalysis = useMemo(
    () =>
      buildSquadUpgradePlans(
        squadPlayers,
        bootstrap.players,
        bank,
        freeTransfers,
        rankMode,
        upgradeHorizon
      ),
    [squadPlayers, bootstrap.players, bank, freeTransfers, rankMode, upgradeHorizon]
  );

  const runWildcard = () => {
    const res = buildOptimalWildcardSquad(bootstrap.players, wcBudget, wcMode, wcHorizon);
    setWcResult(res);
  };

  return (
    <div className="space-y-3">
      {/* Unified Optimizer Sub-Tabs via Labeled Dropdown */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)] flex-1 sm:flex-none">
          <Cpu size={14} className="text-[#10B981] shrink-0" />
          <span className="whitespace-nowrap">نوع التحسين:</span>
          <select
            aria-label="نوع التحسين"
            value={subTab}
            onChange={(e) => onSetSubTab(e.target.value as 'upgrades' | 'transfers' | 'wildcard')}
            className="input-dark px-3 text-xs font-bold text-white flex-1 sm:min-w-[230px]"
          >
            <option value="upgrades">محسّن تشكيلتي ({upgradeAnalysis.singlePlans.length + upgradeAnalysis.doublePlans.length})</option>
            <option value="transfers">محاكي الانتقالات والأسعار</option>
            <option value="wildcard">مولّد التشكيلة المثالية (15 لاعباً)</option>
          </select>
        </label>
      </div>

      {subTab === 'transfers' ? (
        transfersSlot
      ) : subTab === 'upgrades' ? (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-start">
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl font-black text-white">محسّن تشكيلتك الذكي</h1>
              <p className="text-xs text-[var(--muted)]">
                يفحص لاعبي فريقك الـ 15 ويكشف نقاط الضعف ويقترح خطط تطوير بنفس المركز فقط.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--muted)]">
                <span>المدة:</span>
                <select
                  aria-label="مدة التحسين"
                  value={upgradeHorizon}
                  onChange={(e) => setUpgradeHorizon(Number(e.target.value) as 1 | 3 | 5)}
                  className="input-dark px-2.5 text-xs font-bold text-white"
                >
                  <option value={1}>جولة واحدة</option>
                  <option value={3}>3 جولات</option>
                  <option value={5}>5 جولات</option>
                </select>
              </label>
              <select
                value={freeTransfers}
                onChange={(e) => onSetFreeTransfers(Number(e.target.value))}
                className="input-dark px-2.5 py-1.5 text-xs num"
              >
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} FT
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Squad Audit & Weak Links */}
          <div className="surface-card p-3.5 sm:p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-sm flex items-center gap-1.5">
                <AlertTriangle size={15} className="text-[var(--amber)]" />
                تشخيص تشكيلتك الحالية ({weakLinks.length} ملاحظات)
              </h3>
              <span className="text-[11px] text-[var(--muted)] num">
                البنك £{bank.toFixed(1)}m · {freeTransfers} FT
              </span>
            </div>
            {weakLinks.length === 0 ? (
              <div className="surface-sub p-3 text-xs text-[var(--accent)] font-bold">
                تشكيلتك متوازنة ولا تحتوي على إصابات أو مخاطر دقائق حرجة حالياً.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                {weakLinks.slice(0, 6).map((w) => (
                  <button
                    key={w.player.id}
                    onClick={() => onSelectPlayer(w.player)}
                    className="surface-sub p-2.5 text-start hover:border-[var(--amber)]/50 transition"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-white truncate">
                        {w.player.webName}{' '}
                        <span className="latin text-[var(--muted)]">({w.player.club})</span>
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                          w.isStarter
                            ? 'bg-[var(--red)]/15 text-[var(--red)]'
                            : 'bg-white/10 text-[var(--muted)]'
                        }`}
                      >
                        {w.isStarter ? 'أساسي' : 'دكة'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--amber)] mt-1 leading-4">
                      {w.issues.join(' · ')}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Squad Upgrade Plans (1-Transfer & 2-Transfer combos) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* 1-Transfer Plans */}
            <div className="surface-card p-3.5 sm:p-4 space-y-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                <h3 className="font-bold text-sm text-white">
                  خطط تحسين بـ 1 انتقال ({upgradeHorizon} GW)
                </h3>
                <span className="text-[11px] text-[var(--muted)] num">
                  {freeTransfers >= 1 ? 'بدون خصم (0 pts)' : 'يتضمن خصم -4 pts'}
                </span>
              </div>
              {upgradeAnalysis.singlePlans.length === 0 ? (
                <p className="text-xs text-[var(--muted)] py-4">
                  لا توجد ترقية أحادية ترفع صافي نقاط التشكيلة الأساسية ضمن الميزانية الحالية.
                </p>
              ) : (
                <div className="space-y-2">
                  {upgradeAnalysis.singlePlans.map((plan) => (
                    <div key={plan.id} className="surface-sub p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs sm:text-sm font-bold text-white truncate">
                          <button
                            onClick={() => onSelectPlayer(plan.transfers[0].outPlayer)}
                            className="hover:text-[var(--red)]"
                          >
                            {plan.transfers[0].outPlayer.webName}
                          </button>
                          <span className="text-[var(--muted)] mx-1.5">←</span>
                          <button
                            onClick={() => onSelectPlayer(plan.transfers[0].inPlayer)}
                            className="text-[var(--accent)] hover:underline"
                          >
                            {plan.transfers[0].inPlayer.webName}
                          </button>
                        </div>
                        <span className="num text-xs font-black text-[var(--accent)] shrink-0">
                          +{plan.netXpGain} xP
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                        <span className="num">
                          XI: {plan.currentXiXp} ← <b className="text-white">{plan.newXiXp}</b> · خطة{' '}
                          {plan.resultingFormation} · بنك £{plan.resultingBank.toFixed(1)}m
                        </span>
                        <button
                          onClick={() => onApplyUpgradePlan(plan)}
                          className="btn-accent px-3 py-1 text-[11px] inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Check size={12} />
                          تطبيق على فريقي
                        </button>
                      </div>
                      <div className="text-[11px] text-[var(--muted)]">
                        {plan.reasons.join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 2-Transfer Plans */}
            <div className="surface-card p-3.5 sm:p-4 space-y-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                <h3 className="font-bold text-sm text-white">
                  خطط مزدوجة بانتقالين (إعادة توزيع الميزانية)
                </h3>
                <span className="text-[11px] text-[var(--muted)] num">
                  {freeTransfers >= 2
                    ? 'مجاني (2+ FT)'
                    : `خصم -${Math.max(0, 2 - freeTransfers) * 4} pts`}
                </span>
              </div>
              {upgradeAnalysis.doublePlans.length === 0 ? (
                <p className="text-xs text-[var(--muted)] py-4">
                  لا توجد صفقة مزدوجة مجدية تتفوق على الانتقال الأحادي حالياً.
                </p>
              ) : (
                <div className="space-y-2">
                  {upgradeAnalysis.doublePlans.map((plan) => (
                    <div key={plan.id} className="surface-sub p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5 text-xs font-bold">
                          {plan.transfers.map((tr) => (
                            <div key={`${tr.outPlayer.id}-${tr.inPlayer.id}`}>
                              <button
                                onClick={() => onSelectPlayer(tr.outPlayer)}
                                className="text-white hover:text-[var(--red)]"
                              >
                                {tr.outPlayer.webName}
                              </button>
                              <span className="text-[var(--muted)] mx-1.5">←</span>
                              <button
                                onClick={() => onSelectPlayer(tr.inPlayer)}
                                className="text-[var(--accent)] hover:underline"
                              >
                                {tr.inPlayer.webName}
                              </button>
                            </div>
                          ))}
                        </div>
                        <span className="num text-xs font-black text-[var(--gold)] shrink-0">
                          +{plan.netXpGain} xP صافي
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                        <span className="num">
                          XI: {plan.currentXiXp} ← <b className="text-white">{plan.newXiXp}</b> · خطة{' '}
                          {plan.resultingFormation} · بنك £{plan.resultingBank.toFixed(1)}m
                        </span>
                        <button
                          onClick={() => onApplyUpgradePlan(plan)}
                          className="btn-accent px-3 py-1 text-[11px] inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Check size={12} />
                          تطبيق الصفقتين
                        </button>
                      </div>
                      <div className="text-[11px] text-[var(--muted)]">
                        {plan.reasons.join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Current Squad Optimal XI Solver */}
          <div className="surface-card p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
              <div>
                <h3 className="font-bold text-sm">أفضل 11 لاعباً وترتيب دكة من تشكيلتك الحالية</h3>
                {currentBestXi && (
                  <p className="text-xs text-[var(--muted)] mt-0.5">
                    الخطة المثالية: <b className="num text-white">{currentBestXi.formation}</b> · القائد{' '}
                    <b className="text-[var(--gold)]">{currentBestXi.captain.webName}</b> · إجمالي xP{' '}
                    <b className="num text-[var(--accent)]">{currentBestXi.totalXp}</b>
                  </p>
                )}
              </div>
              {currentBestXi && (
                <button
                  onClick={() => onApplyOptimalLineup(currentBestXi)}
                  className="btn-accent px-4 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Check size={14} />
                  اعتماد في فريقي
                </button>
              )}
            </div>

        {currentBestXi && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 text-xs">
            <div className="min-w-0">
              <div className="font-bold text-[var(--accent)] mb-1.5">التشكيلة الأساسية (11)</div>
              <div className="space-y-1">
                {currentBestXi.starters.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => onSelectPlayer(p)}
                    className="surface-sub w-full px-2.5 py-1.5 flex items-center justify-between text-start"
                  >
                    <span className="truncate">
                      <span className="latin text-[var(--muted)] me-1.5">{p.pos}</span>
                      <b className="text-white">{p.webName}</b>
                      {p.id === currentBestXi.captain.id && (
                        <span className="ms-1.5 bg-[var(--gold)] text-black px-1 rounded text-[10px] font-black">
                          C
                        </span>
                      )}
                      {p.id === currentBestXi.viceCaptain.id && (
                        <span className="ms-1.5 bg-white text-black px-1 rounded text-[10px] font-black">
                          VC
                        </span>
                      )}
                    </span>
                    <span className="num text-[var(--accent)] font-bold shrink-0 ms-2">
                      xP {calcPlayerXp(p, rankMode)}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="min-w-0">
              <div className="font-bold text-[var(--muted)] mb-1.5">ترتيب الدكة المثالي (4)</div>
              <div className="space-y-1">
                {currentBestXi.bench.map((p, idx) => (
                  <button
                    key={p.id}
                    onClick={() => onSelectPlayer(p)}
                    className="surface-sub w-full px-2.5 py-1.5 flex items-center justify-between text-start"
                  >
                    <span className="truncate">
                      <span className="num text-[var(--muted)] me-1.5">#{idx + 1}</span>
                      <span className="latin text-[var(--muted)] me-1">{p.pos}</span>
                      <b className="text-white">{p.webName}</b>
                    </span>
                    <span className="num text-[var(--muted)] font-bold shrink-0 ms-2">
                      xP {calcPlayerXp(p, rankMode)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
          </div>
        </div>
      ) : (
        /* Wildcard 15-Man World #1 Generator */
        <div className="surface-card p-3.5 sm:p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
          <div className="min-w-0">
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <Sparkles size={16} className="text-[var(--gold)] shrink-0" />
              <span>2. مولّد تشكيلة Wildcard / World #1 الكاملة (15 لاعباً)</span>
            </h3>
            <p className="text-xs text-[var(--muted)] mt-0.5">
              يبني 15 لاعباً ضمن الميزانية وقيد 3 لاعبين كحد أقصى لكل نادٍ لتعظيم النقاط عبر الأفق الزمني.
            </p>
          </div>
          {wcResult && (
            <button
              onClick={() => onApplyWildcardSquad(wcResult, wcBudget)}
              className="btn-accent px-4 py-2 text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Check size={14} />
              استخدام كفريقي
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-3">
          <div className="min-w-0">
            <label className="text-[11px] text-[var(--muted)] block mb-1">
              الميزانية: <b className="num text-white">£{wcBudget.toFixed(1)}m</b>
            </label>
            <input
              type="range"
              min={98}
              max={108}
              step={0.5}
              value={wcBudget}
              onChange={(e) => setWcBudget(Number(e.target.value))}
              className="w-full accent-[#00E68C]"
            />
          </div>
          <div className="min-w-0">
            <label className="text-[11px] text-[var(--muted)] block mb-1">الأفق الزمني</label>
            <select
              value={wcHorizon}
              onChange={(e) => setWcHorizon(Number(e.target.value) as 1 | 3 | 5)}
              className="input-dark w-full px-2.5 py-2 text-xs"
            >
              <option value={1}>جولة واحدة (Free Hit)</option>
              <option value={3}>3 جولات</option>
              <option value={5}>5 جولات (Wildcard)</option>
            </select>
          </div>
          <div className="min-w-0">
            <label className="text-[11px] text-[var(--muted)] block mb-1">نمط الاستراتيجية</label>
            <select
              value={wcMode}
              onChange={(e) => setWcMode(e.target.value as RankMode)}
              className="input-dark w-full px-2.5 py-2 text-xs"
            >
              {(Object.keys(RANK_MODE_LABELS) as RankMode[]).map((m) => (
                <option key={m} value={m}>
                  {RANK_MODE_LABELS[m].label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end min-w-0">
            <button onClick={runWildcard} className="btn-accent w-full py-2 text-xs">
              توليد التشكيلة المثالية
            </button>
          </div>
        </div>

        {wcResult && (
          <div className="mt-4">
            <div className="flex flex-wrap gap-3 sm:gap-4 text-xs mb-3 surface-sub p-2.5">
              <span>
                التكلفة الإجمالية: <b className="num text-white">£{wcResult.totalCost.toFixed(1)}m</b>
              </span>
              <span>
                الخطة: <b className="num text-[var(--gold)]">{wcResult.formation}</b>
              </span>
              <span>
                مجموع xP ({wcHorizon} GW):{' '}
                <b className="num text-[var(--accent)]">{wcResult.totalXp}</b>
              </span>
              <span>
                القائد المقترح: <b className="text-white">{wcResult.captain.webName}</b>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-xs">
              {[...wcResult.starters, ...wcResult.bench].map((p, i) => {
                const isBench = i >= 11;
                return (
                  <button
                    key={p.id}
                    onClick={() => onSelectPlayer(p)}
                    className={`surface-sub p-2.5 text-start hover:border-[var(--accent)]/40 min-w-0 ${
                      isBench ? 'opacity-75' : ''
                    }`}
                  >
                    <div className="flex justify-between text-[10px] text-[var(--muted)]">
                      <span className="latin font-bold">
                        {p.pos} · {p.club}
                      </span>
                      <span className="num">£{p.price.toFixed(1)}m</span>
                    </div>
                    <div className="font-bold text-white truncate mt-0.5">
                      {p.webName}{' '}
                      {p.id === wcResult.captain.id && (
                        <span className="text-[var(--gold)]">(C)</span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--accent)] num font-bold mt-0.5">
                      xP {calcHorizonXp(p, wcMode, wcHorizon)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      )}
    </div>
  );
}

function PlayerHeatmapSection({
  players,
  onSelectPlayer,
}: {
  players: Player[];
  onSelectPlayer: (p: Player) => void;
}) {
  const [posFilter, setPosFilter] = useState<'ALL' | PositionCode>('ALL');

  const candidates = useMemo(() => {
    return players
      .filter((p) => p.pos !== 'GKP' && p.minutes >= 180 && (posFilter === 'ALL' || p.pos === posFilter))
      .sort((a, b) => b.xg - a.xg || b.threat - a.threat || b.totalPoints - a.totalPoints)
      .slice(0, 60);
  }, [players, posFilter]);

  const [selectedId, setSelectedId] = useState<number>(() => candidates[0]?.id ?? players[0]?.id ?? 0);
  const activePlayer = useMemo(
    () => candidates.find((p) => p.id === selectedId) || candidates[0] || null,
    [candidates, selectedId]
  );

  const [summary, setSummary] = useState<PlayerSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (!activePlayer) return;
    let alive = true;
    let autoRetried = false;
    setLoading(true);
    setLoadFailed(false);

    const runFetch = () => {
      apiFetch(`/api/fpl/player/${activePlayer.id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: PlayerSummaryResponse | null) => {
          if (!alive) return;
          if (!data && !autoRetried) {
            autoRetried = true;
            window.setTimeout(runFetch, 700);
            return;
          }
          if (!data) {
            setLoadFailed(true);
            setSummary(null);
            return;
          }
          setSummary(data);
        })
        .catch(() => {
          if (!alive) return;
          if (!autoRetried) {
            autoRetried = true;
            window.setTimeout(runFetch, 700);
            return;
          }
          setLoadFailed(true);
          setSummary(null);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    };
    runFetch();
    return () => {
      alive = false;
    };
  }, [activePlayer?.id, retryTick]);

  const shots = summary?.shots || [];
  const goalsCount = shots.filter((s) => s.outcome === 'goal').length;
  const onTargetCount = shots.filter((s) => s.outcome === 'goal' || s.outcome === 'save').length;
  const boxShots = shots.filter((s) => s.startX <= 18).length;
  const totalShotXg = shots.reduce((s, x) => s + (x.xg || 0), 0);

  return (
    <section className="surface-card p-3 sm:p-4 space-y-3 text-start">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-black text-white">الخريطة الحرارية للاعبين (الموسم الكامل)</h2>
          <p className="text-[11px] text-[var(--muted)]">
            كثافة التمركز والتسديد الحقيقية مبنية على إحداثيات التسديدات من مصدر <span dir="ltr" className="ltr-inline">Core Insights</span> المجاني.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--muted)]">
            <span>المركز:</span>
            <select
              aria-label="تصفية المركز للخريطة الحرارية"
              value={posFilter}
              onChange={(e) => {
                const next = e.target.value as 'ALL' | PositionCode;
                setPosFilter(next);
              }}
              className="input-dark px-2.5 text-xs font-bold text-white"
            >
              <option value="ALL">الكل</option>
              <option value="FWD">هجوم</option>
              <option value="MID">وسط</option>
              <option value="DEF">دفاع</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--muted)]">
            <span>اللاعب:</span>
            <select
              aria-label="اختيار اللاعب للخريطة الحرارية"
              value={activePlayer?.id ?? ''}
              onChange={(e) => setSelectedId(Number(e.target.value))}
              className="input-dark px-2.5 text-xs font-bold text-white min-w-[165px]"
            >
              {candidates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.webName} ({p.club} · {posLabelAr(p.pos)})
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.3fr_1fr] gap-3 items-start">
        <div className="min-w-0">
          {loading ? (
            <div className="aspect-[220/140] w-full rounded-xl bg-white/[0.04] animate-pulse border border-white/[0.06]" />
          ) : loadFailed ? (
            <div className="aspect-[220/140] w-full rounded-xl bg-[#0B0F14] border border-white/[0.08] flex flex-col items-center justify-center gap-2.5 p-4 text-center">
              <div className="text-xs font-bold text-[#F59E0B]">تعذر تحميل إحداثيات التسديدات مؤقتاً.</div>
              <button
                type="button"
                onClick={() => setRetryTick((t) => t + 1)}
                className="btn-ghost px-3.5 py-2 text-xs font-bold text-white"
              >
                إعادة التحميل
              </button>
            </div>
          ) : (
            <PlayerHeatmapPitch shots={shots} />
          )}
        </div>

        <div className="space-y-2.5 min-w-0">
          {activePlayer && (
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
              <div className="min-w-0">
                <div className="font-black text-sm text-white truncate">{activePlayer.webName}</div>
                <div className="text-[11px] text-[var(--muted)]">
                  {activePlayer.club} · {posLabelAr(activePlayer.pos)} · <span dir="ltr" className="ltr-inline num">£{activePlayer.price.toFixed(1)}m</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectPlayer(activePlayer)}
                className="btn-ghost px-3 text-xs font-bold whitespace-nowrap"
              >
                ملف اللاعب
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div className="surface-sub p-2.5 text-start">
              <div className="text-[10.5px] text-[var(--muted)]">التسديدات المرصودة</div>
              <div className="text-lg font-black text-white num mt-0.5">{shots.length}</div>
            </div>
            <div className="surface-sub p-2.5 text-start">
              <div className="text-[10.5px] text-[var(--muted)]">على المرمى / أهداف</div>
              <div className="text-lg font-black text-[#10B981] num mt-0.5">
                {onTargetCount} <span className="text-xs text-[#F59E0B]">({goalsCount})</span>
              </div>
            </div>
            <div className="surface-sub p-2.5 text-start">
              <div className="text-[10.5px] text-[var(--muted)]">داخل منطقة الجزاء</div>
              <div className="text-lg font-black text-white num mt-0.5">{boxShots}</div>
            </div>
            <div className="surface-sub p-2.5 text-start">
              <div className="text-[10.5px] text-[var(--muted)]">إجمالي <span dir="ltr" className="ltr-inline">xG</span> الخريطة</div>
              <div className="text-lg font-black text-white num mt-0.5">{totalShotXg.toFixed(2)}</div>
            </div>
          </div>

          <p className="text-[11px] text-[var(--muted)] leading-relaxed">
            ملاحظة: تعتمد هذه الخريطة الحرارية على إحداثيات التسديدات الفعلية المجانية من <span dir="ltr" className="ltr-inline">Core Insights</span> (لا توفر SofaScore أو FotMob واجهات مجانية مفتوحة رسمياً).
          </p>
        </div>
      </div>
    </section>
  );
}

export function AnalyticsView({
  bootstrap,
  rankMode,
  subTab,
  onSetSubTab,
  backtestSlot,
  dataHealthSlot,
  onSelectPlayer,
}: {
  bootstrap: BootstrapPayload;
  rankMode: RankMode;
  subTab: 'analytics' | 'backtest' | 'data-health';
  onSetSubTab: (t: 'analytics' | 'backtest' | 'data-health') => void;
  backtestSlot: React.ReactNode;
  dataHealthSlot: React.ReactNode;
  onSelectPlayer: (p: Player) => void;
}) {
  const [eplTable, setEplTable] = useState<
    Array<{
      rank: number;
      team: string;
      short: string;
      played: number;
      wins: number;
      draws: number;
      losses: number;
      gd: string;
      points: number;
      form?: string;
      badge?: string;
    }>
  >([]);

  useEffect(() => {
    apiFetch('/api/fpl/epl-table')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => Array.isArray(rows) && setEplTable(rows))
      .catch(() => {});
  }, []);

  const differentials = useMemo(
    () =>
      bootstrap.players
        .filter((p) => p.selectedByPercent < 15 && p.minutes >= 250)
        .sort((a, b) => getModeRankScore(b, 'upside', 3) - getModeRankScore(a, 'upside', 3))
        .slice(0, 6),
    [bootstrap.players]
  );

  const valueLeaders = useMemo(
    () =>
      bootstrap.players
        .filter((p) => p.minutes >= 300)
        .sort((a, b) => Number(calcValueMetric(b)) - Number(calcValueMetric(a)))
        .slice(0, 6),
    [bootstrap.players]
  );

  const clubFdrMatrix = useMemo(() => {
    const startGw = bootstrap.nextGw;
    return bootstrap.teams
      .map((t) => {
        const next5 = bootstrap.fixtures
          .filter(
            (f) =>
              f.event !== null &&
              f.event >= startGw &&
              f.event <= startGw + 4 &&
              (f.teamH === t.id || f.teamA === t.id)
          )
          .sort((a, b) => (a.event || 99) - (b.event || 99))
          .slice(0, 5)
          .map((f) => {
            const isHome = f.teamH === t.id;
            return {
              gw: f.event || startGw,
              opp: isHome ? f.teamAShort : f.teamHShort,
              isHome,
              fdr: isHome ? f.difficultyH : f.difficultyA,
            };
          });
        const avg =
          next5.length > 0
            ? next5.reduce((s, x) => s + x.fdr, 0) / next5.length
            : 3.0;
        return { team: t, next5, avg };
      })
      .sort((a, b) => a.avg - b.avg);
  }, [bootstrap]);

  return (
    <div className="space-y-3">
      {/* Sub-Tabs via Labeled Dropdown: Analytics vs Backtest vs Data Health */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)] w-full sm:w-auto">
          <BarChart3 size={14} className="text-[#10B981] shrink-0" />
          <span className="whitespace-nowrap">عرض التحليلات:</span>
          <select
            aria-label="عرض التحليلات"
            value={subTab}
            onChange={(e) => onSetSubTab(e.target.value as 'analytics' | 'backtest' | 'data-health')}
            className="input-dark px-3 text-xs font-bold text-white flex-1 sm:min-w-[220px]"
          >
            <option value="analytics">الخرائط الحرارية والتحليلات</option>
            <option value="backtest">التحقق التاريخي ودقة النموذج</option>
            <option value="data-health">حالة المصادر الموثوقة</option>
          </select>
        </label>
      </div>

      {subTab === 'data-health' ? (
        dataHealthSlot
      ) : subTab === 'backtest' ? (
        backtestSlot
      ) : (
        <>
          <div className="text-start">
            <h1 className="text-base sm:text-xl font-black text-white">مركز التحليلات والخرائط الحرارية</h1>
            <p className="text-xs text-[var(--muted)]">
              خرائط حرارية حقيقية لإحداثيات التسديدات طوال الموسم، مقارنة <span dir="ltr" className="ltr-inline">xG/90</span> مقابل <span dir="ltr" className="ltr-inline">xA/90</span>، وصعوبة المباريات القادمة.
            </p>
          </div>

          <PlayerHeatmapSection players={bootstrap.players} onSelectPlayer={onSelectPlayer} />

      {/* Scatter + Differentials */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-3">
        <div className="surface-card p-3 sm:p-4 min-w-0 text-start">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="font-bold text-sm text-white">جودة الفرص: <span dir="ltr" className="ltr-inline">xG/90</span> مقابل <span dir="ltr" className="ltr-inline">xA/90</span></h3>
            <span className="text-[11px] text-[var(--muted)]">انقر على أي نقطة لفتح ملف اللاعب</span>
          </div>
          <XgXaScatterChart players={bootstrap.players} onSelectPlayer={onSelectPlayer} />
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted)] mt-1">
            <span className="text-[#F59E0B]">● هجوم</span>
            <span className="text-[#10B981]">● وسط</span>
            <span className="text-[#60A5FA]">● دفاع</span>
          </div>
        </div>

        <div className="surface-card p-3.5 sm:p-4 min-w-0">
          <h3 className="font-bold text-sm mb-2">رادار الديفرنشال (ملكية &lt; 15%)</h3>
          <div className="divide-y divide-[var(--line)]">
            {differentials.map((p) => (
              <button
                key={p.id}
                onClick={() => onSelectPlayer(p)}
                className="w-full py-2 flex items-center justify-between gap-2 text-start hover:bg-white/[0.02] px-1"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">
                    {p.webName}{' '}
                    <span className="latin text-[var(--muted)]">
                      {p.club} · £{p.price.toFixed(1)}m
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--muted)] num">
                    ملكية {p.selectedByPercent.toFixed(1)}% · xGI/90 {p.xgiPer90.toFixed(2)}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="num text-xs font-black text-[var(--accent)]">
                    xP3 {calcHorizonXp(p, rankMode, 3)}
                  </div>
                  <FdrBadge value={p.nextFdr} />
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 5-GW Fixture Difficulty Ticker */}
      <div className="surface-card p-3.5 sm:p-4 min-w-0">
        <h3 className="font-bold text-sm mb-3">
          تدرّج صعوبة جدول الأندية (الجولة {bootstrap.nextGw} إلى {bootstrap.nextGw + 4}) — مرتب من الأسهل
        </h3>
        {/* Mobile Cards */}
        <div className="md:hidden space-y-2.5 max-h-[380px] overflow-y-auto">
          {clubFdrMatrix.map(({ team, next5, avg }) => (
            <div key={team.id} className="surface-sub p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-xs text-white latin">
                  {team.shortName} · <span className="text-[var(--muted)] font-normal">{team.name}</span>
                </span>
                <span className="num text-xs font-bold text-[var(--accent)]">
                  المتوسط {avg.toFixed(2)}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1 text-center">
                {[0, 1, 2, 3, 4].map((idx) => {
                  const fx = next5[idx];
                  return fx ? (
                    <div
                      key={idx}
                      className={`fdr-${fx.fdr} py-1 px-0.5 rounded text-[10px] font-bold latin truncate`}
                    >
                      {fx.opp} ({fx.isHome ? 'ملعبه' : 'خارج'})
                    </div>
                  ) : (
                    <div key={idx} className="text-[10px] text-[var(--muted)] py-1">—</div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {/* Desktop Table */}
        <div className="hidden md:block table-wrap">
          <table>
            <thead>
              <tr>
                <th>النادي</th>
                <th>متوسط الصعوبة</th>
                <th>الجولة +1</th>
                <th>الجولة +2</th>
                <th>الجولة +3</th>
                <th>الجولة +4</th>
                <th>الجولة +5</th>
              </tr>
            </thead>
            <tbody>
              {clubFdrMatrix.map(({ team, next5, avg }) => (
                <tr key={team.id}>
                  <td className="font-bold">
                    <span className="latin">{team.shortName}</span>{' '}
                    <span className="text-xs text-[var(--muted)] font-normal hidden sm:inline">
                      {team.name}
                    </span>
                  </td>
                  <td className="num font-bold text-[var(--accent)]">{avg.toFixed(2)}</td>
                  {[0, 1, 2, 3, 4].map((idx) => {
                    const fx = next5[idx];
                    return (
                      <td key={idx}>
                        {fx ? (
                          <span
                            className={`fdr-${fx.fdr} inline-block px-2 py-0.5 rounded text-[11px] font-bold latin`}
                          >
                            {fx.opp} ({fx.isHome ? 'ملعبه' : 'خارج'})
                          </span>
                        ) : (
                          <span className="text-xs text-[var(--muted)]">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Value Leaders + Live EPL Table */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="surface-card p-3.5 sm:p-4 min-w-0">
          <h3 className="font-bold text-sm mb-2">أفضل قيمة مقابل السعر (Pts / £m)</h3>
          <div className="divide-y divide-[var(--line)]">
            {valueLeaders.map((p) => (
              <button
                key={p.id}
                onClick={() => onSelectPlayer(p)}
                className="w-full py-2 flex items-center justify-between gap-2 text-start hover:bg-white/[0.02]"
              >
                <div className="min-w-0 truncate">
                  <span className="text-xs font-bold text-white">{p.webName}</span>{' '}
                  <span className="text-xs text-[var(--muted)] latin">
                    {p.club} · £{p.price.toFixed(1)}m
                  </span>
                </div>
                <div className="num text-xs font-bold text-[var(--gold)] shrink-0">
                  {calcValueMetric(p)} pts/£m ({p.totalPoints} pts)
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="surface-card p-3.5 sm:p-4 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h3 className="font-bold text-sm">ترتيب الدوري الإنجليزي الحي</h3>
            <span className="text-[10.5px] text-[var(--muted)] latin">ESPN + TheSportsDB</span>
          </div>
          {eplTable.length > 0 ? (
            <>
              <div className="md:hidden divide-y divide-[var(--line)] max-h-[290px] overflow-y-auto">
                {eplTable.map((r) => (
                  <div key={r.short || r.team} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="num text-[var(--muted)] w-5 shrink-0">{r.rank}</span>
                      {r.badge && (
                        <img src={r.badge} alt={r.team} className="w-4 h-4 object-contain shrink-0" loading="lazy" />
                      )}
                      <span className="font-bold text-white truncate">{r.team}</span>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0 num">
                      <FormDots form={r.form} compact />
                      <span className="text-[11px] text-[var(--muted)]">لعب {r.played} · ف{r.wins}</span>
                      <span className="font-black text-[var(--accent)]">{r.points} ن</span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block table-wrap max-h-[270px] overflow-y-auto">
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th className="sticky start-0 bg-[#0D1424] z-10">الفريق</th>
                      <th>لعب</th>
                      <th>فاز</th>
                      <th>تعادل</th>
                      <th>خسر</th>
                      <th>فارق الأهداف</th>
                      <th>آخر 5 مباريات</th>
                      <th>النقاط</th>
                    </tr>
                  </thead>
                  <tbody>
                    {eplTable.map((r) => (
                      <tr key={r.short || r.team}>
                        <td className="num text-[var(--muted)]">{r.rank}</td>
                        <td className="sticky start-0 bg-[#0D1424] z-10 font-bold">
                          <div className="flex items-center gap-1.5">
                            {r.badge && (
                              <img
                                src={r.badge}
                                alt={r.team}
                                className="w-4 h-4 object-contain shrink-0"
                                loading="lazy"
                              />
                            )}
                            <span className="truncate">{r.team}</span>
                          </div>
                        </td>
                        <td className="num">{r.played}</td>
                        <td className="num">{r.wins}</td>
                        <td className="num">{r.draws}</td>
                        <td className="num">{r.losses}</td>
                        <td className="num">{r.gd}</td>
                        <td>
                          <FormDots form={r.form} compact />
                        </td>
                        <td className="num font-black text-[var(--accent)]">{r.points}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="text-xs text-[var(--muted)]">
              جاري جلب جدول الترتيب أو غير متاح مؤقتاً.
            </p>
          )}
        </div>
      </div>

      {/* Dixon-Coles Team Attack/Defense Strength Model */}
      {bootstrap.dixonColesRatings && bootstrap.dixonColesRatings.length > 0 && (
        <div className="surface-card p-3.5 sm:p-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <h3 className="font-bold text-sm">
              تصنيف قوة الهجوم والدفاع للأندية (نموذج Dixon-Coles)
            </h3>
            <span className="text-[11px] text-[var(--muted)]">
              كلما زادت قوة الهجوم (+) وانخفضت قيمة الدفاع (−) كان الفريق أقوى
            </span>
          </div>
          <div className="md:hidden space-y-2 max-h-[300px] overflow-y-auto">
            {bootstrap.dixonColesRatings.map((r) => (
              <div key={r.teamId} className="surface-sub p-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="latin font-bold text-white">{r.shortName}</div>
                <div className="num text-[11px] flex items-center gap-3">
                  <span>
                    هجوم:{' '}
                    <strong className={r.attack >= 0 ? 'text-[var(--accent)]' : 'text-[var(--red)]'}>
                      {r.attack >= 0 ? `+${r.attack.toFixed(2)}` : r.attack.toFixed(2)}
                    </strong>
                  </span>
                  <span>
                    دفاع:{' '}
                    <strong className={r.defense <= 0 ? 'text-[var(--accent)]' : 'text-[var(--amber)]'}>
                      {r.defense >= 0 ? `+${r.defense.toFixed(2)}` : r.defense.toFixed(2)}
                    </strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block table-wrap max-h-[280px] overflow-y-auto">
            <table>
              <thead>
                <tr>
                  <th>النادي</th>
                  <th className="num">قوة الهجوم</th>
                  <th className="num">صلابة الدفاع</th>
                  <th className="num">أهداف متوقعة (أرضه)</th>
                  <th className="num">أهداف متوقعة (خارجه)</th>
                  <th className="num">استقبال متوقع (أرضه)</th>
                  <th className="num">استقبال متوقع (خارجه)</th>
                  <th className="num">المباريات</th>
                </tr>
              </thead>
              <tbody>
                {bootstrap.dixonColesRatings.map((r) => (
                  <tr key={r.teamId}>
                    <td className="latin font-bold text-white">{r.shortName}</td>
                    <td className={`num font-bold ${r.attack >= 0 ? 'text-[var(--accent)]' : 'text-[var(--red)]'}`}>
                      {r.attack >= 0 ? `+${r.attack.toFixed(2)}` : r.attack.toFixed(2)}
                    </td>
                    <td className={`num font-bold ${r.defense <= 0 ? 'text-[var(--accent)]' : 'text-[var(--amber)]'}`}>
                      {r.defense >= 0 ? `+${r.defense.toFixed(2)}` : r.defense.toFixed(2)}
                    </td>
                    <td className="num">{r.homeXgEst.toFixed(2)}</td>
                    <td className="num">{r.awayXgEst.toFixed(2)}</td>
                    <td className="num">{r.homeXgcEst.toFixed(2)}</td>
                    <td className="num">{r.awayXgcEst.toFixed(2)}</td>
                    <td className="num text-[var(--muted)]">{r.matchesUsed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}

interface SquadModelPlayerRow {
  id: number;
  webName: string;
  club: string;
  pos: PositionCode;
  isStarter: boolean;
  isCaptain: boolean;
  isViceCaptain: boolean;
  multiplier: number;
  predictedXp: number;
  actualPoints: number | null;
}

interface SquadModelGwRow {
  entryId: number;
  gw: number;
  source: 'locked_pre_deadline' | 'walk_forward_reconstructed';
  savedAt: string;
  formation: string;
  predictedTotalXp: number;
  actualTotalPoints: number | null;
  diffPoints: number | null;
  captainId: number;
  captainName: string;
  captainPredictedXp: number;
  captainActualPoints: number | null;
  players: SquadModelPlayerRow[];
}

interface SquadModelHistoryPayload {
  entryId: number;
  summary: {
    evaluatedGws: number;
    avgPredictedXp: number;
    avgActualPoints: number;
    mae: number;
    captainAvgPredicted: number;
    captainAvgActual: number;
    lockedSnapshotsCount: number;
  };
  gameweeks: SquadModelGwRow[];
}

export function HistoryView({
  bootstrap,
  manager,
  activeEntryId,
  squadStarterIds,
  squadBenchIds,
  captainId,
  viceCaptainId,
  formation,
  onOpenConnectModal,
}: {
  bootstrap: BootstrapPayload;
  manager: ManagerBundle | null;
  activeEntryId?: number;
  squadStarterIds?: number[];
  squadBenchIds?: number[];
  captainId?: number;
  viceCaptainId?: number;
  formation?: string;
  onOpenConnectModal: () => void;
}) {
  const completedEvents = bootstrap.events.filter((e) => e.finished && e.averageEntryScore > 0);
  const chipLabels: Record<string, string> = {
    wildcard: 'Wildcard',
    freehit: 'Free Hit',
    bboost: 'Bench Boost',
    '3xc': 'Triple Captain',
  };

  const resolvedEntryId = manager?.profile.id || activeEntryId || 0;
  const [histSection, setHistSection] = useState<'model' | 'season'>(
    resolvedEntryId > 0 ? 'model' : 'season'
  );
  const [modelHist, setModelHist] = useState<SquadModelHistoryPayload | null>(null);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [expandedGw, setExpandedGw] = useState<number | null>(null);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshotMsg, setSnapshotMsg] = useState<string | null>(null);

  const loadModelHistory = () => {
    if (!resolvedEntryId) return;
    setModelLoading(true);
    setModelError(null);
    apiFetch(`/api/fpl/entry/${resolvedEntryId}/model-history`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP_${r.status}`);
        return (await r.json()) as SquadModelHistoryPayload;
      })
      .then((data) => {
        setModelHist(data);
        if (data.gameweeks.length > 0 && expandedGw === null) {
          setExpandedGw(data.gameweeks[0].gw);
        }
      })
      .catch(() => {
        setModelError('تعذر جلب سجل توقعات التشكيلة حالياً. أعد المحاولة بعد لحظات.');
      })
      .finally(() => setModelLoading(false));
  };

  useEffect(() => {
    if (resolvedEntryId > 0) {
      loadModelHistory();
    }
  }, [resolvedEntryId]);

  const handleSaveSnapshot = async () => {
    if (!resolvedEntryId || !squadStarterIds || squadStarterIds.length !== 11 || !squadBenchIds || squadBenchIds.length !== 4) {
      return;
    }
    setSavingSnapshot(true);
    setSnapshotMsg(null);
    try {
      const res = await apiFetch(`/api/fpl/entry/${resolvedEntryId}/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gw: bootstrap.nextGw,
          formation: formation || '3-4-3',
          starterIds: squadStarterIds,
          benchIds: squadBenchIds,
          captainId,
          viceCaptainId,
        }),
      });
      if (res.ok) {
        setSnapshotMsg(`تم حفظ توقع تشكيلتك للجولة ${bootstrap.nextGw} للمقارنة بعد المباريات.`);
        loadModelHistory();
      } else {
        setSnapshotMsg('تعذر حفظ توقع الجولة الحالية.');
      }
    } catch {
      setSnapshotMsg('تعذر الاتصال بالخادم لحفظ التوقع.');
    } finally {
      setSavingSnapshot(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-black text-white">السجل وتوقعات تشكيلتي</h2>
          <p className="text-xs text-[var(--muted)]">
            قارن ما توقعه النموذج لتشكيلتك في كل جولة مع النقاط الفعلية، مع سجل الترتيب والرقائق.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {resolvedEntryId > 0 && squadStarterIds?.length === 11 && (
            <button
              type="button"
              onClick={handleSaveSnapshot}
              disabled={savingSnapshot}
              className="btn-ghost px-3 py-2 text-xs font-bold text-[#10B981] border-[#10B981]/35 whitespace-nowrap"
            >
              {savingSnapshot ? 'جاري الحفظ...' : `حفظ توقع الجولة ${bootstrap.nextGw}`}
            </button>
          )}
          <button
            onClick={onOpenConnectModal}
            className="btn-accent px-4 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Link2 size={14} />
            {resolvedEntryId > 0 ? `متصل: #${resolvedEntryId}` : 'ربط Entry ID'}
          </button>
        </div>
      </div>

      {snapshotMsg && (
        <div className="rounded-xl bg-[#10B981]/10 border border-[#10B981]/35 px-3 py-2 text-xs font-bold text-[#34D399]">
          {snapshotMsg}
        </div>
      )}

      {/* Clean Section Switcher */}
      <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#111827] p-1 gap-1 w-full sm:w-auto">
        <button
          type="button"
          onClick={() => setHistSection('model')}
          className={`flex-1 sm:flex-none min-h-[38px] px-3.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            histSection === 'model'
              ? 'bg-[#10B981] text-[#05140E]'
              : 'text-[var(--muted)] hover:text-white'
          }`}
        >
          توقعات تشكيلتي (المتوقع vs الفعلي)
        </button>
        <button
          type="button"
          onClick={() => setHistSection('season')}
          className={`flex-1 sm:flex-none min-h-[38px] px-3.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            histSection === 'season'
              ? 'bg-[#10B981] text-[#05140E]'
              : 'text-[var(--muted)] hover:text-white'
          }`}
        >
          سجل الجولات والترتيب
        </button>
      </div>

      {histSection === 'model' ? (
        <div className="space-y-3">
          {resolvedEntryId === 0 ? (
            <div className="surface-card p-6 text-center space-y-3">
              <p className="text-xs sm:text-sm text-[var(--muted)]">
                اربط رقم فريقك في <span dir="ltr" className="ltr-inline text-white font-bold">FPL</span> لعرض ما توقعه النموذج لكل لاعب في تشكيلتك ومقارنته بنقاطك الفعلية في كل جولة.
              </p>
              <button onClick={onOpenConnectModal} className="btn-accent px-5 py-2.5 text-xs">
                ربط الفريق الآن
              </button>
            </div>
          ) : modelLoading && !modelHist ? (
            <div className="surface-card p-6 text-center text-xs text-[var(--muted)]">
              جاري حساب ومقارنة توقعات النموذج لتشكيلتك عبر الجولات...
            </div>
          ) : modelError ? (
            <div className="surface-card p-6 text-center space-y-2.5">
              <div className="text-xs font-bold text-[#F59E0B]">{modelError}</div>
              <button type="button" onClick={loadModelHistory} className="btn-ghost px-4 py-2 text-xs font-bold">
                إعادة المحاولة
              </button>
            </div>
          ) : modelHist && modelHist.gameweeks.length > 0 ? (
            <>
              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="surface-card p-3">
                  <div className="text-[11px] text-[var(--muted)]">متوسط المتوقع (النموذج)</div>
                  <div className="num text-xl font-black text-[#4EA8FF] mt-0.5">
                    {modelHist.summary.avgPredictedXp.toFixed(1)}
                  </div>
                  <div className="text-[10.5px] text-[var(--muted)] num">
                    {modelHist.summary.evaluatedGws} جولة مقيّمة
                  </div>
                </div>
                <div className="surface-card p-3">
                  <div className="text-[11px] text-[var(--muted)]">متوسط نقاطك الفعلية</div>
                  <div className="num text-xl font-black text-[#10B981] mt-0.5">
                    {modelHist.summary.avgActualPoints.toFixed(1)}
                  </div>
                  <div className="text-[10.5px] text-[var(--muted)] num">
                    لقطات محفوظة: {modelHist.summary.lockedSnapshotsCount}
                  </div>
                </div>
                <div className="surface-card p-3">
                  <div className="text-[11px] text-[var(--muted)]">متوسط الخطأ (MAE)</div>
                  <div className="num text-xl font-black text-[#F59E0B] mt-0.5">
                    {modelHist.summary.mae.toFixed(1)}
                  </div>
                  <div className="text-[10.5px] text-[var(--muted)]">فرق إجمالي الجولة</div>
                </div>
                <div className="surface-card p-3">
                  <div className="text-[11px] text-[var(--muted)]">القائد (متوقع / فعلي)</div>
                  <div className="num text-lg font-black text-white mt-0.5">
                    {modelHist.summary.captainAvgPredicted.toFixed(1)}
                    <span className="text-[var(--muted)] mx-1">/</span>
                    <span className="text-[#10B981]">{modelHist.summary.captainAvgActual.toFixed(1)}</span>
                  </div>
                  <div className="text-[10.5px] text-[var(--muted)]">بعد مضاعفة الشارة</div>
                </div>
              </div>

              {/* Dual Bar Chart: Predicted vs Actual per GW */}
              <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <h3 className="font-bold text-white">المتوقع من النموذج مقابل الفعلي لتشكيلتك</h3>
                  <div className="flex items-center gap-3 text-[10.5px] text-[var(--muted)]">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-sm bg-[#10B981]" />
                      متوقع
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-sm bg-[#F59E0B]" />
                      فعلي
                    </span>
                  </div>
                </div>
                <DualBarChart
                  data={[...modelHist.gameweeks]
                    .sort((a, b) => a.gw - b.gw)
                    .map((g) => ({
                      label: `ج${g.gw}`,
                      primary: Math.round(g.predictedTotalXp),
                      secondary: Math.round(g.actualTotalPoints ?? 0),
                    }))}
                />
              </div>

              {/* Expandable GW Breakdown Cards */}
              <div className="space-y-2">
                {modelHist.gameweeks.map((g) => {
                  const isOpen = expandedGw === g.gw;
                  const diff = g.diffPoints;
                  return (
                    <div key={g.gw} className="surface-card overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setExpandedGw(isOpen ? null : g.gw)}
                        className="w-full p-3 flex flex-wrap items-center justify-between gap-2 text-start hover:bg-white/[0.03] transition cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-black text-sm text-white num">الجولة {g.gw}</span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                                g.source === 'locked_pre_deadline'
                                  ? 'bg-[#10B981]/15 text-[#34D399]'
                                  : 'bg-white/[0.06] text-[var(--muted)]'
                              }`}
                            >
                              {g.source === 'locked_pre_deadline' ? 'محفوظ قبل الموعد' : 'إعادة بناء تاريخية'}
                            </span>
                            <span dir="ltr" className="text-[11px] text-[var(--muted)] num ltr-inline">
                              {g.formation}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--muted)] mt-0.5">
                            القائد: <b className="text-slate-200">{g.captainName}</b> · متوقع{' '}
                            <span className="num text-[#4EA8FF]">{g.captainPredictedXp.toFixed(1)}</span>
                            {g.captainActualPoints !== null && (
                              <>
                                {' '}
                                / فعلي <span className="num text-[#10B981]">{g.captainActualPoints}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 num">
                          <div className="text-end">
                            <div className="text-[10px] text-[var(--muted)]">متوقع</div>
                            <div className="text-sm font-black text-[#4EA8FF]">
                              {g.predictedTotalXp.toFixed(1)}
                            </div>
                          </div>
                          <div className="text-end">
                            <div className="text-[10px] text-[var(--muted)]">فعلي</div>
                            <div className="text-sm font-black text-white">
                              {g.actualTotalPoints !== null ? g.actualTotalPoints : '—'}
                            </div>
                          </div>
                          {diff !== null && (
                            <span
                              dir="ltr"
                              className={`text-xs font-black px-2 py-1 rounded-lg ltr-inline ${
                                diff >= 0
                                  ? 'bg-[#10B981]/15 text-[#34D399]'
                                  : 'bg-[#FF5C72]/15 text-[#FF5C72]'
                              }`}
                            >
                              {diff >= 0 ? `+${diff.toFixed(1)}` : diff.toFixed(1)}
                            </span>
                          )}
                        </div>
                      </button>

                      {isOpen && (
                        <div className="border-t border-white/[0.08] p-3 bg-[#0B0F14]/60 space-y-2">
                          <div className="text-[11px] font-bold text-[var(--muted)]">تفاصيل اللاعبين (المتوقع vs الفعلي):</div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                            {g.players.map((pl) => {
                              const pDiff = pl.actualPoints !== null ? pl.actualPoints - pl.predictedXp : null;
                              return (
                                <div
                                  key={`${g.gw}_${pl.id}`}
                                  className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-xs ${
                                    pl.isStarter
                                      ? 'border-white/[0.08] bg-[#111827]'
                                      : 'border-white/[0.05] bg-black/25 opacity-80'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="font-bold text-white truncate">
                                      {pl.webName}{' '}
                                      {pl.isCaptain && <span className="text-[#F59E0B] text-[10px]">(قائد)</span>}
                                      {pl.isViceCaptain && <span className="text-[var(--muted)] text-[10px]">(نائب)</span>}
                                      {!pl.isStarter && <span className="text-[var(--muted)] text-[10px]">(دكة)</span>}
                                    </div>
                                    <div className="text-[10.5px] text-[var(--muted)]">
                                      {pl.club} · {posLabelAr(pl.pos)}
                                    </div>
                                  </div>
                                  <div className="text-end num shrink-0">
                                    <div className="font-bold text-white">
                                      <span className="text-[#4EA8FF]">{pl.predictedXp.toFixed(1)}</span>
                                      <span className="text-[var(--muted)] mx-1">→</span>
                                      <span>{pl.actualPoints !== null ? pl.actualPoints : '—'}</span>
                                    </div>
                                    {pDiff !== null && (
                                      <div
                                        dir="ltr"
                                        className={`text-[10px] ltr-inline ${
                                          pDiff >= 0 ? 'text-[#10B981]' : 'text-[#FF5C72]'
                                        }`}
                                      >
                                        {pDiff >= 0 ? `+${pDiff.toFixed(1)}` : pDiff.toFixed(1)}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="surface-card p-6 text-center text-xs text-[var(--muted)]">
              لا توجد جولات سابقة مسجلة لهذا الفريق بعد. اضغط «حفظ توقع الجولة {bootstrap.nextGw}» لبدء تتبع الدقة قبل الديدلاين.
            </div>
          )}
        </div>
      ) : manager ? (
        <>
          {/* Chips Used */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {(['wildcard', 'freehit', 'bboost', '3xc'] as const).map((chipKey) => {
              const used = manager.chips.filter((c) => c.name === chipKey);
              return (
                <div key={chipKey} className="surface-card p-3">
                  <div className="text-xs text-[var(--muted)]">{chipLabels[chipKey]}</div>
                  <div className="font-bold text-sm mt-1">
                    {used.length > 0 ? (
                      <span className="text-[var(--gold)] num">
                        مُفعّلة (الجولة {used.map((u) => u.event).join(', ')})
                      </span>
                    ) : (
                      <span className="text-[var(--accent)]">متاحة للاستخدام</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="surface-card p-3.5 sm:p-4 min-w-0">
            <h3 className="font-bold text-sm mb-2">مسار النقاط والترتيب العام</h3>
            {manager.history.length > 0 ? (
              <LineTrendChart
                invertY
                data={manager.history.map((h) => ({
                  label: `ج${h.event}`,
                  value: h.overallRank || 0,
                  subLabel: `${h.points} pts`,
                }))}
                valueFormatter={(v) => `#${formatNumberCompact(v)}`}
              />
            ) : (
              <p className="text-xs text-[var(--muted)] py-6 text-center">
                مستورد عبر JSON المباشر — ملخص الجولة {manager.profile.currentGw}:{' '}
                <b className="num text-[var(--accent)]">{manager.profile.eventPoints} pts</b>
              </p>
            )}
          </div>

          {manager.history.length > 0 && (
            <>
              <div className="md:hidden space-y-2">
                {[...manager.history].reverse().map((row) => {
                  const ev = completedEvents.find((e) => e.id === row.event);
                  return (
                    <div key={row.event} className="surface-card p-3 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-bold text-white num">
                          الجولة {row.event} · <span className="text-[var(--accent)]">{row.points} نقطة</span>
                          {ev?.averageEntryScore ? (
                            <span className="text-[var(--muted)] font-normal"> (متوسط {ev.averageEntryScore})</span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-[var(--muted)] num mt-0.5">
                          الإجمالي {row.totalPoints} · دكة {row.pointsOnBench} · انتقالات {row.eventTransfers}
                          {row.eventTransfersCost > 0 ? ` (-${row.eventTransfersCost})` : ''}
                        </div>
                      </div>
                      <div className="text-end shrink-0">
                        <div className="num font-bold text-white">
                          {row.overallRank ? `#${formatNumberCompact(row.overallRank)}` : '—'}
                        </div>
                        <div className="num text-[11px] text-[var(--gold)]">£{row.value.toFixed(1)}m</div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden md:block surface-card overflow-hidden">
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>الجولة</th>
                        <th>نقاط الجولة</th>
                        <th>المتوسط العام</th>
                        <th>الإجمالي</th>
                        <th>الترتيب العالمي</th>
                        <th>الانتقالات</th>
                        <th>خصم النقاط</th>
                        <th>نقاط الدكة</th>
                        <th>قيمة الفريق</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...manager.history].reverse().map((row) => {
                        const ev = completedEvents.find((e) => e.id === row.event);
                        return (
                          <tr key={row.event}>
                            <td className="num font-bold">الجولة {row.event}</td>
                            <td className="num font-black text-[var(--accent)]">{row.points}</td>
                            <td className="num text-[var(--muted)]">{ev?.averageEntryScore ?? '—'}</td>
                            <td className="num font-bold">{row.totalPoints}</td>
                            <td className="num">
                              {row.overallRank ? `#${row.overallRank.toLocaleString()}` : '—'}
                            </td>
                            <td className="num">{row.eventTransfers}</td>
                            <td className="num text-[var(--red)]">
                              {row.eventTransfersCost > 0 ? `-${row.eventTransfersCost}` : '0'}
                            </td>
                            <td className="num text-[var(--muted)]">{row.pointsOnBench}</td>
                            <td className="num">£{row.value.toFixed(1)}m</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      ) : (
        <div className="surface-card p-3.5 sm:p-5 space-y-4 min-w-0">
          <div className="flex items-start gap-3">
            <Trophy className="text-[var(--gold)] shrink-0 mt-0.5" size={20} />
            <div className="min-w-0">
              <h3 className="font-bold text-sm">ملخص الموسم العالمي 2026/27 (الجولة 1 إلى {bootstrap.currentGw})</h3>
              <p className="text-xs text-[var(--muted)] mt-1">
                اربط رقم فريقك في FPL (Entry ID) لعرض سجل جولاتك الشخصي، الرقائق المتبقية، وتوقعات النموذج لتشكيلتك.
              </p>
            </div>
          </div>
          <DualBarChart
            data={completedEvents.map((e) => ({
              label: `ج${e.id}`,
              primary: e.averageEntryScore,
              secondary: e.highestScore,
            }))}
          />
          <div className="md:hidden divide-y divide-[var(--line)]">
            {[...completedEvents].reverse().map((e) => (
              <div key={e.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold text-white">الجولة {e.id}</div>
                  <div className="num text-[11px] text-[var(--muted)]">
                    {e.deadlineTime ? e.deadlineTime.slice(0, 10) : '—'}
                  </div>
                </div>
                <div className="num text-end">
                  <div className="font-bold text-[var(--accent)]">المتوسط: {e.averageEntryScore}</div>
                  <div className="text-[11px] text-[var(--gold)]">الأعلى: {e.highestScore}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الجولة</th>
                  <th>الموعد</th>
                  <th>متوسط اللعبة</th>
                  <th>أعلى نقاط مسجلة</th>
                </tr>
              </thead>
              <tbody>
                {[...completedEvents].reverse().map((e) => (
                  <tr key={e.id}>
                    <td className="num font-bold">الجولة {e.id}</td>
                    <td className="num text-xs text-[var(--muted)]">
                      {e.deadlineTime ? e.deadlineTime.slice(0, 10) : '—'}
                    </td>
                    <td className="num font-bold text-[var(--accent)]">{e.averageEntryScore}</td>
                    <td className="num font-bold text-[var(--gold)]">{e.highestScore}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function ConnectAccountModal({
  bootstrap,
  currentEntryId,
  onLoadedBundle,
  onImportPicksJson,
  onClose,
}: {
  bootstrap: BootstrapPayload;
  currentEntryId: number | null;
  onLoadedBundle: (bundle: ManagerBundle) => void;
  onImportPicksJson: (
    rawJson: string,
    bankInput: number,
    entryIdHint?: number,
    teamNameHint?: string
  ) => boolean;
  onClose: () => void;
}) {
  const [entryInput, setEntryInput] = useState(currentEntryId ? String(currentEntryId) : '');
  const [teamNameInput, setTeamNameInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showJsonPaste, setShowJsonPaste] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [bankInput, setBankInput] = useState('0.5');

  const handleFetchEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = Number(entryInput.trim());
    if (!Number.isInteger(id) || id <= 0) {
      setErrorMsg('أدخل رقم معرّف صحيح (أرقام فقط، مثل 123456).');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch(`/api/fpl/entry/${id}`);
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message || 'تعذر جلب البيانات مباشرة.');
        if (data.error === 'FPL_IP_BLOCKED') {
          setShowJsonPaste(true);
        }
        return;
      }
      onLoadedBundle(data as ManagerBundle);
      onClose();
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم، جرّب لصق JSON أو التعديل اليدوي.');
      setShowJsonPaste(true);
    } finally {
      setLoading(false);
    }
  };

  const handleJsonImport = () => {
    const idHint = Number(entryInput.trim()) || undefined;
    const ok = onImportPicksJson(jsonText, Number(bankInput) || 0, idHint, teamNameInput.trim() || undefined);
    if (ok) {
      onClose();
    } else {
      setErrorMsg('صيغة JSON غير صالحة — تأكد من نسخ محتوى picks بالكامل.');
    }
  };

  const cleanId = entryInput.trim() || 'YOUR_TEAM_ID';
  const fplPicksUrl = `https://fantasy.premierleague.com/api/entry/${cleanId}/event/${bootstrap.currentGw}/picks/`;

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto surface-menu rounded-2xl p-4 sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
          <div className="flex items-center gap-2">
            <Link2 size={18} className="text-[var(--accent)]" />
            <h3 className="font-black text-base">ربط حساب FPL الرسمي</h3>
          </div>
          <button onClick={onClose} className="btn-ghost w-8 h-8 grid place-items-center">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleFetchEntry} className="mt-4 space-y-3">
          <div>
            <label className="text-xs text-[var(--muted)] block mb-1">
              رقم معرّف الفريق (Team / Entry ID) من رابط النقاط في موقع FPL
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="number"
                value={entryInput}
                onChange={(e) => setEntryInput(e.target.value)}
                placeholder="مثال: 458291"
                className="input-dark flex-1 px-3 py-2.5 text-sm num"
              />
              <button
                type="submit"
                disabled={loading}
                className="btn-accent px-4 py-2.5 text-xs sm:text-sm whitespace-nowrap shrink-0"
              >
                {loading ? 'جاري الجلب...' : 'تحميل فريقي'}
              </button>
            </div>
          </div>
        </form>

        {errorMsg && (
          <div className="mt-3 p-3 rounded-xl bg-[var(--amber)]/10 border border-[var(--amber)]/35 text-xs text-[var(--amber)] leading-5">
            {errorMsg}
          </div>
        )}

        <div className="mt-4 pt-3 border-t border-[var(--line)]">
          <button
            type="button"
            onClick={() => setShowJsonPaste((v) => !v)}
            className="text-xs text-[var(--accent)] font-bold hover:underline"
          >
            {showJsonPaste ? 'إخفاء الاستيراد المباشر عبر JSON' : 'أو استيراد سريع عبر نسخ JSON من المتصفح'}
          </button>

          {showJsonPaste && (
            <div className="mt-3 space-y-2.5 text-xs">
              <p className="text-[var(--muted)] leading-5">
                1. افتح هذا الرابط في تبويب متصفحك وانسخ النص الظاهر (سيتم استخراج البنك والنقاط والترتيب تلقائياً من <span className="latin">entry_history</span>):
                <code className="block mt-1 p-2 rounded bg-black/40 text-[11px] latin select-all break-all text-white">
                  {fplPicksUrl}
                </code>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-[var(--muted)] block mb-1">اسم الفريق (اختياري):</label>
                  <input
                    type="text"
                    value={teamNameInput}
                    onChange={(e) => setTeamNameInput(e.target.value)}
                    placeholder="مثال: FC HIKARI"
                    className="input-dark w-full px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-[var(--muted)] block mb-1">البنك الاحتياطي (£m):</label>
                  <input
                    type="number"
                    step="0.1"
                    value={bankInput}
                    onChange={(e) => setBankInput(e.target.value)}
                    className="input-dark w-full px-2.5 py-1.5 text-xs num"
                  />
                </div>
              </div>
              <textarea
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                rows={4}
                placeholder='{"active_chip":null,"entry_history":{"bank":16,...},"picks":[{"element":...}]}'
                className="input-dark w-full p-2.5 text-xs latin"
                dir="ltr"
              />
              <button onClick={handleJsonImport} className="btn-accent w-full py-2.5 text-xs">
                استيراد التشكيلة من JSON
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
