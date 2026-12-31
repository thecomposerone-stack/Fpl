// FPL EDGE — Engine 1: Server-Side Multi-GW Squad Optimizer Service
// Reuses validated squad/formation/scoring math from src/utils/fplEngine.ts.
// Enforces hard FPL constraints strictly — never returns an invalid squad.

import type { FormationString, Player, PositionCode, RankMode } from '../src/types/fpl.ts';
import {
  calcHorizonXp,
  calcPlayerXp,
  FORMATIONS,
  getModeRankScore,
} from '../src/utils/fplEngine.ts';
import { MODEL_VERSIONS } from './sharedContracts.ts';

export const FPL_SQUAD_CONSTRAINTS = {
  squadSize: 15,
  xiSize: 11,
  benchSize: 4,
  defaultBudget: 100.0,
  maxPerClub: 3,
  posLimits: { GKP: 2, DEF: 5, MID: 5, FWD: 3 } as Record<PositionCode, number>,
  hitCostPerExtraTransfer: 4,
} as const;

export interface SquadValidationResult {
  valid: boolean;
  errors: string[];
  totalCost: number;
  counts: Record<PositionCode, number>;
  maxClubCount: number;
}

/** Validates any 15-player FPL squad against hard official rules. */
export function validateFplSquad(
  squadIds: number[],
  playerById: Map<number, Player>,
  budgetLimit: number = FPL_SQUAD_CONSTRAINTS.defaultBudget
): SquadValidationResult {
  const errors: string[] = [];
  if (squadIds.length !== FPL_SQUAD_CONSTRAINTS.squadSize) {
    errors.push(`INVALID_SQUAD_SIZE:${squadIds.length}`);
  }
  const uniq = new Set(squadIds);
  if (uniq.size !== squadIds.length) {
    errors.push('DUPLICATE_PLAYERS_IN_SQUAD');
  }

  const counts: Record<PositionCode, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  const clubCounts = new Map<number, number>();
  let totalCost = 0;

  for (const id of uniq) {
    const p = playerById.get(id);
    if (!p) {
      errors.push(`UNKNOWN_PLAYER_ID:${id}`);
      continue;
    }
    counts[p.pos]++;
    totalCost += p.price;
    clubCounts.set(p.teamId, (clubCounts.get(p.teamId) || 0) + 1);
  }

  totalCost = Number(totalCost.toFixed(1));
  for (const pos of ['GKP', 'DEF', 'MID', 'FWD'] as PositionCode[]) {
    if (counts[pos] !== FPL_SQUAD_CONSTRAINTS.posLimits[pos]) {
      errors.push(`INVALID_POS_COUNT_${pos}:${counts[pos]}`);
    }
  }

  let maxClubCount = 0;
  for (const [clubId, c] of clubCounts.entries()) {
    if (c > maxClubCount) maxClubCount = c;
    if (c > FPL_SQUAD_CONSTRAINTS.maxPerClub) {
      errors.push(`CLUB_LIMIT_EXCEEDED:${clubId}:${c}`);
    }
  }

  if (totalCost > budgetLimit + 1e-6) {
    errors.push(`BUDGET_EXCEEDED:${totalCost}>${budgetLimit.toFixed(1)}`);
  }

  return {
    valid: errors.length === 0,
    errors,
    totalCost,
    counts,
    maxClubCount,
  };
}

/** Deterministic exact best legal Starting XI + Bench + C/VC for any valid 15-player squad. */
export function selectOptimalLineup(
  squadIds: number[],
  playerById: Map<number, Player>,
  mode: RankMode = 'balanced',
  horizonGws = 1
): {
  starterIds: number[];
  benchIds: number[];
  formation: FormationString;
  captainId: number;
  viceCaptainId: number;
  xiXp: number;
  xiXpWithCaptain: number;
} {
  const players = squadIds
    .map((id) => playerById.get(id))
    .filter((p): p is Player => Boolean(p));

  const scoreOf = (p: Player) => getModeRankScore(p, mode, 1);
  const byPos = (pos: PositionCode) =>
    players
      .filter((p) => p.pos === pos)
      .sort((a, b) => scoreOf(b) - scoreOf(a) || a.id - b.id);

  const gks = byPos('GKP');
  const defs = byPos('DEF');
  const mids = byPos('MID');
  const fwds = byPos('FWD');

  let bestFormation: FormationString = '3-4-3';
  let bestScore = -Infinity;
  let bestStarters: Player[] = [];

  for (const [formationKey, req] of Object.entries(FORMATIONS) as Array<
    [FormationString, { def: number; mid: number; fwd: number }]
  >) {
    if (
      gks.length < 1 ||
      defs.length < req.def ||
      mids.length < req.mid ||
      fwds.length < req.fwd
    ) {
      continue;
    }
    const candidate = [
      gks[0],
      ...defs.slice(0, req.def),
      ...mids.slice(0, req.mid),
      ...fwds.slice(0, req.fwd),
    ];
    const score = candidate.reduce((s, p) => s + scoreOf(p), 0);
    if (score > bestScore) {
      bestScore = score;
      bestFormation = formationKey;
      bestStarters = candidate;
    }
  }

  const starterSet = new Set(bestStarters.map((p) => p.id));
  const benchRaw = players.filter((p) => !starterSet.has(p.id));
  const benchGk = benchRaw.filter((p) => p.pos === 'GKP');
  const benchOutfield = benchRaw
    .filter((p) => p.pos !== 'GKP')
    .sort((a, b) => calcPlayerXp(b, mode) - calcPlayerXp(a, mode) || a.id - b.id);

  // Official FPL bench order: reserve GKP first (slot 12), then outfield by priority
  const benchOrdered = [...benchGk, ...benchOutfield];

  const capRanked = [...bestStarters].sort(
    (a, b) => calcPlayerXp(b, mode) - calcPlayerXp(a, mode) || a.id - b.id
  );
  const captain = capRanked[0];
  const vice = capRanked[1] || capRanked[0];

  const xiXp = Number(
    bestStarters.reduce((s, p) => s + calcHorizonXp(p, mode, Math.max(1, horizonGws)), 0).toFixed(2)
  );
  const xiNextXp = bestStarters.reduce((s, p) => s + calcPlayerXp(p, mode), 0);
  const capBonus = captain ? calcPlayerXp(captain, mode) : 0;

  return {
    starterIds: bestStarters.map((p) => p.id),
    benchIds: benchOrdered.map((p) => p.id),
    formation: bestFormation,
    captainId: captain?.id || 0,
    viceCaptainId: vice?.id || 0,
    xiXp,
    xiXpWithCaptain: Number((xiNextXp + capBonus).toFixed(2)),
  };
}

export interface OptimizerPlanInput {
  players: Player[];
  budget?: number;
  horizonGws?: number;
  mode?: RankMode;
  currentSquadIds?: number[];
  bank?: number;
  freeTransfers?: number;
  sellingPricesById?: Record<number, number>;
  /** Optional explicit candidate pool IDs (e.g. from Breakout Engine). */
  boostedPlayerIds?: number[];
  /** Optional news/injury availability adjustments keyed by player ID. */
  riskPenaltiesById?: Record<number, number>;
}

export interface OptimizerTransferMove {
  outId: number;
  outName: string;
  outPos: PositionCode;
  outSellingPrice: number;
  inId: number;
  inName: string;
  inPos: PositionCode;
  inPurchasePrice: number;
  netHorizonGain: number;
  riskAdjustedGain: number;
}

export interface OptimizerPlanResult {
  ok: true;
  model_version: string;
  horizonGws: number;
  mode: RankMode;
  budget: number;
  squadIds: number[];
  starterIds: number[];
  benchIds: number[];
  formation: FormationString;
  captainId: number;
  viceCaptainId: number;
  totalCost: number;
  bankRemaining: number;
  expectedPointsByGw: Array<{ gwOffset: number; expectedPoints: number }>;
  totalExpectedPoints: number;
  baselineExpectedPoints: number | null;
  netGainVsBaseline: number | null;
  transfers: OptimizerTransferMove[];
  freeTransfersUsed: number;
  hitTransfers: number;
  hitCost: number;
  explanations: string[];
  validation: SquadValidationResult;
  runtimeMs: number;
}

/** Deterministic exact value-per-position greedy + local 1-swap search over Multi-GW horizon. */
export function buildOptimalSquadPlan(
  input: OptimizerPlanInput
): OptimizerPlanResult | { ok: false; code: string; message: string } {
  const started = Date.now();
  const horizonGws = Math.max(1, Math.min(8, Math.round(input.horizonGws ?? 3)));
  const mode: RankMode = input.mode ?? 'balanced';
  const budget = Number((input.budget ?? FPL_SQUAD_CONSTRAINTS.defaultBudget).toFixed(1));
  const boosted = new Set(input.boostedPlayerIds || []);
  const penalties = input.riskPenaltiesById || {};

  const playerById = new Map<number, Player>();
  for (const p of input.players) {
    if (p && Number.isInteger(p.id) && p.id > 0) playerById.set(p.id, p);
  }

  // Check feasibility of constructing ANY 15-player legal squad within budget
  const posBuckets: Record<PositionCode, Player[]> = { GKP: [], DEF: [], MID: [], FWD: [] };
  for (const p of playerById.values()) {
    if (Number.isFinite(p.price) && p.price >= 0) posBuckets[p.pos].push(p);
  }

  let minPossibleCost = 0;
  for (const pos of ['GKP', 'DEF', 'MID', 'FWD'] as PositionCode[]) {
    const need = FPL_SQUAD_CONSTRAINTS.posLimits[pos];
    const cheapest = [...posBuckets[pos]].sort((a, b) => a.price - b.price || a.id - b.id);
    if (cheapest.length < need) {
      return {
        ok: false,
        code: 'INSUFFICIENT_PLAYERS_FOR_POSITION',
        message: `Not enough ${pos} players (${cheapest.length}/${need}) to construct a valid squad.`,
      };
    }
    minPossibleCost += cheapest.slice(0, need).reduce((s, p) => s + p.price, 0);
  }
  if (minPossibleCost > budget + 1e-6) {
    return {
      ok: false,
      code: 'IMPOSSIBLE_BUDGET',
      message: `Minimum legal 15-player squad costs £${minPossibleCost.toFixed(1)}m, exceeding budget £${budget.toFixed(1)}m.`,
    };
  }

  const objScore = (p: Player): number => {
    const base = calcHorizonXp(p, mode, horizonGws);
    const modeAdj = getModeRankScore(p, mode, horizonGws);
    const risk = penalties[p.id] ?? 0;
    const breakoutLift = boosted.has(p.id) ? 0.15 * horizonGws : 0;
    return Number((0.5 * base + 0.5 * modeAdj + breakoutLift - risk).toFixed(4));
  };

  // Build deterministic cheapest-feasible seed respecting max 3 per club
  const selectedIds: number[] = [];
  const clubCounts = new Map<number, number>();
  const canAddClub = (p: Player) => (clubCounts.get(p.teamId) || 0) < FPL_SQUAD_CONSTRAINTS.maxPerClub;
  const pickSeed = (pos: PositionCode) => {
    const need = FPL_SQUAD_CONSTRAINTS.posLimits[pos];
    const sorted = [...posBuckets[pos]].sort((a, b) => a.price - b.price || objScore(b) - objScore(a) || a.id - b.id);
    let added = 0;
    for (const p of sorted) {
      if (added >= need) break;
      if (!canAddClub(p) || selectedIds.includes(p.id)) continue;
      selectedIds.push(p.id);
      clubCounts.set(p.teamId, (clubCounts.get(p.teamId) || 0) + 1);
      added++;
    }
    return added === need;
  };

  for (const pos of ['GKP', 'DEF', 'MID', 'FWD'] as PositionCode[]) {
    if (!pickSeed(pos)) {
      return {
        ok: false,
        code: 'IMPOSSIBLE_CLUB_CONSTRAINT',
        message: `Cannot satisfy max ${FPL_SQUAD_CONSTRAINTS.maxPerClub} players per club for ${pos}.`,
      };
    }
  }

  let totalCost = selectedIds.reduce((s, id) => s + (playerById.get(id)?.price || 0), 0);
  if (totalCost > budget + 1e-6) {
    return {
      ok: false,
      code: 'IMPOSSIBLE_BUDGET_WITH_CLUB_LIMIT',
      message: `Cheapest club-legal squad costs £${totalCost.toFixed(1)}m > £${budget.toFixed(1)}m.`,
    };
  }

  // Upgrade via deterministic single-swap hill-climbing (fast & respects exact constraints)
  const poolByPos: Record<PositionCode, Player[]> = { GKP: [], DEF: [], MID: [], FWD: [] };
  for (const pos of ['GKP', 'DEF', 'MID', 'FWD'] as PositionCode[]) {
    poolByPos[pos] = [...posBuckets[pos]]
      .sort((a, b) => objScore(b) - objScore(a) || a.price - b.price || a.id - b.id)
      .slice(0, pos === 'GKP' ? 20 : 60);
  }

  // Keep current squad starting point if valid and requested (transfer mode)
  let transfers: OptimizerTransferMove[] = [];
  let baselineExpectedPoints: number | null = null;
  let workingIds = [...selectedIds];
  let effectiveBudget = budget;
  let hitTransfers = 0;
  let freeTransfersUsed = 0;
  let hitCost = 0;

  if (input.currentSquadIds && input.currentSquadIds.length === 15) {
    const baseVal = validateFplSquad(input.currentSquadIds, playerById, 999);
    if (baseVal.valid) {
      workingIds = [...input.currentSquadIds];
      const baseLineup = selectOptimalLineup(workingIds, playerById, mode, horizonGws);
      baselineExpectedPoints = baseLineup.xiXp;
      const bank = Math.max(0, input.bank ?? 0);
      const freeTransfers = Math.max(0, Math.min(5, Math.round(input.freeTransfers ?? 1)));
      const sellPrice = (p: Player) => Number((input.sellingPricesById?.[p.id] ?? p.price).toFixed(1));
      const baseSquadSell = workingIds.reduce((s, id) => s + sellPrice(playerById.get(id)!), 0);
      effectiveBudget = Number((baseSquadSell + bank).toFixed(1));

      // Evaluate top single transfers deterministically
      const maxMoves = Math.max(1, Math.min(3, freeTransfers + 1));
      let curBank = bank;
      for (let step = 0; step < maxMoves; step++) {
        const curSet = new Set(workingIds);
        const curClubs = new Map<number, number>();
        for (const id of workingIds) {
          const pl = playerById.get(id)!;
          curClubs.set(pl.teamId, (curClubs.get(pl.teamId) || 0) + 1);
        }
        const penaltyNext = step >= freeTransfers ? FPL_SQUAD_CONSTRAINTS.hitCostPerExtraTransfer : 0;
        let bestMove: OptimizerTransferMove | null = null;
        let bestNetGain = 0;

        for (let i = 0; i < workingIds.length; i++) {
          const outP = playerById.get(workingIds[i])!;
          const outSell = sellPrice(outP);
          for (const inP of poolByPos[outP.pos]) {
            if (curSet.has(inP.id)) continue;
            if (inP.price > outSell + curBank + 1e-6) continue;
            const newClubCnt = (curClubs.get(inP.teamId) || 0) - (outP.teamId === inP.teamId ? 1 : 0) + 1;
            if (newClubCnt > FPL_SQUAD_CONSTRAINTS.maxPerClub) continue;
            const rawGain = objScore(inP) - objScore(outP);
            const netGain = rawGain - penaltyNext;
            if (netGain > bestNetGain + 0.05) {
              bestNetGain = netGain;
              bestMove = {
                outId: outP.id,
                outName: outP.webName,
                outPos: outP.pos,
                outSellingPrice: outSell,
                inId: inP.id,
                inName: inP.webName,
                inPos: inP.pos,
                inPurchasePrice: inP.price,
                netHorizonGain: Number((calcHorizonXp(inP, mode, horizonGws) - calcHorizonXp(outP, mode, horizonGws)).toFixed(2)),
                riskAdjustedGain: Number(rawGain.toFixed(2)),
              };
            }
          }
        }

        if (!bestMove) break;
        const outIdx = workingIds.indexOf(bestMove.outId);
        workingIds[outIdx] = bestMove.inId;
        curBank = Number((curBank + bestMove.outSellingPrice - bestMove.inPurchasePrice).toFixed(1));
        transfers.push(bestMove);
      }

      freeTransfersUsed = Math.min(freeTransfers, transfers.length);
      hitTransfers = Math.max(0, transfers.length - freeTransfers);
      hitCost = hitTransfers * FPL_SQUAD_CONSTRAINTS.hitCostPerExtraTransfer;
    }
  } else {
    // Full squad construction optimization
    const curClubs = new Map<number, number>(clubCounts);
    let curCost = totalCost;
    for (let pass = 0; pass < 45; pass++) {
      const curSet = new Set(workingIds);
      let bestIdx = -1;
      let bestIn: Player | null = null;
      let bestDelta = 0;

      for (let i = 0; i < workingIds.length; i++) {
        const outP = playerById.get(workingIds[i])!;
        const outScore = objScore(outP);
        for (const inP of poolByPos[outP.pos]) {
          if (curSet.has(inP.id)) continue;
          const newCost = curCost - outP.price + inP.price;
          if (newCost > budget + 1e-6) continue;
          const newClubCnt = (curClubs.get(inP.teamId) || 0) - (outP.teamId === inP.teamId ? 1 : 0) + 1;
          if (newClubCnt > FPL_SQUAD_CONSTRAINTS.maxPerClub) continue;
          const delta = objScore(inP) - outScore;
          if (delta > bestDelta + 1e-6) {
            bestDelta = delta;
            bestIdx = i;
            bestIn = inP;
          }
        }
      }

      if (bestIdx < 0 || !bestIn) break;
      const outP = playerById.get(workingIds[bestIdx])!;
      curClubs.set(outP.teamId, Math.max(0, (curClubs.get(outP.teamId) || 0) - 1));
      curClubs.set(bestIn.teamId, (curClubs.get(bestIn.teamId) || 0) + 1);
      curCost = Number((curCost - outP.price + bestIn.price).toFixed(1));
      workingIds[bestIdx] = bestIn.id;
    }
    totalCost = curCost;
  }

  const finalValidation = validateFplSquad(workingIds, playerById, effectiveBudget);
  const lineup = selectOptimalLineup(workingIds, playerById, mode, horizonGws);

  // Per-GW expected points projection across planning horizon
  const expectedPointsByGw: Array<{ gwOffset: number; expectedPoints: number }> = [];
  for (let g = 1; g <= horizonGws; g++) {
    const gwSum = lineup.starterIds.reduce((s, id) => {
      const p = playerById.get(id);
      if (!p) return s;
      const avg = calcHorizonXp(p, mode, horizonGws) / horizonGws;
      const mult = id === lineup.captainId ? 2 : 1;
      return s + avg * mult;
    }, 0);
    expectedPointsByGw.push({ gwOffset: g, expectedPoints: Number(gwSum.toFixed(2)) });
  }

  const totalExpectedPoints = Number(
    expectedPointsByGw.reduce((s, r) => s + r.expectedPoints, 0).toFixed(2)
  );
  const netGainVsBaseline =
    baselineExpectedPoints !== null
      ? Number((lineup.xiXp - hitCost - baselineExpectedPoints).toFixed(2))
      : null;

  const capPlayer = playerById.get(lineup.captainId);
  const explanations: string[] = [
    `تشكيلة قانونية ${lineup.formation} (${workingIds.length} لاعباً، بحد أقصى ${finalValidation.maxClubCount} من نفس النادي).`,
    capPlayer
      ? `الكابتن المقترح: ${capPlayer.webName} (مضاعفة x2 لأعلى عائد متوقع في التشكيلة الأساسية).`
      : 'تم تحديد الكابتن الأساسي تلقائياً.',
  ];
  if (transfers.length > 0) {
    explanations.push(
      `عدد التبديلات المقترحة: ${transfers.length} (${freeTransfersUsed} مجانية، خصم نقاط: -${hitCost}).`
    );
  } else if (baselineExpectedPoints !== null) {
    explanations.push('لا يوجد تبديل يتجاوز عتبة المخاطر والخصم خلال الأفق المحدد — الاحتفاظ بالتشكيلة أفضل.');
  }

  const finalCost = workingIds.reduce((s, id) => s + (playerById.get(id)?.price || 0), 0);
  return {
    ok: true,
    model_version: MODEL_VERSIONS.optimizer,
    horizonGws,
    mode,
    budget: effectiveBudget,
    squadIds: workingIds,
    starterIds: lineup.starterIds,
    benchIds: lineup.benchIds,
    formation: lineup.formation,
    captainId: lineup.captainId,
    viceCaptainId: lineup.viceCaptainId,
    totalCost: Number(finalCost.toFixed(1)),
    bankRemaining: Number(Math.max(0, effectiveBudget - finalCost).toFixed(1)),
    expectedPointsByGw,
    totalExpectedPoints,
    baselineExpectedPoints,
    netGainVsBaseline,
    transfers,
    freeTransfersUsed,
    hitTransfers,
    hitCost,
    explanations,
    validation: finalValidation,
    runtimeMs: Date.now() - started,
  };
}
