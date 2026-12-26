// FPL EDGE — Strictly Isolated Per-Account Cache Store
// Guarantees zero cross-account bleed for profiles, squad data, transfer history, and lastSyncedAt.

import type { VerifiedAccountProfile } from './auth.contract';

export interface IsolatedAccountCache<TSquad = unknown, TTransfer = unknown> {
  accountId: number;
  profile: VerifiedAccountProfile;
  squadData: TSquad | null;
  transferHistory: TTransfer[];
  lastSyncedAt: string;
}

const CACHE_KEY_PREFIX = 'fpl_edge_acct_cache_v1:';
const INDEX_KEY = 'fpl_edge_acct_index_v1';

function cacheKey(accountId: number): string {
  if (!Number.isInteger(accountId) || accountId <= 0) {
    throw new Error('INVALID_ACCOUNT_ID');
  }
  return `${CACHE_KEY_PREFIX}${accountId}`;
}

export interface AccountCacheAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function createDefaultStorage(): AccountCacheAdapter {
  const mem = new Map<string, string>();
  const hasLocalStorage = () => {
    try {
      return typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage != null;
    } catch {
      return false;
    }
  };
  return {
    getItem(key) {
      if (hasLocalStorage()) {
        try {
          return globalThis.localStorage.getItem(key);
        } catch {
          // fallback to memory
        }
      }
      return mem.get(key) ?? null;
    },
    setItem(key, value) {
      if (hasLocalStorage()) {
        try {
          globalThis.localStorage.setItem(key, value);
          return;
        } catch {
          // fallback to memory
        }
      }
      mem.set(key, value);
    },
    removeItem(key) {
      if (hasLocalStorage()) {
        try {
          globalThis.localStorage.removeItem(key);
        } catch {
          // ignore
        }
      }
      mem.delete(key);
    },
  };
}

export class AccountCacheStore {
  private readonly storage: AccountCacheAdapter;

  constructor(storage?: AccountCacheAdapter) {
    this.storage = storage ?? createDefaultStorage();
  }

  private readIndex(): number[] {
    try {
      const raw = this.storage.getItem(INDEX_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((id): id is number => Number.isInteger(id) && id > 0)
        : [];
    } catch {
      return [];
    }
  }

  private writeIndex(ids: number[]): void {
    const uniq = Array.from(new Set(ids.filter((id) => Number.isInteger(id) && id > 0))).sort(
      (a, b) => a - b
    );
    this.storage.setItem(INDEX_KEY, JSON.stringify(uniq));
  }

  saveProfile(profile: VerifiedAccountProfile): void {
    const key = cacheKey(profile.entryId);
    const existing = this.getCache(profile.entryId);
    const next: IsolatedAccountCache = {
      accountId: profile.entryId,
      profile,
      squadData: existing?.squadData ?? null,
      transferHistory: existing?.transferHistory ?? [],
      lastSyncedAt: profile.lastSyncedAt,
    };
    this.storage.setItem(key, JSON.stringify(next));
    const idx = this.readIndex();
    if (!idx.includes(profile.entryId)) {
      idx.push(profile.entryId);
      this.writeIndex(idx);
    }
  }

  saveSquadAndTransfers<TSquad, TTransfer>(
    accountId: number,
    squadData: TSquad,
    transferHistory: TTransfer[],
    lastSyncedAt = new Date().toISOString()
  ): void {
    const key = cacheKey(accountId);
    const existing = this.getCache(accountId);
    if (!existing) {
      throw new Error('ACCOUNT_PROFILE_NOT_FOUND');
    }
    const next: IsolatedAccountCache<TSquad, TTransfer> = {
      ...existing,
      profile: { ...existing.profile, lastSyncedAt },
      squadData,
      transferHistory,
      lastSyncedAt,
    };
    this.storage.setItem(key, JSON.stringify(next));
  }

  getCache<TSquad = unknown, TTransfer = unknown>(
    accountId: number
  ): IsolatedAccountCache<TSquad, TTransfer> | null {
    if (!Number.isInteger(accountId) || accountId <= 0) return null;
    try {
      const raw = this.storage.getItem(cacheKey(accountId));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as IsolatedAccountCache<TSquad, TTransfer>;
      if (!parsed || parsed.accountId !== accountId || parsed.profile?.entryId !== accountId) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  getProfile(accountId: number): VerifiedAccountProfile | null {
    return this.getCache(accountId)?.profile ?? null;
  }

  hasAccount(accountId: number): boolean {
    return this.getProfile(accountId) !== null;
  }

  listProfiles(): VerifiedAccountProfile[] {
    return this.readIndex()
      .map((id) => this.getProfile(id))
      .filter((p): p is VerifiedAccountProfile => p !== null);
  }

  /** Clears ONLY the specified account's cache; leaves all other accounts completely intact. */
  clearAccount(accountId: number): void {
    if (!Number.isInteger(accountId) || accountId <= 0) return;
    this.storage.removeItem(cacheKey(accountId));
    this.writeIndex(this.readIndex().filter((id) => id !== accountId));
  }
}
