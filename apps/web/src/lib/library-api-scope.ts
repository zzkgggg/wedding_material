export type LibraryMode = 'MATERIAL';

/** Explicit immutable request scope; authentication remains shared. */
export function libraryApiPath(path: string, _libraryMode: LibraryMode): string {
  // MATERIAL is the only library; the mode argument stays as call-site plumbing
  // so per-mode clients keep one shared construction path.
  return path;
}
