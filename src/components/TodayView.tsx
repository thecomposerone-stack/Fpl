import React, { useMemo } from 'react';
import { AlertTriangle, ArrowLeftRight, Crown, Wand2 } from 'lucide-react';
import type {
  BootstrapPayload,
  OptimalSquadResult,
  Player,
  RankMode,
  TransferRecommendation,
} from '../types/fpl';
import { calcPlayerXp } from '../utils/fplEngine';
import { DeadlineCountdown } from './DeadlineCountdown';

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
  onSelectPlayer,
  onSetCaptain,
  onImprove,
  onFindReplacement,
  onGoToFixtures,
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
  onSelectPlayer: (p: Player) => void;
  onSetCaptain: (playerId: number) => void;
  onImprove: () => void;
  onFindReplacement: (pos: string) => void;
  onGoToFixtures: () => void;
}) {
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
        title: `${p.webName} قد لا يلعب`,
        subtitle:
          p.news?.trim() ||
          (p.chanceOfPlaying !== null
            ? `فرصة مشاركته ${p.chanceOfPlaying}%`
            : 'مشاركته غير مؤكدة'),
        actionLabel: 'اختر بديلاً',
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
        title: `مباراتان لبعض الفرق في الجولة ${nextGw}`,
        subtitle: `فرق تلعب مباراتين: ${dgwTeams}`,
        actionLabel: 'عرض المباريات',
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
      actionLabel: 'عرض المباريات',
    };
  }, [squadPlayers, starterIds, bootstrap.fixtures, bootstrap.teams, bootstrap.currentGw, targetEvent, rankMode]);

  const captainFixture = bestCaptain?.upcomingFixtures[0];
  const transfer = topTransfers[0] || null;

  return (
    <div className="space-y-3" dir="rtl">
      <section className="surface-card hero-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-sm font-black text-ink">
            الجولة <span dir="ltr" className="num bidi-isolate">{targetEvent?.id ?? bootstrap.currentGw}</span>
          </h1>
          <div className="text-sm font-black">
            <DeadlineCountdown deadline={targetEvent?.deadlineTime} />
          </div>
        </div>

        <div>
          <div className="text-xs text-muted">النقاط المتوقعة لفريقك</div>
          <div dir="ltr" className="num bidi-isolate text-5xl font-black text-ink leading-tight text-right">
            {teamXp.toFixed(1)}
          </div>
          <div className="text-xs text-muted">
            في البنك <span dir="ltr" className="num bidi-isolate text-ink font-bold">£{bank.toFixed(1)}m</span>
            <span className="mx-2">·</span>
            تبديلات مجانية <span className="num text-ink font-bold">{freeTransfers}</span>
          </div>
        </div>

        <button type="button" onClick={onImprove} className="btn-accent w-full text-sm font-black inline-flex items-center justify-center gap-2">
          <Wand2 size={16} />
          <span>حسّن فريقي</span>
          {xpGainPotential > 0.2 && (
            <span dir="ltr" className="num bidi-isolate">+{xpGainPotential.toFixed(1)}</span>
          )}
        </button>
        <p className="text-[11px] text-muted text-center">تشاهد الفرق أولاً، ولا يتغير شيء قبل موافقتك.</p>
      </section>

      <h2 className="text-xs font-bold text-muted px-1 pt-1">قبل إغلاق الجولة</h2>
      <section className="surface-card overflow-hidden divide-y divide-line">
        {bestCaptain && (
          <div className="p-3.5 flex items-center gap-3">
            <Crown size={20} className="text-warn shrink-0" />
            <button type="button" onClick={() => onSelectPlayer(bestCaptain)} className="flex-1 min-w-0 text-start cursor-pointer">
              <div className="text-[11px] text-muted">أفضل قائد (نقاطه مضاعفة)</div>
              <div className="text-base font-black text-ink truncate">
                <span dir="ltr" className="latin bidi-isolate">{bestCaptain.webName}</span>
              </div>
              {captainFixture && (
                <div className="text-[11px] text-muted">
                  ضد <span dir="ltr" className="latin bidi-isolate">{captainFixture.opponentShort}</span>
                  {captainFixture.isHome ? ' على أرضه' : ' خارج أرضه'}
                </div>
              )}
            </button>
            {isCurrentCaptainBest ? (
              <span className="text-xs font-bold text-accent whitespace-nowrap">قائدك الحالي ✓</span>
            ) : (
              <button type="button" onClick={() => onSetCaptain(bestCaptain.id)} className="btn-ghost px-3 text-xs font-bold whitespace-nowrap">
                اجعله قائداً
              </button>
            )}
          </div>
        )}

        <div className="p-3.5 flex items-center gap-3">
          <AlertTriangle
            size={20}
            className={`shrink-0 ${alertDecision.kind === 'injury' ? 'text-danger' : alertDecision.kind === 'dgw' ? 'text-info' : 'text-accent'}`}
          />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-black text-ink">{alertDecision.title}</div>
            <div className="text-[11px] text-muted line-clamp-2">{alertDecision.subtitle}</div>
          </div>
          {alertDecision.kind !== 'clear' && (
            <button
              type="button"
              onClick={() =>
                alertDecision.kind === 'injury' && alertDecision.player
                  ? onFindReplacement(alertDecision.player.pos)
                  : onGoToFixtures()
              }
              className="btn-ghost px-3 text-xs font-bold whitespace-nowrap"
            >
              {alertDecision.actionLabel}
            </button>
          )}
        </div>

        {transfer && (
          <div className="p-3.5 flex items-center gap-3">
            <ArrowLeftRight size={20} className="text-accent shrink-0" />
            <button type="button" onClick={() => onSelectPlayer(transfer.inPlayer)} className="flex-1 min-w-0 text-start cursor-pointer">
              <div className="text-[11px] text-muted">تبديل مقترح</div>
              <div className="text-sm font-black text-ink">
                أخرج <span dir="ltr" className="latin bidi-isolate text-danger">{transfer.outPlayer.webName}</span>
                {' '}وأدخل <span dir="ltr" className="latin bidi-isolate text-accent">{transfer.inPlayer.webName}</span>
              </div>
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
