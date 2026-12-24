// FPL EDGE — Client Lineup, Transfer & Wildcard Optimization Engine
import type {
  FormationString,
  OptimalSquadResult,
  Player,
  PositionCode,
  RankMode,
  RankThreatPlayer,
  SquadUpgradePlan,
  SquadWeakLink,
  TransferRecommendation,
} from '../types/fpl';

export const FORMATIONS: Record<
  FormationString,
  { def: number; mid: number; fwd: number }
> = {
  '3-4-3': { def: 3, mid: 4, fwd: 3 },
  '3-5-2': { def: 3, mid: 5, fwd: 2 },
  '4-3-3': { def: 4, mid: 3, fwd: 3 },
  '4-4-2': { def: 4, mid: 4, fwd: 2 },
  '4-5-1': { def: 4, mid: 5, fwd: 1 },
  '5-3-2': { def: 5, mid: 3, fwd: 2 },
  '5-4-1': { def: 5, mid: 4, fwd: 1 },
};

export const RANK_MODE_LABELS: Record<RankMode, { label: string; desc: string }> = {
  safe: {
    label: 'الآمن (Safe)',
    desc: 'يحافظ على ثبات xP ويعطي أولوية الترتيب لاحتمال البداية 60+ دقيقة والأرضية (P10).',
  },
  balanced: {
    label: 'المتوازن (Balanced)',
    desc: 'يرتّب اللاعبين وفق العائد المعدل بالمخاطر (Mean xP - 0.10·SD) والوسيط.',
  },
  upside: {
    label: 'سقف النقاط (Upside)',
    desc: 'يحافظ على Mean xP ويعطي أولوية لاحتمال +10/+15 نقطة وسقف P90 والديفرنشال.',
  },
};

export function normalizeRankMode(raw: unknown): RankMode {
  if (raw === 'safe' || raw === 'balanced' || raw === 'upside') return raw;
  if (raw === 'ev' || raw === 'bal') return 'balanced';
  if (raw === 'agg' || raw === 'rank1') return 'upside';
  return 'balanced';
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function getMinutesFactor(player: Player): number {
  if (player.prediction) {
    return clamp(player.prediction.minutes.expectedMinutes / 90, 0, 1);
  }
  const availProb =
    player.chanceOfPlaying !== null ? clamp(player.chanceOfPlaying / 100, 0, 1) : 1;
  if (availProb === 0 || player.status === 'i' || player.status === 's') return 0;
  if (player.minutes <= 0 && player.starts === 0) return availProb * 0.25;
  const maxPossibleMinutes = Math.max(90, player.starts * 90);
  const avgShare = clamp(player.minutes / maxPossibleMinutes, 0.35, 1);
  return availProb * avgShare;
}

export function getPredictedMinutes(player: Player): number {
  if (player.prediction) {
    return Math.round(player.prediction.minutes.expectedMinutes);
  }
  if (player.nextMatchesCount === 0) return 0;
  const factor = getMinutesFactor(player);
  const base = Math.round(clamp(factor * 88, 0, 90));
  return base * player.nextMatchesCount;
}

export function calcFixtureMultiplier(fdr: number, isHome: boolean): number {
  const fdrMap: Record<number, number> = {
    1: 1.24,
    2: 1.12,
    3: 1.0,
    4: 0.87,
    5: 0.74,
  };
  const base = fdrMap[clamp(Math.round(fdr), 1, 5)] || 1.0;
  return base * (isHome ? 1.05 : 0.96);
}

/**
 * Invariant Mean Expected Points (xP) for the next Gameweek.
 * Switching between SAFE / BALANCED / UPSIDE NEVER distorts underlying expected points!
 */
export function calcPlayerXp(player: Player, _mode?: RankMode): number {
  if (player.prediction) {
    return Number(player.prediction.calibratedXp.toFixed(1));
  }
  if (player.nextMatchesCount === 0) return 0;
  return Number(Math.max(0, player.epNext || 0).toFixed(1));
}

/**
 * Invariant Mean Expected Points across a multi-GW horizon (1, 3, or 5 GWs).
 */
export function calcHorizonXp(player: Player, _mode?: RankMode, horizonGws = 1): number {
  if (horizonGws <= 1) return calcPlayerXp(player);
  if (player.prediction) {
    if (horizonGws === 3) return Number(player.prediction.horizon3Xp.toFixed(1));
    if (horizonGws === 5) return Number(player.prediction.horizon5Xp.toFixed(1));
    const perFutureGw =
      (player.prediction.horizon5Xp - player.prediction.calibratedXp) / 4;
    return Number(
      Math.max(0, player.prediction.calibratedXp + perFutureGw * (horizonGws - 1)).toFixed(1)
    );
  }
  return Number((calcPlayerXp(player) * horizonGws).toFixed(1));
}

/**
 * Non-distorting Ranking Utility Score for sorting, Captaincy, and Squad Optimization
 * under SAFE, BALANCED, or UPSIDE strategies while keeping Mean xP fixed.
 */
export function getModeRankScore(
  player: Player,
  mode: RankMode,
  horizonGws = 1
): number {
  const meanHorizon = calcHorizonXp(player, mode, horizonGws);
  if (!player.prediction) return meanHorizon;

  const pred = player.prediction;
  const singleModeBase =
    mode === 'safe'
      ? pred.safeScore
      : mode === 'upside'
      ? pred.upsideScore
      : pred.balancedScore;
  const modeDelta = singleModeBase - pred.calibratedXp;
  return Number((meanHorizon + modeDelta * (horizonGws <= 1 ? 1 : 0.85)).toFixed(2));
}

export function getCaptainScore(
  player: Player,
  mode: RankMode = 'balanced',
  horizonGws = 1
): number {
  const rankBase = getModeRankScore(player, mode, horizonGws);
  const cap = player.prediction?.captainScore;
  if (cap === undefined) return rankBase;
  if (horizonGws <= 1) {
    if (mode === 'safe') {
      return Number((cap * 0.68 + (player.prediction?.safeScore ?? rankBase) * 0.32).toFixed(2));
    }
    return Number(cap.toFixed(2));
  }
  return Number((rankBase + cap * 0.18).toFixed(2));
}

export function calcFloorCeiling(
  player: Player,
  _mode?: RankMode
): { floor: number; ceiling: number; ceilingPts: number } {
  if (player.prediction) {
    return {
      floor: player.prediction.monteCarlo.q10,
      ceiling: player.prediction.monteCarlo.q90,
      ceilingPts: Number(
        (player.prediction.ceilingPts ?? player.prediction.monteCarlo.q90).toFixed(1)
      ),
    };
  }
  const xp = calcPlayerXp(player);
  if (xp <= 0) return { floor: 0, ceiling: 0, ceilingPts: 0 };
  const floor = Math.max(0, Math.round(xp * 0.38));
  const ceiling = Math.max(floor + 2, Math.round(xp * 2.1));
  return { floor, ceiling, ceilingPts: ceiling };
}

export function calcValueMetric(player: Player): string {
  if (player.price <= 0) return '0.0';
  return (player.totalPoints / player.price).toFixed(1);
}

export function calcPriceSignal(player: Player): {
  direction: 'rise' | 'fall' | 'stable';
  netTransfers: number;
  label: string;
} {
  const net = player.transfersInEvent - player.transfersOutEvent;
  if (net >= 35000 || player.costChangeEvent > 0) {
    return {
      direction: 'rise',
      netTransfers: net,
      label: player.costChangeEvent > 0 ? `ارتفع +£${player.costChangeEvent.toFixed(1)}m` : 'مرشح للارتفاع',
    };
  }
  if (net <= -35000 || player.costChangeEvent < 0) {
    return {
      direction: 'fall',
      netTransfers: net,
      label:
        player.costChangeEvent < 0
          ? `انخفض -£${Math.abs(player.costChangeEvent).toFixed(1)}m`
          : 'مرشح للهبوط',
    };
  }
  return { direction: 'stable', netTransfers: net, label: 'مستقر' };
}

export function formatNumberCompact(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function solveOptimalXI(
  squadPlayers: Player[],
  mode: RankMode,
  horizonGws = 1
): OptimalSquadResult | null {
  if (squadPlayers.length < 11) return null;

  const byPos: Record<PositionCode, Player[]> = {
    GKP: squadPlayers
      .filter((p) => p.pos === 'GKP')
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws)),
    DEF: squadPlayers
      .filter((p) => p.pos === 'DEF')
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws)),
    MID: squadPlayers
      .filter((p) => p.pos === 'MID')
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws)),
    FWD: squadPlayers
      .filter((p) => p.pos === 'FWD')
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws)),
  };

  if (byPos.GKP.length < 1) return null;

  let bestResult: OptimalSquadResult | null = null;
  let bestObjective = -Infinity;

  (Object.keys(FORMATIONS) as FormationString[]).forEach((formation) => {
    const req = FORMATIONS[formation];
    if (
      byPos.DEF.length < req.def ||
      byPos.MID.length < req.mid ||
      byPos.FWD.length < req.fwd
    ) {
      return;
    }

    const starters: Player[] = [
      byPos.GKP[0],
      ...byPos.DEF.slice(0, req.def),
      ...byPos.MID.slice(0, req.mid),
      ...byPos.FWD.slice(0, req.fwd),
    ];

    const starterIds = new Set(starters.map((s) => s.id));
    const benchOutfield = squadPlayers
      .filter((p) => !starterIds.has(p.id) && p.pos !== 'GKP')
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws));
    const benchGk = squadPlayers.filter((p) => !starterIds.has(p.id) && p.pos === 'GKP');
    const bench = [...benchGk, ...benchOutfield];

    const captainSorted = [...starters].sort(
      (a, b) => getCaptainScore(b, mode, horizonGws) - getCaptainScore(a, mode, horizonGws)
    );
    const captain = captainSorted[0];
    const viceCaptain = captainSorted[1] || captainSorted[0];

    const objectiveScore =
      starters.reduce((sum, p) => sum + getModeRankScore(p, mode, horizonGws), 0) +
      getModeRankScore(captain, mode, horizonGws);

    const totalXp =
      starters.reduce((sum, p) => sum + calcHorizonXp(p, mode, horizonGws), 0) +
      calcHorizonXp(captain, mode, horizonGws);

    const totalCost = squadPlayers.reduce((sum, p) => sum + p.price, 0);

    if (!bestResult || objectiveScore > bestObjective) {
      bestObjective = objectiveScore;
      bestResult = {
        formation,
        starters,
        bench,
        captain,
        viceCaptain,
        totalXp: Number(totalXp.toFixed(1)),
        totalCost: Number(totalCost.toFixed(1)),
      };
    }
  });

  return bestResult;
}

export function buildOptimalWildcardSquad(
  allPlayers: Player[],
  budget = 100.0,
  mode: RankMode = 'balanced',
  horizonGws = 3
): OptimalSquadResult | null {
  const quotas: Record<PositionCode, number> = { GKP: 2, DEF: 5, MID: 5, FWD: 3 };
  const activePool = allPlayers.filter((p) => p.status !== 'u' && p.minutes >= 90);
  if (activePool.length < 30) return null;

  // Baseline cheapest valid floor prices per position
  const scored = activePool.map((p) => {
    const xp = getModeRankScore(p, mode, horizonGws);
    return {
      player: p,
      xp,
      efficiency: xp / Math.max(3.8, p.price),
    };
  });

  // Start with cheapest reliable 15-player skeleton respecting <=3 per club
  const selected: Player[] = [];
  const clubCounts = new Map<number, number>();
  const selectedIds = new Set<number>();

  (['GKP', 'DEF', 'MID', 'FWD'] as PositionCode[]).forEach((pos) => {
    const candidates = scored
      .filter((s) => s.player.pos === pos && s.xp > 0)
      .sort((a, b) => a.player.price - b.player.price || b.xp - a.xp);
    let added = 0;
    for (const c of candidates) {
      if (added >= quotas[pos]) break;
      const cnt = clubCounts.get(c.player.teamId) || 0;
      if (cnt >= 3) continue;
      selected.push(c.player);
      selectedIds.add(c.player.id);
      clubCounts.set(c.player.teamId, cnt + 1);
      added++;
    }
  });

  if (selected.length < 15) return null;

  let currentCost = selected.reduce((s, p) => s + p.price, 0);
  if (currentCost > budget) {
    // Try pure cheapest
    return solveOptimalXI(selected, mode, horizonGws);
  }

  // Iterative greedy upgrade maximizing gain per extra £m
  const byPosCandidates: Record<PositionCode, typeof scored> = {
    GKP: scored.filter((s) => s.player.pos === 'GKP').sort((a, b) => b.xp - a.xp).slice(0, 20),
    DEF: scored.filter((s) => s.player.pos === 'DEF').sort((a, b) => b.xp - a.xp).slice(0, 45),
    MID: scored.filter((s) => s.player.pos === 'MID').sort((a, b) => b.xp - a.xp).slice(0, 55),
    FWD: scored.filter((s) => s.player.pos === 'FWD').sort((a, b) => b.xp - a.xp).slice(0, 30),
  };

  for (let iter = 0; iter < 40; iter++) {
    let bestSwap: { idx: number; candidate: Player; score: number } | null = null;

    for (let i = 0; i < selected.length; i++) {
      const cur = selected[i];
      const curXp = getModeRankScore(cur, mode, horizonGws);
      const maxAllow = budget - (currentCost - cur.price);

      for (const candObj of byPosCandidates[cur.pos]) {
        const cand = candObj.player;
        if (selectedIds.has(cand.id)) continue;
        if (cand.price > maxAllow + 0.001) continue;
        const candClubCount =
          (clubCounts.get(cand.teamId) || 0) - (cand.teamId === cur.teamId ? 1 : 0);
        if (candClubCount >= 3) continue;

        const xpGain = candObj.xp - curXp;
        if (xpGain <= 0.15) continue;

        const priceDelta = Math.max(0.1, cand.price - cur.price);
        // Weight raw gain + efficiency so premium stars and value picks balance naturally
        const score = xpGain * 0.7 + (xpGain / priceDelta) * 0.3;
        if (!bestSwap || score > bestSwap.score) {
          bestSwap = { idx: i, candidate: cand, score };
        }
      }
    }

    if (!bestSwap) break;

    const oldP = selected[bestSwap.idx];
    selected[bestSwap.idx] = bestSwap.candidate;
    selectedIds.delete(oldP.id);
    selectedIds.add(bestSwap.candidate.id);
    clubCounts.set(oldP.teamId, (clubCounts.get(oldP.teamId) || 1) - 1);
    clubCounts.set(
      bestSwap.candidate.teamId,
      (clubCounts.get(bestSwap.candidate.teamId) || 0) + 1
    );
    currentCost = Number((currentCost - oldP.price + bestSwap.candidate.price).toFixed(1));
  }

  return solveOptimalXI(selected, mode, horizonGws);
}

export function findBestTransfers(
  squadPlayers: Player[],
  allPlayers: Player[],
  bank: number,
  freeTransfers: number,
  mode: RankMode,
  horizonGws: number
): TransferRecommendation[] {
  if (squadPlayers.length === 0 || allPlayers.length === 0) return [];

  const squadIds = new Set(squadPlayers.map((p) => p.id));
  const clubCounts = new Map<number, number>();
  for (const p of squadPlayers) {
    clubCounts.set(p.teamId, (clubCounts.get(p.teamId) || 0) + 1);
  }

  const recommendations: TransferRecommendation[] = [];
  const hitCost = freeTransfers >= 1 ? 0 : 4;

  const topPoolByPos: Record<PositionCode, Player[]> = {
    GKP: allPlayers
      .filter((p) => p.pos === 'GKP' && !squadIds.has(p.id) && p.minutes >= 90)
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws))
      .slice(0, 15),
    DEF: allPlayers
      .filter((p) => p.pos === 'DEF' && !squadIds.has(p.id) && p.minutes >= 90)
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws))
      .slice(0, 30),
    MID: allPlayers
      .filter((p) => p.pos === 'MID' && !squadIds.has(p.id) && p.minutes >= 90)
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws))
      .slice(0, 35),
    FWD: allPlayers
      .filter((p) => p.pos === 'FWD' && !squadIds.has(p.id) && p.minutes >= 90)
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws))
      .slice(0, 20),
  };

  for (const outP of squadPlayers) {
    const outXp = calcHorizonXp(outP, mode, horizonGws);
    const maxBudget = Number((outP.price + bank).toFixed(1));

    for (const inP of topPoolByPos[outP.pos]) {
      if (outP.pos !== inP.pos) continue;
      if (inP.price > maxBudget + 0.001) continue;
      const inClubCount =
        (clubCounts.get(inP.teamId) || 0) - (inP.teamId === outP.teamId ? 1 : 0);
      if (inClubCount >= 3) continue;

      const inXp = calcHorizonXp(inP, mode, horizonGws);
      const grossGain = Number((inXp - outXp).toFixed(1));
      const netGain = Number((grossGain - hitCost).toFixed(1));

      if (grossGain <= 0.5) continue;

      const reasons: string[] = [];
      if (outP.chanceOfPlaying !== null && outP.chanceOfPlaying < 75) {
        reasons.push(`مخاطرة جاهزية ${outP.webName} (${outP.chanceOfPlaying}%)`);
      }
      if (inP.nextMatchesCount > 1) {
        reasons.push(`جولة مزدوجة DGW (${inP.nextMatchesCount} مباريات)`);
      }
      if (inP.avgFdr5 < outP.avgFdr5 - 0.35) {
        reasons.push(`جدول أسهل (FDR ${inP.avgFdr5} مقابل ${outP.avgFdr5})`);
      }
      if (inP.xgiPer90 > outP.xgiPer90 + 0.12) {
        reasons.push(`مساهمة متوقعة أعلى (xGI/90 ${inP.xgiPer90.toFixed(2)})`);
      }
      if (reasons.length === 0) {
        reasons.push(`أفضلية صافية +${grossGain} xP خلال ${horizonGws} جولات`);
      }

      recommendations.push({
        outPlayer: outP,
        inPlayer: inP,
        netXpHorizon: netGain,
        grossXpGain: grossGain,
        hitCost,
        priceDiff: Number((inP.price - outP.price).toFixed(1)),
        reasons,
      });
    }
  }

  return recommendations
    .sort((a, b) => b.netXpHorizon - a.netXpHorizon)
    .slice(0, 8);
}

export function buildDefaultEliteSquad(allPlayers: Player[]): {
  starters: number[];
  bench: number[];
  captainId: number;
  viceCaptainId: number;
  bank: number;
  formation: FormationString;
} | null {
  const result = buildOptimalWildcardSquad(allPlayers, 100.0, 'balanced', 3);
  if (!result) return null;
  const bank = Math.max(0, Number((100.0 - result.totalCost).toFixed(1)));
  return {
    starters: result.starters.map((p) => p.id),
    bench: result.bench.map((p) => p.id),
    captainId: result.captain.id,
    viceCaptainId: result.viceCaptain.id,
    bank,
    formation: result.formation,
  };
}

/**
 * Estimates which non-owned players pose the biggest threat to your Overall Rank
 * by combining estimated Effective Ownership (including captaincy weighting) and projected xP.
 */
export function computeRankThreats(
  squadPlayers: Player[],
  allPlayers: Player[],
  mode: RankMode,
  bank: number
): RankThreatPlayer[] {
  if (allPlayers.length === 0) return [];
  const squadIds = new Set(squadPlayers.map((p) => p.id));
  const clubCounts = new Map<number, number>();
  for (const p of squadPlayers) {
    clubCounts.set(p.teamId, (clubCounts.get(p.teamId) || 0) + 1);
  }

  const maxCandidateXp = allPlayers.reduce(
    (m, p) => (p.minutes >= 90 ? Math.max(m, calcPlayerXp(p, mode)) : m),
    4
  );

  const candidates = allPlayers.filter(
    (p) => !squadIds.has(p.id) && p.minutes >= 90 && (p.chanceOfPlaying === null || p.chanceOfPlaying >= 50)
  );

  const threats: RankThreatPlayer[] = [];
  for (const p of candidates) {
    const xpNext = calcPlayerXp(p, mode);
    const xp3 = calcHorizonXp(p, mode, 3);
    if (xpNext < 2.2) continue;

    // Estimate Effective Ownership (EO%): popular stars often carry Captaincy (up to ~1.7x-1.9x ownership)
    const captainFactor =
      xpNext >= maxCandidateXp * 0.86 && p.selectedByPercent >= 20
        ? 1.65
        : xpNext >= maxCandidateXp * 0.72 && p.selectedByPercent >= 15
        ? 1.28
        : 1.04;
    const effectiveOwnershipEst = Number(
      clamp(p.selectedByPercent * captainFactor, p.selectedByPercent, 185).toFixed(1)
    );

    const rankRiskPts = Number(((effectiveOwnershipEst / 100) * xpNext).toFixed(2));
    const formMomentumBoost = p.transfersInEvent > p.transfersOutEvent + 40000 ? 0.65 : 0;
    const threatScore = Number((rankRiskPts + xp3 * 0.14 + formMomentumBoost).toFixed(2));

    if (effectiveOwnershipEst < 12 && xpNext < 4.5) continue;

    // Find best same-position outgoing player in user's squad
    const samePosSquad = squadPlayers.filter((s) => s.pos === p.pos);
    let suggestedOut: Player | null = null;
    let suggestedSwapNetXp: number | null = null;
    let budgetGap = 0;

    if (samePosSquad.length > 0) {
      const validOut = samePosSquad
        .filter((s) => (clubCounts.get(p.teamId) || 0) - (s.teamId === p.teamId ? 1 : 0) < 3)
        .sort((a, b) => calcHorizonXp(a, mode, 3) - calcHorizonXp(b, mode, 3));
      const pickOut = validOut[0] || samePosSquad[0];
      suggestedOut = pickOut;
      suggestedSwapNetXp = Number((xp3 - calcHorizonXp(pickOut, mode, 3)).toFixed(1));
      budgetGap = Number(Math.max(0, p.price - (pickOut.price + bank)).toFixed(1));
    }

    const threatLevel: RankThreatPlayer['threatLevel'] =
      rankRiskPts >= 3.0 || effectiveOwnershipEst >= 45
        ? 'extreme'
        : rankRiskPts >= 1.7 || effectiveOwnershipEst >= 25
        ? 'high'
        : 'medium';

    threats.push({
      player: p,
      xpNext,
      xp3,
      effectiveOwnershipEst,
      rankRiskPts,
      threatScore,
      threatLevel,
      suggestedOut,
      suggestedSwapNetXp,
      budgetGap,
    });
  }

  return threats.sort((a, b) => b.threatScore - a.threatScore).slice(0, 8);
}

/**
 * Inspects the active 15-man squad to highlight weak links, injuries, rotation risks,
 * and poor fixture runs so the Optimizer targets real problems in the user's squad.
 */
export function analyzeSquadWeakLinks(
  squadPlayers: Player[],
  starterIds: number[],
  mode: RankMode
): SquadWeakLink[] {
  const starterSet = new Set(starterIds);
  const weakLinks: SquadWeakLink[] = [];

  for (const p of squadPlayers) {
    const isStarter = starterSet.has(p.id);
    const xp3 = calcHorizonXp(p, mode, 3);
    const minFactor = getMinutesFactor(p);
    const issues: string[] = [];

    if (p.chanceOfPlaying !== null && p.chanceOfPlaying < 75) {
      issues.push(`جاهزية ${p.chanceOfPlaying}%${p.news ? ` (${p.news})` : ''}`);
    }
    if (p.nextMatchesCount === 0) {
      issues.push('جولة فارغة BGW (0 مباريات)');
    }
    if (minFactor < 0.6 && p.chanceOfPlaying !== 0) {
      issues.push('خطر مداورة / دقائق محدودة');
    }
    if (p.avgFdr5 >= 3.6) {
      issues.push(`جدول صعب (FDR ${p.avgFdr5.toFixed(1)})`);
    }
    if (isStarter && xp3 < 9.0 && p.pos !== 'GKP') {
      issues.push(`عائد متوقع منخفض (xP3 ${xp3})`);
    }
    if (p.transfersOutEvent - p.transfersInEvent >= 40000) {
      issues.push('ضغط بيع مرتفع بالسوق');
    }

    if (issues.length > 0) {
      weakLinks.push({ player: p, isStarter, xp3, issues });
    }
  }

  return weakLinks.sort((a, b) => {
    const aWeight = a.issues.length * 10 + (a.isStarter ? 4 : 0) - a.xp3 * 0.2;
    const bWeight = b.issues.length * 10 + (b.isStarter ? 4 : 0) - b.xp3 * 0.2;
    return bWeight - aWeight;
  });
}

/**
 * Evaluates full-XI xP before and after 1-transfer and 2-transfer upgrades on the user's actual squad,
 * strictly enforcing budget (bank + outgoing prices), <=3 per club, and legal FPL formations.
 */
export function buildSquadUpgradePlans(
  squadPlayers: Player[],
  allPlayers: Player[],
  bank: number,
  freeTransfers: number,
  mode: RankMode,
  horizonGws = 3
): {
  currentXi: OptimalSquadResult | null;
  singlePlans: SquadUpgradePlan[];
  doublePlans: SquadUpgradePlan[];
} {
  const currentXi = solveOptimalXI(squadPlayers, mode, horizonGws);
  if (!currentXi || squadPlayers.length < 11 || allPlayers.length === 0) {
    return { currentXi, singlePlans: [], doublePlans: [] };
  }

  const squadIds = new Set(squadPlayers.map((p) => p.id));
  const clubCounts = new Map<number, number>();
  for (const p of squadPlayers) {
    clubCounts.set(p.teamId, (clubCounts.get(p.teamId) || 0) + 1);
  }

  const poolByPos: Record<PositionCode, Player[]> = {
    GKP: allPlayers
      .filter((p) => p.pos === 'GKP' && !squadIds.has(p.id) && p.minutes >= 90 && (p.chanceOfPlaying === null || p.chanceOfPlaying >= 75))
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws))
      .slice(0, 10),
    DEF: allPlayers
      .filter((p) => p.pos === 'DEF' && !squadIds.has(p.id) && p.minutes >= 90 && (p.chanceOfPlaying === null || p.chanceOfPlaying >= 75))
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws))
      .slice(0, 20),
    MID: allPlayers
      .filter((p) => p.pos === 'MID' && !squadIds.has(p.id) && p.minutes >= 90 && (p.chanceOfPlaying === null || p.chanceOfPlaying >= 75))
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws))
      .slice(0, 24),
    FWD: allPlayers
      .filter((p) => p.pos === 'FWD' && !squadIds.has(p.id) && p.minutes >= 90 && (p.chanceOfPlaying === null || p.chanceOfPlaying >= 75))
      .sort((a, b) => getModeRankScore(b, mode, horizonGws) - getModeRankScore(a, mode, horizonGws))
      .slice(0, 14),
  };

  const singlePlans: SquadUpgradePlan[] = [];
  const hit1 = freeTransfers >= 1 ? 0 : 4;

  // 1-Transfer plans evaluated through full XI solver
  for (let i = 0; i < squadPlayers.length; i++) {
    const outP = squadPlayers[i];
    const maxAllowed = Number((outP.price + bank).toFixed(1));
    const outXp = calcHorizonXp(outP, mode, horizonGws);

    for (const inP of poolByPos[outP.pos]) {
      if (inP.price > maxAllowed + 0.001) continue;
      const newClubCnt = (clubCounts.get(inP.teamId) || 0) - (inP.teamId === outP.teamId ? 1 : 0);
      if (newClubCnt >= 3) continue;

      const inXp = calcHorizonXp(inP, mode, horizonGws);
      if (inXp <= outXp + 0.3) continue;

      const nextSquad = squadPlayers.map((p) => (p.id === outP.id ? inP : p));
      const solved = solveOptimalXI(nextSquad, mode, horizonGws);
      if (!solved) continue;

      const netXpGain = Number((solved.totalXp - currentXi.totalXp - hit1).toFixed(1));
      if (netXpGain <= 0.2) continue;

      const reasons: string[] = [];
      if (outP.chanceOfPlaying !== null && outP.chanceOfPlaying < 75) {
        reasons.push(`يعوّض غياب/إصابة ${outP.webName}`);
      }
      if (inP.nextMatchesCount > 1) {
        reasons.push(`يستفيد من DGW لـ ${inP.club}`);
      }
      if (inP.avgFdr5 < outP.avgFdr5 - 0.3) {
        reasons.push(`تحسّن الجدول (${inP.avgFdr5.toFixed(1)} vs ${outP.avgFdr5.toFixed(1)})`);
      }
      if (inP.selectedByPercent >= 30) {
        reasons.push(`يغطي خطر ملكية ${inP.selectedByPercent.toFixed(0)}%`);
      }
      if (reasons.length === 0) {
        reasons.push(`يرفع تشكيلتك الأساسية بمقدار +${netXpGain} xP`);
      }

      singlePlans.push({
        id: `1ft-${outP.id}-${inP.id}`,
        title: `${outP.webName} ← ${inP.webName}`,
        hitCost: hit1,
        transfers: [{ outPlayer: outP, inPlayer: inP, priceDiff: Number((inP.price - outP.price).toFixed(1)) }],
        currentXiXp: currentXi.totalXp,
        newXiXp: solved.totalXp,
        netXpGain,
        resultingFormation: solved.formation,
        resultingBank: Number(Math.max(0, bank + outP.price - inP.price).toFixed(1)),
        reasons,
        starters: solved.starters,
        bench: solved.bench,
        captain: solved.captain,
        viceCaptain: solved.viceCaptain,
      });
    }
  }

  singlePlans.sort((a, b) => b.netXpGain - a.netXpGain);

  // Deduplicate by outPlayer/inPlayer diversity for top 5 single plans
  const topSingles: SquadUpgradePlan[] = [];
  const usedIn1 = new Set<number>();
  for (const p of singlePlans) {
    if (usedIn1.has(p.transfers[0].inPlayer.id)) continue;
    usedIn1.add(p.transfers[0].inPlayer.id);
    topSingles.push(p);
    if (topSingles.length >= 5) break;
  }

  // 2-Transfer upgrade plans (enables budget reallocation across positions!)
  const doublePlans: SquadUpgradePlan[] = [];
  const hit2 = Math.max(0, 2 - freeTransfers) * 4;
  const weakSorted = [...squadPlayers]
    .sort((a, b) => {
      const aPen = a.chanceOfPlaying !== null && a.chanceOfPlaying < 75 ? -5 : 0;
      const bPen = b.chanceOfPlaying !== null && b.chanceOfPlaying < 75 ? -5 : 0;
      return calcHorizonXp(a, mode, horizonGws) + aPen - (calcHorizonXp(b, mode, horizonGws) + bPen);
    })
    .slice(0, 6);

  const starterSet = new Set(currentXi.starters.map((s) => s.id));
  const premiumOuts = [...squadPlayers]
    .filter((p) => p.price >= 7.0)
    .sort((a, b) => calcHorizonXp(a, mode, horizonGws) - calcHorizonXp(b, mode, horizonGws))
    .slice(0, 3);

  const candidateOuts = Array.from(new Map([...weakSorted, ...premiumOuts].map((p) => [p.id, p])).values());

  for (let i = 0; i < candidateOuts.length; i++) {
    for (let j = i + 1; j < candidateOuts.length; j++) {
      const outA = candidateOuts[i];
      const outB = candidateOuts[j];
      if (!starterSet.has(outA.id) && !starterSet.has(outB.id)) continue;

      const totalBudget = Number((bank + outA.price + outB.price).toFixed(1));
      const poolA = poolByPos[outA.pos].slice(0, 8);
      const poolB = poolByPos[outB.pos].slice(0, 8);

      for (const inA of poolA) {
        if (inA.price > totalBudget - 3.8) continue;
        for (const inB of poolB) {
          if (inA.id === inB.id) continue;
          if (inA.price + inB.price > totalBudget + 0.001) continue;

          // Validate club <= 3 limit after swapping A and B
          const tempCounts = new Map(clubCounts);
          tempCounts.set(outA.teamId, (tempCounts.get(outA.teamId) || 1) - 1);
          tempCounts.set(outB.teamId, (tempCounts.get(outB.teamId) || 1) - 1);
          tempCounts.set(inA.teamId, (tempCounts.get(inA.teamId) || 0) + 1);
          tempCounts.set(inB.teamId, (tempCounts.get(inB.teamId) || 0) + 1);
          if ((tempCounts.get(inA.teamId) || 0) > 3 || (tempCounts.get(inB.teamId) || 0) > 3) {
            continue;
          }

          const nextSquad = squadPlayers.map((p) =>
            p.id === outA.id ? inA : p.id === outB.id ? inB : p
          );
          const solved = solveOptimalXI(nextSquad, mode, horizonGws);
          if (!solved) continue;

          const netXpGain = Number((solved.totalXp - currentXi.totalXp - hit2).toFixed(1));
          if (netXpGain <= 1.2) continue;

          const reasons: string[] = [
            `إعادة توزيع الميزانية لرفع XI بمقدار +${(solved.totalXp - currentXi.totalXp).toFixed(1)} xP`,
          ];
          if (inA.selectedByPercent >= 25 || inB.selectedByPercent >= 25) {
            reasons.push('تحصين التشكيلة من أخطر لاعبي الملكية');
          }

          doublePlans.push({
            id: `2ft-${outA.id}-${outB.id}-${inA.id}-${inB.id}`,
            title: `${outA.webName} + ${outB.webName} ← ${inA.webName} + ${inB.webName}`,
            hitCost: hit2,
            transfers: [
              { outPlayer: outA, inPlayer: inA, priceDiff: Number((inA.price - outA.price).toFixed(1)) },
              { outPlayer: outB, inPlayer: inB, priceDiff: Number((inB.price - outB.price).toFixed(1)) },
            ],
            currentXiXp: currentXi.totalXp,
            newXiXp: solved.totalXp,
            netXpGain,
            resultingFormation: solved.formation,
            resultingBank: Number(Math.max(0, totalBudget - (inA.price + inB.price)).toFixed(1)),
            reasons,
            starters: solved.starters,
            bench: solved.bench,
            captain: solved.captain,
            viceCaptain: solved.viceCaptain,
          });
        }
      }
    }
  }

  doublePlans.sort((a, b) => b.netXpGain - a.netXpGain);
  const topDoubles: SquadUpgradePlan[] = [];
  const seenPairs = new Set<string>();
  for (const p of doublePlans) {
    const key = p.transfers.map((t) => t.inPlayer.id).sort().join('-');
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);
    topDoubles.push(p);
    if (topDoubles.length >= 4) break;
  }

  return { currentXi, singlePlans: topSingles, doublePlans: topDoubles };
}
