import type { CSSProperties } from 'react';
import catalog from './v03.json';
export const MOOD_ITEMS = catalog.MOOD_ITEMS as unknown as Record<
  string,
  [string, number | string][]
>;
export const palettes = catalog.palettes as Record<string, string[]>;
export function getPhotoStyle(source: number | string): CSSProperties {
  if (typeof source === 'number') {
    return {
      backgroundImage: 'url(/wedding/v03/mood.jpg)',
      backgroundSize: '400% 500%',
      backgroundPosition: `${((source % 4) * 100) / 3}% ${Math.floor(source / 4) * 25}%`,
    };
  }
  return {
    backgroundImage: `url(/wedding/v03/${source}.jpg)`,
    backgroundPosition:
      source === 'hydrangeas' ? 'center 27%' : source === 'cascade' ? 'center 18%' : undefined,
    filter: source === '0' ? 'brightness(1.22) contrast(1.06)' : undefined,
    aspectRatio: '1.59',
  };
}
