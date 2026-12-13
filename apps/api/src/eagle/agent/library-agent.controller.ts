import { ApiAcceptedResponse, ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  SetMetadata,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AccessAuthGuard } from '../../auth/access-auth.guard';
import { BrowserPrincipalGuard } from '../../auth/browser-principal.guard';
import { BrowserOriginGuard } from '../../auth/browser-origin.guard';
import { CurrentPrincipal } from '../../auth/current-principal.decorator';
import { libraryOwnerIdOf, type AuthPrincipal } from '../../auth/auth.types';
import { safeMediaResponse } from '../../common/media-response';
import { EagleMediaService } from '../eagle-media.service';
import { EagleAssetOperationService } from '../eagle-asset-operations.service';
import { libraryCommandPayload } from '../eagle-library-command';
import { LIBRARY_MODE } from '../library-mode';
import { EagleOperationSummaryResponseDto } from '../eagle-operation-response.dto';
import { LibraryAgentService } from './library-agent.service';
import {
  LibraryAgentQueryDto,
  ReviewLibraryAgentItemDto,
  ReviewLibraryAgentRequestDto,
  SubmitLibraryAgentRequestDto,
  UpdateLibraryAgentInstructionsDto,
} from './library-agent.dto';

/**
 * Agents read and submit; only a person in a browser approves, undoes or cancels.
 * Approval runs through the background operation queue, so it answers 202.
 */
@ApiTags('library-agent')
@SetMetadata(LIBRARY_MODE, 'MATERIAL')
@Controller('eagle/agent')
@UseGuards(AccessAuthGuard, BrowserPrincipalGuard)
export class LibraryAgentController {
  constructor(
    private readonly agent: LibraryAgentService,
    private readonly media: EagleMediaService,
    private readonly operations: EagleAssetOperationService,
  ) {}

  @Get('kinds')
  kinds() {
    return { items: this.agent.kindsForDisplay() };
  }

  @Get('instructions')
  instructions(@CurrentPrincipal() p: AuthPrincipal) {
    return this.agent.instructions(libraryOwnerIdOf(p));
  }

  @Put('instructions')
  @UseGuards(BrowserOriginGuard)
  saveInstructions(
    @CurrentPrincipal() p: AuthPrincipal,
    @Body() dto: UpdateLibraryAgentInstructionsDto,
  ) {
    return this.agent.saveInstructions(libraryOwnerIdOf(p), dto);
  }

  @Get('assets')
  assets(@CurrentPrincipal() p: AuthPrincipal, @Query() q: LibraryAgentQueryDto) {
    return this.agent.assets(libraryOwnerIdOf(p), q, p.canViewPrivate);
  }

  @Get('assets/:id/preview')
  async preview(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ownerId = libraryOwnerIdOf(p);
    const rendition = await this.agent.preview(ownerId, id, p.canViewPrivate);
    const media = await this.media.getRendition(
      ownerId,
      id,
      rendition,
      undefined,
      p.canViewPrivate,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(media.stream!, safeMediaResponse(media.mimeType, media.fileName));
  }

  @Get('requests')
  requests(@CurrentPrincipal() p: AuthPrincipal, @Query() q: LibraryAgentQueryDto) {
    return this.agent.requests(libraryOwnerIdOf(p), q, p.canViewPrivate);
  }

  @Post('requests')
  @UseGuards(BrowserOriginGuard)
  submitRequest(@CurrentPrincipal() p: AuthPrincipal, @Body() dto: SubmitLibraryAgentRequestDto) {
    return this.agent.submitRequest(libraryOwnerIdOf(p), dto, p.canViewPrivate);
  }

  @Post('requests/:id/review')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: EagleOperationSummaryResponseDto })
  @UseGuards(BrowserOriginGuard)
  reviewRequest(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ReviewLibraryAgentRequestDto,
  ) {
    return this.operations.enqueueCommand(p, {
      type: 'LIBRARY_AGENT_REVIEW_BATCH',
      payload: libraryCommandPayload({ requestId: id, ...dto }),
    });
  }

  @Post('requests/:id/cancel')
  @UseGuards(BrowserOriginGuard)
  cancel(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.agent.cancel(libraryOwnerIdOf(p), id, p.canViewPrivate);
  }

  @Get('requests/by-number/:number')
  detailByNumber(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('number', ParseIntPipe) number: number,
  ) {
    return this.agent.detailByNumber(libraryOwnerIdOf(p), number, p.canViewPrivate);
  }

  @Get('requests/:id/history')
  history(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() q: LibraryAgentQueryDto,
  ) {
    return this.agent.history(libraryOwnerIdOf(p), id, q, p.canViewPrivate);
  }

  @Get('requests/:id')
  detail(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.agent.detail(libraryOwnerIdOf(p), id, p.canViewPrivate);
  }

  @Post('requests/:id/items/:itemId/review')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: EagleOperationSummaryResponseDto })
  @UseGuards(BrowserOriginGuard)
  reviewItem(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
    @Body() dto: ReviewLibraryAgentItemDto,
  ) {
    return this.operations.enqueueCommand(p, {
      type: 'LIBRARY_AGENT_REVIEW',
      payload: libraryCommandPayload({ requestId: id, itemId, ...dto }),
    });
  }

  @Post('requests/:id/items/:itemId/undo')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: EagleOperationSummaryResponseDto })
  @UseGuards(BrowserOriginGuard)
  undo(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('itemId', new ParseUUIDPipe({ version: '4' })) itemId: string,
  ) {
    return this.operations.enqueueCommand(p, {
      type: 'LIBRARY_AGENT_UNDO',
      payload: { requestId: id, itemId },
    });
  }
}
