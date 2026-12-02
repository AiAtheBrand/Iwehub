import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import express, { Express } from 'express';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Duplex } from 'node:stream';
import { AppModule } from './app.module';
import { configureNestApp } from './main';

let cachedExpressAppPromise: Promise<Express> | null = null;

function ensureServerlessDefaults(): void {
  if (!process.env.CORS_ORIGINS) process.env.CORS_ORIGINS = '*';
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgresql://placeholder:placeholder@localhost:5432/iwehub';
    process.env.ALLOW_MEMORY_DB_FALLBACK = 'true';
  }
  if (!process.env.REDIS_ENABLED) process.env.REDIS_ENABLED = 'false';
  if (!process.env.STORAGE_DRIVER) process.env.STORAGE_DRIVER = 'local';
  if (!process.env.COVERS_PUBLIC_BASE_URL) {
    process.env.COVERS_PUBLIC_BASE_URL = '/api/v1/files/covers';
  }
  if (!process.env.PUBLIC_API_BASE_URL) {
    process.env.PUBLIC_API_BASE_URL = '/api/v1';
  }
  if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
    process.env.JWT_ACCESS_SECRET =
      'iwehub-serverless-fallback-jwt-secret-key-at-least-32-bytes';
  }
}

export async function getServerlessExpressApp(): Promise<Express> {
  if (!cachedExpressAppPromise) {
    cachedExpressAppPromise = (async () => {
      ensureServerlessDefaults();
      const expressInstance = express();
      const app = await NestFactory.create(
        AppModule.register({ enableBackgroundWorkers: false }),
        new ExpressAdapter(expressInstance),
        { logger: ['error', 'warn'] },
      );
      configureNestApp(app);
      await app.init();
      return expressInstance;
    })();
  }
  return cachedExpressAppPromise;
}

export interface ServerlessDispatchInput {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: Buffer;
}

export interface ServerlessDispatchOutput {
  status: number;
  headers: Record<string, string | string[]>;
  body: Buffer;
}

/**
 * Dispatches a Fetch/NextRequest directly into the initialized NestJS Express pipeline
 * in memory without opening a TCP socket.
 */
export async function dispatchToNestServerless(
  input: ServerlessDispatchInput,
): Promise<ServerlessDispatchOutput> {
  const expressApp = await getServerlessExpressApp();

  return new Promise<ServerlessDispatchOutput>((resolve, reject) => {
    const socket = new Duplex({
      read() {},
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    Object.assign(socket, { remoteAddress: '127.0.0.1' });

    const req = new IncomingMessage(socket as never);
    req.method = input.method;
    req.url = input.url;
    req.headers = { ...input.headers };
    if (input.body && input.body.byteLength > 0) {
      req.headers['content-length'] = String(input.body.byteLength);
    }

    const res = new ServerResponse(req);
    res.assignSocket(socket as never);

    const responseChunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
      if (chunk) {
        responseChunks.push(
          Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), encoding as BufferEncoding),
        );
      }
      return origWrite(chunk as never, encoding as never, cb as never);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown) => {
      if (chunk && typeof chunk !== 'function') {
        responseChunks.push(
          Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), encoding as BufferEncoding),
        );
      }
      const rawHeaders = res.getHeaders();
      const outHeaders: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(rawHeaders)) {
        if (v !== undefined) {
          outHeaders[k.toLowerCase()] = Array.isArray(v) ? v.map(String) : String(v);
        }
      }
      origEnd(undefined as never);
      resolve({
        status: res.statusCode || 200,
        headers: outHeaders,
        body: Buffer.concat(responseChunks),
      });
      return res;
    }) as typeof res.end;

    res.on('error', reject);

    expressApp(req as never, res as never);

    if (input.body && input.body.byteLength > 0) {
      req.push(input.body);
    }
    req.push(null);
  });
}
