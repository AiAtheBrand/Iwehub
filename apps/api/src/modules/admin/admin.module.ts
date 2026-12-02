import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CursorPaginationDto } from '../../common/dto/pagination.dto';
import { AuthModule } from '../auth/auth.module';
import { AuthorsModule, AuthorsService, ListAuthorsQueryDto } from '../authors/authors.module';
import { CategoriesModule } from '../categories/categories.module';
import { ReviewsModule } from '../reviews/reviews.module';
import {
  AdminAuditLogsQueryDto,
  AdminListBooksQueryDto,
  AdminListUsersQueryDto,
  BulkBooksActionDto,
  CheckDuplicateBookQueryDto,
  ConfirmBookFileDto,
  CreateAdminBookDto,
  CreateAuthorAdminDto,
  CreateCategoryDto,
  DeleteCategoryQueryDto,
  MergeCategoryDto,
  ModerateReviewDto,
  PresignBookFileDto,
  UpdateAdminBookDto,
  UpdateCategoryDto,
  UpdateUserRoleDto,
  UpdateUserStatusDto,
} from './admin.dto';
import { AdminRepository } from './admin.repository';
import { AdminService } from './admin.service';

// Guard the entire `/api/v1/admin` prefix with `@Roles(UserRole.admin)`
@ApiTags('admin')
@ApiBearerAuth()
@Roles(UserRole.admin)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly authorsService: AuthorsService,
  ) {}

  @Get('stats')
  @ApiOperation({ summary: 'Dashboard statistics and recent admin activity' })
  async getStats() {
    return this.adminService.getDashboardStats();
  }

  @Get('books/check-duplicate')
  @ApiOperation({ summary: 'Check duplicate ISBN or title+author before saving' })
  async checkDuplicate(@Query() query: CheckDuplicateBookQueryDto) {
    return this.adminService.checkDuplicateBook(query);
  }

  @Get('books')
  @ApiOperation({ summary: 'List books for admin catalog management' })
  async listBooks(@Query() query: AdminListBooksQueryDto) {
    return this.adminService.listBooks(query);
  }

  @Post('books')
  @ApiOperation({ summary: 'Create a new draft book' })
  async createBook(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Body() dto: CreateAdminBookDto,
  ) {
    return this.adminService.createBook(user.sub, ip || 'unknown', dto);
  }

  @Post('books/bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bulk publish, unpublish, recategorize, or soft-delete books' })
  async bulkAction(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Body() dto: BulkBooksActionDto,
  ) {
    return this.adminService.bulkAction(user.sub, ip || 'unknown', dto);
  }

  @Get('books/:id')
  @ApiOperation({ summary: 'Get book detail for admin editor' })
  async getBook(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getBook(id);
  }

  @Patch('books/:id')
  @ApiOperation({ summary: 'Update book metadata, authors, or categories' })
  async updateBook(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdminBookDto,
  ) {
    return this.adminService.updateBook(user.sub, ip || 'unknown', id, dto);
  }

  @Delete('books/:id')
  @ApiOperation({ summary: 'Soft-delete book into Trash for 30 days' })
  async deleteBook(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.adminService.softDeleteBook(user.sub, ip || 'unknown', id);
  }

  @Post('books/:id/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Publish book once file is verified and required metadata is present' })
  async publishBook(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.adminService.publishBook(user.sub, ip || 'unknown', id);
  }

  @Post('books/:id/unpublish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move published book back to draft' })
  async unpublishBook(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.adminService.unpublishBook(user.sub, ip || 'unknown', id);
  }

  @Post('books/:id/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore soft-deleted book from Trash' })
  async restoreBook(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.adminService.restoreBook(user.sub, ip || 'unknown', id);
  }

  @Delete('books/:id/purge')
  @ApiOperation({ summary: 'Permanently purge soft-deleted book and storage objects immediately' })
  async purgeBook(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.adminService.purgeBookNow(user.sub, ip || 'unknown', id);
  }

  @Post('books/:id/files/presign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Generate 5-minute presigned PUT URL for book file upload' })
  async presignFile(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PresignBookFileDto,
  ) {
    return this.adminService.presignBookUpload(user.sub, ip || 'unknown', id, dto);
  }

  @Post('books/:id/files/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm book file upload and start virus + magic-byte verification' })
  async confirmFile(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmBookFileDto,
  ) {
    return this.adminService.confirmBookUpload(user.sub, ip || 'unknown', id, dto);
  }

  @Post('books/:id/cover')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  @ApiOperation({ summary: 'Upload and re-encode book cover into 200/400/800 WebP thumbnails' })
  async uploadCover(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file?.buffer) {
      throw new BadRequestException({
        code: 'MISSING_COVER_FILE',
        message: 'Cover image file is required',
      });
    }
    return this.adminService.uploadBookCover(user.sub, ip || 'unknown', id, file.buffer);
  }

  @Get('trash')
  @ApiOperation({ summary: 'List soft-deleted books in Trash with days left until auto-purge' })
  async listTrash(@Query() query: CursorPaginationDto) {
    return this.adminService.listTrash(query.limit, query.cursor);
  }

  @Get('authors')
  @ApiOperation({ summary: 'List or search authors for book editor' })
  async listAuthors(@Query() query: ListAuthorsQueryDto) {
    return this.authorsService.list(query);
  }

  @Post('authors')
  @ApiOperation({ summary: 'Create author on the fly' })
  async createAuthor(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Body() dto: CreateAuthorAdminDto,
  ) {
    return this.adminService.createAuthor(user.sub, ip || 'unknown', dto);
  }

  @Get('categories')
  @ApiOperation({ summary: 'Get nested category tree for admin management' })
  async getCategories() {
    return this.adminService.getCategoriesTree();
  }

  @Post('categories')
  @ApiOperation({ summary: 'Create a category' })
  async createCategory(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Body() dto: CreateCategoryDto,
  ) {
    return this.adminService.createCategory(user.sub, ip || 'unknown', dto);
  }

  @Patch('categories/:id')
  @ApiOperation({ summary: 'Rename, reorder, or reparent a category' })
  async updateCategory(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.adminService.updateCategory(user.sub, ip || 'unknown', id, dto);
  }

  @Post('categories/:id/merge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Merge source category into target category' })
  async mergeCategory(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MergeCategoryDto,
  ) {
    return this.adminService.mergeCategory(
      user.sub,
      ip || 'unknown',
      id,
      dto.targetCategoryId,
    );
  }

  @Delete('categories/:id')
  @ApiOperation({ summary: 'Delete category (blocked if books exist unless moveToCategoryId set)' })
  async deleteCategory(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DeleteCategoryQueryDto,
  ) {
    return this.adminService.deleteCategory(
      user.sub,
      ip || 'unknown',
      id,
      query.moveToCategoryId,
    );
  }

  @Get('users')
  @ApiOperation({ summary: 'List and search user accounts (excludes private reading data)' })
  async listUsers(@Query() query: AdminListUsersQueryDto) {
    return this.adminService.listUsers(query);
  }

  @Patch('users/:id/status')
  @ApiOperation({ summary: 'Enable or disable a user account' })
  async updateUserStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.adminService.updateUserStatus(user.sub, ip || 'unknown', id, dto);
  }

  @Patch('users/:id/role')
  @ApiOperation({ summary: 'Promote or demote user role (audit-logged)' })
  async updateUserRole(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserRoleDto,
  ) {
    return this.adminService.updateUserRole(user.sub, ip || 'unknown', id, dto);
  }

  @Post('reviews/:id/hide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft-hide or unhide an abusive review' })
  async moderateReview(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModerateReviewDto,
  ) {
    return this.adminService.moderateReview(user.sub, ip || 'unknown', id, dto);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Filterable read-only admin audit log' })
  async listAuditLogs(@Query() query: AdminAuditLogsQueryDto) {
    return this.adminService.listAuditLogs(query);
  }
}

@Module({
  imports: [AuthModule, AuthorsModule, CategoriesModule, ReviewsModule],
  controllers: [AdminController],
  providers: [AdminRepository, AdminService],
})
export class AdminModule {}
