// FPL EDGE — Hardened Multi-Account Auth Manager
// Enforces all 6 mandatory acceptance rules:
// 1. Cross-account conflict rejection (CONFLICT_DETECTED without overwriting existing session/cache)
// 2. Complete per-account isolation of encrypted sessions, caches, transfer history, and lastSyncedAt
// 3. Zero secret exposure to UI/logs; pending conflict payloads live strictly in private memory with TTL
// 4. Zero automatic login loops (returns cleanly to AUTHENTICATION_REQUIRED on cancel/failure)
// 5. Single-flight deduplication on concurrent verifyActiveSession(accountId) calls
// 6. Fault isolation between accounts (failure/expiry/logout of B never touches A)

import type {
  AccountAuthManager,
  AuthCallbackResolution,
  AuthSessionState,
  PendingAuthAttempt,
  VerifiedAccountProfile,
} from './auth.contract';
import { AccountCacheStore } from './accountCacheStore';
import { EncryptedMemorySessionStore } from './secureSessionStore';

export type ServerVerifyResult =
  | { ok: true; profile: VerifiedAccountProfile }
  | { ok: false; kind: 'SESSION_EXPIRED' | 'AUTHENTICATION_REQUIRED' | 'OFFLINE' | 'FAILED'; message: string };

export interface AuthManagerOptions {
  sessionStore?: EncryptedMemorySessionStore;
  cacheStore?: AccountCacheStore;
  verifyWithServer?: (rawSessionPayload: string) => Promise<ServerVerifyResult>;
  nowMs?: () => number;
  nonceTtlMs?: number;
  conflictTtlMs?: number;
  onStateChange?: (accountId: number, state: AuthSessionState) => void;
}

interface StoredAttempt {
  attempt: PendingAuthAttempt;
  consumed: boolean;
}

interface PendingConflictEntry {
  rawSessionPayload: string;
  profile: VerifiedAccountProfile;
  expiresAtMs: number;
  timer: ReturnType<typeof setTimeout> | null;
}

function generateSecureToken(byteLen = 16): string {
  const bytes = new Uint8Array(byteLen);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function defaultVerifyWithServer(rawSessionPayload: string): Promise<ServerVerifyResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      kind: 'OFFLINE',
      message: 'لا يوجد اتصال بالإنترنت حالياً.',
    };
  }
  try {
    const res = await fetch('/api/fpl/session/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'FPL-EDGE',
        'X-FPL-Session': rawSessionPayload,
      },
      body: JSON.stringify({}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      entryId?: number;
      playerName?: string;
      teamName?: string;
      error?: string;
      message?: string;
    };
    if (!res.ok || !data.ok || !Number.isInteger(data.entryId) || (data.entryId ?? 0) <= 0) {
      const kind =
        res.status === 401
          ? 'SESSION_EXPIRED'
          : res.status === 503 || res.status >= 500
          ? 'OFFLINE'
          : 'AUTHENTICATION_REQUIRED';
      return {
        ok: false,
        kind,
        message: data.message || 'تعذر التحقق من الجلسة لدى الخادم.',
      };
    }
    const entryId = data.entryId!;
    return {
      ok: true,
      profile: {
        entryId,
        managerName: (data.playerName || `Manager #${entryId}`).trim().slice(0, 80),
        teamName: (data.teamName || data.playerName || `Team #${entryId}`).trim().slice(0, 80),
        lastSyncedAt: new Date().toISOString(),
      },
    };
  } catch {
    return {
      ok: false,
      kind: 'OFFLINE',
      message: 'تعذر الوصول إلى الخادم للتحقق من الجلسة.',
    };
  }
}

export class FplAccountAuthManager implements AccountAuthManager {
  readonly sessionStore: EncryptedMemorySessionStore;
  readonly cacheStore: AccountCacheStore;

  private readonly verifyWithServer: (rawSessionPayload: string) => Promise<ServerVerifyResult>;
  private readonly nowMs: () => number;
  private readonly nonceTtlMs: number;
  private readonly conflictTtlMs: number;
  private readonly onStateChange?: (accountId: number, state: AuthSessionState) => void;

  // Strictly private in-memory structures (zero raw tokens ever leave this class)
  private readonly attempts = new Map<string, StoredAttempt>();
  private readonly pendingConflicts = new Map<string, PendingConflictEntry>();
  private readonly states = new Map<number, AuthSessionState>();
  private readonly inFlightVerifications = new Map<number, Promise<AuthSessionState>>();

  constructor(options: AuthManagerOptions = {}) {
    this.sessionStore = options.sessionStore ?? new EncryptedMemorySessionStore();
    this.cacheStore = options.cacheStore ?? new AccountCacheStore();
    this.verifyWithServer = options.verifyWithServer ?? defaultVerifyWithServer;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.nonceTtlMs = options.nonceTtlMs ?? 5 * 60 * 1000;
    this.conflictTtlMs = options.conflictTtlMs ?? 3 * 60 * 1000;
    this.onStateChange = options.onStateChange;
  }

  getAccountState(accountId: number): AuthSessionState {
    return this.states.get(accountId) ?? 'AUTHENTICATION_REQUIRED';
  }

  getVerifiedProfile(accountId: number): VerifiedAccountProfile | null {
    return this.cacheStore.getProfile(accountId);
  }

  listVerifiedProfiles(): VerifiedAccountProfile[] {
    return this.cacheStore.listProfiles();
  }

  private setState(accountId: number, next: AuthSessionState): void {
    this.states.set(accountId, next);
    this.onStateChange?.(accountId, next);
  }

  private purgeExpiredAttempts(): void {
    const now = this.nowMs();
    for (const [nonce, rec] of this.attempts.entries()) {
      if (rec.attempt.expiresAtMs <= now) {
        this.attempts.delete(nonce);
      }
    }
  }

  private purgeExpiredConflicts(): void {
    const now = this.nowMs();
    for (const [token, entry] of this.pendingConflicts.entries()) {
      if (entry.expiresAtMs <= now) {
        if (entry.timer) clearTimeout(entry.timer);
        this.pendingConflicts.delete(token);
      }
    }
  }

  async beginAuthAttempt(expectedAccountId: number | null): Promise<PendingAuthAttempt> {
    this.purgeExpiredAttempts();
    if (expectedAccountId !== null && (!Number.isInteger(expectedAccountId) || expectedAccountId <= 0)) {
      throw new Error('INVALID_EXPECTED_ACCOUNT_ID');
    }
    const createdAtMs = this.nowMs();
    const attempt: PendingAuthAttempt = {
      nonce: generateSecureToken(16),
      expectedAccountId,
      createdAtMs,
      expiresAtMs: createdAtMs + this.nonceTtlMs,
    };
    this.attempts.set(attempt.nonce, { attempt, consumed: false });
    return attempt;
  }

  async handleAuthCallback(
    nonce: string,
    rawSessionPayload: string
  ): Promise<AuthCallbackResolution> {
    this.purgeExpiredConflicts();
    const record = this.attempts.get(nonce);
    if (!record) {
      return { status: 'INVALID_OR_STALE_ATTEMPT', reason: 'UNKNOWN_NONCE' };
    }
    if (record.consumed) {
      return { status: 'INVALID_OR_STALE_ATTEMPT', reason: 'ALREADY_CONSUMED' };
    }
    if (record.attempt.expiresAtMs <= this.nowMs()) {
      this.attempts.delete(nonce);
      return { status: 'INVALID_OR_STALE_ATTEMPT', reason: 'EXPIRED' };
    }

    // Consume immediately to prevent replay even if called concurrently
    record.consumed = true;
    const expectedAccountId = record.attempt.expectedAccountId;

    const trimmed = typeof rawSessionPayload === 'string' ? rawSessionPayload.trim() : '';
    if (!trimmed) {
      // Rule 4: Cancelled / empty callback -> clean return to AUTHENTICATION_REQUIRED, no auto-loop
      if (expectedAccountId !== null) {
        this.setState(expectedAccountId, 'AUTHENTICATION_REQUIRED');
      }
      return {
        status: 'VERIFICATION_FAILED',
        accountId: expectedAccountId,
        recoverable: true,
        message: 'تم إلغاء تسجيل الدخول أو لم تُستلم بيانات صالحة.',
      };
    }

    if (expectedAccountId !== null) {
      this.setState(expectedAccountId, 'SYNCING');
    }

    const verification = await this.verifyWithServer(trimmed);
    if (!verification.ok) {
      // Rule 4 & 6: Never loop, never affect any other account
      if (expectedAccountId !== null) {
        const nextState: AuthSessionState =
          verification.kind === 'OFFLINE'
            ? 'OFFLINE'
            : verification.kind === 'SESSION_EXPIRED'
            ? 'SESSION_EXPIRED'
            : 'AUTHENTICATION_REQUIRED';
        this.setState(expectedAccountId, nextState);
      }
      return {
        status: 'VERIFICATION_FAILED',
        accountId: expectedAccountId,
        recoverable: verification.kind === 'OFFLINE',
        message: verification.message,
      };
    }

    const returnedProfile = verification.profile;

    // Rule 1: Conflict detection — NEVER overwrite expectedAccountId's session or cache!
    if (expectedAccountId !== null && returnedProfile.entryId !== expectedAccountId) {
      // Restore expectedAccountId back to its true state without touching its session/cache
      const hadExistingSession = await this.sessionStore.hasAccount(expectedAccountId);
      this.setState(expectedAccountId, hadExistingSession ? 'CONNECTED' : 'AUTHENTICATION_REQUIRED');

      const alreadyExistsLocally =
        (await this.sessionStore.hasAccount(returnedProfile.entryId)) ||
        this.cacheStore.hasAccount(returnedProfile.entryId);

      // Rule 3: Keep payload strictly in private memory with auto-expiry timer (no raw token in UI!)
      const pendingResolutionToken = generateSecureToken(16);
      const expiresAtMs = this.nowMs() + this.conflictTtlMs;
      const timer = setTimeout(() => {
        this.pendingConflicts.delete(pendingResolutionToken);
      }, this.conflictTtlMs);
      if (typeof (timer as { unref?: () => void }).unref === 'function') {
        (timer as { unref: () => void }).unref();
      }
      this.pendingConflicts.set(pendingResolutionToken, {
        rawSessionPayload: trimmed,
        profile: returnedProfile,
        expiresAtMs,
        timer,
      });

      return {
        status: 'CONFLICT_DETECTED',
        expectedAccountId,
        returnedProfile,
        alreadyExistsLocally,
        pendingResolutionToken,
      };
    }

    // Verified match (or expectedAccountId === null for adding a new account)
    await this.persistVerifiedSession(returnedProfile, trimmed);
    return {
      status: 'VERIFIED_AND_SAVED',
      accountId: returnedProfile.entryId,
      profile: returnedProfile,
    };
  }

  async resolveConflictAsNewAccount(
    pendingResolutionToken: string
  ): Promise<AuthCallbackResolution> {
    this.purgeExpiredConflicts();
    const entry = this.pendingConflicts.get(pendingResolutionToken);
    if (!entry) {
      return { status: 'INVALID_OR_STALE_ATTEMPT', reason: 'EXPIRED' };
    }
    // Single-use token cleanup immediately before async save
    if (entry.timer) clearTimeout(entry.timer);
    this.pendingConflicts.delete(pendingResolutionToken);

    if (entry.expiresAtMs <= this.nowMs()) {
      return { status: 'INVALID_OR_STALE_ATTEMPT', reason: 'EXPIRED' };
    }

    await this.persistVerifiedSession(entry.profile, entry.rawSessionPayload);
    return {
      status: 'VERIFIED_AND_SAVED',
      accountId: entry.profile.entryId,
      profile: entry.profile,
    };
  }

  cancelPendingConflict(pendingResolutionToken: string): void {
    const entry = this.pendingConflicts.get(pendingResolutionToken);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    this.pendingConflicts.delete(pendingResolutionToken);
  }

  /** Rule 5: Single-Flight Protection — concurrent calls share exactly one server verification. */
  verifyActiveSession(accountId: number): Promise<AuthSessionState> {
    if (!Number.isInteger(accountId) || accountId <= 0) {
      return Promise.resolve('AUTHENTICATION_REQUIRED');
    }
    const existing = this.inFlightVerifications.get(accountId);
    if (existing) return existing;

    const task = this.runSingleVerification(accountId).finally(() => {
      this.inFlightVerifications.delete(accountId);
    });
    this.inFlightVerifications.set(accountId, task);
    return task;
  }

  private async runSingleVerification(accountId: number): Promise<AuthSessionState> {
    const encrypted = await this.sessionStore.getSession(accountId);
    if (!encrypted) {
      this.setState(accountId, 'AUTHENTICATION_REQUIRED');
      return 'AUTHENTICATION_REQUIRED';
    }

    const rawPayload = await this.sessionStore.decryptForAccount(accountId, encrypted);
    if (!rawPayload) {
      // Corrupted or mismatched AAD envelope -> isolate and drop only this account's session
      await this.sessionStore.deleteSession(accountId);
      this.setState(accountId, 'AUTHENTICATION_REQUIRED');
      return 'AUTHENTICATION_REQUIRED';
    }

    this.setState(accountId, 'SYNCING');
    const result = await this.verifyWithServer(rawPayload);

    if (!result.ok) {
      const next: AuthSessionState =
        result.kind === 'OFFLINE'
          ? 'OFFLINE'
          : result.kind === 'SESSION_EXPIRED'
          ? 'SESSION_EXPIRED'
          : 'AUTHENTICATION_REQUIRED';
      this.setState(accountId, next);
      return next;
    }

    // Strict server identity check: never allow a swapped session to stay CONNECTED
    if (result.profile.entryId !== accountId) {
      await this.sessionStore.deleteSession(accountId);
      this.setState(accountId, 'VERIFICATION_REQUIRED');
      return 'VERIFICATION_REQUIRED';
    }

    this.cacheStore.saveProfile(result.profile);
    this.setState(accountId, 'CONNECTED');
    return 'CONNECTED';
  }

  /** Rule 6: Safe, isolated logout for a single account only. */
  async logoutAccount(accountId: number): Promise<void> {
    if (!Number.isInteger(accountId) || accountId <= 0) return;
    await this.sessionStore.deleteSession(accountId);
    this.cacheStore.clearAccount(accountId);
    this.setState(accountId, 'AUTHENTICATION_REQUIRED');
  }

  private async persistVerifiedSession(
    profile: VerifiedAccountProfile,
    rawSessionPayload: string
  ): Promise<void> {
    const encrypted = await this.sessionStore.encryptForAccount(profile.entryId, rawSessionPayload);
    await this.sessionStore.saveSession(profile.entryId, encrypted);
    this.cacheStore.saveProfile(profile);
    this.setState(profile.entryId, 'CONNECTED');
  }
}

export const AUTH_STATE_LABELS_AR: Record<AuthSessionState, { label: string; color: string }> = {
  CONNECTED: { label: 'متصل ومؤكد', color: '#10B981' },
  SYNCING: { label: 'جاري التحقق...', color: '#4EA8FF' },
  SESSION_EXPIRED: { label: 'انتهت الجلسة', color: '#F59E0B' },
  AUTHENTICATION_REQUIRED: { label: 'يتطلب تسجيل الدخول', color: '#94A3B8' },
  VERIFICATION_REQUIRED: { label: 'يتطلب إعادة تحقق', color: '#F59E0B' },
  OFFLINE: { label: 'غير متصل بالشبكة', color: '#FF5C72' },
};
