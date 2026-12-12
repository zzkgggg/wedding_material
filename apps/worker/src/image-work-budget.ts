/** Browsing renders only the existing 1600/512/256 WebPs and bounded metadata.
 * It defers RAW edit output and motion to details, so it cannot return a large clip.
 * Enforce the same envelope at the producer and receiver before reducing admission cost.
 */
export const IMAGE_WORK_MAX_RESPONSE_BYTES = 256 * 1024 ** 2;
interface Work {
  kind: string;
  detailsOnly: boolean;
}
export function imageWorkResponseLimit(work: Work): number {
  return work.kind === 'EXTRACT_COLOR_PALETTE' ? 2 * 1024 ** 2 : IMAGE_WORK_MAX_RESPONSE_BYTES;
}
export function imageWorkMemoryMiB(work: Work): number {
  // Palette work answers from a 192px thumbnail; everything else renders the
  // full envelope, so reserve for receive chunks + concatenation, retained
  // outputs/publication and overhead.
  return work.kind === 'EXTRACT_COLOR_PALETTE' ? 64 : 768;
}
