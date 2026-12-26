// Deterministic verification suite for all 6 AccountAuthManager acceptance rules.
import assert from 'node:assert/strict';
import { FplAccountAuthManager, type ServerVerifyResult } from '../src/auth/accountAuthManager.ts';
import { AccountCacheStore, type AccountCacheAdapter } from '../src/auth/accountCacheStore.ts';
import { EncryptedMemorySessionStore } from '../src/auth/secureSessionStore.ts';

function memoryStorageAdapter(): AccountCacheAdapter {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      m.set(k, v);
    },
    removeItem: (k) => {
      m.delete(k);
    },
  };
}

async function run() {
  let fakeNow = 1_700_000_000_000;
  let verifyCalls = 0;

  const mockVerify = async (raw: string): Promise<ServerVerifyResult> => {
    verifyCalls++;
    await new Promise((r) => setTimeout(r, 25));
    if (raw === 'SESSION_A') {
      return {
        ok: true,
        profile: {
          entryId: 1001,
          managerName: 'Manager A',
          teamName: 'Alpha FC',
          lastSyncedAt: new Date(fakeNow).toISOString(),
        },
      };
    }
    if (raw === 'SESSION_B') {
      return {
        ok: true,
        profile: {
          entryId: 2002,
          managerName: 'Manager B',
          teamName: 'Beta United',
          lastSyncedAt: new Date(fakeNow).toISOString(),
        },
      };
    }
    if (raw === 'SESSION_B_EXPIRED') {
      return { ok: false, kind: 'SESSION_EXPIRED', message: 'Expired' };
    }
    if (raw === 'SESSION_OFFLINE') {
      return { ok: false, kind: 'OFFLINE', message: 'Offline' };
    }
    return { ok: false, kind: 'AUTHENTICATION_REQUIRED', message: 'Invalid' };
  };

  const sessionStore = new EncryptedMemorySessionStore();
  const cacheStore = new AccountCacheStore(memoryStorageAdapter());
  const manager = new FplAccountAuthManager({
    sessionStore,
    cacheStore,
    verifyWithServer: mockVerify,
    nowMs: () => fakeNow,
    nonceTtlMs: 60_000,
    conflictTtlMs: 120_000,
  });

  // 1) Add account A cleanly (expectedAccountId = null)
  const attemptA = await manager.beginAuthAttempt(null);
  const resA = await manager.handleAuthCallback(attemptA.nonce, 'SESSION_A');
  assert.equal(resA.status, 'VERIFIED_AND_SAVED');
  assert.equal(resA.accountId, 1001);
  assert.equal(manager.getAccountState(1001), 'CONNECTED');

  // Verify replay nonce rejected (ALREADY_CONSUMED)
  const replay = await manager.handleAuthCallback(attemptA.nonce, 'SESSION_A');
  assert.deepEqual(replay, { status: 'INVALID_OR_STALE_ATTEMPT', reason: 'ALREADY_CONSUMED' });

  // Unknown nonce rejected
  const unknown = await manager.handleAuthCallback('deadbeef', 'SESSION_A');
  assert.deepEqual(unknown, { status: 'INVALID_OR_STALE_ATTEMPT', reason: 'UNKNOWN_NONCE' });

  // Expired nonce rejected
  const expiringAttempt = await manager.beginAuthAttempt(null);
  fakeNow += 61_000;
  const expired = await manager.handleAuthCallback(expiringAttempt.nonce, 'SESSION_A');
  assert.deepEqual(expired, { status: 'INVALID_OR_STALE_ATTEMPT', reason: 'EXPIRED' });

  // 2) Per-account cache isolation
  cacheStore.saveSquadAndTransfers(1001, { formation: '3-4-3' }, [{ gw: 1, in: 10 }], '2026-12-26T10:00:00Z');
  const rawEncA = await sessionStore.getSession(1001);
  assert.ok(rawEncA && !rawEncA.includes('SESSION_A'), 'Session must be encrypted, never plaintext!');

  // 3) Rule 1: Conflict detection (expecting A=1001, browser returns B=2002)
  const attemptConflict = await manager.beginAuthAttempt(1001);
  const conflictRes = await manager.handleAuthCallback(attemptConflict.nonce, 'SESSION_B');
  assert.equal(conflictRes.status, 'CONFLICT_DETECTED');
  assert.equal(conflictRes.expectedAccountId, 1001);
  assert.equal(conflictRes.returnedProfile.entryId, 2002);
  assert.equal(conflictRes.alreadyExistsLocally, false);
  assert.ok(!('rawSessionPayload' in conflictRes), 'No raw token may leak to UI result!');
  // Account A MUST remain completely untouched
  assert.equal(manager.getAccountState(1001), 'CONNECTED');
  assert.equal(cacheStore.getCache(1001)?.lastSyncedAt, '2026-12-26T10:00:00Z');
  assert.equal(await sessionStore.hasAccount(2002), false);

  // Cancel deletes conflict token immediately
  manager.cancelPendingConflict(conflictRes.pendingResolutionToken);
  const afterCancel = await manager.resolveConflictAsNewAccount(conflictRes.pendingResolutionToken);
  assert.deepEqual(afterCancel, { status: 'INVALID_OR_STALE_ATTEMPT', reason: 'EXPIRED' });
  assert.equal(await sessionStore.hasAccount(2002), false);

  // Re-run conflict and explicitly resolve as new account B
  const attemptConflict2 = await manager.beginAuthAttempt(1001);
  const conflictRes2 = await manager.handleAuthCallback(attemptConflict2.nonce, 'SESSION_B');
  assert.equal(conflictRes2.status, 'CONFLICT_DETECTED');
  const resolvedB = await manager.resolveConflictAsNewAccount(conflictRes2.pendingResolutionToken);
  assert.equal(resolvedB.status, 'VERIFIED_AND_SAVED');
  assert.equal(resolvedB.accountId, 2002);
  assert.equal(manager.getAccountState(1001), 'CONNECTED');
  assert.equal(manager.getAccountState(2002), 'CONNECTED');
  // Conflict token is single-use
  const reusedConflict = await manager.resolveConflictAsNewAccount(conflictRes2.pendingResolutionToken);
  assert.equal(reusedConflict.status, 'INVALID_OR_STALE_ATTEMPT');

  // Verify AAD isolation: decrypting A's envelope under B fails!
  const decCross = await sessionStore.decryptForAccount(2002, rawEncA);
  assert.equal(decCross, null, 'Cross-account decryption must fail due to AAD binding!');

  // 4) Rule 4: Cancelled login returns cleanly to AUTHENTICATION_REQUIRED without loop
  const attemptCancel = await manager.beginAuthAttempt(2002);
  const cancelled = await manager.handleAuthCallback(attemptCancel.nonce, '');
  assert.equal(cancelled.status, 'VERIFICATION_FAILED');
  assert.equal(manager.getAccountState(2002), 'AUTHENTICATION_REQUIRED');
  // Account A unaffected
  assert.equal(manager.getAccountState(1001), 'CONNECTED');

  // 5) Rule 5: Single-Flight Protection (5 concurrent calls -> exactly 1 server verify)
  const beforeCalls = verifyCalls;
  const results = await Promise.all([
    manager.verifyActiveSession(1001),
    manager.verifyActiveSession(1001),
    manager.verifyActiveSession(1001),
    manager.verifyActiveSession(1001),
    manager.verifyActiveSession(1001),
  ]);
  assert.equal(verifyCalls - beforeCalls, 1, 'Expected exactly 1 server call for 5 concurrent checks!');
  assert.deepEqual(results, ['CONNECTED', 'CONNECTED', 'CONNECTED', 'CONNECTED', 'CONNECTED']);

  // 6) Rule 6: Account B expiring / logging out never affects account A
  const encExpiredB = await sessionStore.encryptForAccount(2002, 'SESSION_B_EXPIRED');
  await sessionStore.saveSession(2002, encExpiredB);
  const stateB = await manager.verifyActiveSession(2002);
  assert.equal(stateB, 'SESSION_EXPIRED');
  assert.equal(manager.getAccountState(1001), 'CONNECTED');

  await manager.logoutAccount(2002);
  assert.equal(await sessionStore.hasAccount(2002), false);
  assert.equal(cacheStore.hasAccount(2002), false);
  assert.equal(await sessionStore.hasAccount(1001), true);
  assert.equal(cacheStore.hasAccount(1001), true);
  assert.equal(manager.getAccountState(1001), 'CONNECTED');

  console.log('ALL_6_ACCEPTANCE_RULES_PASSED', { verifyCalls });
}

run().catch((err) => {
  console.error('AUTH_CONTRACT_TEST_FAILED', err);
  process.exit(1);
});
