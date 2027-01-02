// FPL EDGE — SVG Analytics Charts & Pitch Heatmap / Shot Map
import React, { useEffect, useRef, useState } from 'react';
import type {
  PlayerMatchHistory,
  ShotEvent,
} from '../types/fpl';

export interface LinePoint {
  label: string;
  value: number;
  secondary?: number;
  subLabel?: string;
}

export function LineTrendChart({
  data,
  height = 200,
  invertY = false,
  color = '#10B981',
  valueFormatter = (v: number) => String(v),
}: {
  data: LinePoint[];
  height?: number;
  invertY?: boolean;
  color?: string;
  valueFormatter?: (v: number) => string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (data.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-xs text-muted"
        style={{ height }}
      >
        لا توجد بيانات زمنية كافية للرسم البياني.
      </div>
    );
  }

  const W = 560;
  const H = height;
  const padL = 52;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const vals = data.map((d) => d.value);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = Math.max(1, maxV - minV);

  const getX = (i: number) =>
    data.length === 1 ? padL + innerW / 2 : padL + (i / (data.length - 1)) * innerW;

  const getY = (v: number) => {
    const norm = (v - minV) / span;
    return invertY ? padT + norm * innerH : padT + (1 - norm) * innerH;
  };

  const points = data.map((d, i) => ({
    x: getX(i),
    y: getY(d.value),
    ...d,
  }));

  const pathD = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');

  const areaD = `${pathD} L ${points[points.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`;

  const gridTicks = [0, 0.5, 1].map((t) => {
    const v = invertY ? minV + t * span : maxV - t * span;
    const y = padT + t * innerH;
    return { v: Math.round(v), y };
  });

  const activePt = hoverIdx !== null ? points[hoverIdx] : null;

  return (
    <div className="relative w-full" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto overflow-visible">
        <defs>
          <linearGradient id="edgeLineFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>

        {gridTicks.map((gt, idx) => (
          <g key={idx}>
            <line
              x1={padL}
              y1={gt.y}
              x2={W - padR}
              y2={gt.y}
              stroke="rgba(255,255,255,0.08)"
              strokeDasharray="3 3"
            />
            <text
              x={padL - 8}
              y={gt.y + 4}
              textAnchor="end"
              fill="#9BA6B8"
              fontSize="10"
              className="num"
            >
              {valueFormatter(gt.v)}
            </text>
          </g>
        ))}

        <path d={areaD} fill="url(#edgeLineFill)" />
        <path d={pathD} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" />

        {points.map((pt, i) => (
          <g
            key={pt.label}
            onMouseEnter={() => setHoverIdx(i)}
            onMouseLeave={() => setHoverIdx(null)}
            className="cursor-pointer"
          >
            <circle
              cx={pt.x}
              cy={pt.y}
              r={hoverIdx === i ? 5.5 : 3.2}
              fill={hoverIdx === i ? '#FFC24B' : color}
              stroke="#0B0F14"
              strokeWidth="1.5"
            />
            <circle cx={pt.x} cy={pt.y} r={14} fill="transparent" />
            {(data.length <= 12 || i % Math.ceil(data.length / 8) === 0 || i === data.length - 1) && (
              <text
                x={pt.x}
                y={H - 6}
                textAnchor="middle"
                fill="#9BA6B8"
                fontSize="10"
                className="num"
              >
                {pt.label}
              </text>
            )}
          </g>
        ))}

        {activePt && (
          <g transform={`translate(${Math.min(W - 125, Math.max(padL, activePt.x - 55))}, ${Math.max(4, activePt.y - 44)})`}>
            <rect
              width="115"
              height="34"
              rx="6"
              fill="#111827"
              stroke="rgba(255,255,255,0.18)"
            />
            <text x="57" y="14" textAnchor="middle" fill="#9BA6B8" fontSize="9.5">
              {activePt.label} {activePt.subLabel ? `· ${activePt.subLabel}` : ''}
            </text>
            <text x="57" y="27" textAnchor="middle" fill="#F2F6FF" fontSize="11" fontWeight="700" className="num">
              {valueFormatter(activePt.value)}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}

export function DualBarChart({
  data,
  height = 190,
}: {
  data: Array<{ label: string; primary: number; secondary?: number; primaryName?: string }>;
  height?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (data.length === 0) return null;

  const W = 560;
  const H = height;
  const padL = 34;
  const padR = 12;
  const padT = 16;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const maxV = Math.max(
    10,
    ...data.flatMap((d) => [d.primary, d.secondary ?? 0])
  );
  const slotW = innerW / data.length;
  const barW = Math.min(18, Math.max(6, slotW * 0.36));

  return (
    <div className="relative w-full" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto overflow-visible">
        {[0, 0.5, 1].map((t, i) => {
          const v = Math.round(maxV * (1 - t));
          const y = padT + t * innerH;
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                stroke="rgba(255,255,255,0.08)"
              />
              <text x={padL - 6} y={y + 4} textAnchor="end" fill="#9BA6B8" fontSize="10" className="num">
                {v}
              </text>
            </g>
          );
        })}

        {data.map((d, i) => {
          const cx = padL + i * slotW + slotW / 2;
          const h1 = (d.primary / maxV) * innerH;
          const h2 = ((d.secondary ?? 0) / maxV) * innerH;
          const hasSec = d.secondary !== undefined;
          return (
            <g
              key={d.label}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={hasSec ? cx - barW - 1 : cx - barW / 2}
                y={padT + innerH - h1}
                width={barW}
                height={Math.max(2, h1)}
                rx="3"
                fill={hoverIdx === i ? '#FFC24B' : '#10B981'}
              />
              {hasSec && (
                <rect
                  x={cx + 1}
                  y={padT + innerH - h2}
                  width={barW}
                  height={Math.max(2, h2)}
                  rx="3"
                  fill="rgba(154,169,196,0.45)"
                />
              )}
              {(data.length <= 14 || i % Math.ceil(data.length / 10) === 0) && (
                <text x={cx} y={H - 6} textAnchor="middle" fill="#9BA6B8" fontSize="10" className="num">
                  {d.label}
                </text>
              )}
            </g>
          );
        })}

        {hoverIdx !== null && data[hoverIdx] && (
          <g
            transform={`translate(${Math.min(
              W - 130,
              Math.max(padL, padL + hoverIdx * slotW - 40)
            )}, 4)`}
          >
            <rect width="122" height="32" rx="6" fill="#111827" stroke="rgba(255,255,255,0.2)" />
            <text x="61" y="14" textAnchor="middle" fill="#9BA6B8" fontSize="9.5">
              {data[hoverIdx].label}
            </text>
            <text x="61" y="26" textAnchor="middle" fill="#10B981" fontSize="10.5" fontWeight="700" className="num">
              {data[hoverIdx].primary}
              {data[hoverIdx].secondary !== undefined ? ` / avg ${data[hoverIdx].secondary}` : ' pts'}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}



export function ShotMapPitch({ shots }: { shots: ShotEvent[] }) {
  // startX: distance from goal line (0 = goal line, ~35 = outside box); startY: 0..100 pitch width (50 = center)
  return (
    <div dir="ltr" className="w-full">
      <svg viewBox="0 0 220 140" className="w-full bg-bg rounded-xl border border-ink/10">
        {/* Penalty area */}
        <rect x="44" y="8" width="132" height="58" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.2" />
        {/* 6-yard box */}
        <rect x="82" y="8" width="56" height="20" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
        {/* Goal mouth */}
        <line x1="96" y1="8" x2="124" y2="8" stroke="#10B981" strokeWidth="2.5" />
        {/* Penalty spot & D arc */}
        <circle cx="110" cy="44" r="1.8" fill="rgba(255,255,255,0.4)" />
        <path d="M 88 66 A 26 26 0 0 0 132 66" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="1.2" />

        {shots.map((s, idx) => {
          const yPlot = Math.min(132, Math.max(11, 10 + s.startX * 3.1));
          const xPlot = Math.min(208, Math.max(12, 110 + (s.startY - 50) * 2.2));
          const r = Math.min(8.5, Math.max(2.8, 2.4 + s.xg * 9.5));
          const fill =
            s.outcome === 'goal'
              ? '#F59E0B'
              : s.outcome === 'save'
              ? '#60A5FA'
              : '#10B981';
          return (
            <circle
              key={`${s.gw}-${s.minute}-${idx}`}
              cx={xPlot}
              cy={yPlot}
              r={r}
              fill={fill}
              fillOpacity={s.outcome === 'goal' ? 0.96 : 0.72}
              stroke="#0B0F14"
              strokeWidth="0.9"
            >
              <title>{`ج${s.gw} (${s.minute}') · ${s.outcome} · xG ${s.xg}`}</title>
            </circle>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * Real Gaussian Kernel Density Estimation (KDE) attacking heatmap built directly
 * from Core Insights per-player shot coordinates ({ startX, startY, xg }).
 * Includes toggle between smooth density heatmap and individual shot markers.
 */
export function PlayerHeatmapPitch({
  shots,
  initialMode = 'heatmap',
  compact = false,
}: {
  shots: ShotEvent[];
  initialMode?: 'heatmap' | 'shots';
  compact?: boolean;
}) {
  const [mode, setMode] = useState<'heatmap' | 'shots'>(initialMode);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (mode !== 'heatmap') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 220;
    const H = 140;
    canvas.width = W;
    canvas.height = H;
    ctx.clearRect(0, 0, W, H);

    if (shots.length === 0) return;

    // Accumulate Gaussian kernel density field weighted by (1 + xg * 2.5)
    const field = new Float32Array(W * H);
    const sigma = 15.5;
    const twoSigmaSq = 2 * sigma * sigma;
    const radius = Math.ceil(sigma * 2.8);

    const pts = shots.map((s) => ({
      x: Math.min(208, Math.max(12, 110 + (s.startY - 50) * 2.2)),
      y: Math.min(132, Math.max(11, 10 + s.startX * 3.1)),
      w: 1 + Math.max(0, s.xg) * 2.4 + (s.outcome === 'goal' ? 0.6 : 0),
    }));

    let maxVal = 0;
    for (const p of pts) {
      const x0 = Math.max(0, Math.floor(p.x - radius));
      const x1 = Math.min(W - 1, Math.ceil(p.x + radius));
      const y0 = Math.max(0, Math.floor(p.y - radius));
      const y1 = Math.min(H - 1, Math.ceil(p.y + radius));
      for (let py = y0; py <= y1; py++) {
        const dy = py - p.y;
        const dySq = dy * dy;
        const rowOff = py * W;
        for (let px = x0; px <= x1; px++) {
          const dx = px - p.x;
          const v = p.w * Math.exp(-(dx * dx + dySq) / twoSigmaSq);
          const next = field[rowOff + px] + v;
          field[rowOff + px] = next;
          if (next > maxVal) maxVal = next;
        }
      }
    }

    if (maxVal <= 0) return;

    const img = ctx.createImageData(W, H);
    const d = img.data;
    // Telemetry dark-mode color ramp: transparent -> deep emerald -> bright emerald -> amber -> crimson
    const stops: Array<[number, number, number, number, number]> = [
      [0.0, 16, 185, 129, 0],
      [0.14, 16, 185, 129, 75],
      [0.36, 52, 211, 153, 145],
      [0.62, 245, 158, 11, 195],
      [0.84, 249, 115, 22, 225],
      [1.0, 239, 68, 68, 245],
    ];

    for (let i = 0; i < field.length; i++) {
      const t = Math.pow(field[i] / maxVal, 0.88);
      if (t < 0.04) continue;

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sIdx = 0; sIdx < stops.length - 1; sIdx++) {
        const s0 = stops[sIdx];
        const s1 = stops[sIdx + 1];
        if (t >= s0[0] && t <= s1[0]) {
          const f = (t - s0[0]) / (s1[0] - s0[0]);
          r = s0[1] + (s1[1] - s0[1]) * f;
          g = s0[2] + (s1[2] - s0[2]) * f;
          b = s0[3] + (s1[3] - s0[3]) * f;
          a = s0[4] + (s1[4] - s0[4]) * f;
          break;
        }
      }
      const pIdx = i * 4;
      d[pIdx] = Math.round(r);
      d[pIdx + 1] = Math.round(g);
      d[pIdx + 2] = Math.round(b);
      d[pIdx + 3] = Math.round(a);
    }

    ctx.putImageData(img, 0, 0);
  }, [shots, mode]);

  if (shots.length === 0) {
    return (
      <div
        className={`${
          compact ? 'h-[135px]' : 'h-[190px]'
        } rounded-xl border border-ink/[0.08] bg-bg flex items-center justify-center text-xs text-muted text-center px-3`}
      >
        لا توجد إحداثيات تسديدات مسجلة لهذا اللاعب حتى الآن.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center rounded-lg border border-ink/[0.08] bg-bg p-0.5 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setMode('heatmap')}
            className={`px-2.5 min-h-[30px] rounded-md transition cursor-pointer ${
              mode === 'heatmap'
                ? 'bg-accent text-onaccent'
                : 'text-muted hover:text-ink'
            }`}
          >
            خريطة حرارية
          </button>
          <button
            type="button"
            onClick={() => setMode('shots')}
            className={`px-2.5 min-h-[30px] rounded-md transition cursor-pointer ${
              mode === 'shots'
                ? 'bg-accent text-onaccent'
                : 'text-muted hover:text-ink'
            }`}
          >
            التسديدات
          </button>
        </div>
        <span className="text-[11px] text-muted num">
          {shots.length} محاولة
        </span>
      </div>

      {mode === 'shots' ? (
        <>
          <ShotMapPitch shots={shots} />
          <p className="text-[11px] text-muted text-start">
            كهرماني = هدف · أزرق = تصدي · زمردي = خارج/مصدودة · الحجم = <span dir="ltr" className="ltr-inline">xG</span>
          </p>
        </>
      ) : (
        <>
          <div
            dir="ltr"
            className="relative w-full aspect-[220/140] rounded-xl border border-ink/10 bg-bg overflow-hidden"
          >
            {/* Subtle grass stripes */}
            <div
              className="absolute inset-0 opacity-[0.04]"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(90deg, #10B981 0 18px, transparent 18px 36px)',
              }}
            />
            <canvas
              ref={canvasRef}
              className="absolute inset-0 w-full h-full"
              style={{ imageRendering: 'auto' }}
            />
            <svg
              viewBox="0 0 220 140"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              {/* Outer boundary */}
              <rect x="4" y="8" width="212" height="128" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
              {/* Penalty area */}
              <rect x="44" y="8" width="132" height="58" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="1.2" />
              {/* 6-yard box */}
              <rect x="82" y="8" width="56" height="20" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1" />
              {/* Goal mouth */}
              <line x1="96" y1="8" x2="124" y2="8" stroke="#FFFFFF" strokeWidth="2.6" />
              {/* Penalty spot & D arc */}
              <circle cx="110" cy="44" r="1.8" fill="rgba(255,255,255,0.65)" />
              <path d="M 88 66 A 26 26 0 0 0 132 66" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.1" />
              {/* Light dot markers for goal events */}
              {shots
                .filter((s) => s.outcome === 'goal')
                .map((s, i) => (
                  <circle
                    key={`g-${s.gw}-${s.minute}-${i}`}
                    cx={Math.min(208, Math.max(12, 110 + (s.startY - 50) * 2.2))}
                    cy={Math.min(132, Math.max(11, 10 + s.startX * 3.1))}
                    r="2.4"
                    fill="#FFFFFF"
                    fillOpacity="0.95"
                    stroke="#0B0F14"
                    strokeWidth="0.9"
                  />
                ))}
            </svg>
          </div>
          <div className="flex items-center justify-between gap-2 text-[10.5px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span>تركيز منخفض</span>
              <span
                className="inline-block w-16 h-2 rounded-full border border-ink/10"
                style={{
                  background: 'linear-gradient(to left, #EF4444, #F59E0B, #10B981)',
                }}
              />
              <span>تركيز مرتفع</span>
            </span>
            <span>● النقطة البيضاء = هدف</span>
          </div>
        </>
      )}
    </div>
  );
}

export function PlayerGwBars({ history }: { history: PlayerMatchHistory[] }) {
  const recent = history.slice(-8);
  if (recent.length === 0) {
    return <p className="text-xs text-muted">لا توجد جولات سابقة مسجلة لهذا اللاعب.</p>;
  }
  return (
    <DualBarChart
      height={135}
      data={recent.map((h) => ({
        label: `ج${h.round} ${h.opponentShort}`,
        primary: h.totalPoints,
      }))}
    />
  );
}
