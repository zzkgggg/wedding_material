import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

export type LibraryAgentActor = 'AGENT' | 'HUMAN' | 'SYSTEM';
/** The list the append-only trigger on LibraryAgentEvent accepts, minus the unused two-phase states. */
export type LibraryAgentAction =
  | 'SUBMITTED'
  | 'EXECUTED'
  | 'EXECUTION_FAILED'
  | 'REJECTED'
  | 'UNDONE'
  | 'CANCELLED'
  | 'REVIEW_FAILED'
  | 'UNDO_FAILED';

export interface LibraryAgentEventInput {
  ownerId: string;
  requestId: string;
  itemId?: string;
  assetId?: string;
  actor: LibraryAgentActor;
  action: LibraryAgentAction;
  details: unknown;
}

const json = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;

/**
 * Append within the business transaction. Item and asset IDs are snapshots, never cascading
 * relations, so the history outlives the assets it describes.
 */
export async function appendLibraryAgentEvents(
  tx: Prisma.TransactionClient,
  events: LibraryAgentEventInput[],
) {
  if (!events.length) return;
  await tx.libraryAgentEvent.createMany({
    data: events.map((event) => ({
      id: randomUUID(),
      ownerId: event.ownerId,
      libraryMode: 'MATERIAL' as const,
      requestId: event.requestId,
      itemId: event.itemId,
      assetId: event.assetId,
      actor: event.actor,
      action: event.action,
      details: json(event.details),
    })),
  });
}
