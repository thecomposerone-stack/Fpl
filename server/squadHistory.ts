// FPL EDGE — Squad Model Prediction History & Snapshot Store
// Stores locked pre-deadline squad predictions per (entryId, gw) and reconciles
// them with actual FPL gameweek scores so managers can track model accuracy on THEIR team.
import fs from 'node:fs';
import path from 'node:path';

export interface SquadPlayerSnapshot {
  id: number;
  webName: string;
  club: string;
  pos: 'GKP' | 'DEF' | 'MID' | 'FWD';
  isStarter: boolean;
  isCaptain: boolean;
  isViceCaptain: boolean;
  multiplier: number;
  predictedXp: number;
  actualPoints: number | null;
}

export interface SquadGwPredictionRecord {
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
  players: SquadPlayerSnapshot[];
}

export interface SquadModelHistoryResponse {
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
  gameweeks: SquadGwPredictionRecord[];
}

const STORE_PATH = path.join(process.cwd(), 'data', 'squad_prediction_history.json');

type StoreShape = Record<string, SquadGwPredictionRecord[]>;

function readStore(): StoreShape {
  try {
    if (!fs.existsSync(STORE_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as StoreShape) : {};
  } catch {
    return {};
  }
}

function writeStore(store: StoreShape): void {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, STORE_PATH);
}

export function getLockedSnapshotsForEntry(entryId: number): SquadGwPredictionRecord[] {
  const store = readStore();
  const list = store[String(entryId)];
  return Array.isArray(list) ? list : [];
}

export function saveLockedSquadSnapshot(record: SquadGwPredictionRecord): SquadGwPredictionRecord {
  const store = readStore();
  const key = String(record.entryId);
  const current = Array.isArray(store[key]) ? store[key] : [];
  const idx = current.findIndex((r) => r.gw === record.gw);
  const normalized: SquadGwPredictionRecord = {
    ...record,
    source: 'locked_pre_deadline',
    savedAt: record.savedAt || new Date().toISOString(),
  };
  if (idx >= 0) {
    current[idx] = normalized;
  } else {
    current.push(normalized);
  }
  current.sort((a, b) => a.gw - b.gw);
  store[key] = current;
  writeStore(store);
  return normalized;
}

export function summarizeSquadHistory(
  entryId: number,
  records: SquadGwPredictionRecord[]
): SquadModelHistoryResponse {
  const sorted = [...records].sort((a, b) => b.gw - a.gw);
  const evaluated = sorted.filter((r) => r.actualTotalPoints !== null);
  const n = evaluated.length;
  const avgPred =
    n > 0 ? evaluated.reduce((s, r) => s + r.predictedTotalXp, 0) / n : 0;
  const avgAct =
    n > 0 ? evaluated.reduce((s, r) => s + (r.actualTotalPoints || 0), 0) / n : 0;
  const mae =
    n > 0
      ? evaluated.reduce(
          (s, r) => s + Math.abs((r.actualTotalPoints || 0) - r.predictedTotalXp),
          0
        ) / n
      : 0;
  const capEvaluated = evaluated.filter((r) => r.captainActualPoints !== null);
  const cn = capEvaluated.length;
  const capPred =
    cn > 0 ? capEvaluated.reduce((s, r) => s + r.captainPredictedXp, 0) / cn : 0;
  const capAct =
    cn > 0 ? capEvaluated.reduce((s, r) => s + (r.captainActualPoints || 0), 0) / cn : 0;

  return {
    entryId,
    summary: {
      evaluatedGws: n,
      avgPredictedXp: Math.round(avgPred * 100) / 100,
      avgActualPoints: Math.round(avgAct * 100) / 100,
      mae: Math.round(mae * 100) / 100,
      captainAvgPredicted: Math.round(capPred * 100) / 100,
      captainAvgActual: Math.round(capAct * 100) / 100,
      lockedSnapshotsCount: sorted.filter((r) => r.source === 'locked_pre_deadline').length,
    },
    gameweeks: sorted,
  };
}
