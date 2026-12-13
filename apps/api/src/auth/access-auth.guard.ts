import { BrowserOriginGuard } from './browser-origin.guard';
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { LIBRARY_MODE } from '../eagle/library-mode';
import { ACCESS_COOKIE_NAME } from './auth.constants';
import type { AuthPrincipal } from './auth.types';
import { PrivacyVisibilityService } from './privacy-visibility.service';
import { SessionTokenService } from './session-token.service';

type AuthenticatedRequest = Request & { user?: AuthPrincipal };

@Injectable()
export class AccessAuthGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionTokenService,
    private readonly privacyVisibility: PrivacyVisibilityService,
    private readonly browserOrigin: BrowserOriginGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<true> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization?.trim() ?? '';
    if (authorization.toLowerCase().startsWith('bearer ')) {
      throw new UnauthorizedException('不支持外部连接令牌认证，请使用浏览器登录会话。');
    }
    const token = request.cookies?.[ACCESS_COOKIE_NAME] as string | undefined;
    if (!token) throw new UnauthorizedException('缺少登录状态。');
    request.user = await this.sessions.verifyAccessToken(token);
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method))
      this.browserOrigin.canActivate(context);
    const mode = Reflect.getMetadata(LIBRARY_MODE, context.getClass?.() ?? Object) as unknown;
    if (mode !== 'MATERIAL') {
      // Unknown routes must not inherit the material unlock; asset controllers declare their mode.
      request.user.canViewPrivate = false;
      request.user.privacyVisibleUntil = null;
      return true;
    }
    const visibleUntil = await this.privacyVisibility.readGrant(request.user.sub, request, mode);
    request.user.canViewPrivate = visibleUntil !== null;
    request.user.privacyVisibleUntil = visibleUntil?.toISOString() ?? null;
    return true;
  }
}
