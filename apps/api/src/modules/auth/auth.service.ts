import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { CacheService } from '../../common/cache/cache.service';
import { AppConfigService } from '../../config/config.module';
import { SafeUserDto, UsersService } from '../users/users.service';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
  SignupDto,
  VerifyEmailDto,
} from './auth.dto';
import { AuthRepository } from './auth.repository';
import { isCommonPassword } from './common-passwords';

export const REFRESH_COOKIE_NAME = 'iwehub_rt';

export interface AuthSessionResult {
  accessToken: string;
  user: SafeUserDto;
  rawRefreshToken: string;
  verificationToken?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly authRepo: AuthRepository,
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly config: AppConfigService,
    private readonly cache: CacheService,
  ) {}

  private hashToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  private assertStrongPassword(password: string): void {
    if (password.length < 10) {
      throw new BadRequestException({
        code: 'WEAK_PASSWORD',
        message: 'Password must be at least 10 characters long',
      });
    }
    if (isCommonPassword(password)) {
      throw new BadRequestException({
        code: 'COMMON_PASSWORD',
        message: 'Password is too common; please choose a stronger passphrase',
      });
    }
  }

  private async checkRateLimit(bucket: string, limit: number, windowSeconds: number): Promise<void> {
    const count = await this.cache.incrWithTtl(`rl:${bucket}`, windowSeconds);
    if (count > limit) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many attempts. Please wait before trying again.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async createSession(user: User, familyId?: string): Promise<AuthSessionResult> {
    // Access token contains sub and role ONLY per auth-rbac skill
    const accessToken = await this.jwtService.signAsync(
      { sub: user.id, role: user.role },
      {
        secret: this.config.env.JWT_ACCESS_SECRET,
        expiresIn: this.config.env.JWT_ACCESS_TTL_SECONDS,
      },
    );

    // 256-bit random refresh token stored hashed in refresh_tokens
    const rawRefreshToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(rawRefreshToken);
    const activeFamilyId = familyId ?? randomUUID();

    // Shorter lifetime / idle ceiling for admin sessions
    const ttlMs =
      user.role === UserRole.admin
        ? this.config.env.ADMIN_SESSION_IDLE_MINUTES * 60 * 1000
        : this.config.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

    await this.authRepo.createRefreshToken({
      userId: user.id,
      tokenHash,
      familyId: activeFamilyId,
      expiresAt: new Date(Date.now() + ttlMs),
    });

    return {
      accessToken,
      user: this.usersService.toSafeUser(user),
      rawRefreshToken,
    };
  }

  async signup(dto: SignupDto, ip: string): Promise<AuthSessionResult> {
    await this.checkRateLimit(`signup:ip:${ip}`, 10, 300);
    this.assertStrongPassword(dto.password);

    const normalizedEmail = dto.email.toLowerCase().trim();
    const existing = await this.usersService.findEntityByEmail(normalizedEmail);
    if (existing) {
      throw new ConflictException({
        code: 'EMAIL_TAKEN',
        message: 'An account with this email already exists',
      });
    }

    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    const user = await this.usersService.createMember({
      email: normalizedEmail,
      passwordHash,
      displayName: dto.displayName,
    });

    const session = await this.createSession(user);
    const verificationToken = await this.issueVerificationToken(user.id);

    return {
      ...session,
      ...(this.config.env.NODE_ENV !== 'production' ? { verificationToken } : {}),
    };
  }

  async login(dto: LoginDto, ip: string): Promise<AuthSessionResult> {
    const normalizedEmail = dto.email.toLowerCase().trim();
    await this.checkRateLimit(`login:ip:${ip}`, 15, 300);
    await this.checkRateLimit(`login:acct:${normalizedEmail}`, 8, 300);

    const user = await this.usersService.findEntityByEmail(normalizedEmail);
    if (!user || !user.isActive) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
    }

    const valid = await argon2.verify(user.passwordHash, dto.password);
    if (!valid) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
    }

    return this.createSession(user);
  }

  async refresh(rawRefreshToken: string | undefined, csrfHeader: string | undefined): Promise<AuthSessionResult> {
    if (!csrfHeader) {
      throw new ForbiddenException({
        code: 'CSRF_HEADER_REQUIRED',
        message: 'Missing required CSRF protection header',
      });
    }

    if (!rawRefreshToken) {
      throw new UnauthorizedException({
        code: 'MISSING_REFRESH_TOKEN',
        message: 'Refresh token cookie is missing',
      });
    }

    const tokenHash = this.hashToken(rawRefreshToken);
    const record = await this.authRepo.findByTokenHash(tokenHash);

    if (!record) {
      throw new UnauthorizedException({
        code: 'INVALID_REFRESH_TOKEN',
        message: 'Invalid refresh token',
      });
    }

    // Reuse detection: if an already-revoked token appears again, revoke the entire family
    if (record.revokedAt !== null) {
      await this.authRepo.revokeFamily(record.familyId);
      throw new UnauthorizedException({
        code: 'TOKEN_REUSE_DETECTED',
        message: 'Session invalidated due to token reuse',
      });
    }

    if (record.expiresAt.getTime() <= Date.now()) {
      await this.authRepo.revokeById(record.id);
      throw new UnauthorizedException({
        code: 'REFRESH_TOKEN_EXPIRED',
        message: 'Session has expired; please sign in again',
      });
    }

    const user = await this.usersService.findEntityById(record.userId);
    if (!user || !user.isActive) {
      await this.authRepo.revokeAllForUser(record.userId);
      throw new UnauthorizedException({
        code: 'ACCOUNT_DISABLED',
        message: 'Account is disabled or unavailable',
      });
    }

    // Rotate refresh token within the same family
    await this.authRepo.revokeById(record.id);
    return this.createSession(user, record.familyId);
  }

  async logout(rawRefreshToken: string | undefined, csrfHeader: string | undefined): Promise<void> {
    if (!csrfHeader) {
      throw new ForbiddenException({
        code: 'CSRF_HEADER_REQUIRED',
        message: 'Missing required CSRF protection header',
      });
    }
    if (!rawRefreshToken) return;

    const tokenHash = this.hashToken(rawRefreshToken);
    const record = await this.authRepo.findByTokenHash(tokenHash);
    if (record) {
      await this.authRepo.revokeFamily(record.familyId);
    }
  }

  async revokeAllUserSessions(userId: string): Promise<void> {
    await this.authRepo.revokeAllForUser(userId);
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    this.assertStrongPassword(dto.newPassword);
    const user = await this.usersService.findEntityById(userId);
    if (!user) {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'User not found' });
    }

    const valid = await argon2.verify(user.passwordHash, dto.currentPassword);
    if (!valid) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Current password is incorrect',
      });
    }

    const newHash = await argon2.hash(dto.newPassword, { type: argon2.argon2id });
    await this.usersService.updatePasswordHash(userId, newHash);
    // Revoke all refresh tokens on password change
    await this.authRepo.revokeAllForUser(userId);
  }

  async forgotPassword(dto: ForgotPasswordDto, ip: string): Promise<{ message: string; resetToken?: string }> {
    const normalizedEmail = dto.email.toLowerCase().trim();
    await this.checkRateLimit(`reset:ip:${ip}`, 10, 600);
    await this.checkRateLimit(`reset:acct:${normalizedEmail}`, 5, 600);

    const user = await this.usersService.findEntityByEmail(normalizedEmail);
    let rawToken: string | undefined;

    if (user && user.isActive) {
      rawToken = randomBytes(32).toString('base64url');
      const tokenHash = this.hashToken(rawToken);
      await this.cache.set(`pwdreset:${tokenHash}`, user.id, 1800);
    }

    return {
      message: 'If an account matches that email, password reset instructions have been sent.',
      ...(rawToken && this.config.env.NODE_ENV !== 'production' ? { resetToken: rawToken } : {}),
    };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    this.assertStrongPassword(dto.newPassword);
    const tokenHash = this.hashToken(dto.token);
    const key = `pwdreset:${tokenHash}`;
    const userId = await this.cache.get(key);

    if (!userId) {
      throw new BadRequestException({
        code: 'INVALID_RESET_TOKEN',
        message: 'Invalid or expired password reset token',
      });
    }

    await this.cache.del(key);
    const newHash = await argon2.hash(dto.newPassword, { type: argon2.argon2id });
    await this.usersService.updatePasswordHash(userId, newHash);
    await this.authRepo.revokeAllForUser(userId);
  }

  async issueVerificationToken(userId: string): Promise<string> {
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(rawToken);
    await this.cache.set(`verifyemail:${tokenHash}`, userId, 86400);
    return rawToken;
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<SafeUserDto> {
    const tokenHash = this.hashToken(dto.token);
    const key = `verifyemail:${tokenHash}`;
    const userId = await this.cache.get(key);
    if (!userId) {
      throw new BadRequestException({
        code: 'INVALID_VERIFICATION_TOKEN',
        message: 'Invalid or expired email verification token',
      });
    }
    await this.cache.del(key);
    return this.usersService.markEmailVerified(userId);
  }
}
