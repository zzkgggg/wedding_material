import { useSyncExternalStore } from 'react';

export const SUPPORTED_THEMES = ['dark', 'light'] as const;
export type ThemeMode = (typeof SUPPORTED_THEMES)[number];

export const DEFAULT_THEME: ThemeMode = 'dark';
export const THEME_STORAGE_KEY = 'sekereagle.theme.v1';

const listeners = new Set<() => void>();
let currentTheme: ThemeMode = DEFAULT_THEME;
let initialized = false;
let storageListenerBound = false;

export function normalizeTheme(value: string | null | undefined): ThemeMode | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'light' || normalized === 'dark') return normalized;
  return null;
}

export function readThemePreference(): ThemeMode {
  try {
    return normalizeTheme(window.localStorage.getItem(THEME_STORAGE_KEY)) ?? DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function applyTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', theme);
}

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

function bindStorageListener(): void {
  if (storageListenerBound || typeof window === 'undefined') return;
  storageListenerBound = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    const next = normalizeTheme(event.newValue) ?? DEFAULT_THEME;
    if (next === currentTheme) return;
    currentTheme = next;
    applyTheme(next);
    notifyListeners();
  });
}

export function initializeTheme(): ThemeMode {
  currentTheme = readThemePreference();
  initialized = true;
  applyTheme(currentTheme);
  bindStorageListener();
  return currentTheme;
}

export function getTheme(): ThemeMode {
  if (!initialized) return initializeTheme();
  return currentTheme;
}

export function setTheme(theme: ThemeMode): void {
  currentTheme = theme;
  initialized = true;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Theme switching still works in memory when site storage is unavailable.
  }
  applyTheme(theme);
  notifyListeners();
}

export function subscribeTheme(listener: () => void): () => void {
  bindStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTheme(): [ThemeMode, (theme: ThemeMode) => void] {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => DEFAULT_THEME);
  return [theme, setTheme];
}
