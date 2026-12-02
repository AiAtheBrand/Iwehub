import { BullModule } from '@nestjs/bullmq';
import { DynamicModule, Global, Module } from '@nestjs/common';
import { FILE_PROCESSING_QUEUE, FileProcessingWorker, FilesService } from './files.service';
import { StorageService } from './storage.service';
import { VirusScannerService } from './virus-scanner.service';

@Global()
@Module({})
export class FilesModule {
  static register(enableBullQueue = process.env.NODE_ENV !== 'test'): DynamicModule {
    const imports = enableBullQueue
      ? [BullModule.registerQueue({ name: FILE_PROCESSING_QUEUE })]
      : [];
    const providers = enableBullQueue
      ? [StorageService, VirusScannerService, FilesService, FileProcessingWorker]
      : [StorageService, VirusScannerService, FilesService];

    return {
      module: FilesModule,
      imports,
      providers,
      exports: [StorageService, VirusScannerService, FilesService],
    };
  }
}
