import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  expired: boolean;
  valid: boolean;
}

export function computeCountdown(isoDeadline: string | null | undefined, nowMs: number): CountdownParts {
  if (!isoDeadline) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: false, valid: false };
  }
  const targetMs = new Date(isoDeadline).getTime();
  if (!Number.isFinite(targetMs)) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: false, valid: false };
  }
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true, valid: true };
  }
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { days, hours, minutes, seconds, expired: false, valid: true };
}

export function useDeadlineCountdown(isoDeadline: string | null | undefined): CountdownParts {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isoDeadline) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isoDeadline]);

  return computeCountdown(isoDeadline, nowMs);
}

export function DeadlineCountdown({
  deadline,
  compact = false,
}: {
  deadline: string | null | undefined;
  compact?: boolean;
}) {
  const parts = useDeadlineCountdown(deadline);

  if (!parts.valid) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] whitespace-nowrap shrink-0">
        <Clock size={13} className="text-[#F59E0B] shrink-0" />
        <span>موعد غير محدد</span>
      </span>
    );
  }

  if (parts.expired) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#F59E0B] whitespace-nowrap shrink-0">
        <Clock size={13} className="shrink-0" />
        <span>انتهى الموعد</span>
      </span>
    );
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const formatted = compact
    ? parts.days > 0
      ? `${parts.days}d ${pad(parts.hours)}h ${pad(parts.minutes)}m`
      : `${pad(parts.hours)}:${pad(parts.minutes)}:${pad(parts.seconds)}`
    : parts.days > 0
    ? `${parts.days}d ${pad(parts.hours)}h ${pad(parts.minutes)}m`
    : `${pad(parts.hours)}h ${pad(parts.minutes)}m ${pad(parts.seconds)}s`;

  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#F59E0B] whitespace-nowrap shrink-0"
      title="الوقت المتبقي حتى الموعد النهائي لتعديل التشكيلة"
    >
      <Clock size={13} className="shrink-0" />
      <span dir="ltr" className="num bidi-isolate tabular-nums">
        {formatted}
      </span>
    </span>
  );
}
