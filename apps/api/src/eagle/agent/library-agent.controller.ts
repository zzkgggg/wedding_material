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
import { PatScopeGuard } from '../../auth/pat-scope.guard';
import { BrowserPrincipalGuard } from '../../auth/browser-principal.guard';
import { BrowserOriginGuard } from '../../auth/browser-origin.guard';
import { RequirePatScopes } from '../../auth/required-scopes';
import { CurrentPrincipal } from '../../auth/current-principal.decorator';
import type { AuthPrincipal } from '../../auth/auth.types';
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
@UseGuards(AccessAuthGuard, PatScopeGuard)
@RequirePatScopes('agent:read')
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
    return this.agent.instructions(p.sub);
  }

  @Put('instructions')
  @UseGuards(BrowserPrincipalGuard, BrowserOriginGuard)
  saveInstructions(
    @CurrentPrincipal() p: AuthPrincipal,
    @Body() dto: UpdateLibraryAgentInstructionsDto,
  ) {
    return this.agent.saveInstructions(p.sub, dto);
  }

  @Get('assets')
  assets(@CurrentPrincipal() p: AuthPrincipal, @Query() q: LibraryAgentQueryDto) {
    return this.agent.assets(p.sub, q, p.canViewPrivate);
  }

  @Get('assets/:id/preview')
  async preview(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rendition = await this.agent.preview(p.sub, id, p.canViewPrivate);
    const media = await this.media.getRendition(p.sub, id, rendition, undefined, p.canViewPrivate);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(media.stream!, safeMediaResponse(media.mimeType, media.fileName));
  }

  @Get('requests')
  requests(@CurrentPrincipal() p: AuthPrincipal, @Query() q: LibraryAgentQueryDto) {
    return this.agent.requests(p.sub, q, p.canViewPrivate);
  }

  @Post('requests')
  @RequirePatScopes('agent:read', 'agent:suggest')
  submitRequest(@CurrentPrincipal() p: AuthPrincipal, @Body() dto: SubmitLibraryAgentRequestDto) {
    return this.agent.submitRequest(p.sub, dto, p.canViewPrivate);
  }

  @Post('requests/:id/review')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: EagleOperationSummaryResponseDto })
  @UseGuards(BrowserPrincipalGuard, BrowserOriginGuard)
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
  @UseGuards(BrowserPrincipalGuard, BrowserOriginGuard)
  cancel(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.agent.cancel(p.sub, id, p.canViewPrivate);
  }

  @Get('requests/by-number/:number')
  detailByNumber(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('number', ParseIntPipe) number: number,
  ) {
    return this.agent.detailByNumber(p.sub, number, p.canViewPrivate);
  }

  @Get('requests/:id/history')
  history(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() q: LibraryAgentQueryDto,
  ) {
    return this.agent.history(p.sub, id, q, p.canViewPrivate);
  }

  @Get('requests/:id')
  detail(
    @CurrentPrincipal() p: AuthPrincipal,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.agent.detail(p.sub, id, p.canViewPrivate);
  }

  @Post('requests/:id/items/:itemId/review')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: EagleOperationSummaryResponseDto })
  @UseGuards(BrowserPrincipalGuard, BrowserOriginGuard)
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
  @UseGuards(BrowserPrincipalGuard, BrowserOriginGuard)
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
