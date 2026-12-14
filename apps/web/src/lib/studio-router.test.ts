import { beforeEach, describe, expect, it } from 'vitest';
import {
  getStudioRoute,
  navigateStudio,
  parseStudioRoute,
  routeToPath,
  subscribeStudioRoute,
} from './studio-router';

describe('studio router', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('maps pathnames to studio routes and falls back unknown paths to HOME', () => {
    expect(parseStudioRoute('/')).toBe('HOME');
    expect(parseStudioRoute('/library')).toBe('LIBRARY');
    expect(parseStudioRoute('/library/tags')).toBe('LIBRARY');
    expect(parseStudioRoute('/agent')).toBe('AGENT');
    expect(parseStudioRoute('/agent/projects/1')).toBe('AGENT');
    expect(parseStudioRoute('/settings')).toBe('SETTINGS');
    expect(parseStudioRoute('/unknown')).toBe('HOME');
  });

  it('navigates with pushState and notifies subscribers on navigation and popstate', () => {
    const events: string[] = [];
    const unsubscribe = subscribeStudioRoute(() => {
      events.push(getStudioRoute());
    });

    navigateStudio('LIBRARY');
    expect(window.location.pathname).toBe(routeToPath('LIBRARY'));
    expect(getStudioRoute()).toBe('LIBRARY');

    navigateStudio('AGENT');
    expect(window.location.pathname).toBe('/agent');

    window.history.replaceState(null, '', '/settings');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(getStudioRoute()).toBe('SETTINGS');
    expect(events).toEqual(['LIBRARY', 'AGENT', 'SETTINGS']);

    unsubscribe();
  });
});
