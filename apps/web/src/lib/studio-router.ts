import { useSyncExternalStore } from 'react';

export type StudioRoute = 'HOME' | 'LIBRARY' | 'AGENT' | 'SETTINGS';

export type LibraryEntryTarget = 'ACTIVE' | 'MANUAL_TAGS' | 'PROCESSING';

const listeners = new Set<() => void>();
let popstateBound = false;

export function parseStudioRoute(pathname: string): StudioRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/library' || normalized.startsWith('/library/')) return 'LIBRARY';
  if (normalized === '/agent' || normalized.startsWith('/agent/')) return 'AGENT';
  if (normalized === '/settings' || normalized.startsWith('/settings/')) return 'SETTINGS';
  return 'HOME';
}

export function routeToPath(route: StudioRoute): string {
  switch (route) {
    case 'LIBRARY':
      return '/library';
    case 'AGENT':
      return '/agent';
    case 'SETTINGS':
      return '/settings';
    case 'HOME':
    default:
      return '/';
  }
}

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

function bindPopstate(): void {
  if (popstateBound || typeof window === 'undefined') return;
  popstateBound = true;
  window.addEventListener('popstate', notifyListeners);
}

export function getStudioRoute(): StudioRoute {
  if (typeof window === 'undefined') return 'HOME';
  return parseStudioRoute(window.location.pathname);
}

export function navigateStudio(route: StudioRoute, options?: { replace?: boolean }): void {
  if (typeof window === 'undefined') return;
  const targetPath = routeToPath(route);
  if (window.location.pathname !== targetPath) {
    if (options?.replace) {
      window.history.replaceState(null, '', targetPath);
    } else {
      window.history.pushState(null, '', targetPath);
    }
  }
  notifyListeners();
}

export function subscribeStudioRoute(listener: () => void): () => void {
  bindPopstate();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useStudioRoute(): StudioRoute {
  return useSyncExternalStore(subscribeStudioRoute, getStudioRoute, () => 'HOME');
}
