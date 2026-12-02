import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Author } from '@prisma/client';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Public } from '../../common/decorators/public.decorator';
import { CursorPaginationDto, decodeCursor, encodeCursor } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';

export class ListAuthorsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

@Injectable()
export class AuthorsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<Author | null> {
    return this.prisma.author.findUnique({ where: { id } });
  }

  async findByNameExact(name: string): Promise<Author | null> {
    return this.prisma.author.findFirst({
      where: { name: { equals: name.trim(), mode: 'insensitive' } },
    });
  }

  async create(data: { name: string; bio?: string | null }): Promise<Author> {
    return this.prisma.author.create({
      data: {
        name: data.name.trim(),
        bio: data.bio?.trim() || null,
      },
    });
  }

  async list(params: { q?: string; limit: number; cursorName?: string; cursorId?: string }) {
    return this.prisma.author.findMany({
      where: {
        ...(params.q ? { name: { contains: params.q.trim(), mode: 'insensitive' } } : {}),
        ...(params.cursorName && params.cursorId
          ? {
              OR: [
                { name: { gt: params.cursorName } },
                { name: params.cursorName, id: { gt: params.cursorId } },
              ],
            }
          : {}),
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: params.limit + 1,
    });
  }
}

@Injectable()
export class AuthorsService {
  constructor(private readonly authorsRepo: AuthorsRepository) {}

  async findOrCreateByName(name: string, bio?: string): Promise<Author> {
    const existing = await this.authorsRepo.findByNameExact(name);
    if (existing) return existing;
    return this.authorsRepo.create({ name, bio });
  }

  async createAuthor(data: { name: string; bio?: string }): Promise<Author> {
    const existing = await this.authorsRepo.findByNameExact(data.name);
    if (existing) return existing;
    return this.authorsRepo.create(data);
  }

  async list(query: ListAuthorsQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const decoded = decodeCursor<{ name: string; id: string }>(query.cursor);
    const rows = await this.authorsRepo.list({
      q: query.q,
      limit,
      cursorName: decoded?.name,
      cursorId: decoded?.id,
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    return {
      data: items.map((a) => ({
        id: a.id,
        name: a.name,
        bio: a.bio,
      })),
      meta: {
        nextCursor: hasMore && last ? encodeCursor({ name: last.name, id: last.id }) : null,
      },
    };
  }
}

@ApiTags('authors')
@Controller('authors')
export class AuthorsController {
  constructor(private readonly authorsService: AuthorsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List or search authors' })
  async list(@Query() query: ListAuthorsQueryDto) {
    return this.authorsService.list(query);
  }
}

@Module({
  controllers: [AuthorsController],
  providers: [AuthorsRepository, AuthorsService],
  exports: [AuthorsService],
})
export class AuthorsModule {}
