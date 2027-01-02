import { buildDefaultEliteSquad } from '../utils/fplEngine';
// FPL EDGE — Dashboard, My Team, Explorer & Transfers Views
import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Crown,
  Search,
  ShieldAlert,
  Star,
  X,
} from 'lucide-react';
import type {
  BootstrapPayload,
  FormationString,
  ManagerBundle,
  OptimalSquadResult,
  Player,
  RankMode,
  RankThreatPlayer,
} from '../types/fpl';
import {
  FORMATIONS,
  calcPlayerXp,
} from '../utils/fplEngine';
import { ClubKit } from './ClubKit';
import {
  InfoHint,
  posLabelAr,
} from './UxHelpers';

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
    <div className="surface-card p-3.5 sm:p-4 space-y-3 border-danger/30 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert size={17} className="text-danger shrink-0" />
          <div>
            <h3 className="font-bold text-sm text-ink">
              رادار الخطر على ترتيبي · Rank Threat Radar (خارج فريقك)
            </h3>
            <p className="text-[11px] text-muted">
              أخطر اللاعبين غير الموجودين في تشكيلتك بناءً على الملكية الفعالة المقدرة (EO%) و xP المتوقع للجولة.
            </p>
          </div>
        </div>
        <span className="text-[11px] text-muted num">
          أعلى {threats.length} تهديدات
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {threats.map((t) => {
          const badgeCls =
            t.threatLevel === 'extreme'
              ? 'bg-danger/15 text-danger border-danger/40'
              : t.threatLevel === 'high'
              ? 'bg-warn/15 text-warn border-warn/40'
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
              className="surface-sub p-3 flex flex-col justify-between gap-2 min-w-0 hover:border-accent/40 transition"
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
                      <div className="font-bold text-xs sm:text-sm text-ink group-hover:text-accent truncate">
                        {t.player.webName}
                      </div>
                      <div className="text-[10.5px] text-muted truncate">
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
                  <div className="text-[9.5px] text-muted inline-flex items-center justify-center">
                    الملكية الفعالة
                    <InfoHint
                      title="الملكية الفعالة"
                      text="نسبة المدربين الذين يمتلكون اللاعب أو وضعوه قائداً، وهي تحدد مدى خطورته على ترتيبك."
                    />
                  </div>
                  <div className="num font-bold text-ink">{t.effectiveOwnershipEst}%</div>
                </div>
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-muted">خسارة متوقعة</div>
                  <div className="num font-black text-danger">-{t.rankRiskPts}</div>
                </div>
                <div className="bg-black/25 rounded p-1.5">
                  <div className="text-[9.5px] text-muted">المتوقع (1 / 3ج)</div>
                  <div dir="ltr" className="num font-bold text-accent">
                    {t.xpNext} / {t.xp3}
                  </div>
                </div>
              </div>

              {t.suggestedOut && (
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-line text-[11px]">
                  <span className="text-muted truncate">
                    بديل مقترح:{' '}
                    <b className="text-ink">{t.suggestedOut.webName}</b>
                    {t.budgetGap > 0 ? (
                      <span className="text-warn num">
                        {' '}(نقص <span dir="ltr" className="bidi-isolate">£{t.budgetGap}m</span>)
                      </span>
                    ) : (
                      <span className="text-accent"> (ضمن الميزانية)</span>
                    )}
                  </span>
                  <button
                    onClick={() => onSimulateThreatSwap(t.suggestedOut!.id, t.player.id)}
                    className="btn-ghost px-2 py-1 text-[10.5px] text-accent font-bold shrink-0 whitespace-nowrap"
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
  linked,
  startInSuggestion,
}: {
  linked?: boolean;
  startInSuggestion?: boolean;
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
  const [viewMode, setViewMode] = useState<'mine' | 'ai' | 'elite'>(startInSuggestion ? 'ai' : 'mine');
  useEffect(() => {
    if (startInSuggestion) setViewMode('ai');
  }, [startInSuggestion]);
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
  const eliteSquad = useMemo(() => {
    const def = buildDefaultEliteSquad(bootstrap.players);
    if (!def) return null;
    const pick = (ids: number[]) => ids.map((id) => byId.get(id)).filter((p): p is Player => Boolean(p));
    const xi = pick(def.starters);
    const subs = pick(def.bench);
    const captain = byId.get(def.captainId);
    const viceCaptain = byId.get(def.viceCaptainId);
    if (!captain || !viceCaptain) return null;
    return {
      starters: xi,
      bench: subs,
      captain,
      viceCaptain,
      formation: def.formation,
      totalCost: [...xi, ...subs].reduce((s, p) => s + p.price, 0),
    };
  }, [bootstrap.players, byId]);
  // Any preview (AI or elite) is read-only: the user's own squad is never touched
  const preview =
    viewMode === 'ai' ? aiRecommendedSquad : viewMode === 'elite' ? eliteSquad : null;
  const isAiView = Boolean(preview);

  const starters = useMemo(() => {
    if (preview) return preview.starters;
    return starterIds.map((id) => byId.get(id)).filter((p): p is Player => Boolean(p));
  }, [preview, starterIds, byId]);

  const bench = useMemo(() => {
    if (preview) return preview.bench;
    return benchIds.map((id) => byId.get(id)).filter((p): p is Player => Boolean(p));
  }, [preview, benchIds, byId]);

  const activeCaptainId = preview ? preview.captain.id : captainId;
  const activeViceId = preview ? preview.viceCaptain.id : viceCaptainId;
  const activeFormation = preview ? preview.formation : formation;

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

  const squadCost = (preview ? preview.totalCost : squadPlayers.reduce((s, p) => s + p.price, 0));
  const teamXpTotal = preview
    ? preview.starters.reduce(
        (s, p) => s + calcPlayerXp(p, rankMode) * (p.id === preview.captain.id ? 2 : 1),
        0
      )
    : myTeamXpTotal;

  const aiOverlapCount = useMemo(() => {
    if (!aiRecommendedSquad) return 0;
    const allAi = [...aiRecommendedSquad.starters, ...aiRecommendedSquad.bench];
    return allAi.filter((p) => userStarterSet.has(p.id)).length;
  }, [aiRecommendedSquad, userStarterSet]);

  const clubExposure = useMemo(() => {
    const map = new Map<string, number>();
    const list = preview ? [...preview.starters, ...preview.bench] : squadPlayers;
    for (const p of list) {
      map.set(p.club, (map.get(p.club) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [squadPlayers, preview]);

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
            ? 'ring-2 ring-warn bg-black/55 scale-[1.02]'
            : isNewInAi
            ? 'ring-1 ring-accent/60 hover:bg-black/25'
            : 'hover:bg-black/25'
        }`}
      >
        {/* Top metadata row above jersey so badges (e.g. حارس / 1 / 2 / 3 / LIVE) never overlap the shirt */}
        <div className="w-full flex items-center justify-between px-1 pt-1 min-h-[16px] gap-1">
          <div className="flex items-center min-w-0">
            {live?.isLive ? (
              <span className="bg-accent text-onaccent text-[8.5px] font-black px-1 rounded num leading-tight whitespace-nowrap">
                LIVE {live.livePoints}
              </span>
            ) : isNewInAi ? (
              <span className="bg-accent text-onaccent text-[8.5px] font-black px-1 rounded latin leading-tight">
                IN
              </span>
            ) : (
              p.chanceOfPlaying !== null &&
              p.chanceOfPlaying < 100 && (
                <span className="bg-danger text-white text-[8.5px] font-black px-1 rounded num leading-tight">
                  {p.chanceOfPlaying}%
                </span>
              )
            )}
          </div>
          {benchLabel && (
            <span className="bg-black/75 text-muted text-[8.5px] font-bold px-1.5 py-0.5 rounded leading-none whitespace-nowrap">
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
                isCaptain ? 'bg-card text-warn' : 'bg-[#E2E8F0] text-card'
              }`}
              title={isCaptain ? 'القائد' : 'نائب القائد'}
            >
              {isCaptain ? (
                <Star size={11} className="fill-warn text-warn" />
              ) : (
                <span className="text-[8.5px] font-black leading-none">VC</span>
              )}
            </span>
          )}
        </div>

        {/* Dark High-Contrast Nameplate */}
        <div className="w-full bg-[#090F1D]/95 text-ink font-bold text-[10px] sm:text-xs px-1 py-0.5 text-center truncate border-t border-ink/10">
          {p.webName}
        </div>

        {/* Price / xP Strip */}
        <div className="w-full bg-[#151F33]/95 text-[9.5px] sm:text-[11px] px-1 py-0.5 text-center truncate num flex items-center justify-center gap-1">
          {tileViewMode === 'price' ? (
            <>
              <span className="font-bold text-ink">£{p.price.toFixed(1)}m</span>
              {delta !== 0 ? (
                <span
                  className={`text-[9px] font-bold ${
                    delta > 0 ? 'text-accent' : 'text-danger'
                  }`}
                >
                  {delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)}
                </span>
              ) : (
                <span className="hidden sm:inline text-[9px] text-muted latin">
                  {p.nextFixtureLabel}
                </span>
              )}
            </>
          ) : (
            <>
              <span className="font-black text-accent">{xp} نقطة</span>
              <span className="text-[9px] text-muted latin hidden sm:inline">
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
                className={fx ? `fdr-${fdrVal} block h-full` : 'bg-ink/15 block h-full'}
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
      {/* Compact title and squad switcher */}
      <div className="surface-card p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-sm font-black text-ink truncate min-w-0">
            {viewMode === 'elite' && preview
              ? 'تشكيلة النخبة (معاينة)'
              : preview
              ? 'التشكيلة المقترحة (معاينة)'
              : manager
              ? manager.profile.name
              : 'فريقي'}
          </h1>
          <span className="text-[11px] font-bold text-accent whitespace-nowrap">
            <span dir="ltr" className="num bidi-isolate">{activeFormation}</span> ·{' '}
            <span dir="ltr" className="num bidi-isolate">{teamXpTotal.toFixed(1)}</span> متوقعة
          </span>
        </div>

        <div className={`grid gap-1.5 ${linked ? 'grid-cols-3' : 'grid-cols-4'}`}>
          {(
            [
              ['mine', 'فريقي'],
              ['elite', 'النخبة'],
              ['ai', 'المقترحة'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setViewMode(id);
                setSelectedSwapId(null);
              }}
              className={`btn-ghost min-h-[36px] px-1 text-[11px] font-bold whitespace-nowrap ${viewMode === id ? 'active' : ''}`}
            >
              {label}
            </button>
          ))}
          {!linked && (
            <button onClick={onOpenConnectModal} className="btn-accent min-h-[36px] px-1 text-[11px] whitespace-nowrap">
              ربط الحساب
            </button>
          )}
        </div>

        {preview && (
          <button
            onClick={() => {
              if (viewMode === 'elite') onResetDefaultSquad();
              else if (aiRecommendedSquad) onApplyAiRecommended?.(aiRecommendedSquad);
              setViewMode('mine');
            }}
            className="btn-accent w-full min-h-[36px] text-[11px]"
          >
            اعتمد هذه التشكيلة
          </button>
        )}
      </div>

      {/* Recovery Guard if squad has <15 players */}
      {!isAiView && squadPlayers.length < 15 && (
        <div className="surface-card p-3 border-warn/50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-warn font-bold">
            تنبيه: عدد اللاعبين المحملين {squadPlayers.length}/15 فقط — استعد التشكيلة الكاملة أو أعد الاستيراد.
          </span>
          <button onClick={onResetDefaultSquad} className="btn-accent px-3 py-1.5 text-xs">
            استعادة 15 لاعباً
          </button>
        </div>
      )}

      {/* Formation & Tile Mode Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!isAiView ? (
          <label className="flex items-center gap-2 text-xs text-muted flex-1">
            <span className="whitespace-nowrap">خطة اللعب</span>
            <select
              aria-label="خطة اللعب"
              dir="ltr"
              value={formation}
              onChange={(e) => onSetFormation(e.target.value as FormationString)}
              className="input-dark num px-3 min-h-[38px] text-xs font-bold flex-1"
            >
              {(Object.keys(FORMATIONS) as FormationString[]).map((fmt) => (
                <option key={fmt} value={fmt}>{fmt}</option>
              ))}
            </select>
          </label>
        ) : (
          <div className="text-xs text-warn font-bold">
            التشكيلة المقترحة: <span className="num">{activeFormation}</span> · القائد:{' '}
            {aiRecommendedSquad?.captain.webName} · اضغط على أي لاعب لعرض تفاصيله
          </div>
        )}

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setTileViewMode('price')}
            className={`btn-ghost px-2.5 min-h-[38px] text-[11px] text-center ${
              tileViewMode === 'price' ? 'active' : ''
            }`}
          >
            الأسعار
          </button>
          <button
            onClick={() => setTileViewMode('xp')}
            className={`btn-ghost px-2.5 min-h-[38px] text-[11px] text-center ${
              tileViewMode === 'xp' ? 'active' : ''
            }`}
          >
            المتوقع
          </button>
        </div>
      </div>

      {/* Active Swap Banner */}
      {!isAiView && selectedSwapId !== null && (
        <div className="surface-card px-3.5 py-2.5 border-warn/60 bg-warn/10 flex items-center justify-between gap-2 text-xs">
          <span className="text-warn font-bold">
            وضع التبديل: اختر اللاعب الآخر لإتمام التبديل مع{' '}
            <span className="text-ink">{byId.get(selectedSwapId)?.webName}</span>
          </span>
          <button
            onClick={() => setSelectedSwapId(null)}
            className="btn-ghost px-2.5 py-1 text-[11px] text-ink shrink-0"
          >
            إلغاء
          </button>
        </div>
      )}

      <div className="space-y-3">
        {/* Pitch + Bench + Screenshot Summary Footer */}
        <div className="min-w-0 space-y-2.5">
          <div className="pitch px-1.5 py-3 sm:p-5 min-h-[360px] sm:min-h-[520px] flex flex-col justify-between gap-2.5 sm:gap-3.5">
            {/* Subtle Penalty Box Line Accent */}
            <div className="pointer-events-none absolute top-[10px] left-1/2 -translate-x-1/2 w-[38%] h-10 sm:h-14 border border-t-0 border-ink/20 rounded-b-lg" />
            <div className="pointer-events-none absolute bottom-[10px] left-1/2 -translate-x-1/2 w-[38%] h-10 sm:h-14 border border-b-0 border-ink/20 rounded-t-lg" />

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
              <span className="text-xs font-bold text-muted">
                دكة البدلاء (الترتيب 1 ← 3)
              </span>
              <span className="text-[11px] text-muted num">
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
            <div className="space-y-1.5 text-xs sm:text-sm divide-y divide-line">
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-muted">الانتقالات المجانية:</span>
                <b className="num text-ink">{freeTransfers}</b>
              </div>
              <div className="flex items-center justify-between pt-1.5">
                <span className="text-muted">النقاط المتوقعة للتشكيلة:</span>
                <b className="num text-accent">{teamXpTotal.toFixed(1)} نقطة</b>
              </div>
              <div className="flex items-center justify-between pt-1.5">
                <span className="text-muted">الميزانية المتبقية (البنك):</span>
                <b dir="ltr" className="num text-warn">£{bank.toFixed(1)}m</b>
              </div>
            </div>

            <div className="text-center border-s border-line ps-3 space-y-0.5">
              <div className="text-xs sm:text-sm font-black text-ink num">
                آخر موعد للجولة {bootstrap.nextGw}
              </div>
              <div className="text-xs sm:text-sm text-muted num">{deadlineDayStr}</div>
              {deadlineTimeStr && (
                <div className="text-xs sm:text-sm text-ink font-bold num">{deadlineTimeStr}</div>
              )}
            </div>
          </div>
        </div>

      </div>

      {overClubLimit.length > 0 && (
        <p className="surface-card p-3 text-xs text-danger font-bold">
          لديك أكثر من 3 لاعبين من نادي {overClubLimit.map(([c]) => c).join('، ')}. القانون يسمح بثلاثة فقط.
        </p>
      )}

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
            <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-line">
              <div className="flex items-center gap-3 min-w-0">
                <ClubKit
                  club={actionPlayer.club}
                  isGoalkeeper={actionPlayer.pos === 'GKP'}
                  className="w-11 h-11 shrink-0"
                />
                <div className="min-w-0">
                  <h4 className="font-black text-base text-ink truncate">{actionPlayer.webName}</h4>
                  <div className="text-xs text-muted truncate">
                    <span className="latin">{actionPlayer.club}</span> · {posLabelAr(actionPlayer.pos)} ·{' '}
                    <span dir="ltr" className="num bidi-isolate">
                      £{actionPlayer.price.toFixed(1)}m
                    </span>{' '}
                    · النقاط المتوقعة{' '}
                    <span className="num text-accent font-bold">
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
                    تعيين كقائد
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
                    نائب القائد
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
              <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={slotSearch}
                onChange={(e) => setSlotSearch(e.target.value)}
                placeholder="ابحث بالاسم أو النادي..."
                className="input-dark w-full pr-9 pl-3 py-2 text-xs"
              />
            </div>
            <div className="mt-3 flex-1 overflow-y-auto divide-y divide-line">
              {replacementCandidates.map((cand) => (
                <button
                  key={cand.id}
                  onClick={() => {
                    onReplaceSquadPlayer(editingPlayer.id, cand.id);
                    setEditingSlotId(null);
                    setSlotSearch('');
                  }}
                  className="w-full py-2.5 px-1 flex items-center justify-between text-start hover:bg-ink/[0.04]"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{cand.webName}</div>
                    <div className="text-[11px] text-muted truncate">
                      <span className="latin">{cand.club}</span> ·{' '}
                      <span dir="ltr" className="num bidi-isolate">£{cand.price.toFixed(1)}m</span> ·{' '}
                      <span dir="ltr" className="latin bidi-isolate">{cand.nextFixtureLabel}</span>
                    </div>
                  </div>
                  <div className="num text-xs font-bold text-accent shrink-0 ms-2">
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


