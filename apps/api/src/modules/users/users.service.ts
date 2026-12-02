import {
  BadRequestException,
  ConflictException,
  Global,
  Injectable,
  Module,
  NotFoundException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Patch } from '@nestjs/common';
import { User, UserRole } from '@prisma/client';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { CacheService } from '../../common/cache/cache.service';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { decodeCursor, encodeCursor, PaginatedResult } from '../../common/dto/pagination.dto';
import { UsersRepository } from './users.repository';

export interface SafeUserDto {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
}

export class UpdateProfileDto {
  @ApiProperty({ example: 'Ada Lovelace', minLength: 2, maxLength: 100 })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  displayName: string;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly usersRepo: UsersRepository,
    private readonly cache: CacheService,
  ) {}

  toSafeUser(user: User): SafeUserDto {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      isActive: user.isActive,
      emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
      createdAt: user.createdAt.toISOString(),
    };
  }

  async findEntityById(id: string): Promise<User | null> {
    return this.usersRepo.findById(id);
  }

  async findEntityByEmail(email: string): Promise<User | null> {
    return this.usersRepo.findByEmail(email);
  }

  async createMember(data: {
    email: string;
    passwordHash: string;
    displayName: string;
  }): Promise<User> {
    return this.usersRepo.create(data);
  }

  async getProfile(userId: string): Promise<SafeUserDto> {
    const user = await this.usersRepo.findById(userId);
    if (!user) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found' });
    }
    return this.toSafeUser(user);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<SafeUserDto> {
    const user = await this.usersRepo.updateDisplayName(userId, dto.displayName);
    return this.toSafeUser(user);
  }

  async updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.usersRepo.updatePasswordHash(userId, passwordHash);
  }

  async markEmailVerified(userId: string): Promise<SafeUserDto> {
    const user = await this.usersRepo.markEmailVerified(userId);
    return this.toSafeUser(user);
  }

  async isUserActiveCached(userId: string): Promise<boolean> {
    const cacheKey = `user:active:${userId}`;
    const cached = await this.cache.get(cacheKey);
    if (cached !== null) {
      return cached === '1';
    }
    const user = await this.usersRepo.findById(userId);
    const active = Boolean(user && user.isActive);
    await this.cache.set(cacheKey, active ? '1' : '0', 60);
    return active;
  }

  async invalidateActiveCache(userId: string): Promise<void> {
    await this.cache.del(`user:active:${userId}`);
  }

  async countNewMembersSince(since: Date): Promise<number> {
    return this.usersRepo.countNewMembersSince(since);
  }

  async listUsersForAdmin(query: {
    q?: string;
    role?: UserRole;
    isActive?: boolean;
    limit?: number;
    cursor?: string;
  }): Promise<PaginatedResult<SafeUserDto>> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const decoded = decodeCursor<{ createdAt: string; id: string }>(query.cursor);

    const rows = await this.usersRepo.listForAdmin({
      q: query.q,
      role: query.role,
      isActive: query.isActive,
      limit,
      cursorCreatedAt: decoded?.createdAt ? new Date(decoded.createdAt) : undefined,
      cursorId: decoded?.id,
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    return {
      // Strictly SafeUserDto: admins never see reading history, bookmarks, highlights, or notes
      data: items.map((u) => this.toSafeUser(u)),
      meta: {
        nextCursor:
          hasMore && last
            ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
            : null,
      },
    };
  }

  async setUserStatusByAdmin(params: {
    actorId: string;
    targetUserId: string;
    isActive: boolean;
  }): Promise<{ before: SafeUserDto; after: SafeUserDto }> {
    if (params.actorId === params.targetUserId && !params.isActive) {
      throw new BadRequestException({
        code: 'SELF_DISABLE_FORBIDDEN',
        message: 'Admins cannot disable their own account',
      });
    }

    const target = await this.usersRepo.findById(params.targetUserId);
    if (!target) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found' });
    }

    if (target.role === UserRole.admin && target.isActive && !params.isActive) {
      const adminCount = await this.usersRepo.countActiveAdmins();
      if (adminCount <= 1) {
        throw new ConflictException({
          code: 'LAST_ADMIN_PROTECTED',
          message: 'Cannot disable the last active admin',
        });
      }
    }

    const updated = await this.usersRepo.updateStatus(params.targetUserId, params.isActive);
    await this.invalidateActiveCache(params.targetUserId);

    return {
      before: this.toSafeUser(target),
      after: this.toSafeUser(updated),
    };
  }

  async setUserRoleByAdmin(params: {
    actorId: string;
    targetUserId: string;
    role: UserRole;
  }): Promise<{ before: SafeUserDto; after: SafeUserDto }> {
    if (params.actorId === params.targetUserId && params.role !== UserRole.admin) {
      throw new BadRequestException({
        code: 'SELF_DEMOTE_FORBIDDEN',
        message: 'Admins cannot demote themselves',
      });
    }

    const target = await this.usersRepo.findById(params.targetUserId);
    if (!target) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found' });
    }

    if (target.role === UserRole.admin && params.role !== UserRole.admin) {
      const adminCount = await this.usersRepo.countActiveAdmins();
      if (adminCount <= 1) {
        throw new ConflictException({
          code: 'LAST_ADMIN_PROTECTED',
          message: 'Cannot demote the last active admin',
        });
      }
    }

    const updated = await this.usersRepo.updateRole(params.targetUserId, params.role);
    return {
      before: this.toSafeUser(target),
      after: this.toSafeUser(updated),
    };
  }
}

@ApiTags('me')
@ApiBearerAuth()
@Controller('me')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'Get current authenticated member profile' })
  async getMe(@CurrentUser() user: AuthenticatedUser): Promise<SafeUserDto> {
    return this.usersService.getProfile(user.sub);
  }

  @Patch()
  @ApiOperation({ summary: 'Update current member display name' })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<SafeUserDto> {
    return this.usersService.updateProfile(user.sub, dto);
  }
}

@Global()
@Module({
  controllers: [UsersController],
  providers: [UsersRepository, UsersService],
  exports: [UsersService],
})
export class UsersModule {}
