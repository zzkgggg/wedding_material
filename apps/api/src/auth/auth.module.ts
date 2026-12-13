import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AccessAuthGuard } from './access-auth.guard';
import { AdminGuard } from './admin.guard';
import { BrowserOriginGuard } from './browser-origin.guard';
import { BrowserPrincipalGuard } from './browser-principal.guard';
import { BrowserSessionService } from './browser-session.service';
import { LibraryWorkspaceOwnerService } from './library-workspace-owner.service';
import { PasswordService } from './password.service';
import { PrivacyVisibilityService } from './privacy-visibility.service';
import { SessionTokenService } from './session-token.service';
import { DeploymentIdentityService } from './deployment-identity.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        verifyOptions: { algorithms: ['HS256'] },
        signOptions: {
          algorithm: 'HS256',
          expiresIn: config.getOrThrow<number>('ACCESS_TOKEN_TTL_SECONDS'),
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AccessAuthGuard,
    AdminGuard,
    BrowserOriginGuard,
    BrowserPrincipalGuard,
    BrowserSessionService,
    LibraryWorkspaceOwnerService,
    PasswordService,
    PrivacyVisibilityService,
    SessionTokenService,
    DeploymentIdentityService,
  ],
  exports: [
    AccessAuthGuard,
    AdminGuard,
    BrowserOriginGuard,
    BrowserPrincipalGuard,
    LibraryWorkspaceOwnerService,
    PrivacyVisibilityService,
    PasswordService,
    SessionTokenService,
  ],
})
export class AuthModule {}
