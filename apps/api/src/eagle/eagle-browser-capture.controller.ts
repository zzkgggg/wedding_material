import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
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
import { InitiateEagleBrowserCaptureDto } from './eagle-browser-capture.dto';
import { EagleBrowserCaptureService } from './eagle-browser-capture.service';
import { CompleteEagleUploadDto } from './eagle-upload.dto';

@ApiTags('eagle-browser-captures')
@ApiCookieAuth()
@SetMetadata(LIBRARY_MODE, 'MATERIAL')
@Controller('eagle/browser-captures')
@UseGuards(AccessAuthGuard, BrowserPrincipalGuard)
export class EagleBrowserCaptureController {
  constructor(private readonly captures: EagleBrowserCaptureService) {}

  @Post()
  @UseGuards(BrowserOriginGuard)
  initiate(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() input: InitiateEagleBrowserCaptureDto,
  ) {
    return this.captures.initiate(libraryOwnerIdOf(principal), input, principal.sub);
  }

  @Get(':clientCaptureId')
  get(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('clientCaptureId', new ParseUUIDPipe({ version: '4' })) clientCaptureId: string,
  ) {
    return this.captures.get(libraryOwnerIdOf(principal), clientCaptureId);
  }

  @Post(':clientCaptureId/parts/:partNumber')
  @UseGuards(BrowserOriginGuard)
  presignPart(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('clientCaptureId', new ParseUUIDPipe({ version: '4' })) clientCaptureId: string,
    @Param('partNumber', ParseIntPipe) partNumber: number,
  ) {
    return this.captures.presignPart(libraryOwnerIdOf(principal), clientCaptureId, partNumber);
  }

  @Get(':clientCaptureId/parts')
  listParts(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('clientCaptureId', new ParseUUIDPipe({ version: '4' })) clientCaptureId: string,
  ) {
    return this.captures.listParts(libraryOwnerIdOf(principal), clientCaptureId);
  }

  @Post(':clientCaptureId/complete')
  @UseGuards(BrowserOriginGuard)
  complete(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('clientCaptureId', new ParseUUIDPipe({ version: '4' })) clientCaptureId: string,
    @Body() input: CompleteEagleUploadDto,
  ) {
    return this.captures.complete(libraryOwnerIdOf(principal), clientCaptureId, input);
  }

  @Delete(':clientCaptureId')
  @UseGuards(BrowserOriginGuard)
  abort(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('clientCaptureId', new ParseUUIDPipe({ version: '4' })) clientCaptureId: string,
  ) {
    return this.captures.abort(libraryOwnerIdOf(principal), clientCaptureId);
  }
}
