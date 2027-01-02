export type ThemeChoice = 'auto' | 'light' | 'dark';

const KEY = 'fpl_edge_theme';

export function getThemeChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

/** "auto" follows the clock (day 06:00–18:00): the Android WebView reports the app theme, not the hour. */
export function applyTheme(choice: ThemeChoice = getThemeChoice()): void {
  const hour = new Date().getHours();
  const theme = choice === 'auto' ? (hour >= 6 && hour < 18 ? 'light' : 'dark') : choice;
  document.documentElement.dataset.theme = theme;
  const bridge = (window as unknown as { FplEdgeNative?: { setSystemTheme?: (light: boolean) => void } })
    .FplEdgeNative;
  bridge?.setSystemTheme?.(theme === 'light');
}

export function setThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // storage unavailable: the choice lasts for this session only
  }
  applyTheme(choice);
}
