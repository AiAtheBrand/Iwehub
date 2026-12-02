import { BadRequestException, INestApplication, RequestMethod, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import * as express from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AppConfigService } from './config/config.module';

export function configureNestApp(app: INestApplication): void {
  const config = app.get(AppConfigService);

  // Allow framing same-origin PDF/EPUB streams inside the browser reader page
  app.use(
    helmet({
      frameguard: { action: 'sameorigin' },
      contentSecurityPolicy: false,
    }),
  );
  app.use('/api/v1/files/upload', express.raw({ type: '*/*', limit: '210mb' }));
  app.use(cookieParser());

  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-csrf-protection', 'x-request-id'],
  });

  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'health/live', method: RequestMethod.GET },
      { path: 'health/ready', method: RequestMethod.GET },
    ],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) => {
        const details = errors.map((err) => ({
          field: err.property,
          messages: Object.values(err.constraints ?? {}),
        }));
        return new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details,
        });
      },
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('IweHub E-Library API')
    .setDescription('Mobile-first E-Library REST API & Admin API')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);
}

async function bootstrap() {
  // Load .env if present (Node 20.12+ built-in loader)
  try {
    process.loadEnvFile?.();
  } catch {
    // Rely on process.env
  }

  const app = await NestFactory.create(AppModule.register());
  configureNestApp(app);

  const config = app.get(AppConfigService);
  await app.listen(config.env.API_PORT);
  process.stdout.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'info',
      message: `IweHub API listening on port ${config.env.API_PORT}`,
    })}\n`,
  );
}

if (require.main === module) {
  bootstrap();
}
