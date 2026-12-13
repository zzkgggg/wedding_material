import { Injectable } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export const SHARED_LIBRARY_OWNER_KEY = 'shared-library-owner';

@Injectable()
export class LibraryWorkspaceOwnerService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(fallbackUserId?: string): Promise<string> {
    const existing = await this.prisma.appDeploymentIdentity.findUnique({
      where: { id: SHARED_LIBRARY_OWNER_KEY },
      select: { value: true },
    });
    if (existing?.value) return existing.value;

    const candidate =
      (await this.prisma.user.findFirst({
        where: { role: UserRole.ADMIN },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      })) ??
      (await this.prisma.user.findFirst({
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      }));

    const chosen = candidate?.id ?? fallbackUserId;
    if (!chosen) throw new Error('SHARED_LIBRARY_OWNER_UNAVAILABLE');

    await this.prisma.appDeploymentIdentity
      .create({
        data: { id: SHARED_LIBRARY_OWNER_KEY, value: chosen },
      })
      .catch(() => undefined);

    const committed = await this.prisma.appDeploymentIdentity.findUnique({
      where: { id: SHARED_LIBRARY_OWNER_KEY },
      select: { value: true },
    });
    return committed?.value ?? chosen;
  }
}
