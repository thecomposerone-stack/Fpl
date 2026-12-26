// FPL EDGE — Explicit Conflict Resolution Modal (Rule 1 & Rule 3)
// Never receives or holds rawSessionPayload/cookies/tokens — strictly operates on pendingResolutionToken.
import React from 'react';
import { AlertTriangle, UserPlus, X } from 'lucide-react';
import type { VerifiedAccountProfile } from '../auth/auth.contract';

export function ConflictResolutionModal({
  expectedAccountId,
  returnedProfile,
  alreadyExistsLocally,
  busy,
  onResolveAsNew,
  onCancel,
}: {
  expectedAccountId: number | null;
  returnedProfile: VerifiedAccountProfile;
  alreadyExistsLocally: boolean;
  busy: boolean;
  onResolveAsNew: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="تعارض في الحساب العائد"
    >
      <div className="surface-card max-w-sm w-full p-5 space-y-4 border-[#F59E0B]/40">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/35 grid place-items-center text-[#F59E0B] shrink-0">
            <AlertTriangle size={20} />
          </span>
          <div className="min-w-0 space-y-1">
            <h2 className="text-sm font-black text-white">تم اكتشاف تعارض في الحساب</h2>
            <p className="text-xs text-[var(--muted)] leading-5">
              الحساب العائد من المتصفح لا يطابق الحساب المحدد. تم حماية بيانات وجلسة الحساب السابق دون أي استبدال.
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-[#0B0F14] border border-white/[0.08] p-3 text-xs space-y-1.5">
          {expectedAccountId !== null && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--muted)]">الحساب المتوقع:</span>
              <span dir="ltr" className="num font-bold text-slate-200">#{expectedAccountId}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--muted)]">الحساب العائد:</span>
            <span dir="ltr" className="num font-bold text-[#F59E0B]">#{returnedProfile.entryId}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--muted)]">الاسم:</span>
            <span className="font-bold text-white truncate">{returnedProfile.managerName}</span>
          </div>
          {alreadyExistsLocally && (
            <div className="text-[11px] text-[#4EA8FF] pt-1 border-t border-white/[0.06]">
              هذا الحساب محفوظ مسبقاً محلياً — تأكيدك سيحدّث جلسته المعزولة فقط.
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onResolveAsNew}
            className="btn-accent w-full min-h-[44px] px-4 text-xs font-black inline-flex items-center justify-center gap-2"
          >
            <UserPlus size={14} />
            <span>{alreadyExistsLocally ? 'تحديث جلسة هذا الحساب' : 'إضافته كحساب جديد مستقل'}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="btn-ghost w-full min-h-[42px] px-4 text-xs font-bold text-slate-200 inline-flex items-center justify-center gap-1.5"
          >
            <X size={14} />
            <span>إلغاء وحذف الجلسة المؤقتة</span>
          </button>
        </div>
      </div>
    </div>
  );
}
