// Lightweight bridge for embedded Android FPL WebView + low-power glass fallback

export interface FplNativeSessionState {
  connected: boolean;
  isNativeBridge: boolean;
  lastUrl: string;
}

export interface FplLineupPickInput {
  element: number;
  position: number;
  is_captain: boolean;
  is_vice_captain: boolean;
}

export interface FplNativeActionResult {
  ok: boolean;
  action: string;
  message: string;
}

interface FplEdgeNativeInterface {
  openFplWebView(url: string, mode: string): void;
  closeFplWebView(): void;
  getFplSessionStatus(): string;
  clearFplSession(): void;
  isLowPower(): boolean;
  loginFpl?: (email: string, password: string) => void;
  syncLiveSquadFromFpl?: () => void;
  applyLiveLineupInFpl?: (picksJson: string) => void;
}

declare global {
  interface Window {
    FplEdgeNative?: FplEdgeNativeInterface;
    __onFplNativeSessionChanged?: (payload: { connected: boolean; url?: string }) => void;
    __onFplNativeBundleReceived?: (payload: unknown) => void;
    __onFplNativeActionResult?: (payload: FplNativeActionResult) => void;
  }
}

export const FPL_URLS = {
  myTeam: 'https://fantasy.premierleague.com/my-team',
  transfers: 'https://fantasy.premierleague.com/transfers',
  login: 'https://fantasy.premierleague.com/',
} as const;

export function hasNativeFplBridge(): boolean {
  return typeof window !== 'undefined' && Boolean(window.FplEdgeNative);
}

export function getFplNativeSessionState(): FplNativeSessionState {
  if (!hasNativeFplBridge()) {
    return { connected: false, isNativeBridge: false, lastUrl: '' };
  }
  try {
    const raw = window.FplEdgeNative!.getFplSessionStatus();
    const parsed = JSON.parse(raw) as { connected?: boolean; lastUrl?: string };
    return {
      connected: Boolean(parsed.connected),
      isNativeBridge: true,
      lastUrl: parsed.lastUrl || '',
    };
  } catch {
    return { connected: false, isNativeBridge: true, lastUrl: '' };
  }
}

/**
 * Opens fantasy.premierleague.com inside the embedded Android WebView (never an external browser).
 * On Web preview where no native Android bridge exists, returns { openedNative: false } so caller can open AuthSettingsModal.
 */
export function openFplEmbeddedWebView(
  targetUrl: string = FPL_URLS.myTeam,
  mode: 'connect' | 'transfers' | 'relogin' | 'browse' = 'connect'
): { openedNative: boolean } {
  if (hasNativeFplBridge()) {
    window.FplEdgeNative!.openFplWebView(targetUrl, mode);
    return { openedNative: true };
  }
  return { openedNative: false };
}

export function requestNativeFplLogin(email: string, password: string): boolean {
  if (!window.FplEdgeNative?.loginFpl) return false;
  try {
    window.FplEdgeNative.loginFpl(email, password);
    return true;
  } catch {
    return false;
  }
}

export function requestNativeLiveSquadSync(): boolean {
  if (!hasNativeFplBridge() || !window.FplEdgeNative?.syncLiveSquadFromFpl) {
    return false;
  }
  try {
    window.FplEdgeNative.syncLiveSquadFromFpl();
    return true;
  } catch {
    return false;
  }
}

export function requestNativeApplyLineup(picks: FplLineupPickInput[]): boolean {
  if (!hasNativeFplBridge() || !window.FplEdgeNative?.applyLiveLineupInFpl) {
    return false;
  }
  try {
    window.FplEdgeNative.applyLiveLineupInFpl(JSON.stringify(picks));
    return true;
  } catch {
    return false;
  }
}

export function clearFplNativeSession(): boolean {
  if (!hasNativeFplBridge()) return false;
  try {
    window.FplEdgeNative!.clearFplSession();
    return true;
  } catch {
    return false;
  }
}

export function subscribeFplSessionChanges(
  onChange: (state: FplNativeSessionState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const prev = window.__onFplNativeSessionChanged;
  window.__onFplNativeSessionChanged = (payload) => {
    onChange({
      connected: Boolean(payload?.connected),
      isNativeBridge: true,
      lastUrl: payload?.url || '',
    });
    if (prev) prev(payload);
  };
  return () => {
    window.__onFplNativeSessionChanged = prev;
  };
}

export function subscribeFplNativeBundle(
  onBundle: (rawPayload: unknown) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const prev = window.__onFplNativeBundleReceived;
  window.__onFplNativeBundleReceived = (payload) => {
    onBundle(payload);
    if (prev) prev(payload);
  };
  return () => {
    window.__onFplNativeBundleReceived = prev;
  };
}

export function subscribeFplNativeActionResult(
  onResult: (result: FplNativeActionResult) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const prev = window.__onFplNativeActionResult;
  window.__onFplNativeActionResult = (payload) => {
    onResult(payload);
    if (prev) prev(payload);
  };
  return () => {
    window.__onFplNativeActionResult = prev;
  };
}

/**
 * Detects weak/low-RAM devices or reduced motion/transparency preferences
 * and disables heavy backdrop blur automatically for smooth QA performance.
 */
export function detectAndApplyLowPowerFallback(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  let lowPower = false;
  try {
    if (window.FplEdgeNative?.isLowPower()) {
      lowPower = true;
    }
    const nav = navigator as Navigator & { deviceMemory?: number };
    if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) {
      lowPower = true;
    }
    if (typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4) {
      lowPower = true;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      lowPower = true;
    }
  } catch {
    // Keep default glass behavior if detection APIs are unavailable
  }
  if (lowPower) {
    document.documentElement.dataset.lowPower = 'true';
  } else {
    delete document.documentElement.dataset.lowPower;
  }
  return lowPower;
}
