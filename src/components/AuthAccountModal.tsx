import React, { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudOff,
  ExternalLink,
  Link2,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { FplAccountState, User } from '../firebase';

export function AuthAccountModal({
  user,
  authLoading,
  cloudSyncStatus,
  accounts,
  activeAccountId,
  onGoogleSignIn,
  onGoogleSignOut,
  onSwitchAccountSlot,
  onCreateAccountSlot,
  onDeleteAccountSlot,
  onOpenConnectEntryModal,
  onOpenServerSettings,
  onClose,
}: {
  user: User | null;
  authLoading: boolean;
  cloudSyncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  accounts: FplAccountState[];
  activeAccountId: string;
  onGoogleSignIn: (forceSelect?: boolean) => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onSwitchAccountSlot: (accountId: string) => void;
  onCreateAccountSlot: (params: {
    label: string;
    entryId: number;
    cloneCurrentSquad: boolean;
  }) => Promise<void>;
  onDeleteAccountSlot: (accountId: string) => Promise<void>;
  onOpenConnectEntryModal: () => void;
  onOpenServerSettings?: () => void;
  onClose: () => void;
}) {
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState('');
  const [newEntryId, setNewEntryId] = useState('');
  const [cloneCurrent, setCloneCurrent] = useState(false);
  const [creatingSlot, setCreatingSlot] = useState(false);

  const handleLoginClick = async (forceSelect: boolean) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await onGoogleSignIn(forceSelect);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تسجيل الدخول.';
      if (msg.includes('popup-closed-by-user')) {
        setAuthError('تم إغلاق نافذة تسجيل الدخول قبل الإتمام.');
      } else if (
        msg.includes('popup-blocked') ||
        msg.includes('cancelled-popup-request') ||
        msg.includes('operation-not-supported')
      ) {
        setAuthError(
          'المتصفح منع النافذة المنبثقة داخل الإطار. يمكنك السماح بالنوافذ المنبثقة أو فتح التطبيق في تبويب مستقل.'
        );
      } else if (msg.includes('unauthorized-domain')) {
        setAuthError(
          `هذا النطاق (${window.location.hostname}) غير مضاف بعد في قائمة النطاقات المصرح بها في Firebase Auth.`
        );
      } else {
        setAuthError(`تعذر إتمام تسجيل الدخول: ${msg}`);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOutClick = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await onGoogleSignOut();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'تعذر تسجيل الخروج.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim() || `فريق #${accounts.length + 1}`;
    const entryNum = Math.max(0, Math.round(Number(newEntryId.trim()) || 0));
    setCreatingSlot(true);
    try {
      await onCreateAccountSlot({
        label,
        entryId: entryNum,
        cloneCurrentSquad: cloneCurrent,
      });
      setNewLabel('');
      setNewEntryId('');
    } finally {
      setCreatingSlot(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto surface-menu rounded-2xl p-4 sm:p-5 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[var(--accent)]/15 border border-[var(--accent)]/35 grid place-items-center text-[var(--accent)]">
              <Users size={18} />
            </div>
            <div>
              <h3 className="font-black text-base text-white">
                بوابة الحسابات وتسجيل الدخول السحابي
              </h3>
              <p className="text-[11px] text-[var(--muted)]">
                أدر عدة حسابات Google وعدة فرق FPL مع مزامنة فورية لـ Firestore
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="btn-ghost w-8 h-8 grid place-items-center"
            aria-label="إغلاق"
          >
            <X size={16} />
          </button>
        </div>

        {/* Google Cloud Account Panel */}
        <div className="surface-sub p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Account'}
                  className="w-11 h-11 rounded-full border border-[var(--accent)]/40 object-cover shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-11 h-11 rounded-full bg-white/5 border border-[var(--line)] grid place-items-center text-[var(--muted)] shrink-0">
                  <UserCheck size={20} />
                </div>
              )}

              <div className="min-w-0">
                {user ? (
                  <>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-sm text-white truncate">
                        {user.displayName || 'مستخدم FPL EDGE'}
                      </span>
                      {user.emailVerified && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent)]/15 text-[var(--accent)] text-[10px] font-bold">
                          <ShieldCheck size={11} />
                          موثّق
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--muted)] latin truncate">
                      {user.email}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="font-bold text-sm text-white">وضع الزائر المحلي (Local Mode)</div>
                    <div className="text-xs text-[var(--muted)]">
                      سجّل الدخول بحساب Google لمزامنة فرقك وقائمة المراقبة عبر الأجهزة
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11px] shrink-0">
              {user ? (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-bold ${
                    cloudSyncStatus === 'syncing'
                      ? 'border-[var(--blue)]/40 text-[var(--blue)] bg-[var(--blue)]/10'
                      : cloudSyncStatus === 'error'
                      ? 'border-[var(--red)]/40 text-[var(--red)] bg-[var(--red)]/10'
                      : 'border-[var(--accent)]/35 text-[var(--accent)] bg-[var(--accent)]/10'
                  }`}
                >
                  {cloudSyncStatus === 'syncing' ? (
                    <RefreshCw size={12} className="animate-spin" />
                  ) : (
                    <Cloud size={12} />
                  )}
                  {cloudSyncStatus === 'syncing'
                    ? 'جاري المزامنة...'
                    : cloudSyncStatus === 'error'
                    ? 'تعثر الحفظ'
                    : 'متصل بالسحابة'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--line)] text-[var(--muted)]">
                  <CloudOff size={12} />
                  محفوظ محلياً
                </span>
              )}
            </div>
          </div>

          {authError && (
            <div className="p-2.5 rounded-lg bg-[var(--red)]/10 border border-[var(--red)]/35 text-xs text-[var(--red)] space-y-2">
              <div>{authError}</div>
              {typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold text-white underline hover:text-[var(--accent)]"
                >
                  <ExternalLink size={12} />
                  فتح المنصة في تبويب مستقل
                </a>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            {!user ? (
              <button
                onClick={() => handleLoginClick(true)}
                disabled={authBusy || authLoading}
                className="btn-accent px-4 py-2 text-xs inline-flex items-center gap-2 whitespace-nowrap"
              >
                <LogIn size={14} />
                {authBusy ? 'جاري فتح نافذة Google...' : 'تسجيل الدخول بحساب Google'}
              </button>
            ) : (
              <>
                <button
                  onClick={() => handleLoginClick(true)}
                  disabled={authBusy}
                  className="btn-ghost px-3.5 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw size={13} className={authBusy ? 'animate-spin' : ''} />
                  تبديل حساب Google آخر
                </button>
                <button
                  onClick={handleSignOutClick}
                  disabled={authBusy}
                  className="btn-ghost px-3.5 py-2 text-xs text-[var(--red)] border-[var(--red)]/30 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <LogOut size={13} />
                  تسجيل الخروج
                </button>
              </>
            )}
            {onOpenServerSettings && (
              <button
                onClick={onOpenServerSettings}
                className="btn-ghost px-3.5 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Server size={13} />
                إعدادات الخادم والـ API
              </button>
            )}
          </div>
        </div>

        {/* Multi-FPL-Team Workspaces Section */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="font-black text-sm text-white">
                فرق وحسابات FPL المحفوظة ({accounts.length})
              </h4>
              <p className="text-[11px] text-[var(--muted)]">
                بدّل بنقرة واحدة بين حسابك الرئيسي وحسابات الدوريات المصغرة أو الوايلد كارد
              </p>
            </div>
            <button
              onClick={() => {
                onClose();
                onOpenConnectEntryModal();
              }}
              className="btn-ghost px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 text-[var(--accent)] border-[var(--accent)]/35"
            >
              <Link2 size={13} />
              استيراد Entry ID للحساب النشط
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {accounts.map((acc) => {
              const isActive = acc.id === activeAccountId;
              return (
                <div
                  key={acc.id}
                  className={`p-3 rounded-xl border transition flex flex-col justify-between gap-2.5 ${
                    isActive
                      ? 'bg-[var(--accent)]/10 border-[var(--accent)]/45'
                      : 'surface-sub hover:border-[var(--line)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-sm text-white truncate">{acc.label}</span>
                        {isActive && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--accent)] shrink-0">
                            <CheckCircle2 size={12} />
                            نشط
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--muted)] mt-0.5 truncate">
                        {acc.entryId > 0 ? (
                          <span className="num">Entry #{acc.entryId} · {acc.managerName || 'فريق مرتبط'}</span>
                        ) : (
                          <span>تشكيلة مخططة ({acc.managerName || 'بدون Entry ID'})</span>
                        )}
                      </div>
                    </div>
                    {accounts.length > 1 && (
                      <button
                        onClick={() => onDeleteAccountSlot(acc.id)}
                        title="حذف هذا الحساب"
                        className="text-[var(--muted)] hover:text-[var(--red)] p-1 transition shrink-0"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[var(--muted)] pt-2 border-t border-[var(--line)]">
                    <div className="flex items-center gap-2.5 num">
                      <span dir="ltr" className="bidi-isolate">{acc.formation}</span>
                      <span dir="ltr" className="bidi-isolate">£{acc.bank.toFixed(1)}m</span>
                      <span>{acc.freeTransfers} انتقال</span>
                    </div>
                    {!isActive ? (
                      <button
                        onClick={() => {
                          onSwitchAccountSlot(acc.id);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-[var(--accent)] hover:text-[#03150e] text-white font-bold transition whitespace-nowrap"
                      >
                        تفعيل الحساب
                      </button>
                    ) : (
                      <span className="text-[var(--accent)] font-bold">قيد التشغيل</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Add New FPL Account Slot */}
        <form onSubmit={handleCreateSubmit} className="surface-sub p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <Plus size={14} className="text-[var(--accent)]" />
            إضافة حساب FPL جديد للمحفظة
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] text-[var(--muted)] block mb-1">اسم الحساب / اللقب</label>
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="مثال: حسابي الثاني / الدوري الخاص"
                className="input-dark w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] text-[var(--muted)] block mb-1">
                رقم Entry ID (اختياري)
              </label>
              <input
                type="number"
                value={newEntryId}
                onChange={(e) => setNewEntryId(e.target.value)}
                placeholder="مثال: 458291"
                className="input-dark w-full px-3 py-2 text-xs num"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={cloneCurrent}
                onChange={(e) => setCloneCurrent(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              نسخ التشكيلة الحالية كنقطة بداية
            </label>
            <button
              type="submit"
              disabled={creatingSlot}
              className="btn-accent px-4 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus size={14} />
              {creatingSlot ? 'جاري الإنشاء...' : 'إضافة وتفعيل الحساب'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
