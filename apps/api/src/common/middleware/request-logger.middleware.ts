import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';

@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const requestId =
      (typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id']) ||
      randomUUID();
    req.headers['x-request-id'] = requestId;
    res.setHeader('x-request-id', requestId);

    const startedAt = Date.now();

    res.on('finish', () => {
      if (process.env.NODE_ENV === 'test') return;

      // Sanitize query path so tokens/passwords in query strings are never logged
      const safePath = req.baseUrl + req.path;
      const logEntry = {
        timestamp: new Date().toISOString(),
        level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        requestId,
        method: req.method,
        path: safePath,
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
      };
      process.stdout.write(`${JSON.stringify(logEntry)}\n`);
    });

    next();
  }
}
