import React, { useEffect, useRef, useState } from 'react';
import {
  HelpCircle,
} from 'lucide-react';
import type {
  PositionCode,
} from '../types/fpl';

export const POS_LABELS_AR: Record<PositionCode, string> = {
  GKP: 'حارس',
  DEF: 'دفاع',
  MID: 'وسط',
  FWD: 'هجوم',
};

export function posLabelAr(pos: string): string {
  return POS_LABELS_AR[pos as PositionCode] || pos;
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
        className="inline-flex items-center justify-center w-6 h-6 rounded-full text-muted hover:text-accent transition cursor-pointer"
      >
        <HelpCircle size={13} />
      </button>
      {open && (
        <span
          role="tooltip"
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-full mb-1.5 start-0 w-56 sm:w-64 surface-menu p-2.5 text-[11px] leading-relaxed text-ink z-[70] text-start font-normal"
        >
          {title && <span className="block font-bold text-accent mb-0.5">{title}</span>}
          {text}
        </span>
      )}
    </span>
  );
}






