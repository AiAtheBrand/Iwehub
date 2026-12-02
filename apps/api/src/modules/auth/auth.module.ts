import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Ip,
  Module,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { AppConfigService } from '../../config/config.module';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
  SignupDto,
  VerifyEmailDto,
} from './auth.dto';
import { AuthRepository } from './auth.repository';
import { AuthService, REFRESH_COOKIE_NAME } from './auth.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: AppConfigService,
  ) {}

  private setRefreshCookie(res: Response, rawToken: string, isAdmin: boolean): void {
    const maxAgeMs = isAdmin
      ? this.config.env.ADMIN_SESSION_IDLE_MINUTES * 60 * 1000
      : this.config.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

    res.cookie(REFRESH_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: this.config.env.COOKIE_SECURE || this.config.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: maxAgeMs,
    });
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: this.config.env.COOKIE_SECURE || this.config.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth',
    });
  }

  @Public()
  @Post('signup')
  @ApiOperation({ summary: 'Register a new member account' })
  async signup(
    @Body() dto: SignupDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.signup(dto, ip || 'unknown');
    this.setRefreshCookie(res, session.rawRefreshToken, session.user.role === 'admin');
    return {
      accessToken: session.accessToken,
      user: session.user,
      ...(session.verificationToken ? { verificationToken: session.verificationToken } : {}),
    };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate with email and password' })
  async login(
    @Body() dto: LoginDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.login(dto, ip || 'unknown');
    this.setRefreshCookie(res, session.rawRefreshToken, session.user.role === 'admin');
    return {
      accessToken: session.accessToken,
      user: session.user,
    };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate refresh token cookie and issue a fresh access token' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawCookie = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    const csrfHeader = req.headers['x-csrf-protection'] as string | undefined;

    try {
      const session = await this.authService.refresh(rawCookie, csrfHeader);
      this.setRefreshCookie(res, session.rawRefreshToken, session.user.role === 'admin');
      return {
        accessToken: session.accessToken,
        user: session.user,
      };
    } catch (err) {
      this.clearRefreshCookie(res);
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke current token family and clear refresh cookie' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawCookie = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    const csrfHeader = req.headers['x-csrf-protection'] as string | undefined;
    await this.authService.logout(rawCookie, csrfHeader);
    this.clearRefreshCookie(res);
    return { loggedOut: true };
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change password and revoke all active sessions' })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.changePassword(user.sub, dto);
    this.clearRefreshCookie(res);
    return { updated: true };
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset instructions' })
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Ip() ip: string) {
    return this.authService.forgotPassword(dto, ip || 'unknown');
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password with token and revoke all sessions' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    await this.authService.resetPassword(dto);
    return { reset: true };
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify member email address' })
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    const user = await this.authService.verifyEmail(dto);
    return { user };
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Issue a new email verification token for the current member' })
  async resendVerification(@CurrentUser() user: AuthenticatedUser) {
    const token = await this.authService.issueVerificationToken(user.sub);
    return {
      sent: true,
      ...(this.config.env.NODE_ENV !== 'production' ? { verificationToken: token } : {}),
    };
  }
}

@Module({
  imports: [JwtModule.register({ global: true })],
  controllers: [AuthController],
  providers: [AuthRepository, AuthService],
  exports: [AuthService],
})
export class AuthModule {}
