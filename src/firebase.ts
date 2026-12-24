import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { FormationString, HumanPredictionLock, RankMode } from './types/fpl';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationTypeValue = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationTypeValue;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationTypeValue,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testFirestoreConnection(): Promise<{
  ok: boolean;
  offline: boolean;
}> {
  if (connectionTested) return { ok: true, offline: false };
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true, offline: false };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.toLowerCase().includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client is offline).');
      return { ok: false, offline: true };
    }
    // Permission denied on /test/connection is expected under strict default-deny rules
    return { ok: true, offline: false };
  }
}

export async function signInWithGoogleAccount(forceSelectAccount = true): Promise<User> {
  const provider = new GoogleAuthProvider();
  if (forceSelectAccount) {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutAccount(): Promise<void> {
  await signOut(auth);
}

export { onAuthStateChanged };
export type { User };

export interface FplAccountState {
  id: string;
  label: string;
  entryId: number;
  managerName: string;
  formation: FormationString;
  rankMode: RankMode;
  bank: number;
  freeTransfers: number;
  captainId: number;
  viceCaptainId: number;
  starterIds: number[];
  benchIds: number[];
  watchlist: number[];
  compareIds: number[];
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

const ALLOWED_FORMATIONS = new Set<FormationString>([
  '3-4-3',
  '3-5-2',
  '4-3-3',
  '4-4-2',
  '4-5-1',
  '5-3-2',
  '5-4-1',
]);

export function sanitizeAccountId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return clean || `acc_${Date.now()}`;
}

function coerceIntArray(arr: number[], exactLen?: number, maxLen?: number): number[] {
  const cleaned = arr
    .map((n) => Math.round(Number(n)))
    .filter((n) => Number.isInteger(n) && n >= 0);
  if (typeof exactLen === 'number') {
    const out = cleaned.slice(0, exactLen);
    while (out.length < exactLen) out.push(0);
    return out;
  }
  if (typeof maxLen === 'number') {
    return cleaned.slice(0, maxLen);
  }
  return cleaned;
}

export async function ensureCloudUserProfile(
  user: User,
  preferredActiveAccountId = 'primary'
): Promise<{ activeAccountId: string }> {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const safeDisplayName = (user.displayName || user.email?.split('@')[0] || 'FPL Manager').slice(0, 100);
  const safeEmail = (user.email || 'user@fpl-edge.app').slice(0, 160);
  const safePhoto = user.photoURL && user.photoURL.length <= 500 ? user.photoURL : undefined;

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName: safeDisplayName,
        email: safeEmail,
        activeAccountId: sanitizeAccountId(preferredActiveAccountId),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safePhoto) payload.photoUrl = safePhoto;
      await setDoc(userRef, payload);
      return { activeAccountId: sanitizeAccountId(preferredActiveAccountId) };
    }

    const existingData = snap.data();
    const activeId = sanitizeAccountId(String(existingData.activeAccountId || preferredActiveAccountId));
    const updatePayload: Record<string, unknown> = {
      uid: existingData.uid,
      displayName: safeDisplayName,
      email: safeEmail,
      activeAccountId: activeId,
      createdAt: existingData.createdAt,
      updatedAt: serverTimestamp(),
    };
    if (safePhoto) updatePayload.photoUrl = safePhoto;
    await setDoc(userRef, updatePayload);
    return { activeAccountId: activeId };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export async function setCloudActiveAccountId(user: User, accountId: string): Promise<void> {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(userRef);
    const safeId = sanitizeAccountId(accountId);
    if (!snap.exists()) {
      await ensureCloudUserProfile(user, safeId);
      return;
    }
    const existingData = snap.data();
    const safeDisplayName = (user.displayName || existingData.displayName || 'FPL Manager').slice(0, 100);
    const safeEmail = (user.email || existingData.email || 'user@fpl-edge.app').slice(0, 160);
    const payload: Record<string, unknown> = {
      uid: existingData.uid,
      displayName: safeDisplayName,
      email: safeEmail,
      activeAccountId: safeId,
      createdAt: existingData.createdAt,
      updatedAt: serverTimestamp(),
    };
    const photo = user.photoURL || existingData.photoUrl;
    if (typeof photo === 'string' && photo.length <= 500) {
      payload.photoUrl = photo;
    }
    await setDoc(userRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }
}

export async function loadCloudFplAccounts(userId: string): Promise<FplAccountState[]> {
  const colPath = `users/${userId}/accounts`;
  try {
    const q = query(
      collection(db, 'users', userId, 'accounts'),
      where('ownerId', '==', userId),
      limit(50)
    );
    const snap = await getDocs(q);
    const mapped = snap.docs.map((d) => {
      const data = d.data();
      const formation = ALLOWED_FORMATIONS.has(data.formation)
        ? (data.formation as FormationString)
        : '3-4-3';
      const rankMode: RankMode =
        data.rankMode === 'safe' || data.rankMode === 'balanced' || data.rankMode === 'upside'
          ? data.rankMode
          : 'balanced';
      return {
        id: d.id,
        label: String(data.label || 'الحساب الأساسي').slice(0, 80),
        entryId: Math.max(0, Math.min(999999999, Math.round(Number(data.entryId) || 0))),
        managerName: String(data.managerName || '').slice(0, 100),
        formation,
        rankMode,
        bank: Math.max(0, Math.min(200, Number(data.bank) || 0)),
        freeTransfers: Number.isFinite(Number(data.freeTransfers))
          ? Math.max(0, Math.min(5, Math.round(Number(data.freeTransfers))))
          : 1,
        captainId: Math.max(0, Math.round(Number(data.captainId) || 0)),
        viceCaptainId: Math.max(0, Math.round(Number(data.viceCaptainId) || 0)),
        starterIds: Array.isArray(data.starterIds) ? coerceIntArray(data.starterIds, 11) : [],
        benchIds: Array.isArray(data.benchIds) ? coerceIntArray(data.benchIds, 4) : [],
        watchlist: Array.isArray(data.watchlist) ? coerceIntArray(data.watchlist, undefined, 60) : [],
        compareIds: Array.isArray(data.compareIds) ? coerceIntArray(data.compareIds, undefined, 4) : [],
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
      };
    });
    return mapped.sort((a, b) => {
      const aMs = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
      const bMs = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
      return aMs - bMs;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveCloudFplAccount(
  user: User,
  account: FplAccountState
): Promise<void> {
  const safeAccountId = sanitizeAccountId(account.id);
  const docPath = `users/${user.uid}/accounts/${safeAccountId}`;
  const docRef = doc(db, 'users', user.uid, 'accounts', safeAccountId);

  const starterIds = coerceIntArray(account.starterIds, 11);
  const benchIds = coerceIntArray(account.benchIds, 4);
  if (starterIds.length !== 11 || benchIds.length !== 4 || starterIds[0] === 0 || benchIds[0] === 0) {
    return;
  }

  const formation: FormationString = ALLOWED_FORMATIONS.has(account.formation)
    ? account.formation
    : '3-4-3';
  const rankMode: RankMode =
    account.rankMode === 'safe' || account.rankMode === 'balanced' || account.rankMode === 'upside'
      ? account.rankMode
      : 'balanced';

  let opType: OperationTypeValue = existingSnapCheck(account.createdAt);
  try {
    const existingSnap = await getDoc(docRef);
    opType = existingSnap.exists() ? OperationType.UPDATE : OperationType.CREATE;
    const payload = {
      id: safeAccountId,
      ownerId: user.uid,
      label: (account.label || 'فريقي').trim().slice(0, 80) || 'فريقي',
      entryId: Math.max(0, Math.min(999999999, Math.round(Number(account.entryId) || 0))),
      managerName: (account.managerName || '').trim().slice(0, 100),
      formation,
      rankMode,
      bank: Math.max(0, Math.min(200, Number(Number(account.bank).toFixed(1)) || 0)),
      freeTransfers: Math.max(0, Math.min(5, Math.round(Number(account.freeTransfers) || 0))),
      captainId: Math.max(0, Math.round(Number(account.captainId) || 0)),
      viceCaptainId: Math.max(0, Math.round(Number(account.viceCaptainId) || 0)),
      starterIds,
      benchIds,
      watchlist: coerceIntArray(account.watchlist, undefined, 60),
      compareIds: coerceIntArray(account.compareIds, undefined, 4),
      createdAt: existingSnap.exists() ? existingSnap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(docRef, payload);
  } catch (err) {
    handleFirestoreError(err, opType, docPath);
  }
}

function existingSnapCheck(createdAt: unknown): OperationTypeValue {
  return createdAt ? OperationType.UPDATE : OperationType.CREATE;
}

export async function deleteCloudFplAccount(
  userId: string,
  accountId: string
): Promise<void> {
  const safeId = sanitizeAccountId(accountId);
  const docPath = `users/${userId}/accounts/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'accounts', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

export function makeHumanPickDocId(gw: number, accountId: string): string {
  const safeGw = Math.max(1, Math.min(38, Math.round(Number(gw) || 1)));
  return `gw_${safeGw}_${sanitizeAccountId(accountId)}`.slice(0, 128);
}

export async function loadCloudHumanPicks(userId: string): Promise<HumanPredictionLock[]> {
  const colPath = `users/${userId}/humanPicks`;
  try {
    const q = query(
      collection(db, 'users', userId, 'humanPicks'),
      where('ownerId', '==', userId),
      limit(38)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          gw: Math.max(1, Math.min(38, Math.round(Number(data.gw) || 1))),
          accountId: String(data.accountId || 'primary').slice(0, 64),
          accountLabel: String(data.accountLabel || 'فريقي').slice(0, 80),
          captainId: Math.max(0, Math.round(Number(data.captainId) || 0)),
          viceCaptainId: Math.max(0, Math.round(Number(data.viceCaptainId) || 0)),
          starterIds: Array.isArray(data.starterIds) ? coerceIntArray(data.starterIds, 11) : [],
          benchIds: Array.isArray(data.benchIds) ? coerceIntArray(data.benchIds, 4) : [],
          notes: String(data.notes || '').slice(0, 300),
          lockedAt: String(data.lockedAt || new Date().toISOString()).slice(0, 64),
          modelCaptainId: Math.max(0, Math.round(Number(data.modelCaptainId) || 0)),
          modelXiIds: Array.isArray(data.modelXiIds) ? coerceIntArray(data.modelXiIds, 11) : [],
          modelXiExpectedXp: Math.max(0, Math.min(400, Number(data.modelXiExpectedXp) || 0)),
          humanXiExpectedXp: Math.max(0, Math.min(400, Number(data.humanXiExpectedXp) || 0)),
        };
      })
      .sort((a, b) => b.gw - a.gw);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveCloudHumanPick(
  user: User,
  pick: HumanPredictionLock
): Promise<void> {
  const safeGw = Math.max(1, Math.min(38, Math.round(Number(pick.gw) || 1)));
  const safeAccountId = sanitizeAccountId(pick.accountId || 'primary');
  const pickId = makeHumanPickDocId(safeGw, safeAccountId);
  const docPath = `users/${user.uid}/humanPicks/${pickId}`;
  const docRef = doc(db, 'users', user.uid, 'humanPicks', pickId);

  const starterIds = coerceIntArray(pick.starterIds, 11);
  const benchIds = coerceIntArray(pick.benchIds, 4);
  const modelXiIds = coerceIntArray(pick.modelXiIds, 11);
  if (
    starterIds.length !== 11 ||
    benchIds.length !== 4 ||
    modelXiIds.length !== 11 ||
    starterIds[0] === 0 ||
    benchIds[0] === 0 ||
    modelXiIds[0] === 0
  ) {
    return;
  }

  let opType: OperationTypeValue = OperationType.CREATE;
  try {
    const existingSnap = await getDoc(docRef);
    opType = existingSnap.exists() ? OperationType.UPDATE : OperationType.CREATE;
    const payload = {
      id: pickId,
      ownerId: user.uid,
      gw: safeGw,
      accountId: safeAccountId,
      accountLabel: (pick.accountLabel || 'فريقي').trim().slice(0, 80) || 'فريقي',
      captainId: Math.max(0, Math.round(Number(pick.captainId) || 0)),
      viceCaptainId: Math.max(0, Math.round(Number(pick.viceCaptainId) || 0)),
      starterIds,
      benchIds,
      notes: (pick.notes || '').trim().slice(0, 300),
      lockedAt: (pick.lockedAt || new Date().toISOString()).slice(0, 64),
      modelCaptainId: Math.max(0, Math.round(Number(pick.modelCaptainId) || 0)),
      modelXiIds,
      modelXiExpectedXp: Math.max(0, Math.min(400, Number(pick.modelXiExpectedXp) || 0)),
      humanXiExpectedXp: Math.max(0, Math.min(400, Number(pick.humanXiExpectedXp) || 0)),
      createdAt: existingSnap.exists() ? existingSnap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(docRef, payload);
  } catch (err) {
    handleFirestoreError(err, opType, docPath);
  }
}

export async function deleteCloudHumanPick(
  userId: string,
  gw: number,
  accountId: string
): Promise<void> {
  const pickId = makeHumanPickDocId(gw, accountId);
  const docPath = `users/${userId}/humanPicks/${pickId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'humanPicks', pickId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}
