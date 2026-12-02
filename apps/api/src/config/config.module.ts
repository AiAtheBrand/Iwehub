import { Global, Injectable, Module } from '@nestjs/common';
import { AppEnv, validateEnv } from './env';

@Injectable()
export class AppConfigService {
  public readonly env: AppEnv;

  constructor() {
    this.env = validateEnv(process.env);
  }

  get corsOrigins(): string[] {
    return this.env.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
  }
}

@Global()
@Module({
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
