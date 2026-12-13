import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  UseGuards,
  SetMetadata,
} from '@nestjs/common';
import { LIBRARY_MODE } from './library-mode';
import { ApiCookieAuth, ApiTags, ApiCreatedResponse } from '@nestjs/swagger';
import { AccessAuthGuard } from '../auth/access-auth.guard';
import { BrowserOriginGuard } from '../auth/browser-origin.guard';
import { BrowserPrincipalGuard } from '../auth/browser-principal.guard';
import { CurrentPrincipal } from '../auth/current-principal.decorator';
import { libraryOwnerIdOf, type AuthPrincipal } from '../auth/auth.types';
import {
  CheckUploadContentBatchDto,
  CheckUploadContentBatchResultDto,
  CheckUploadContentDto,
  CheckUploadContentResultDto,
  CompleteEagleUploadDto,
  InitiateEagleUploadDto,
  PresignUploadPartsDto,
  PresignUploadPartsResultDto,
  UploadStatusBatchDto,
  UploadStatusBatchResultDto,
} from './eagle-upload.dto';
import { EagleImportsService } from './import/eagle-app-import.service';
import { EagleUploadService } from './eagle-upload.service';

@ApiTags('eagle-uploads')
@ApiCookieAuth()
@SetMetadata(LIBRARY_MODE, 'MATERIAL')
@Controller('eagle/uploads')
@UseGuards(AccessAuthGuard, BrowserPrincipalGuard)
export class EagleUploadController {
  constructor(
    private readonly uploads: EagleUploadService,
    private readonly imports: EagleImportsService,
  ) {}

  @Post()
  @UseGuards(BrowserOriginGuard)
  initiate(@CurrentPrincipal() principal: AuthPrincipal, @Body() input: InitiateEagleUploadDto) {
    return this.uploads.initiate(
      libraryOwnerIdOf(principal),
      input,
      principal.canViewPrivate === true,
      principal.sub,
    );
  }

  @Post('check-content')
  @ApiCreatedResponse({ type: CheckUploadContentResultDto })
  @UseGuards(BrowserOriginGuard)
  checkContent(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() input: CheckUploadContentDto,
  ): Promise<CheckUploadContentResultDto> {
    return this.uploads.checkContent(
      libraryOwnerIdOf(principal),
      input,
      principal.canViewPrivate === true,
    );
  }

  @Post('check-content-batch')
  @ApiCreatedResponse({ type: CheckUploadContentBatchResultDto })
  @UseGuards(BrowserOriginGuard)
  checkContentBatch(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() input: CheckUploadContentBatchDto,
  ): Promise<CheckUploadContentBatchResultDto> {
    return this.uploads.checkContentBatch(
      libraryOwnerIdOf(principal),
      input.items,
      principal.canViewPrivate === true,
    );
  }

  @Post('status-batch')
  @ApiCreatedResponse({ type: UploadStatusBatchResultDto })
  @UseGuards(BrowserOriginGuard)
  getStatusBatch(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() input: UploadStatusBatchDto,
  ): Promise<UploadStatusBatchResultDto> {
    return this.uploads.getSessions(libraryOwnerIdOf(principal), input.uploadSessionIds);
  }

  @Get(':uploadSessionId')
  getSession(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('uploadSessionId', new ParseUUIDPipe({ version: '4' })) uploadSessionId: string,
  ) {
    return this.uploads.getSession(libraryOwnerIdOf(principal), uploadSessionId);
  }

  @Post(':uploadSessionId/parts')
  @ApiCreatedResponse({ type: PresignUploadPartsResultDto })
  @UseGuards(BrowserOriginGuard)
  presignParts(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('uploadSessionId', new ParseUUIDPipe({ version: '4' })) uploadSessionId: string,
    @Body() input: PresignUploadPartsDto,
  ): Promise<PresignUploadPartsResultDto> {
    return this.uploads.presignParts(
      libraryOwnerIdOf(principal),
      uploadSessionId,
      input.partNumbers,
    );
  }

  @Post(':uploadSessionId/parts/:partNumber')
  @UseGuards(BrowserOriginGuard)
  presignPart(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('uploadSessionId', new ParseUUIDPipe({ version: '4' })) uploadSessionId: string,
    @Param('partNumber', ParseIntPipe) partNumber: number,
  ) {
    return this.uploads.presignPart(libraryOwnerIdOf(principal), uploadSessionId, partNumber);
  }

  @Get(':uploadSessionId/parts')
  listParts(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('uploadSessionId', new ParseUUIDPipe({ version: '4' })) uploadSessionId: string,
  ) {
    return this.uploads.listParts(libraryOwnerIdOf(principal), uploadSessionId);
  }

  @Post(':uploadSessionId/complete')
  @HttpCode(202)
  @UseGuards(BrowserOriginGuard)
  async complete(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('uploadSessionId', new ParseUUIDPipe({ version: '4' })) uploadSessionId: string,
    @Body() input: CompleteEagleUploadDto,
  ) {
    const ownerId = libraryOwnerIdOf(principal);
    try {
      // The HTTP request only assembles the object and accepts the finalization job.
      // Inspection and publication run in the independent operations process.
      return await this.uploads.complete(ownerId, uploadSessionId, input);
    } catch (error) {
      const permanent = error instanceof BadRequestException;
      await this.imports
        .markUploadFailed(ownerId, uploadSessionId, error, {
          terminal: permanent,
          permanent,
        })
        .catch(() => undefined);
      throw error;
    }
  }

  @Delete(':uploadSessionId')
  @UseGuards(BrowserOriginGuard)
  abort(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('uploadSessionId', new ParseUUIDPipe({ version: '4' })) uploadSessionId: string,
  ) {
    return this.uploads.abort(libraryOwnerIdOf(principal), uploadSessionId);
  }
}
