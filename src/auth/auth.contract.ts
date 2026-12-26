// FPL EDGE — Multi-Account Authentication & Isolation Contract
// Single source of truth for auth session states, verified profiles, nonces, and conflict resolution.

export type AuthSessionState =
  | 'CONNECTED'
  | 'SYNCING'
  | 'SESSION_EXPIRED'
  | 'AUTHENTICATION_REQUIRED'
  | 'VERIFICATION_REQUIRED'
  | 'OFFLINE';

export interface VerifiedAccountProfile {
  entryId: number;      // المعرّف الرقمي الفريد من السيرفر (مفتاح العزل)
  managerName: string;
  teamName: string;
  lastSyncedAt: string; // ISO-8601
}

export interface PendingAuthAttempt {
  nonce: string;
  expectedAccountId: number | null; // null = إضافة حساب جديد
  createdAtMs: number;
  expiresAtMs: number;
}

export type AuthCallbackResolution =
  | { status: 'VERIFIED_AND_SAVED'; accountId: number; profile: VerifiedAccountProfile }
  | {
      status: 'CONFLICT_DETECTED';
      expectedAccountId: number | null;
      returnedProfile: VerifiedAccountProfile;
      alreadyExistsLocally: boolean;
      pendingResolutionToken: string; // مرجع مؤقت للجلسة في الذاكرة دون تمرير التوكن للـ UI
    }
  | { status: 'INVALID_OR_STALE_ATTEMPT'; reason: 'UNKNOWN_NONCE' | 'EXPIRED' | 'ALREADY_CONSUMED' }
  | { status: 'VERIFICATION_FAILED'; accountId: number | null; recoverable: boolean; message: string };

export interface SecureSessionStore {
  /** تخزين معزول ومشفر لكل accountId (Keystore / Keychain / Encrypted Storage) */
  saveSession(accountId: number, encryptedPayload: string): Promise<void>;
  getSession(accountId: number): Promise<string | null>;
  deleteSession(accountId: number): Promise<void>;
  hasAccount(accountId: number): Promise<boolean>;
}

export interface AccountAuthManager {
  /** يبدأ محاولة دخول ويعيد nonce لربطها بالعودة من المتصفح */
  beginAuthAttempt(expectedAccountId: number | null): Promise<PendingAuthAttempt>;
  /** يعالج العودة من المتصفح، ويتحقق من السيرفر ومن تطابق expectedAccountId قبل الحفظ */
  handleAuthCallback(
    nonce: string,
    rawSessionPayload: string
  ): Promise<AuthCallbackResolution>;
  /** قرار صريح من المستخدم في حالة تعارض الحساب العائد مع الحساب المختار */
  resolveConflictAsNewAccount(pendingResolutionToken: string): Promise<AuthCallbackResolution>;
  /** إلغاء التعارض وحذف الجلسة المؤقتة من الذاكرة فوراً */
  cancelPendingConflict(pendingResolutionToken: string): void;
  /** تجديد أو التحقق من الجلسة بحماية single-flight لمنع الطلبات المتزامنة */
  verifyActiveSession(accountId: number): Promise<AuthSessionState>;
  /** تسجيل خروج آمن ومعزول لحساب واحد فقط */
  logoutAccount(accountId: number): Promise<void>;
}
