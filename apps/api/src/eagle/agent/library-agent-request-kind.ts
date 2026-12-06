import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export interface LibraryAgentAsset {
  id: string;
  mediaRevision: number;
  rowVersion: number;
}

/**
 * A kind is the only thing a new agent feature writes: what one sort of request changes.
 * The framework owns submission, approval, the frozen snapshot, the row version and the history.
 */
export interface LibraryAgentRequestKind {
  /** Stable lower snake_case name, unique among the registered kinds. */
  readonly kind: string;
  /** Shown on the approval page. */
  readonly label: string;
  /** Check one item's value when a request is submitted; throw BadRequestException. */
  validate(value: unknown): void;
  /**
   * Change one approved asset. It runs inside the operation transaction, after the framework locked
   * the asset row and confirmed it still matches the snapshot frozen at submission.
   * The framework bumps the asset row version afterwards, so apply must not do it again.
   * It may return what it replaced; the framework keeps it with the item and hands it to undo.
   */
  apply(
    tx: Prisma.TransactionClient,
    context: { ownerId: string; asset: LibraryAgentAsset; value: unknown },
  ): Promise<void | Prisma.JsonValue>;
  /** Put back what apply replaced. Kinds without it cannot be undone. */
  undo?(
    tx: Prisma.TransactionClient,
    context: { ownerId: string; asset: LibraryAgentAsset; record: unknown },
  ): Promise<void>;
}

/** Same shape the database CHECK on LibraryAgentRequest.kind accepts. */
export const LIBRARY_AGENT_KIND_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

@Injectable()
export class LibraryAgentRequestKindRegistry {
  private readonly kinds = new Map<string, LibraryAgentRequestKind>();

  register(definition: LibraryAgentRequestKind): void {
    if (!LIBRARY_AGENT_KIND_PATTERN.test(definition.kind) || !definition.label.trim())
      throw new Error(`Invalid library agent request kind: ${definition.kind}`);
    if (this.kinds.has(definition.kind))
      throw new Error(`Duplicate library agent request kind: ${definition.kind}`);
    this.kinds.set(definition.kind, definition);
  }

  find(kind: string): LibraryAgentRequestKind | undefined {
    return this.kinds.get(kind);
  }

  list(): LibraryAgentRequestKind[] {
    return [...this.kinds.values()];
  }
}
