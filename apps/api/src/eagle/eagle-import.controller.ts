import {
  Body,
  ConflictException,
  Controller,
  Get,
  GoneException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
  SetMetadata,
} from '@nestjs/common';
import { LIBRARY_MODE } from './library-mode';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AccessAuthGuard } from '../auth/access-auth.guard';
import { BrowserOriginGuard } from '../auth/browser-origin.guard';
import { BrowserPrincipalGuard } from '../auth/browser-principal.guard';
import { CurrentPrincipal } from '../auth/current-principal.decorator';
import { libraryOwnerIdOf, type AuthPrincipal } from '../auth/auth.types';
import {
  CreateEagleImportRunDto,
  EagleImportManifestChunkDto,
  ListEagleImportItemsDto,
  ListEagleImportRunsDto,
} from './eagle-import.dto';
import { EagleUploadService } from './eagle-upload.service';
import { EagleImportsService } from './import/eagle-app-import.service';

@ApiTags('eagle-imports')
@ApiCookieAuth()
@SetMetadata(LIBRARY_MODE, 'MATERIAL')
@Controller('eagle/imports')
@UseGuards(AccessAuthGuard, BrowserPrincipalGuard)
export class EagleImportController {
  constructor(
    private readonly imports: EagleImportsService,
    private readonly uploads: EagleUploadService,
  ) {}

  @Get()
  listRuns(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: ListEagleImportRunsDto) {
    return this.imports.listRuns(libraryOwnerIdOf(principal), query);
  }

  @Get('libraries')
  listLibraries(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.imports.listLibraries(libraryOwnerIdOf(principal));
  }

  @Post()
  @UseGuards(BrowserOriginGuard)
  createRun(@CurrentPrincipal() principal: AuthPrincipal, @Body() input: CreateEagleImportRunDto) {
    return this.imports.createRun(libraryOwnerIdOf(principal), input);
  }

  @Get(':runId')
  getRun(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
  ) {
    return this.imports.getRun(libraryOwnerIdOf(principal), runId);
  }

  @Post(':runId/manifest/chunks')
  @UseGuards(BrowserOriginGuard)
  stageChunk(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
    @Body() chunk: EagleImportManifestChunkDto,
  ) {
    return this.imports.stageManifestChunk(libraryOwnerIdOf(principal), runId, chunk);
  }

  @Post(':runId/preflight')
  @UseGuards(BrowserOriginGuard)
  preflight(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
  ) {
    return this.imports.preflight(libraryOwnerIdOf(principal), runId);
  }

  @Get(':runId/items')
  listItems(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
    @Query() query: ListEagleImportItemsDto,
  ) {
    return this.imports.listItems(libraryOwnerIdOf(principal), runId, query as never);
  }

  @Post(':runId/items/:itemId/retry')
  @UseGuards(BrowserOriginGuard)
  retryItem(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
  ) {
    return this.imports.retryItem(libraryOwnerIdOf(principal), runId, itemId);
  }

  @Post(':runId/items/:itemId/reset-upload')
  @UseGuards(BrowserOriginGuard)
  resetUpload(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
  ) {
    return this.imports.resetUpload(libraryOwnerIdOf(principal), runId, itemId);
  }

  @Post(':runId/items/:itemId/upload')
  @UseGuards(BrowserOriginGuard)
  async initiateUpload(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
  ) {
    const ownerId = libraryOwnerIdOf(principal);
    const start = await this.imports.prepareUploadStart(ownerId, runId, itemId);
    if (start.kind === 'RESUME' || start.kind === 'FINALIZING') {
      if (!start.sessionId) throw new ConflictException('导入项正在完成上传，请稍后重试。');
      const session = await this.uploads.getSession(ownerId, start.sessionId);
      return {
        ...session,
        resumed: true,
        finalizing: start.kind === 'FINALIZING' || session.status !== 'INITIATED',
      };
    }
    if (start.kind === 'IMPORTED') {
      throw new ConflictException('导入项已经完成。');
    }
    const item = await this.imports.getUploadItem(ownerId, runId, itemId);
    const session = await this.uploads.initiate(
      ownerId,
      {
        originalName: item.originalFileName,
        mimeType: item.mimeType,
        size: Number(item.byteSize),
        contentSha256: item.contentSha256 ?? undefined,
      },
      false,
      principal.sub,
    );
    try {
      const binding = await this.imports.bindUploadSession({
        ownerId,
        runId,
        runItemId: itemId,
        uploadSessionId: session.id,
        fileName: item.originalFileName,
        mimeType: item.mimeType,
        size: item.byteSize,
      });
      if (!binding.accepted) throw new ConflictException('导入项已被另一上传会话占用。');
    } catch (error) {
      await this.uploads.abort(ownerId, session.id).catch(() => undefined);
      throw error;
    }
    return { ...session, partSizeBytes: session.partSize, resumed: false };
  }

  @Post(':runId/items/:itemId/finish')
  @UseGuards(BrowserOriginGuard)
  finishItem(
    @Param('runId', new ParseUUIDPipe({ version: '4' })) _runId: string,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) _itemId: string,
  ) {
    return retiredImportFinish();
  }

  @Post(':runId/cancel')
  @UseGuards(BrowserOriginGuard)
  cancel(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
  ) {
    return this.imports.cancel(libraryOwnerIdOf(principal), runId);
  }

  @Get(':runId/reconcile')
  reconcile(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
  ) {
    return this.imports.reconcile(libraryOwnerIdOf(principal), runId);
  }
}

/** Old clients still receive an explicit 410 instead of a silent 404. */
export function retiredImportFinish(): Promise<never> {
  return Promise.reject(
    new GoneException(
      'Legacy import finish is retired; complete the server-bound upload session instead.',
    ),
  );
}
