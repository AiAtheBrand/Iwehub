import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

export function loadDotEnvFiles(): void {
  const candidates = [
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), '../../.env'),
  ];
  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      try {
        process.loadEnvFile?.(filePath);
      } catch {
        // Ignore parse/permission errors and fall back to process.env
      }
    }
  }
}

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGINS: z.string().min(1),
  DATABASE_URL: z.string().min(1),
  ALLOW_MEMORY_DB_FALLBACK: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v: 'true' | 'false') => v === 'true'),
  REDIS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v: 'true' | 'false') => v === 'true'),
  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(14),
  ADMIN_SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v: 'true' | 'false') => v === 'true'),
  STORAGE_DRIVER: z.enum(['s3', 'local']).default('s3'),
  S3_REGION: z.string().default('us-east-1'),
  S3_ENDPOINT: z.string().min(1).default('http://localhost:9000'),
  S3_PUBLIC_ENDPOINT: z.string().min(1).default('http://localhost:9000'),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v: 'true' | 'false') => v === 'true'),
  S3_ACCESS_KEY: z.string().min(1).default('minioadmin'),
  S3_SECRET_KEY: z.string().min(1).default('minioadmin123'),
  S3_COVERS_BUCKET: z.string().min(1).default('covers'),
  S3_FILES_BUCKET: z.string().min(1).default('book-files'),
  COVERS_PUBLIC_BASE_URL: z.string().min(1).default('/api/v1/files/covers'),
  PUBLIC_API_BASE_URL: z.string().min(1).default('/api/v1'),
  MAX_BOOK_UPLOAD_BYTES: z.coerce.number().int().positive().default(209715200),
  MAX_COVER_UPLOAD_BYTES: z.coerce.number().int().positive().default(5242880),
  READ_URL_TTL_SECONDS: z.coerce.number().int().min(300).max(900).default(600),
  CLAMAV_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v: 'true' | 'false') => v === 'true'),
  CLAMAV_HOST: z.string().default('localhost'),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),
  LENDING_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v: 'true' | 'false') => v === 'true'),
  LOAN_DURATION_DAYS: z.coerce.number().int().positive().default(14),
  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

export function validateEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  if (raw === process.env && raw.NODE_ENV !== 'test') {
    loadDotEnvFiles();
  }
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue: { path: Array<string | number>; message: string }) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration — refusing to start: ${formatted}`);
  }
  return parsed.data;
}
