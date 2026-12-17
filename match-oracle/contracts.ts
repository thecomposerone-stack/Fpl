// EPL ORACLE FINAL — Module Interfaces, Versioned Config & Future Extensibility Contracts
// Zero math coupled to UI; all 10 modules communicate exclusively through these typed interfaces.

export type Outcome1X2 = 'H' | 'D' | 'A';
export type SplitType = 'warmup' | 'dev' | 'sealed' | 'live';
export type SelectionDecision = 'PICK' | 'NO_BET';
export type PredictionEvalStatus = 'PENDING' | 'CORRECT' | 'WRONG' | 'NO_BET';

export interface Probs1X2 {
  h: number;
  d: number;
  a: number;
}

export interface TeamMeta {
  id: string;
  canonical: string;
  aliases: string[];
}

export interface CanonicalMatch {
  matchKey: string;
  season: string;
  split: SplitType;
  matchDateIso: string;
  asOfIso: string;
  gwApprox: number;
  homeTeamId: string;
  awayTeamId: string;
  homeTeamName: string;
  awayTeamName: string;
  homeGoals: number | null;
  awayGoals: number | null;
  result: Outcome1X2 | null;
  finished: boolean;
  homeShots: number | null;
  awayShots: number | null;
  homeShotsOnTarget: number | null;
  awayShotsOnTarget: number | null;
  closingOddsH: number | null;
  closingOddsD: number | null;
  closingOddsA: number | null;
  crossSourceVerified: boolean;
  sourceConflict: boolean;
  homeIsPromotedFirst5: boolean;
  awayIsPromotedFirst5: boolean;
  dataQualityScore: number;
}

export interface DataVersionRecord {
  versionId: string;
  datasetHash: string;
  totalMatches: number;
  finishedMatches: number;
  upcomingMatches: number;
  seasons: string[];
  createdAt: string;
  sourceManifestHash: string | null;
}

// ============================================================================
// Future Extensibility Interfaces (No fabricated sources; null if unavailable)
// ============================================================================
export interface OptionalXgObservation {
  source: string;
  asOfIso: string;
  homeXgForAvg5: number;
  homeXgAgainstAvg5: number;
  awayXgForAvg5: number;
  awayXgAgainstAvg5: number;
}

export interface OptionalXgProvider {
  readonly providerName: string;
  readonly isAvailable: boolean;
  getMatchXgFeatures(
    match: CanonicalMatch,
    asOfIso: string
  ): OptionalXgObservation | null;
}

export interface OptionalInjuriesProvider {
  readonly providerName: string;
  readonly isAvailable: boolean;
  getTeamAvailabilityFactor(teamId: string, asOfIso: string): number | null;
}

export interface OptionalLineupsProvider {
  readonly providerName: string;
  readonly isAvailable: boolean;
  getConfirmedLineupStrength(
    matchKey: string,
    asOfIso: string
  ): { homeDelta: number; awayDelta: number } | null;
}

export interface OptionalPlayerFeaturesProvider {
  readonly providerName: string;
  readonly isAvailable: boolean;
  getKeyPlayerImpact(teamId: string, asOfIso: string): number | null;
}

export interface OptionalMarketOddsProvider {
  readonly providerName: string;
  readonly isAvailable: boolean;
  getPreMatchOdds(matchKey: string, asOfIso: string): Probs1X2 | null;
}

export interface FeatureExtensions {
  xgProvider?: OptionalXgProvider;
  injuriesProvider?: OptionalInjuriesProvider;
  lineupsProvider?: OptionalLineupsProvider;
  playerFeaturesProvider?: OptionalPlayerFeaturesProvider;
  marketOddsProvider?: OptionalMarketOddsProvider;
}

export interface MatchFeatures {
  matchKey: string;
  asOfIso: string;
  homeTeamId: string;
  awayTeamId: string;
  homeMatchesPlayed: number;
  awayMatchesPlayed: number;
  homeSeasonMatches: number;
  awaySeasonMatches: number;
  homeRestDays: number;
  awayRestDays: number;
  homeFormGoalsFor5: number;
  homeFormGoalsAgainst5: number;
  awayFormGoalsFor5: number;
  awayFormGoalsAgainst5: number;
  homeShotDiff5: number | null;
  awayShotDiff5: number | null;
  homeIsPromoted: boolean;
  awayIsPromoted: boolean;
  dataQualityScore: number;
  optionalXg: OptionalXgObservation | null;
  optionalAvailabilityDelta: number | null;
}

// ============================================================================
// Module 3: Mathematical Prediction Engine Output Contracts
// ============================================================================
export interface ScorelineCell {
  homeGoals: number;
  awayGoals: number;
  prob: number;
}

export interface IndividualModelOutput {
  modelId: string;
  probs1X2: Probs1X2;
  lambdaHome: number;
  lambdaAway: number;
  mostLikelyScore: { homeGoals: number; awayGoals: number };
  exactScoreProb: number;
  uncertainty: number;
}

export interface MathPredictionOutput {
  matchKey: string;
  asOfIso: string;
  modelId: string;
  lambdaHome: number;
  lambdaAway: number;
  /** (maxGoals+1) x (maxGoals+1) probability matrix summing to 1.0 */
  scorelineMatrix: number[][];
  /** Strictly extracted as argmax(scorelineMatrix) */
  mostLikelyScore: { homeGoals: number; awayGoals: number };
  /** Exact scoreline probability P(H=h*, A=a*) — strictly distinct from 1X2 prob */
  exactScoreProb: number;
  /** 1X2 probabilities summed directly from scorelineMatrix */
  rawProbs1X2: Probs1X2;
  /** Most likely 1X2 outcome argmax(rawProbs1X2) */
  rawMostLikelyOutcome: Outcome1X2;
  /** Top 5 scorelines ranked by probability */
  topScorelines: ScorelineCell[];
  /** Posterior state-space predictive variance */
  predictiveUncertainty: number;
  /** Outputs from individual models for transparency and agreement computation */
  componentModels: IndividualModelOutput[];
  /** Model agreement score [0..1] */
  modelAgreement: number;
}

export interface PredictionModelPlugin {
  readonly modelId: string;
  readonly description: string;
  predictMatch(
    match: CanonicalMatch,
    features: MatchFeatures,
    historyBeforeAsOf: CanonicalMatch[]
  ): IndividualModelOutput;
}

// ============================================================================
// Module 4 & 5: Calibration & Confidence/Selection Contracts
// ============================================================================
export interface CalibrationParameters {
  method: 'identity' | 'temperature_bias';
  temperature: number;
  biasH: number;
  biasD: number;
  biasA: number;
  fittedOnSplit: string;
  fittedSamples: number;
  valLogLossBefore: number;
  valLogLossAfter: number;
  valRpsBefore: number;
  valRpsAfter: number;
  valEceBefore: number;
  valEceAfter: number;
  adopted: boolean;
}

export interface ConfidenceThresholds {
  minConfidenceScore: number;
  minMaxProb: number;
  minMargin: number;
  maxUncertainty: number;
  tunedOnSplit: string;
  targetSelectiveAccuracy: number;
  targetCoverageRange: [number, number];
  valSelectiveAccuracy: number;
  valCoveragePct: number;
}

export interface SelectionAssessment {
  calibratedProbs1X2: Probs1X2;
  predictedOutcome: Outcome1X2;
  confidence: number; // 0..100 integer/1-decimal score
  decision: SelectionDecision;
  margin: number;
  maxProb: number;
  reasonCodes: string[];
}

// ============================================================================
// Module 6: Configuration & Model Registry Contracts
// ============================================================================
export interface KalmanHyperparams {
  processNoisePerMatch: number;
  processNoisePerDay: number;
  measurementNoiseScale: number;
  homeAdvProcessNoise: number;
  promotedPriorAttack: number;
  promotedPriorDefense: number;
  promotedInitialVar: number;
  establishedInitialVar: number;
  interSeasonVarBoost: number;
  interSeasonMeanShrink: number;
  shotBlendWeight: number;
  dixonColesRho: number;
  initialHomeAdv: number;
  initialMu: number;
}

export interface OracleModelConfig {
  modelVersion: string;
  description: string;
  activeStrategy: 'kalman_poisson' | 'dixon_coles' | 'elo_poisson' | 'bivariate_poisson' | 'ensemble';
  ensembleWeights: Record<string, number>;
  kalman: KalmanHyperparams;
  calibration: CalibrationParameters;
  selection: ConfidenceThresholds;
  createdAt: string;
  validationSummary: {
    seasons: string[];
    matches: number;
    overallAccuracy: number;
    selectiveAccuracy: number;
    coveragePct: number;
    rps: number;
    logLoss: number;
    brier: number;
    ece: number;
    exactScoreAccuracy: number;
  } | null;
  testSummary: {
    seasons: string[];
    matches: number;
    overallAccuracy: number;
    selectiveAccuracy: number;
    coveragePct: number;
    rps: number;
    logLoss: number;
    brier: number;
    ece: number;
    exactScoreAccuracy: number;
  } | null;
}

// ============================================================================
// Module 7 & 8: Storage & Match History Contracts (Immutable Pre-Kickoff)
// ============================================================================
export interface ImmutablePredictionRecord {
  predictionId: string;
  matchKey: string;
  season: string;
  gw: number;
  matchDateIso: string;
  asOfIso: string;
  homeTeamId: string;
  awayTeamId: string;
  homeTeamName: string;
  awayTeamName: string;
  modelVersion: string;
  dataVersionHash: string;
  predictionTimestamp: string;
  predictedScore: { homeGoals: number; awayGoals: number };
  exactScoreProb: number;
  probs1X2: Probs1X2;
  predictedOutcome: Outcome1X2;
  confidence: number;
  selectionDecision: SelectionDecision;
  predictiveUncertainty: number;
  modelAgreement: number;
  dataQualityScore: number;
  topScorelines: ScorelineCell[];
  reasonCodes: string[];
  immutableLocked: true;
}

export interface PredictionEvaluationRecord {
  predictionId: string;
  matchKey: string;
  actualHomeGoals: number | null;
  actualAwayGoals: number | null;
  actualOutcome: Outcome1X2 | null;
  status: PredictionEvalStatus;
  exactScoreHit: boolean | null;
  outcomeHit: boolean | null;
  rps: number | null;
  logLoss: number | null;
  brier: number | null;
  settledAt: string | null;
}

export interface MatchPredictionWithEvaluation {
  prediction: ImmutablePredictionRecord;
  evaluation: PredictionEvaluationRecord;
}

// ============================================================================
// Module 9: Analytics & Reporting Contracts
// ============================================================================
export interface OracleAnalyticsReport {
  generatedAt: string;
  filters: {
    season: string | null;
    gw: number | null;
    modelVersion: string | null;
  };
  metrics: {
    totalPredictions: number;
    settledMatches: number;
    pendingMatches: number;
    pickedMatches: number;
    noBetMatches: number;
    overall1X2Accuracy: number;
    selective1X2Accuracy: number;
    coveragePct: number;
    homeWinAccuracyAll: number;
    drawAccuracyAll: number;
    awayWinAccuracyAll: number;
    homeWinAccuracyPicked: number;
    drawAccuracyPicked: number;
    awayWinAccuracyPicked: number;
    /** Strictly separate from 1X2 Accuracy */
    exactScoreAccuracy: number;
    logLoss: number;
    brierScore: number;
    rps: number;
    ece: number;
  };
  reliabilityCurve: Array<{
    bin: string;
    avgProb: number;
    avgActual: number;
    count: number;
  }>;
  bySeason: Array<{
    season: string;
    settled: number;
    picked: number;
    coveragePct: number;
    overall1X2Accuracy: number;
    selective1X2Accuracy: number;
    exactScoreAccuracy: number;
    rps: number;
    logLoss: number;
  }>;
  byGw: Array<{
    gw: number;
    settled: number;
    picked: number;
    coveragePct: number;
    overall1X2Accuracy: number;
    selective1X2Accuracy: number;
    exactScoreAccuracy: number;
    rps: number;
  }>;
  byModel: Array<{
    modelVersion: string;
    settled: number;
    picked: number;
    coveragePct: number;
    overall1X2Accuracy: number;
    selective1X2Accuracy: number;
    exactScoreAccuracy: number;
    rps: number;
    logLoss: number;
  }>;
}
