// FPL EDGE — Comparison, Optimizer, Analytics & Account Connection Views
import React, {
  useEffect,
  useState,
} from 'react';
import {
  Link2,
  Trophy,
} from 'lucide-react';
import type {
  BootstrapPayload,
  ManagerBundle,
  PositionCode,
} from '../types/fpl';
import { apiFetch } from '../utils/apiClient';
import {
  formatNumberCompact,
} from '../utils/fplEngine';
import {
  DualBarChart,
  LineTrendChart,
} from './Charts';
import {
  posLabelAr,
} from './UxHelpers';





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
          <h2 className="text-lg font-black text-ink">السجل وتوقعات تشكيلتي</h2>
          <p className="text-xs text-muted">
            قارن ما توقعه النموذج لتشكيلتك في كل جولة مع النقاط الفعلية، مع سجل الترتيب والرقائق.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {resolvedEntryId > 0 && squadStarterIds?.length === 11 && (
            <button
              type="button"
              onClick={handleSaveSnapshot}
              disabled={savingSnapshot}
              className="btn-ghost px-3 py-2 text-xs font-bold text-accent border-accent/35 whitespace-nowrap"
            >
              {savingSnapshot ? 'جاري الحفظ...' : `حفظ توقع الجولة ${bootstrap.nextGw}`}
            </button>
          )}
          {resolvedEntryId === 0 && (
          <button
            onClick={onOpenConnectModal}
            className="btn-accent px-4 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Link2 size={14} />
            ربط الحساب
          </button>
          )}
        </div>
      </div>

      {snapshotMsg && (
        <div className="rounded-xl bg-accent/10 border border-accent/35 px-3 py-2 text-xs font-bold text-accent">
          {snapshotMsg}
        </div>
      )}

      {/* Clean Section Switcher */}
      <div className="inline-flex rounded-xl border border-ink/[0.08] bg-card p-1 gap-1 w-full sm:w-auto">
        <button
          type="button"
          onClick={() => setHistSection('model')}
          className={`flex-1 sm:flex-none min-h-[38px] px-3.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            histSection === 'model'
              ? 'bg-accent text-onaccent'
              : 'text-muted hover:text-ink'
          }`}
        >
          توقعات تشكيلتي (المتوقع vs الفعلي)
        </button>
        <button
          type="button"
          onClick={() => setHistSection('season')}
          className={`flex-1 sm:flex-none min-h-[38px] px-3.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            histSection === 'season'
              ? 'bg-accent text-onaccent'
              : 'text-muted hover:text-ink'
          }`}
        >
          سجل الجولات والترتيب
        </button>
      </div>

      {histSection === 'model' ? (
        <div className="space-y-3">
          {resolvedEntryId === 0 ? (
            <div className="surface-card p-6 text-center space-y-3">
              <p className="text-xs sm:text-sm text-muted">
                اربط رقم فريقك في <span dir="ltr" className="ltr-inline text-ink font-bold">FPL</span> لعرض ما توقعه النموذج لكل لاعب في تشكيلتك ومقارنته بنقاطك الفعلية في كل جولة.
              </p>
              <button onClick={onOpenConnectModal} className="btn-accent px-5 py-2.5 text-xs">
                ربط الفريق الآن
              </button>
            </div>
          ) : modelLoading && !modelHist ? (
            <div className="surface-card p-6 text-center text-xs text-muted">
              جاري حساب ومقارنة توقعات النموذج لتشكيلتك عبر الجولات...
            </div>
          ) : modelError ? (
            <div className="surface-card p-6 text-center space-y-2.5">
              <div className="text-xs font-bold text-warn">{modelError}</div>
              <button type="button" onClick={loadModelHistory} className="btn-ghost px-4 py-2 text-xs font-bold">
                إعادة المحاولة
              </button>
            </div>
          ) : modelHist && modelHist.gameweeks.length > 0 ? (
            <>
              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="surface-card p-3">
                  <div className="text-[11px] text-muted">متوسط المتوقع (النموذج)</div>
                  <div className="num text-xl font-black text-info mt-0.5">
                    {modelHist.summary.avgPredictedXp.toFixed(1)}
                  </div>
                  <div className="text-[10.5px] text-muted num">
                    {modelHist.summary.evaluatedGws} جولة مقيّمة
                  </div>
                </div>
                <div className="surface-card p-3">
                  <div className="text-[11px] text-muted">متوسط نقاطك الفعلية</div>
                  <div className="num text-xl font-black text-accent mt-0.5">
                    {modelHist.summary.avgActualPoints.toFixed(1)}
                  </div>
                  <div className="text-[10.5px] text-muted num">
                    لقطات محفوظة: {modelHist.summary.lockedSnapshotsCount}
                  </div>
                </div>
                <div className="surface-card p-3">
                  <div className="text-[11px] text-muted">متوسط الخطأ (MAE)</div>
                  <div className="num text-xl font-black text-warn mt-0.5">
                    {modelHist.summary.mae.toFixed(1)}
                  </div>
                  <div className="text-[10.5px] text-muted">فرق إجمالي الجولة</div>
                </div>
                <div className="surface-card p-3">
                  <div className="text-[11px] text-muted">القائد (متوقع / فعلي)</div>
                  <div className="num text-lg font-black text-ink mt-0.5">
                    {modelHist.summary.captainAvgPredicted.toFixed(1)}
                    <span className="text-muted mx-1">/</span>
                    <span className="text-accent">{modelHist.summary.captainAvgActual.toFixed(1)}</span>
                  </div>
                  <div className="text-[10.5px] text-muted">بعد مضاعفة الشارة</div>
                </div>
              </div>

              {/* Dual Bar Chart: Predicted vs Actual per GW */}
              <div className="surface-card p-3.5 sm:p-4 min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <h3 className="font-bold text-ink">المتوقع من النموذج مقابل الفعلي لتشكيلتك</h3>
                  <div className="flex items-center gap-3 text-[10.5px] text-muted">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-sm bg-accent" />
                      متوقع
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-sm bg-warn" />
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
                        className="w-full p-3 flex flex-wrap items-center justify-between gap-2 text-start hover:bg-ink/[0.03] transition cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-black text-sm text-ink num">الجولة {g.gw}</span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                                g.source === 'locked_pre_deadline'
                                  ? 'bg-accent/15 text-accent'
                                  : 'bg-ink/[0.06] text-muted'
                              }`}
                            >
                              {g.source === 'locked_pre_deadline' ? 'محفوظ قبل الموعد' : 'إعادة بناء تاريخية'}
                            </span>
                            <span dir="ltr" className="text-[11px] text-muted num ltr-inline">
                              {g.formation}
                            </span>
                          </div>
                          <div className="text-[11px] text-muted mt-0.5">
                            القائد: <b className="text-ink">{g.captainName}</b> · متوقع{' '}
                            <span className="num text-info">{g.captainPredictedXp.toFixed(1)}</span>
                            {g.captainActualPoints !== null && (
                              <>
                                {' '}
                                / فعلي <span className="num text-accent">{g.captainActualPoints}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 num">
                          <div className="text-end">
                            <div className="text-[10px] text-muted">متوقع</div>
                            <div className="text-sm font-black text-info">
                              {g.predictedTotalXp.toFixed(1)}
                            </div>
                          </div>
                          <div className="text-end">
                            <div className="text-[10px] text-muted">فعلي</div>
                            <div className="text-sm font-black text-ink">
                              {g.actualTotalPoints !== null ? g.actualTotalPoints : '—'}
                            </div>
                          </div>
                          {diff !== null && (
                            <span
                              dir="ltr"
                              className={`text-xs font-black px-2 py-1 rounded-lg ltr-inline ${
                                diff >= 0
                                  ? 'bg-accent/15 text-accent'
                                  : 'bg-danger/15 text-danger'
                              }`}
                            >
                              {diff >= 0 ? `+${diff.toFixed(1)}` : diff.toFixed(1)}
                            </span>
                          )}
                        </div>
                      </button>

                      {isOpen && (
                        <div className="border-t border-ink/[0.08] p-3 bg-bg/60 space-y-2">
                          <div className="text-[11px] font-bold text-muted">تفاصيل اللاعبين (المتوقع vs الفعلي):</div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                            {g.players.map((pl) => {
                              const pDiff = pl.actualPoints !== null ? pl.actualPoints - pl.predictedXp : null;
                              return (
                                <div
                                  key={`${g.gw}_${pl.id}`}
                                  className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-xs ${
                                    pl.isStarter
                                      ? 'border-ink/[0.08] bg-card'
                                      : 'border-ink/[0.05] bg-black/25 opacity-80'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="font-bold text-ink truncate">
                                      {pl.webName}{' '}
                                      {pl.isCaptain && <span className="text-warn text-[10px]">(قائد)</span>}
                                      {pl.isViceCaptain && <span className="text-muted text-[10px]">(نائب)</span>}
                                      {!pl.isStarter && <span className="text-muted text-[10px]">(دكة)</span>}
                                    </div>
                                    <div className="text-[10.5px] text-muted">
                                      {pl.club} · {posLabelAr(pl.pos)}
                                    </div>
                                  </div>
                                  <div className="text-end num shrink-0">
                                    <div className="font-bold text-ink">
                                      <span className="text-info">{pl.predictedXp.toFixed(1)}</span>
                                      <span className="text-muted mx-1">→</span>
                                      <span>{pl.actualPoints !== null ? pl.actualPoints : '—'}</span>
                                    </div>
                                    {pDiff !== null && (
                                      <div
                                        dir="ltr"
                                        className={`text-[10px] ltr-inline ${
                                          pDiff >= 0 ? 'text-accent' : 'text-danger'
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
            <div className="surface-card p-6 text-center text-xs text-muted">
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
                  <div className="text-xs text-muted">{chipLabels[chipKey]}</div>
                  <div className="font-bold text-sm mt-1">
                    {used.length > 0 ? (
                      <span className="text-warn num">
                        مُفعّلة (الجولة {used.map((u) => u.event).join(', ')})
                      </span>
                    ) : (
                      <span className="text-accent">متاحة للاستخدام</span>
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
              <p className="text-xs text-muted py-6 text-center">
                مستورد عبر JSON المباشر — ملخص الجولة {manager.profile.currentGw}:{' '}
                <b className="num text-accent">{manager.profile.eventPoints} pts</b>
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
                        <div className="font-bold text-ink num">
                          الجولة {row.event} · <span className="text-accent">{row.points} نقطة</span>
                          {ev?.averageEntryScore ? (
                            <span className="text-muted font-normal"> (متوسط {ev.averageEntryScore})</span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-muted num mt-0.5">
                          الإجمالي {row.totalPoints} · دكة {row.pointsOnBench} · انتقالات {row.eventTransfers}
                          {row.eventTransfersCost > 0 ? ` (-${row.eventTransfersCost})` : ''}
                        </div>
                      </div>
                      <div className="text-end shrink-0">
                        <div className="num font-bold text-ink">
                          {row.overallRank ? `#${formatNumberCompact(row.overallRank)}` : '—'}
                        </div>
                        <div className="num text-[11px] text-warn">£{row.value.toFixed(1)}m</div>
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
                            <td className="num font-black text-accent">{row.points}</td>
                            <td className="num text-muted">{ev?.averageEntryScore ?? '—'}</td>
                            <td className="num font-bold">{row.totalPoints}</td>
                            <td className="num">
                              {row.overallRank ? `#${row.overallRank.toLocaleString()}` : '—'}
                            </td>
                            <td className="num">{row.eventTransfers}</td>
                            <td className="num text-danger">
                              {row.eventTransfersCost > 0 ? `-${row.eventTransfersCost}` : '0'}
                            </td>
                            <td className="num text-muted">{row.pointsOnBench}</td>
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
            <Trophy className="text-warn shrink-0 mt-0.5" size={20} />
            <div className="min-w-0">
              <h3 className="font-bold text-sm">ملخص الموسم العالمي 2026/27 (الجولة 1 إلى {bootstrap.currentGw})</h3>
              <p className="text-xs text-muted mt-1">
                اربط رقم فريقك في FPL  لعرض سجل جولاتك الشخصي، الرقائق المتبقية، وتوقعات النموذج لتشكيلتك.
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
          <div className="md:hidden divide-y divide-line">
            {[...completedEvents].reverse().map((e) => (
              <div key={e.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold text-ink">الجولة {e.id}</div>
                  <div className="num text-[11px] text-muted">
                    {e.deadlineTime ? e.deadlineTime.slice(0, 10) : '—'}
                  </div>
                </div>
                <div className="num text-end">
                  <div className="font-bold text-accent">المتوسط: {e.averageEntryScore}</div>
                  <div className="text-[11px] text-warn">الأعلى: {e.highestScore}</div>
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
                    <td className="num text-xs text-muted">
                      {e.deadlineTime ? e.deadlineTime.slice(0, 10) : '—'}
                    </td>
                    <td className="num font-bold text-accent">{e.averageEntryScore}</td>
                    <td className="num font-bold text-warn">{e.highestScore}</td>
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

