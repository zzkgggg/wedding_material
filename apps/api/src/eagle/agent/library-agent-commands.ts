import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type { LibraryMode } from '@prisma/client';
import { LibraryCommandRegistry, type LibraryCommandContext } from '../eagle-library-command';
import { LIBRARY_MODE } from '../library-mode';
import { LibraryAgentService } from './library-agent.service';
import type { ReviewLibraryAgentRequestDto } from './library-agent.dto';

type ReviewPayload = { requestId: string; itemId: string; action: 'ACCEPT' | 'REJECT' };

/** The shared operation engine owns acceptance, lease, transaction and receipts. */
export function registerLibraryAgentCommands(
  registry: LibraryCommandRegistry,
  agent: LibraryAgentService,
) {
  const materialOnly = (mode: string) => {
    if (mode !== 'MATERIAL') throw new BadRequestException('此操作仅用于素材图库。');
  };
  function background<T extends object>(
    type: string,
    execute: (context: LibraryCommandContext, payload: T) => Promise<unknown>,
  ) {
    registry.register(type, {
      protocol: 'BACKGROUND',
      async admit(context, payload) {
        materialOnly(context.libraryMode);
        await agent.admitCommand(context.ownerId, context.includePrivate, payload);
      },
      async execute(context, payload) {
        materialOnly(context.libraryMode);
        await execute(context, payload as unknown as T);
      },
    });
  }

  background<ReviewLibraryAgentRequestDto & { requestId: string }>(
    'LIBRARY_AGENT_REVIEW_BATCH',
    async (context, payload) => {
      const result = await agent.reviewBatch(
        context.ownerId,
        payload.requestId,
        payload,
        context.includePrivate,
        context.beforePublish,
      );
      if (result.failed)
        throw new ConflictException(
          `整理审批已完成 ${result.succeeded} 项，${result.failed} 项失败；请查看申请记录。`,
        );
    },
  );
  background<ReviewPayload>('LIBRARY_AGENT_REVIEW', (context, payload) =>
    agent.review(
      context.ownerId,
      payload.requestId,
      payload.itemId,
      payload.action,
      context.includePrivate,
      context.beforePublish,
    ),
  );
  background<{ requestId: string; itemId: string }>('LIBRARY_AGENT_UNDO', (context, payload) =>
    agent.undo(
      context.ownerId,
      payload.requestId,
      payload.itemId,
      context.includePrivate,
      context.beforePublish,
    ),
  );
}

/** Registration is passive here: only the separate operations process executes commands. */
@Injectable()
export class LibraryAgentCommandSetup {
  constructor(
    registry: LibraryCommandRegistry,
    agent: LibraryAgentService,
    @Inject(LIBRARY_MODE) mode: LibraryMode,
  ) {
    if (mode === 'MATERIAL') registerLibraryAgentCommands(registry, agent);
  }
}
