import { BullModule } from '@nestjs/bullmq';
import {
  Controller,
  DynamicModule,
  Get,
  Global,
  Module,
  OnApplicationBootstrap,
  Param,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppConfigService } from '../../config/config.module';
import { FILE_PROCESSING_QUEUE, FileProcessingWorker, FilesService } from './files.service';
import { StorageService } from './storage.service';
import { VirusScannerService } from './virus-scanner.service';

@ApiTags('files')
@Controller('files')
export class LocalSignedFilesController {
  constructor(private readonly storage: StorageService) { }

  @Public()
  @Put('upload')
  @ApiOperation({ summary: 'HMAC-signed upload endpoint for local storage driver' })
  async uploadSigned(@Query('token') token: string, @Req() req: Request) {
    const chunks: Buffer[] = [];
    if (Buffer.isBuffer(req.body)) {
      chunks.push(req.body);
    } else {
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    }
    await this.storage.saveLocalUploadedBytes(token || '', Buffer.concat(chunks));
    return { uploaded: true };
  }

  @Public()
  @Get('stream')
  @ApiOperation({ summary: 'Short-lived HMAC-signed stream endpoint for local storage driver' })
  streamSigned(@Query('token') token: string, @Res() res: Response): void {
    const { buffer, contentType, contentDisposition } = this.storage.readLocalSignedStream(
      token || '',
    );
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', contentDisposition);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buffer);
  }

  @Public()
  @Get('covers/covers/:bookId/:sizeFile')
  @ApiOperation({ summary: 'Public WebP cover thumbnail endpoint for local storage driver' })
  serveCover(
    @Param('bookId') bookId: string,
    @Param('sizeFile') sizeFile: string,
    @Res() res: Response,
  ): void {
    const buf = this.storage.readLocalCoverVariant(bookId, sizeFile);
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(buf);
  }
}

export class FallbackBootstrapSeeder implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
  ) { }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.prisma.isFallbackMode) return;
    await this.prisma.fallbackStore.seedDefaults({
      adminEmail: this.config.env.ADMIN_EMAIL,
      adminPassword: this.config.env.ADMIN_PASSWORD,
      writeSampleBookPdf: (bookId, title, author, summary) =>
        this.storage.writeSampleGeneratedPdf(bookId, title, author, summary),
    });
  }
}

@Global()
@Module({})
export class FilesModule {
  static register(enableBullQueue = process.env.NODE_ENV !== 'test'): DynamicModule {
    const imports = enableBullQueue
      ? [BullModule.registerQueue({ name: FILE_PROCESSING_QUEUE })]
      : [];
    const seederProvider = {
      provide: FallbackBootstrapSeeder,
      inject: [PrismaService, StorageService, AppConfigService],
      useFactory: (prisma: PrismaService, storage: StorageService, config: AppConfigService) =>
        new FallbackBootstrapSeeder(prisma, storage, config),
    };
    const providers = enableBullQueue
      ? [StorageService, VirusScannerService, FilesService, FileProcessingWorker, seederProvider]
      : [StorageService, VirusScannerService, FilesService, seederProvider];

    return {
      module: FilesModule,
      imports,
      controllers: [LocalSignedFilesController],
      providers,
      exports: [StorageService, VirusScannerService, FilesService],
    };
  }
}
