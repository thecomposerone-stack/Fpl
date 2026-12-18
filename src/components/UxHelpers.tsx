import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Briefcase,
  Compass,
  HelpCircle,
  Link2,
  Sparkles,
  Target,
  Wand2,
  X,
} from 'lucide-react';
import type { PositionCode, TabId } from '../types/fpl';

export const POS_LABELS_AR: Record<PositionCode, string> = {
  GKP: 'حارس',
  DEF: 'دفاع',
  MID: 'وسط',
  FWD: 'هجوم',
};

export function posLabelAr(pos: string): string {
  return POS_LABELS_AR[pos as PositionCode] || pos;
}

export function FormDots({
  form,
  showCaption = false,
  compact = false,
}: {
  form?: string | null;
  showCaption?: boolean;
  compact?: boolean;
}) {
  const clean = (form || '')
    .toUpperCase()
    .replace(/[^WDL]/g, '')
    .slice(-5);

  if (!clean) {
    return <span className="text-[10px] text-[var(--muted2)]">—</span>;
  }

  return (
    <span
      className="inline-flex items-center gap-1.5"
      title={`آخر ${clean.length} مباريات: ${clean
        .split('')
        .map((c) => (c === 'W' ? 'فوز' : c === 'D' ? 'تعادل' : 'خسارة'))
        .join(' · ')}`}
    >
      <span className="inline-flex items-center gap-1" dir="ltr">
        {clean.split('').map((ch, idx) => {
          const isWin = ch === 'W';
          const isDraw = ch === 'D';
          return (
            <span
              key={idx}
              aria-label={isWin ? 'فوز' : isDraw ? 'تعادل' : 'خسارة'}
              className={`${
                compact ? 'w-2 h-2' : 'w-2.5 h-2.5'
              } rounded-full inline-block shrink-0 ${
                isWin
                  ? 'bg-[#00E68C]'
                  : isDraw
                  ? 'bg-[#F59E0B]'
                  : 'bg-[#FF5C72]'
              }`}
            />
          );
        })}
      </span>
      {showCaption && (
        <span className="text-[10px] text-[var(--muted)]">آخر {clean.length} مباريات</span>
      )}
    </span>
  );
}

export function InfoHint({
  text,
  title,
}: {
  text: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <span className="relative inline-flex items-center align-middle ms-1" ref={ref}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title={text}
        aria-label={title || 'شرح المصطلح'}
        className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[var(--muted)] hover:text-[var(--accent)] transition cursor-pointer"
      >
        <HelpCircle size={12} />
      </button>
      {open && (
        <span
          role="tooltip"
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-full mb-1.5 start-0 w-56 sm:w-64 surface-menu p-2.5 text-[11px] leading-relaxed text-slate-200 z-[70] text-start font-normal"
        >
          {title && <span className="block font-bold text-[var(--accent)] mb-0.5">{title}</span>}
          {text}
        </span>
      )}
    </span>
  );
}

export const TermHint = InfoHint;

export interface GlossaryItem {
  term: string;
  shortLabel: string;
  explanation: string;
  category: 'فانتازي' | 'توقعات المباريات' | 'تقييم الدقة';
}

export const GLOSSARY_ITEMS: GlossaryItem[] = [
  {
    term: 'النقاط المتوقعة (xP)',
    shortLabel: 'xP',
    category: 'فانتازي',
    explanation:
      'تقدير إحصائي لعدد النقاط التي يُتوقع أن يجمعها اللاعب في الجولة القادمة بناءً على مستواه وصعوبة الخصم واحتمالات التسجيل والشباك النظيفة.',
  },
  {
    term: 'احتمال 5+ نقاط (P(5+))',
    shortLabel: 'P(5+)',
    category: 'فانتازي',
    explanation:
      'نسبة احتمال أن يحقق اللاعب 5 نقاط فأكثر في المباراة الواحدة خلال 10,000 محاكاة (مفيد لتقييم اللاعبين أصحاب العوائد العالية).',
  },
  {
    term: 'نقاط الكابتن المتوقعة (Cap)',
    shortLabel: 'Cap',
    category: 'فانتازي',
    explanation:
      'مؤشر يجمع بين النقاط المتوقعة وسقف الانفجار الهجومي لتحديد أفضل لاعب لحمل شارة القيادة (مضاعفة النقاط).',
  },
  {
    term: 'مؤشر الثبات والاعتمادية (Rel)',
    shortLabel: 'Rel',
    category: 'فانتازي',
    explanation:
      'نسبة مئوية تقيس استمرارية مشاركة اللاعب أساسياً واستقرار دقائقه وإنتاجه خلال الجولات الأخيرة.',
  },
  {
    term: 'المراكز والأندية',
    shortLabel: 'حارس · دفاع · وسط · هجوم',
    category: 'فانتازي',
    explanation:
      'GKP: حارس مرمى، DEF: مدافع، MID: لاعب وسط، FWD: مهاجم، مع اختصار اسم النادي الإنجليزي بجانبه.',
  },
  {
    term: 'صعوبة المباراة (FDR)',
    shortLabel: 'صعوبة 1–5',
    category: 'فانتازي',
    explanation:
      'مقياس من 1 (سهلة جداً) إلى 5 (صعبة جداً) يوضح قوة المنافس. الأخضر يعني مباراة أسهل، والأحمر يعني خصماً قوياً.',
  },
  {
    term: 'الجولة (GW)',
    shortLabel: 'الجولة 1–38',
    category: 'فانتازي',
    explanation:
      'رقم أسبوع الدوري الإنجليزي الممتاز. يتم التفريق دائماً بين الجولة الحالية والجولة القادمة المفتوحة للتبديل.',
  },
  {
    term: 'سلسلة آخر 5 مباريات',
    shortLabel: 'أخضر / أصفر / أحمر',
    category: 'فانتازي',
    explanation:
      'تُعرض آخر 5 نتائج للفريق على شكل 5 نقاط ملوّنة: الأخضر يعني فوزاً، الأصفر تعادلاً، والأحمر خسارة.',
  },
  {
    term: 'فوز صاحب الأرض / تعادل / فوز الضيف (1X2)',
    shortLabel: '1X2 · H/D/A',
    category: 'توقعات المباريات',
    explanation:
      'توزيع احتمالات نهاية المباراة بالأشواط الأصلية: فوز الفريق المستضيف (1/H)، تعادل الفريقين (X/D)، أو فوز الفريق الضيف (2/A).',
  },
  {
    term: 'توافق النماذج وجودة التوقع',
    shortLabel: 'Agrmt · Qual',
    category: 'توقعات المباريات',
    explanation:
      'توافق النماذج يقيس اتفاق النماذج الرياضية المختلفة على النتيجة نفسها، وجودة التوقع تقيس اكتمال بيانات الفريقين قبل المباراة.',
  },
  {
    term: 'حذر: ثقة منخفضة / تجاوز',
    shortLabel: 'تجنب الحسم',
    category: 'توقعات المباريات',
    explanation:
      'عندما تتقارب حظوظ الفريقين بشدة ينبّهك النظام بأن الترجيح ضعيف ويُنصح بعدم الاعتماد على ترجيح قاطع.',
  },
  {
    term: 'درجة دقة التوزيع (RPS - الأقل أفضل)',
    shortLabel: 'RPS',
    category: 'تقييم الدقة',
    explanation:
      'مقياس إحصائي دقيق (موجود في قسم التفاصيل التقنية) يقيس قرب نسب الاحتمالات المتوقعة من النتائج الحقيقية، وكلما انخفض كان النموذج أصدق.',
  },
];

export function FirstVisitGuide({
  hasEntryId,
  onNavigate,
  onOpenConnect,
  onOpenGlossary,
  onDismiss,
}: {
  hasEntryId: boolean;
  onNavigate: (tab: TabId) => void;
  onOpenConnect: () => void;
  onOpenGlossary: () => void;
  onDismiss: () => void;
}) {
  return (
    <section
      aria-label="دليل البدء السريع"
      className="surface-card p-4 sm:p-5 border border-[var(--accent)]/35 mb-4 sm:mb-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--accent)]">
            <Compass size={15} />
            ابدأ هنا — كيف تستخدم المنصة في 3 خطوات
          </div>
          <h2 className="text-sm sm:text-base font-black text-white">
            كل ما تحتاجه لإدارة فريقك وتوقعات الدوري بوضوح كامل
          </h2>
          <p className="text-xs text-[var(--muted)] leading-relaxed">
            كل رمز إحصائي له شرح عربي واضح، ويمكنك فتح{' '}
            <button
              type="button"
              onClick={onOpenGlossary}
              className="text-[var(--accent)] font-bold underline underline-offset-4 hover:text-white cursor-pointer"
            >
              دليل المصطلحات
            </button>{' '}
            في أي وقت.
          </p>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          title="إخفاء دليل البدء"
          className="btn-ghost min-w-[40px] min-h-[40px] grid place-items-center shrink-0"
        >
          <X size={16} />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
        <button
          type="button"
          onClick={hasEntryId ? () => onNavigate('team') : onOpenConnect}
          className="surface-sub p-3.5 text-start hover:border-[var(--accent)]/45 transition group cursor-pointer"
        >
          <div className="text-xs font-extrabold text-[var(--accent)] inline-flex items-center gap-1.5">
            {hasEntryId ? <Briefcase size={14} /> : <Link2 size={14} />}
            1. {hasEntryId ? 'استعرض تشكيلتك الحالية' : 'اربط فريقك برقم الفريق'}
          </div>
          <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
            {hasEntryId
              ? 'فريقك مربوط بالفعل. افتح "فريقي" لاختيار القائد والتشكيلة الأساسية.'
              : 'أدخل رقم فريقك في فانتازي لجلب تشكيلتك وميزانيتك تلقائياً دون كلمة مرور.'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('optimizer')}
          className="surface-sub p-3.5 text-start hover:border-[var(--accent)]/45 transition cursor-pointer"
        >
          <div className="text-xs font-extrabold text-[#4EA8FF] inline-flex items-center gap-1.5">
            <Wand2 size={14} />
            2. احصل على أفضل انتقال وتشكيلة
          </div>
          <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
            يقترح "المُحسِّن" أفضل تغيير مجاني للجولة القادمة ويقارن البدائل حسب النقاط المتوقعة.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('oracle')}
          className="surface-sub p-3.5 text-start hover:border-[var(--accent)]/45 transition cursor-pointer"
        >
          <div className="text-xs font-extrabold text-[#FFC24B] inline-flex items-center gap-1.5">
            <Target size={14} />
            3. شاهد توقعات مباريات الدوري
          </div>
          <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
            توقعات واضحة لنتيجة كل مباراة مع درجة الثقة، وتنبيه عند وجود مباريات متكافئة يصعب حسمها.
          </p>
        </button>
      </div>
    </section>
  );
}

export function GlossaryModal({ onClose }: { onClose: () => void }) {
  const [filter, setFilter] = useState<'الكل' | GlossaryItem['category']>('الكل');

  const items =
    filter === 'الكل'
      ? GLOSSARY_ITEMS
      : GLOSSARY_ITEMS.filter((item) => item.category === filter);

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="surface-menu w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 sm:p-5 border-b border-[var(--line)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[var(--accent)]/15 border border-[var(--accent)]/35 grid place-items-center text-[var(--accent)] shrink-0">
              <BookOpen size={18} />
            </div>
            <div>
              <h2 className="text-base font-black text-white">دليل المصطلحات والاستخدام السريع</h2>
              <p className="text-xs text-[var(--muted)]">
                شرح مبسط لكل الرموز والمؤشرات داخل المنصة بلغة واضحة
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost min-w-[40px] min-h-[40px] grid place-items-center shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-4 sm:px-5 pt-3 flex flex-wrap gap-1.5">
          {(['الكل', 'فانتازي', 'توقعات المباريات', 'تقييم الدقة'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`btn-ghost px-3 py-1.5 text-xs font-bold min-h-[36px] ${
                filter === cat ? 'active' : ''
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-2.5">
          {items.map((item) => (
            <div key={item.term} className="surface-sub p-3.5 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-extrabold text-white">{item.term}</div>
                <span className="text-[11px] font-bold text-[var(--accent)]">
                  <span dir="ltr" className="bidi-isolate">{item.shortLabel}</span> · {item.category}
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{item.explanation}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function RankModeGuideBanner() {
  return (
    <div className="text-[11px] text-[var(--muted)] inline-flex items-center gap-1">
      <Sparkles size={12} className="text-[var(--accent)]" />
      اختر أسلوب اللعب من قائمة الحساب: آمن لحماية الترتيب، أو هجومي لملاحقة الصدارة.
    </div>
  );
}
