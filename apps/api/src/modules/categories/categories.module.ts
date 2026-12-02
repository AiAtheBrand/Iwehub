import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Ip,
  Module,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Category } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SearchCatalogQueryDto, SearchModule, SearchService } from '../search/search.module';

function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface CategoryTreeNode {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  sortOrder: number;
  bookCount: number;
  children: CategoryTreeNode[];
}

@Injectable()
export class CategoriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findAllWithCounts() {
    return this.prisma.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        _count: {
          select: {
            books: {
              where: {
                book: {
                  deletedAt: null,
                  status: 'published',
                },
              },
            },
          },
        },
      },
    });
  }

  async findAllForAdmin() {
    return this.prisma.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        _count: {
          select: {
            books: {
              where: {
                book: {
                  deletedAt: null,
                },
              },
            },
          },
        },
      },
    });
  }

  async findById(id: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { id } });
  }

  async findBySlug(slug: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { slug } });
  }

  async create(data: {
    name: string;
    slug: string;
    parentId?: string | null;
    sortOrder?: number;
  }): Promise<Category> {
    return this.prisma.category.create({
      data: {
        name: data.name.trim(),
        slug: data.slug,
        parentId: data.parentId ?? null,
        sortOrder: data.sortOrder ?? 0,
      },
    });
  }

  async update(
    id: string,
    data: { name?: string; slug?: string; parentId?: string | null; sortOrder?: number },
  ): Promise<Category> {
    return this.prisma.category.update({
      where: { id },
      data,
    });
  }

  async countLinkedBooks(categoryId: string): Promise<number> {
    return this.prisma.bookCategory.count({
      where: {
        categoryId,
        book: { deletedAt: null },
      },
    });
  }

  async moveBooksAndDelete(sourceCategoryId: string, targetCategoryId?: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (targetCategoryId) {
        const sourceLinks = await tx.bookCategory.findMany({
          where: { categoryId: sourceCategoryId },
        });
        for (const link of sourceLinks) {
          await tx.bookCategory.upsert({
            where: {
              bookId_categoryId: {
                bookId: link.bookId,
                categoryId: targetCategoryId,
              },
            },
            update: {},
            create: {
              bookId: link.bookId,
              categoryId: targetCategoryId,
            },
          });
        }
      }
      await tx.bookCategory.deleteMany({ where: { categoryId: sourceCategoryId } });
      await tx.category.updateMany({
        where: { parentId: sourceCategoryId },
        data: { parentId: targetCategoryId ?? null },
      });
      await tx.category.delete({ where: { id: sourceCategoryId } });
    });
  }
}

@Injectable()
export class CategoriesService {
  constructor(
    private readonly categoriesRepo: CategoriesRepository,
    private readonly searchService: SearchService,
  ) {}

  private buildTree(
    rows: Array<Category & { _count: { books: number } }>,
  ): CategoryTreeNode[] {
    const nodeMap = new Map<string, CategoryTreeNode>();
    for (const row of rows) {
      nodeMap.set(row.id, {
        id: row.id,
        name: row.name,
        slug: row.slug,
        parentId: row.parentId,
        sortOrder: row.sortOrder,
        bookCount: row._count.books,
        children: [],
      });
    }

    const roots: CategoryTreeNode[] = [];
    for (const node of nodeMap.values()) {
      if (node.parentId && nodeMap.has(node.parentId)) {
        nodeMap.get(node.parentId)!.children.push(node);
      } else {
        roots.push(node);
      }
    }
    return roots;
  }

  async getPublicTree(): Promise<{ data: CategoryTreeNode[] }> {
    const rows = await this.categoriesRepo.findAllWithCounts();
    return { data: this.buildTree(rows) };
  }

  async getAdminTree(): Promise<{ data: CategoryTreeNode[] }> {
    const rows = await this.categoriesRepo.findAllForAdmin();
    return { data: this.buildTree(rows) };
  }

  async getBooksByCategorySlug(slug: string, query: SearchCatalogQueryDto, ip: string) {
    const category = await this.categoriesRepo.findBySlug(slug);
    if (!category) {
      throw new NotFoundException({
        code: 'CATEGORY_NOT_FOUND',
        message: 'Category not found',
      });
    }

    const result = await this.searchService.search({ ...query, category: slug }, ip);
    return {
      category: {
        id: category.id,
        name: category.name,
        slug: category.slug,
      },
      ...result,
    };
  }

  async createForAdmin(input: {
    name: string;
    slug?: string;
    parentId?: string | null;
    sortOrder?: number;
  }): Promise<Category> {
    const computedSlug = slugify(input.slug || input.name);
    if (!computedSlug) {
      throw new BadRequestException({
        code: 'INVALID_SLUG',
        message: 'Category name or slug must contain alphanumeric characters',
      });
    }

    const existing = await this.categoriesRepo.findBySlug(computedSlug);
    if (existing) {
      throw new ConflictException({
        code: 'CATEGORY_SLUG_EXISTS',
        message: `A category with slug "${computedSlug}" already exists`,
      });
    }

    if (input.parentId) {
      const parent = await this.categoriesRepo.findById(input.parentId);
      if (!parent) {
        throw new NotFoundException({
          code: 'PARENT_CATEGORY_NOT_FOUND',
          message: 'Parent category does not exist',
        });
      }
    }

    return this.categoriesRepo.create({
      name: input.name,
      slug: computedSlug,
      parentId: input.parentId,
      sortOrder: input.sortOrder,
    });
  }

  async updateForAdmin(
    id: string,
    input: { name?: string; slug?: string; parentId?: string | null; sortOrder?: number },
  ): Promise<{ before: Category; after: Category }> {
    const existing = await this.categoriesRepo.findById(id);
    if (!existing) {
      throw new NotFoundException({ code: 'CATEGORY_NOT_FOUND', message: 'Category not found' });
    }

    if (input.parentId === id) {
      throw new BadRequestException({
        code: 'INVALID_PARENT',
        message: 'A category cannot be its own parent',
      });
    }

    let nextSlug: string | undefined;
    if (input.slug) {
      nextSlug = slugify(input.slug);
      const conflict = await this.categoriesRepo.findBySlug(nextSlug);
      if (conflict && conflict.id !== id) {
        throw new ConflictException({
          code: 'CATEGORY_SLUG_EXISTS',
          message: `Slug "${nextSlug}" is already in use`,
        });
      }
    }

    const updated = await this.categoriesRepo.update(id, {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
      ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    });

    return { before: existing, after: updated };
  }

  async mergeForAdmin(sourceId: string, targetId: string): Promise<{ before: Category; target: Category }> {
    if (sourceId === targetId) {
      throw new BadRequestException({
        code: 'INVALID_MERGE',
        message: 'Cannot merge a category into itself',
      });
    }

    const [source, target] = await Promise.all([
      this.categoriesRepo.findById(sourceId),
      this.categoriesRepo.findById(targetId),
    ]);

    if (!source || !target) {
      throw new NotFoundException({
        code: 'CATEGORY_NOT_FOUND',
        message: 'Source or target category not found',
      });
    }

    await this.categoriesRepo.moveBooksAndDelete(sourceId, targetId);
    return { before: source, target };
  }

  async deleteForAdmin(id: string, moveToCategoryId?: string): Promise<Category> {
    const existing = await this.categoriesRepo.findById(id);
    if (!existing) {
      throw new NotFoundException({ code: 'CATEGORY_NOT_FOUND', message: 'Category not found' });
    }

    const bookCount = await this.categoriesRepo.countLinkedBooks(id);
    if (bookCount > 0 && !moveToCategoryId) {
      throw new ConflictException({
        code: 'CATEGORY_HAS_BOOKS',
        message: `Category "${existing.name}" still contains ${bookCount} book(s). Move or merge them before deleting.`,
        details: { bookCount },
      });
    }

    if (moveToCategoryId) {
      if (moveToCategoryId === id) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_CATEGORY',
          message: 'Target category must be different from the deleted category',
        });
      }
      const target = await this.categoriesRepo.findById(moveToCategoryId);
      if (!target) {
        throw new NotFoundException({
          code: 'TARGET_CATEGORY_NOT_FOUND',
          message: 'Target category for moving books was not found',
        });
      }
    }

    await this.categoriesRepo.moveBooksAndDelete(id, moveToCategoryId);
    return existing;
  }
}

@ApiTags('categories')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Get nested public category tree with published book counts' })
  async getTree() {
    return this.categoriesService.getPublicTree();
  }

  @Public()
  @Get(':slug/books')
  @ApiOperation({ summary: 'Browse published books in a category' })
  async getCategoryBooks(
    @Param('slug') slug: string,
    @Query() query: SearchCatalogQueryDto,
    @Ip() ip: string,
  ) {
    return this.categoriesService.getBooksByCategorySlug(slug, query, ip || 'unknown');
  }
}

@Module({
  imports: [SearchModule],
  controllers: [CategoriesController],
  providers: [CategoriesRepository, CategoriesService],
  exports: [CategoriesService],
})
export class CategoriesModule {}
