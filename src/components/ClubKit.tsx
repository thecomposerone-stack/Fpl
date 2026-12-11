// FPL EDGE — Premier League Club Kits
import React from 'react';

interface KitPalette {
  primary: string;
  secondary: string;
  collar: string;
  text: string;
  pattern?: 'solid' | 'stripes' | 'sleeves' | 'halves';
}

const CLUB_KITS: Record<string, KitPalette> = {
  ARS: { primary: '#DB0007', secondary: '#FFFFFF', collar: '#FFFFFF', text: '#FFFFFF', pattern: 'sleeves' },
  AVL: { primary: '#670E36', secondary: '#95BFE5', collar: '#95BFE5', text: '#FFFFFF', pattern: 'sleeves' },
  BOU: { primary: '#DA291C', secondary: '#141414', collar: '#141414', text: '#FFFFFF', pattern: 'stripes' },
  BRE: { primary: '#E30613', secondary: '#FFFFFF', collar: '#141414', text: '#111827', pattern: 'stripes' },
  BHA: { primary: '#0057B8', secondary: '#FFFFFF', collar: '#FFFFFF', text: '#FFFFFF', pattern: 'stripes' },
  BUR: { primary: '#6C1D45', secondary: '#99D6EA', collar: '#99D6EA', text: '#FFFFFF', pattern: 'sleeves' },
  CHE: { primary: '#034694', secondary: '#0A56B8', collar: '#FFFFFF', text: '#FFFFFF', pattern: 'solid' },
  COV: { primary: '#2DA3E0', secondary: '#0B5EA8', collar: '#FFFFFF', text: '#FFFFFF', pattern: 'solid' },
  CRY: { primary: '#1B458F', secondary: '#C4122E', collar: '#FFFFFF', text: '#FFFFFF', pattern: 'halves' },
  EVE: { primary: '#003399', secondary: '#FFFFFF', collar: '#FFFFFF', text: '#FFFFFF', pattern: 'solid' },
  FUL: { primary: '#F5F7FA', secondary: '#111827', collar: '#111827', text: '#111827', pattern: 'sleeves' },
  HUL: { primary: '#F59E0B', secondary: '#141414', collar: '#141414', text: '#111827', pattern: 'stripes' },
  IPS: { primary: '#1D4ED8', secondary: '#FFFFFF', collar: '#FFFFFF', text: '#FFFFFF', pattern: 'solid' },
  LEE: { primary: '#F8FAFC', secondary: '#1D4ED8', collar: '#FACC15', text: '#0F172A', pattern: 'solid' },
  LIV: { primary: '#C8102E', secondary: '#A00C24', collar: '#FFFFFF', text: '#FFFFFF', pattern: 'solid' },
  MCI: { primary: '#6CABDD', secondary: '#4B92CE', collar: '#FFFFFF', text: '#081826', pattern: 'solid' },
  MUN: { primary: '#DA291C', secondary: '#111111', collar: '#111111', text: '#FFFFFF', pattern: 'solid' },
  NEW: { primary: '#18181B', secondary: '#F8FAFC', collar: '#F8FAFC', text: '#FFFFFF', pattern: 'stripes' },
  NFO: { primary: '#DD0000', secondary: '#B91C1C', collar: '#FFFFFF', text: '#FFFFFF', pattern: 'solid' },
  SUN: { primary: '#EB172B', secondary: '#FFFFFF', collar: '#111827', text: '#FFFFFF', pattern: 'stripes' },
  TOT: { primary: '#F1F5F9', secondary: '#132257', collar: '#132257', text: '#132257', pattern: 'sleeves' },
  WHU: { primary: '#7A263A', secondary: '#1BB1E7', collar: '#1BB1E7', text: '#FFFFFF', pattern: 'sleeves' },
  WOL: { primary: '#FDB913', secondary: '#18181B', collar: '#18181B', text: '#18181B', pattern: 'solid' },
};

const GK_KIT: KitPalette = {
  primary: '#E11D74',
  secondary: '#9D174D',
  collar: '#111827',
  text: '#FFFFFF',
  pattern: 'solid',
};

export function ClubKit({
  club,
  isGoalkeeper = false,
  className = 'w-11 h-11 sm:w-14 sm:h-14',
}: {
  club: string;
  isGoalkeeper?: boolean;
  className?: string;
}) {
  const palette = isGoalkeeper
    ? GK_KIT
    : CLUB_KITS[club.toUpperCase()] || {
        primary: '#2563EB',
        secondary: '#1E40AF',
        collar: '#FFFFFF',
        text: '#FFFFFF',
        pattern: 'solid',
      };

  const clipId = `kit-${club}-${isGoalkeeper ? 'gk' : 'out'}`;

  return (
    <svg
      viewBox="0 0 64 60"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="kitShade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.38" />
        </linearGradient>
        <clipPath id={clipId}>
          <path d="M21 6 L11 11 L3 23 L12 29 L16 23 L16 55 L48 55 L48 23 L52 29 L61 23 L53 11 L43 6 C40 10 24 10 21 6 Z" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        {/* Base Body */}
        <rect x="0" y="0" width="64" height="60" fill={palette.primary} />

        {/* Pattern Variations */}
        {palette.pattern === 'stripes' && (
          <>
            <rect x="19" y="0" width="6" height="60" fill={palette.secondary} />
            <rect x="29" y="0" width="6" height="60" fill={palette.secondary} />
            <rect x="39" y="0" width="6" height="60" fill={palette.secondary} />
          </>
        )}
        {palette.pattern === 'halves' && (
          <rect x="32" y="0" width="32" height="60" fill={palette.secondary} />
        )}
        {palette.pattern === 'sleeves' && (
          <>
            <rect x="0" y="6" width="16" height="28" fill={palette.secondary} />
            <rect x="48" y="6" width="16" height="28" fill={palette.secondary} />
          </>
        )}

        {/* Subtle Shading & Chest Badge Band */}
        <rect x="0" y="0" width="64" height="60" fill="url(#kitShade)" opacity="0.16" />
        <rect
          x="16"
          y="25"
          width="32"
          height="13"
          rx="2"
          fill="rgba(8, 13, 24, 0.56)"
        />
      </g>

      {/* Collar & Outline */}
      <path
        d="M21 6 L11 11 L3 23 L12 29 L16 23 L16 55 L48 55 L48 23 L52 29 L61 23 L53 11 L43 6 C40 10 24 10 21 6 Z"
        fill="none"
        stroke="rgba(255,255,255,0.28)"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M22 7 C26 12 38 12 42 7"
        fill="none"
        stroke={palette.collar}
        strokeWidth="2.2"
        strokeLinecap="round"
      />

      {/* Club Short Name */}
      <text
        x="32"
        y="34.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="9.5"
        fontWeight="800"
        fontFamily="Plus Jakarta Sans, sans-serif"
        letterSpacing="0.4"
      >
        {club.slice(0, 3).toUpperCase()}
      </text>
    </svg>
  );
}
