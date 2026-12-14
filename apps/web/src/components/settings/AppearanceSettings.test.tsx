import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { THEME_STORAGE_KEY, initializeTheme } from '../../lib/theme';
import { AppearanceSettings } from './AppearanceSettings';

describe('AppearanceSettings', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    initializeTheme();
  });

  it('defaults to dark background and switches between light and dark immediately', () => {
    render(<AppearanceSettings />);

    const darkRadio = screen.getByRole('radio', { name: /深色（Dark）/ });
    const lightRadio = screen.getByRole('radio', { name: /浅色（Light）/ });

    expect(darkRadio).toBeChecked();
    expect(lightRadio).not.toBeChecked();
    expect(document.documentElement.dataset.theme).toBe('dark');

    fireEvent.click(lightRadio);

    expect(lightRadio).toBeChecked();
    expect(darkRadio).not.toBeChecked();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    fireEvent.click(darkRadio);

    expect(darkRadio).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });
});
