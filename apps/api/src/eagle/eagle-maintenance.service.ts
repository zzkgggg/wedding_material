import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EagleImportsService } from './import/eagle-app-import.service';

const COMPLETED_JOB_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
const COMPLETED_JOB_BATCH_SIZE = 10_000;

@Injectable()
export class EagleMaintenanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly imports: EagleImportsService,
  ) {}

  async runMaintenance(now = new Date()) {
    await this.imports.reconcileStaleUploadSessions();
    await this.imports.projectTerminalItemProgress(500);
    await this.imports.backfillTerminalProgress(500);
    const completedBefore = new Date(now.getTime() - COMPLETED_JOB_RETENTION_MS);
    const completedJobsDeleted = await this.prisma.$executeRaw`
      WITH doomed AS (
        SELECT "id"
        FROM "EagleMediaJob"
        WHERE "status" = 'COMPLETED'
          AND "completedAt" < ${completedBefore}
        ORDER BY "completedAt" ASC, "id" ASC
        LIMIT ${COMPLETED_JOB_BATCH_SIZE}
      )
      DELETE FROM "EagleMediaJob" AS job
      USING doomed
      WHERE job."id" = doomed."id"
    `;
    const uploadJobsDeleted = await this.prisma.$executeRaw`
      WITH doomed AS (
        SELECT "id"
        FROM "UploadFinalizationJob"
        WHERE "status" IN ('COMPLETED', 'FAILED')
          AND "updatedAt" < ${completedBefore}
        ORDER BY "updatedAt" ASC, "id" ASC
        LIMIT ${COMPLETED_JOB_BATCH_SIZE}
      )
      DELETE FROM "UploadFinalizationJob" AS job
      USING doomed
      WHERE job."id" = doomed."id"
    `;
    const importRunsDeleted = await this.imports.pruneTerminalRuns({
      retentionDays: 30,
      keepPerLibrary: 10,
      limit: 100,
    });
    return { completedJobsDeleted, uploadJobsDeleted, importRunsDeleted };
  }
}
