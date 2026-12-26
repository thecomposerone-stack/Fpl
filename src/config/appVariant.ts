export type AppVariant = 'dev' | 'public';

const rawVariant = (
  (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
    ?.VITE_APP_VARIANT || 'dev'
)
  .trim()
  .toLowerCase();

export const APP_VARIANT: AppVariant = rawVariant === 'public' ? 'public' : 'dev';
export const IS_DEV_VARIANT = APP_VARIANT === 'dev';
export const IS_PUBLIC_VARIANT = APP_VARIANT === 'public';

export const APP_NAME = IS_PUBLIC_VARIANT ? 'FPL edge' : 'FPL edge dev';

/**
 * Central gradual visibility toggles for differentiating `FPL edge dev` and `FPL edge`.
 * Flip any flag in `public` to `false` as you decide what to hide in the final version.
 */
export const APP_FEATURES = {
  showDevTools: IS_DEV_VARIANT,
  showSourceStatus: true,
  showDataHealth: true,
  showBacktest: true,
  showServerSettings: true,
  showDiagnostics: IS_DEV_VARIANT,
} as const;

/**
 * Central copy overrides so wording/labels can diverge cleanly between variants
 * without duplicating screens or causing Git conflicts.
 */
export const APP_COPY = {
  appName: APP_NAME,
  pageTitle: IS_PUBLIC_VARIANT
    ? 'FPL edge — تحليل وتخطيط الفانتازي'
    : 'FPL edge dev — نسخة المطور',
  loadingTitle: IS_PUBLIC_VARIANT
    ? 'جاري تهيئة FPL edge'
    : 'جاري تهيئة FPL edge dev',
} as const;

export function applyAppVariantToDocument(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.variant = APP_VARIANT;
  document.title = APP_COPY.pageTitle;
}
