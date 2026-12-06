import { json, type NextFunction, type Request, type Response } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Register before initialization; only this route receives the bounded, larger body budget.
 * The budget protects API process memory while a request body is buffered. It is not a limit on
 * how many items a request may hold: at the budget the agent gets HTTP 413 and sends several requests.
 * Override with EAGLE_AGENT_REQUEST_BODY_LIMIT.
 */
export function installLibraryAgentRequestBodyParser(app: Pick<NestExpressApplication, 'use'>) {
  const parse = json({ limit: process.env.EAGLE_AGENT_REQUEST_BODY_LIMIT ?? '2mb' });
  // Nest detects a global parser by its function name. Keep this scoped parser distinct,
  // so registering it cannot accidentally suppress JSON parsing on the other API routes.
  app.use(
    '/api/eagle/agent/requests',
    function libraryAgentRequestJson(req: Request, res: Response, next: NextFunction) {
      parse(req, res, next);
    },
  );
}
