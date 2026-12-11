import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'حدث خطأ غير متوقع في واجهة التطبيق.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('App ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      if (friendly.includes('permission-denied') || friendly.includes('PERMISSION_DENIED')) {
        friendly = 'تم رفض صلاحية الوصول في قاعدة البيانات السحابية. يرجى إعادة تسجيل الدخول والمحاولة.';
      }
      return (
        <div className="min-h-screen bg-[#070B14] text-slate-100 grid place-items-center p-4" dir="rtl">
          <div className="surface-card max-w-md w-full p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[var(--red)]/15 border border-[var(--red)]/35 grid place-items-center mx-auto text-[var(--red)]">
              <AlertTriangle size={24} />
            </div>
            <h2 className="text-lg font-black text-white">تعذر إكمال العملية</h2>
            <p className="text-xs text-[var(--muted)] leading-6 break-words">{friendly}</p>
            <button
              onClick={() => window.location.reload()}
              className="btn-accent px-5 py-2.5 text-xs inline-flex items-center gap-2"
            >
              <RefreshCw size={14} />
              إعادة تحميل المنصة
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
