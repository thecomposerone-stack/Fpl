import React, { useState } from 'react';
import { CheckCircle2, Globe, RefreshCw, Server, WifiOff, X } from 'lucide-react';
import {
  getConfiguredServerUrl,
  isAndroidApkRuntime,
  normalizeServerUrl,
  setConfiguredServerUrl,
} from '../utils/apiClient';

export function ServerSettingsModal({
  onSaved,
  onClose,
}: {
  onSaved: () => void;
  onClose: () => void;
}) {
  const [urlInput, setUrlInput] = useState(getConfiguredServerUrl());
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const testConnection = async (candidate: string) => {
    const normalized = candidate.trim() ? normalizeServerUrl(candidate) : '';
    setTesting(true);
    setStatusMsg(null);
    try {
      const target = normalized ? `${normalized}/api/health` : '/api/health';
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 7000);
      const res = await fetch(target, { signal: controller.signal });
      window.clearTimeout(timer);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        ok?: boolean;
        service?: string;
        providersConnected?: number;
      };
      setStatusMsg({
        ok: Boolean(json?.ok),
        text: `متصل بنجاح (${json.service || 'FPL EDGE'} · ${json.providersConnected ?? 5} مصادر)`,
      });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text:
          err instanceof Error
            ? `تعذر الوصول للخادم (${err.message}). سيعمل التطبيق بالوضع المستقل المدمج.`
            : 'تعذر الوصول للخادم.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setConfiguredServerUrl(urlInput);
    onSaved();
    onClose();
  };

  const handleResetStandalone = () => {
    setUrlInput('');
    setConfiguredServerUrl('');
    setStatusMsg({
      ok: true,
      text: 'تم التحويل للوضع المستقل والاتصال المباشر بالمصادر.',
    });
    onSaved();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[#0D1424] border border-[var(--line)] rounded-2xl p-4 sm:p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[var(--blue)]/15 border border-[var(--blue)]/35 grid place-items-center text-[var(--blue)]">
              <Server size={18} />
            </div>
            <div>
              <h3 className="font-black text-base text-white">إعدادات خادم البيانات والـ API</h3>
              <p className="text-[11px] text-[var(--muted)]">
                {isAndroidApkRuntime()
                  ? 'التطبيق يعمل مدمجاً على الهاتف مع جسر اتصال مباشر للـ APIs وقواعد البيانات'
                  : 'ربط الواجهة بخادم FPL EDGE سحابي أو تشغيل محلي مباشر'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="btn-ghost w-8 h-8 grid place-items-center" aria-label="إغلاق">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <div>
            <label className="text-xs font-bold text-slate-200 block mb-1.5">
              رابط خادم الخلفية (اختياري — اتركه فارغاً للوضع التلقائي)
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                dir="ltr"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://your-fpl-edge-server.example.com"
                className="input-dark flex-1 px-3 py-2 text-xs latin"
              />
              <button
                type="button"
                onClick={() => testConnection(urlInput)}
                disabled={testing}
                className="btn-ghost px-3 py-2 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw size={13} className={testing ? 'animate-spin' : ''} />
                فحص
              </button>
            </div>
          </div>

          {statusMsg && (
            <div
              className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
                statusMsg.ok
                  ? 'bg-[var(--accent)]/10 border-[var(--accent)]/35 text-[var(--accent)]'
                  : 'bg-[var(--amber)]/10 border-[var(--amber)]/35 text-[var(--amber)]'
              }`}
            >
              {statusMsg.ok ? <CheckCircle2 size={14} /> : <WifiOff size={14} />}
              <span>{statusMsg.text}</span>
            </div>
          )}

          <div className="p-3 rounded-xl bg-white/[0.03] border border-[var(--line)] text-[11px] text-[var(--muted)] space-y-1">
            <div className="flex items-center gap-1.5 text-slate-200 font-bold">
              <Globe size={13} className="text-[var(--accent)]" />
              الاتصال بـ Firebase و Firestore وقواعد البيانات
            </div>
            <p>
              يتم الاتصال بـ Google Auth و Firestore مباشرة عبر HTTPS من التطبيق دون الحاجة لأي خادم وسيط، وتعمل مصادر FPL و ESPN و TheSportsDB مباشرة عبر الجسر المدمج.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={handleResetStandalone}
              className="btn-ghost px-3.5 py-2 text-xs"
            >
              استخدام الوضع المدمج التلقائي
            </button>
            <button type="submit" className="btn-accent px-4 py-2 text-xs font-bold">
              حفظ وتحديث البيانات
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
