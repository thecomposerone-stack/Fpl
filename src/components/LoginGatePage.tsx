// FPL EDGE — Clean, Persistent Login Page (Google + Email/Password via Firebase Auth + Optional FPL Team ID).
// Never collects or stores official Fantasy Premier League passwords.
import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Link2,
  LogIn,
  Mail,
  RefreshCw,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type { BootstrapPayload, ManagerBundle } from '../types/fpl';
import {
  registerWithEmailAccount,
  resetEmailPassword,
  signInWithEmailAccount,
  type User,
} from '../firebase';
import { apiFetch } from '../utils/apiClient';
import { IS_DEV_VARIANT } from '../config/appVariant';

function friendlyAuthError(err: unknown): string {
  const code = (err as { code?: string } | null)?.code || '';
  const msg = err instanceof Error ? err.message : '';
  if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
    return 'تم إغلاق نافذة تسجيل الدخول.';
  }
  if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
    return 'المتصفح منع النافذة المنبثقة. اسمح بها ثم أعد المحاولة.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'نطاق التطبيق الحالي غير مضاف في النطاقات المصرّح بها داخل Firebase Auth.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'AUTH_EMAIL_DISABLED';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  }
  if (code === 'auth/invalid-email') {
    return 'صيغة البريد الإلكتروني غير صحيحة.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'هذا البريد مسجّل مسبقاً — انتقل إلى تبويب «دخول».';
  }
  if (code === 'auth/weak-password') {
    return 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.';
  }
  if (code === 'auth/too-many-requests') {
    return 'محاولات كثيرة متتالية. انتظر قليلاً ثم أعد المحاولة.';
  }
  if (code === 'auth/network-request-failed') {
    return 'تحقق من اتصال الإنترنت ثم أعد المحاولة.';
  }
  return 'تعذر إتمام تسجيل الدخول حالياً. يمكنك المتابعة أو استخدام Google.';
}

export function LoginGatePage({
  bootstrap,
  user,
  currentEntryId,
  fplSessionActive: _fplSessionActive,
  fplSessionName: _fplSessionName,
  onGoogleSignIn,
  onLoadedBundle,
  onFplSessionVerified: _onFplSessionVerified,
  onFplSessionClear: _onFplSessionClear,
  onImportPicksJson: _onImportPicksJson,
  onContinueAsGuest,
}: {
  bootstrap: BootstrapPayload;
  user: User | null;
  currentEntryId: number;
  fplSessionActive?: boolean;
  fplSessionName?: string | null;
  onGoogleSignIn: (forceSelect?: boolean) => Promise<void>;
  onLoadedBundle: (bundle: ManagerBundle) => void;
  onFplSessionVerified?: (info: { cookie: string; entryId: number; playerName: string }) => void;
  onFplSessionClear?: () => void;
  onImportPicksJson?: (
    rawJson: string,
    bankInput: number,
    entryIdHint?: number,
    teamNameHint?: string
  ) => boolean;
  onContinueAsGuest: () => void;
}) {
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'google' | 'email' | 'entry' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [entryInput, setEntryInput] = useState(currentEntryId > 0 ? String(currentEntryId) : '');

  const handleGoogleClick = async () => {
    setBusy('google');
    setNotice(null);
    setSuccess(null);
    try {
      await onGoogleSignIn(true);
      onContinueAsGuest();
    } catch (err) {
      setNotice(friendlyAuthError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setSuccess(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setNotice('أدخل بريداً إلكترونياً صحيحاً.');
      return;
    }

    if (authMode === 'reset') {
      setBusy('email');
      try {
        await resetEmailPassword(trimmedEmail);
        setSuccess('أرسلنا رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.');
      } catch (err) {
        setNotice(friendlyAuthError(err));
      } finally {
        setBusy(null);
      }
      return;
    }

    if (password.length < 6) {
      setNotice('كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
      return;
    }

    setBusy('email');
    try {
      if (authMode === 'signup') {
        await registerWithEmailAccount(trimmedEmail, password);
        setSuccess('تم إنشاء الحساب وإرسال رابط تفعيل إلى بريدك الإلكتروني.');
        window.setTimeout(() => onContinueAsGuest(), 900);
      } else {
        await signInWithEmailAccount(trimmedEmail, password);
        onContinueAsGuest();
      }
    } catch (err) {
      setNotice(friendlyAuthError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleEntryConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = Number(entryInput.trim());
    if (!Number.isInteger(id) || id <= 0) {
      setNotice('أدخل رقم فريق صحيح (أرقام فقط).');
      return;
    }
    setBusy('entry');
    setNotice(null);
    setSuccess(null);
    try {
      const res = await apiFetch(`/api/fpl/entry/${id}`);
      if (!res.ok) {
        setNotice('خادم اللعبة لم يستجب الآن. ادخل للتطبيق ويمكنك المحاولة لاحقاً.');
        return;
      }
      onLoadedBundle((await res.json()) as ManagerBundle);
      onContinueAsGuest();
    } catch {
      setNotice('تعذر الاتصال الآن. يمكنك الدخول مباشرة والمتابعة.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="min-h-screen bg-[#0B0F14] text-slate-100 flex flex-col px-4 py-6 overflow-y-auto"
      dir="rtl"
    >
      <div className="max-w-sm w-full mx-auto my-auto space-y-5">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-[#10B981]/15 border border-[#10B981]/35 grid place-items-center mx-auto text-[#10B981]">
            <Sparkles size={24} />
          </div>
          <h1 className="text-2xl font-black tracking-tight text-white latin">
            FPL <span className="text-[var(--accent)]">edge</span>
            {IS_DEV_VARIANT ? (
              <span className="ms-1.5 text-xs font-bold text-[var(--muted)] align-middle">
                dev
              </span>
            ) : null}
          </h1>
          <p className="text-xs text-[var(--muted)]">
            الجولة القادمة{' '}
            <span dir="ltr" className="num font-bold text-white ltr-inline">
              GW{bootstrap.nextGw}
            </span>
          </p>
        </div>

        {/* Single Clean Auth Card */}
        <div className="surface-card p-5 space-y-4">
          {/* 1. Google Sign-In */}
          <button
            type="button"
            onClick={handleGoogleClick}
            disabled={busy !== null}
            className="btn-accent w-full min-h-[46px] px-4 text-sm font-black inline-flex items-center justify-center gap-2"
          >
            {busy === 'google' ? (
              <RefreshCw size={16} className="animate-spin" />
            ) : user ? (
              <UserCheck size={16} />
            ) : (
              <LogIn size={16} />
            )}
            <span>{user ? `المتابعة باسم ${user.displayName || user.email}` : 'الدخول بحساب Google'}</span>
          </button>

          {/* Divider */}
          <div className="flex items-center gap-3 text-[11px] text-[var(--muted)]">
            <span className="h-px flex-1 bg-white/[0.08]" />
            <span>أو بالبريد وكلمة المرور</span>
            <span className="h-px flex-1 bg-white/[0.08]" />
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0B0F14] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setNotice(null);
                setSuccess(null);
              }}
              className={`min-h-[34px] rounded-lg text-xs font-bold transition cursor-pointer ${
                authMode === 'login' ? 'bg-[#111827] text-white' : 'text-[var(--muted)] hover:text-white'
              }`}
            >
              تسجيل الدخول
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('signup');
                setNotice(null);
                setSuccess(null);
              }}
              className={`min-h-[34px] rounded-lg text-xs font-bold transition cursor-pointer ${
                authMode === 'signup' ? 'bg-[#111827] text-white' : 'text-[var(--muted)] hover:text-white'
              }`}
            >
              حساب جديد
            </button>
          </div>

          {/* 2. Email & Password Form */}
          <form onSubmit={handleEmailSubmit} className="space-y-2.5">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="البريد الإلكتروني"
              autoComplete="email"
              dir="ltr"
              className="input-dark w-full min-h-[42px] px-3 text-sm text-white"
            />
            {authMode !== 'reset' && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="كلمة المرور"
                autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                dir="ltr"
                className="input-dark w-full min-h-[42px] px-3 text-sm text-white"
              />
            )}
            <button
              type="submit"
              disabled={busy !== null}
              className="btn-ghost w-full min-h-[42px] text-xs font-bold text-white border-[#10B981]/35 inline-flex items-center justify-center gap-2"
            >
              {busy === 'email' ? (
                <RefreshCw size={14} className="animate-spin" />
              ) : (
                <Mail size={14} className="text-[#10B981]" />
              )}
              <span>
                {authMode === 'reset'
                  ? 'إرسال رابط استعادة كلمة المرور'
                  : authMode === 'signup'
                  ? 'إنشاء الحساب والدخول'
                  : 'دخول بالبريد الإلكتروني'}
              </span>
            </button>
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => {
                  setAuthMode(authMode === 'reset' ? 'login' : 'reset');
                  setNotice(null);
                  setSuccess(null);
                }}
                className="text-[11px] font-bold text-[var(--muted)] hover:text-[#10B981] cursor-pointer"
              >
                {authMode === 'reset' ? 'العودة لتسجيل الدخول' : 'نسيت كلمة المرور؟'}
              </button>
            </div>
          </form>

          {notice && (
            <div className="rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 p-2.5 text-xs text-[#F59E0B] text-center leading-5">
              {notice === 'AUTH_EMAIL_DISABLED' ? (
                <>
                  خيار البريد وكلمة المرور غير مفعّل بعد في Firebase.{' '}
                  <a
                    href="https://console.firebase.google.com/project/inductive-sunbeam-jgt36/authentication/providers"
                    target="_blank"
                    rel="noreferrer"
                    className="underline font-bold text-white"
                  >
                    فعّله من هنا
                  </a>{' '}
                  أو ادخل بحساب Google.
                </>
              ) : (
                notice
              )}
            </div>
          )}
          {success && (
            <p className="text-xs text-[#34D399] text-center leading-5 inline-flex items-center justify-center gap-1.5 w-full">
              <CheckCircle2 size={14} className="shrink-0" />
              <span>{success}</span>
            </p>
          )}

          {/* 3. Optional Team ID */}
          <form onSubmit={handleEntryConnect} className="flex gap-2 pt-3 border-t border-white/[0.08]">
            <input
              type="number"
              inputMode="numeric"
              value={entryInput}
              onChange={(e) => setEntryInput(e.target.value)}
              placeholder="رقم فريق FPL (اختياري)"
              className="input-dark flex-1 min-h-[40px] px-3 text-xs num text-white"
              dir="ltr"
            />
            <button
              type="submit"
              disabled={busy !== null}
              className="btn-ghost min-h-[40px] px-3.5 text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {busy === 'entry' ? (
                <RefreshCw size={13} className="animate-spin" />
              ) : (
                <Link2 size={13} className="text-[#10B981]" />
              )}
              <span>ربط</span>
            </button>
          </form>

          <p className="text-[10.5px] text-[var(--muted)] text-center leading-4">
            جلسة الدخول تبقى محفوظة تلقائياً عبر Firebase، ولا نطلب كلمة مرور موقع FPL الرسمي.
          </p>
        </div>

        {/* Quiet Guest Action */}
        <button
          type="button"
          onClick={onContinueAsGuest}
          className="w-full min-h-[42px] text-xs font-bold text-[var(--muted)] hover:text-white inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          <span>متابعة بدون تسجيل</span>
          <ArrowLeft size={14} />
        </button>
      </div>
    </div>
  );
}
