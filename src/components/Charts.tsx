// FPL EDGE — SVG Analytics Charts & Pitch Heatmap / Shot Map
import React, { useEffect, useRef, useState } from 'react';
import type { Player, PlayerMatchHistory, ShotEvent } from '../types/fpl';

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
        className="flex items-center justify-center text-xs text-[var(--muted)]"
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

export function XgXaScatterChart({
  players,
  onSelectPlayer,
}: {
  players: Player[];
  onSelectPlayer: (p: Player) => void;
}) {
  const [hovered, setHovered] = useState<Player | null>(null);
  const pool = players.filter((p) => p.minutes >= 250 && (p.xgPer90 > 0 || p.xaPer90 > 0)).slice(0, 65);

  const W = 540;
  const H = 250;
  const padL = 40;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const maxXg = Math.max(0.7, ...pool.map((p) => p.xgPer90)) * 1.08;
  const maxXa = Math.max(0.45, ...pool.map((p) => p.xaPer90)) * 1.08;

  const posColor = (pos: Player['pos']) =>
    pos === 'FWD' ? '#FFC24B' : pos === 'MID' ? '#10B981' : pos === 'DEF' ? '#4EA8FF' : '#9BA6B8';

  return (
    <div className="relative w-full" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto overflow-visible">
        {[0, 0.5, 1].map((t, i) => {
          const x = padL + t * innerW;
          const y = padT + (1 - t) * innerH;
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="rgba(255,255,255,0.07)" />
              <line x1={x} y1={padT} x2={x} y2={padT + innerH} stroke="rgba(255,255,255,0.07)" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fill="#9BA6B8" fontSize="9.5" className="num">
                {(maxXa * t).toFixed(2)}
              </text>
              <text x={x} y={H - 8} textAnchor="middle" fill="#9BA6B8" fontSize="9.5" className="num">
                {(maxXg * t).toFixed(2)}
              </text>
            </g>
          );
        })}

        <text x={padL + innerW / 2} y={H} textAnchor="middle" fill="#6E7E9E" fontSize="9.5">
          xG / 90
        </text>
        <text
          x={11}
          y={padT + innerH / 2}
          textAnchor="middle"
          fill="#6E7E9E"
          fontSize="9.5"
          transform={`rotate(-90 11 ${padT + innerH / 2})`}
        >
          xA / 90
        </text>

        {pool.map((p) => {
          const cx = padL + (p.xgPer90 / maxXg) * innerW;
          const cy = padT + (1 - p.xaPer90 / maxXa) * innerH;
          const isHov = hovered?.id === p.id;
          return (
            <g
              key={p.id}
              onMouseEnter={() => setHovered(p)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelectPlayer(p)}
              className="cursor-pointer"
            >
              <circle
                cx={cx}
                cy={cy}
                r={isHov ? 7 : Math.max(3.5, Math.min(6.5, p.totalPoints / 18))}
                fill={posColor(p.pos)}
                fillOpacity={isHov ? 1 : 0.78}
                stroke="#0B0F14"
                strokeWidth="1"
              />
              {(isHov || p.xgiPer90 >= 0.65) && (
                <text
                  x={cx}
                  y={cy - 8}
                  textAnchor="middle"
                  fill="#F2F6FF"
                  fontSize="9"
                  fontWeight="700"
                >
                  {p.webName}
                </text>
              )}
            </g>
          );
        })}

        {hovered && (
          <g transform={`translate(${W - 168}, 6)`}>
            <rect width="160" height="44" rx="8" fill="#111827" stroke="rgba(255,255,255,0.22)" />
            <text x="10" y="17" fill="#F2F6FF" fontSize="11" fontWeight="700">
              {hovered.webName} ({hovered.club})
            </text>
            <text x="10" y="34" fill="#10B981" fontSize="10" className="num">
              xG/90 {hovered.xgPer90.toFixed(2)} · xA/90 {hovered.xaPer90.toFixed(2)}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}

export function ComparisonRadarChart({
  players,
  xpList,
}: {
  players: Player[];
  xpList: number[];
}) {
  if (players.length === 0) return null;
  const axes = [
    { key: 'xG/90', max: 1.0, get: (p: Player) => p.xgPer90 },
    { key: 'xA/90', max: 0.6, get: (p: Player) => p.xaPer90 },
    { key: 'xP', max: 9.0, get: (_p: Player, idx: number) => xpList[idx] || 0 },
    { key: 'ICT', max: 140, get: (p: Player) => p.ictIndex },
    { key: 'Form', max: 10, get: (p: Player) => p.form },
  ];
  const colors = ['#10B981', '#FFC24B', '#4EA8FF', '#FF5C7A'];
  const cx = 140;
  const cy = 125;
  const radius = 88;
  const angleStep = (Math.PI * 2) / axes.length;

  const ptAt = (axisIdx: number, ratio: number) => {
    const angle = -Math.PI / 2 + axisIdx * angleStep;
    return {
      x: cx + Math.cos(angle) * radius * Math.min(1, ratio),
      y: cy + Math.sin(angle) * radius * Math.min(1, ratio),
    };
  };

  return (
    <div className="w-full flex flex-col items-center" dir="ltr">
      <svg viewBox="0 0 280 250" className="w-full max-w-[310px] h-auto">
        {[0.25, 0.5, 0.75, 1].map((r) => (
          <polygon
            key={r}
            points={axes
              .map((_, i) => {
                const pt = ptAt(i, r);
                return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
              })
              .join(' ')}
            fill="none"
            stroke="rgba(255,255,255,0.1)"
          />
        ))}
        {axes.map((ax, i) => {
          const end = ptAt(i, 1);
          const lbl = ptAt(i, 1.18);
          return (
            <g key={ax.key}>
              <line x1={cx} y1={cy} x2={end.x} y2={end.y} stroke="rgba(255,255,255,0.1)" />
              <text
                x={lbl.x}
                y={lbl.y + 3}
                textAnchor="middle"
                fill="#9BA6B8"
                fontSize="10"
                fontWeight="700"
              >
                {ax.key}
              </text>
            </g>
          );
        })}
        {players.map((p, idx) => {
          const poly = axes
            .map((ax, aIdx) => {
              const pt = ptAt(aIdx, ax.get(p, idx) / ax.max);
              return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <polygon
              key={p.id}
              points={poly}
              fill={colors[idx % colors.length]}
              fillOpacity="0.18"
              stroke={colors[idx % colors.length]}
              strokeWidth="2"
            />
          );
        })}
      </svg>
      <div className="flex flex-wrap justify-center gap-3 text-xs mt-1">
        {players.map((p, idx) => (
          <span key={p.id} className="inline-flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-sm inline-block"
              style={{ background: colors[idx % colors.length] }}
            />
            <span className="font-bold">{p.webName}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function ShotMapPitch({ shots }: { shots: ShotEvent[] }) {
  // startX: distance from goal line (0 = goal line, ~35 = outside box); startY: 0..100 pitch width (50 = center)
  return (
    <div dir="ltr" className="w-full">
      <svg viewBox="0 0 220 140" className="w-full bg-[#0B0F14] rounded-xl border border-white/10">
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
        } rounded-xl border border-white/[0.08] bg-[#0B0F14] flex items-center justify-center text-xs text-[var(--muted)] text-center px-3`}
      >
        لا توجد إحداثيات تسديدات مسجلة لهذا اللاعب حتى الآن.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#0B0F14] p-0.5 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setMode('heatmap')}
            className={`px-2.5 min-h-[30px] rounded-md transition cursor-pointer ${
              mode === 'heatmap'
                ? 'bg-[#10B981] text-[#05140E]'
                : 'text-[var(--muted)] hover:text-white'
            }`}
          >
            خريطة حرارية
          </button>
          <button
            type="button"
            onClick={() => setMode('shots')}
            className={`px-2.5 min-h-[30px] rounded-md transition cursor-pointer ${
              mode === 'shots'
                ? 'bg-[#10B981] text-[#05140E]'
                : 'text-[var(--muted)] hover:text-white'
            }`}
          >
            التسديدات
          </button>
        </div>
        <span className="text-[11px] text-[var(--muted)] num">
          {shots.length} محاولة
        </span>
      </div>

      {mode === 'shots' ? (
        <>
          <ShotMapPitch shots={shots} />
          <p className="text-[11px] text-[var(--muted)] text-start">
            كهرماني = هدف · أزرق = تصدي · زمردي = خارج/مصدودة · الحجم = <span dir="ltr" className="ltr-inline">xG</span>
          </p>
        </>
      ) : (
        <>
          <div
            dir="ltr"
            className="relative w-full aspect-[220/140] rounded-xl border border-white/10 bg-[#0B0F14] overflow-hidden"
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
          <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span>تركيز منخفض</span>
              <span
                className="inline-block w-16 h-2 rounded-full border border-white/10"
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
    return <p className="text-xs text-[var(--muted)]">لا توجد جولات سابقة مسجلة لهذا اللاعب.</p>;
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
