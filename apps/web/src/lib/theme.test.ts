import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  getTheme,
  initializeTheme,
  normalizeTheme,
  readThemePreference,
  setTheme,
} from './theme';

describe('theme preference', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    let meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'color-scheme');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', 'dark');
    initializeTheme();
  });

  it('defaults to dark when no preference is saved', () => {
    expect(readThemePreference()).toBe(DEFAULT_THEME);
    expect(getTheme()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
  });

  it('normalizes light and dark values and ignores unknown strings', () => {
    expect(normalizeTheme('light')).toBe('light');
    expect(normalizeTheme(' DARK ')).toBe('dark');
    expect(normalizeTheme('sepia')).toBeNull();
    expect(normalizeTheme('')).toBeNull();
    expect(normalizeTheme(null)).toBeNull();
  });

  it('persists light and dark choices and updates document theme metadata', () => {
    setTheme('light');
    expect(getTheme()).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.querySelector('meta[name="color-scheme"]')).toHaveAttribute('content', 'light');

    setTheme('dark');
    expect(getTheme()).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
  });

  it('restores saved light preference on initialization', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(initializeTheme()).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
