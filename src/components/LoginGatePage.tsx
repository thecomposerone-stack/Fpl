// Start page: the app opens only after signing in to FPL, entering a team ID, or picking a saved team.
// The FPL password goes to the official FPL page only and is never stored.
import React, { useState } from 'react';
import { hasNativeFplBridge, openFplEmbeddedWebView, requestNativeFplLogin, FPL_URLS } from '../utils/fplBridge';
import type { FplAccountState } from '../types/fpl';

export function LoginGatePage({
  savedAccounts,
  message,
  onSelectAccount,
  onEnterId,
}: {
  savedAccounts: FplAccountState[];
  message: string | null;
  onSelectAccount: (accountId: string) => void;
  /** returns an Arabic error message, or null on success */
  onEnterId: (entryId: number) => Promise<string | null>;
}) {
  const native = hasNativeFplBridge();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [entry, setEntry] = useState('');
  const [busy, setBusy] = useState<'login' | 'id' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submitId = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = Number(entry.trim());
    if (!Number.isInteger(id) || id <= 0) {
      setError('اكتب رقم الفريق بالأرقام فقط.');
      return;
    }
    setBusy('id');
    setError(null);
    setError(await onEnterId(id));
    setBusy(null);
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex flex-col px-4 py-5" dir="rtl">
      <div className="max-w-sm w-full mx-auto my-auto space-y-3">
        <h1 className="text-2xl font-black text-white text-center latin">
          FPL <span className="text-[var(--accent)]">edge</span>
        </h1>

        {(error || message) && (
          <div role="alert" className="surface-card p-2.5 text-xs font-bold text-[#FCD34D] text-center">
            {error || message}
          </div>
        )}

        {savedAccounts.length > 0 && (
          <section className="surface-card p-3 space-y-1.5">
            <h2 className="text-xs font-bold text-[var(--muted)]">فرقك المحفوظة</h2>
            {savedAccounts.map((acc) => (
              <button
                key={acc.id}
                type="button"
                onClick={() => onSelectAccount(acc.id)}
                className="btn-ghost w-full px-3 flex items-center justify-between gap-2 text-sm font-black"
              >
                <span className="truncate">{acc.managerName}</span>
                <span dir="ltr" className="num bidi-isolate text-xs text-[#10B981]">#{acc.entryId}</span>
              </button>
            ))}
          </section>
        )}

        {native && (
          <form
            className="surface-card hero-card p-3 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              if (requestNativeFplLogin(email.trim(), password)) {
                setPassword('');
                setBusy('login');
                window.setTimeout(() => setBusy(null), 15000);
              }
            }}
          >
            <h2 className="text-sm font-black text-white">تسجيل الدخول بحساب FPL</h2>
            <input type="email" dir="ltr" required autoComplete="username" value={email}
              onChange={(e) => setEmail(e.target.value)} placeholder="البريد الإلكتروني"
              className="input-dark w-full px-3 text-sm" />
            <input type="password" dir="ltr" required autoComplete="current-password" value={password}
              onChange={(e) => setPassword(e.target.value)} placeholder="كلمة السر"
              className="input-dark w-full px-3 text-sm" />
            <button type="submit" disabled={busy !== null} className="btn-accent w-full text-sm font-black">
              {busy === 'login' ? 'جارٍ الدخول...' : 'دخول'}
            </button>
            <button type="button" onClick={() => openFplEmbeddedWebView(FPL_URLS.myTeam, 'connect')}
              className="w-full text-xs font-bold text-[#60A5FA] min-h-[32px]">
              الدخول من صفحة FPL الرسمية
            </button>
          </form>
        )}

        <form className="surface-card p-3 space-y-2" onSubmit={submitId}>
          <h2 className="text-sm font-black text-white">{native ? 'أو ' : ''}الدخول برقم الفريق</h2>
          <input type="text" inputMode="numeric" dir="ltr" value={entry}
            onChange={(e) => setEntry(e.target.value)} placeholder="Entry ID"
            className="input-dark w-full px-3 text-sm" />
          <p className="text-[11px] text-[var(--muted)]">
            الرقم موجود في رابط صفحة نقاطك في موقع FPL. برقم الفريق تشاهد فقط، ورفع التعديلات يحتاج دخول.
          </p>
          <button type="submit" disabled={busy !== null} className="btn-accent w-full text-sm font-black">
            {busy === 'id' ? 'جارٍ جلب الفريق...' : 'دخول برقم الفريق'}
          </button>
        </form>
      </div>
    </div>
  );
}
