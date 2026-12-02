import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { decodeCursor, encodeCursor, PaginatedResult } from '../../common/dto/pagination.dto';
import { AuditRepository } from './audit.repository';

const SENSITIVE_KEYS = new Set([
  'passwordHash',
  'password_hash',
  'tokenHash',
  'token_hash',
  'fileKey',
  'file_key',
  'coverKey',
  'cover_key',
]);

function scrubSensitive(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(scrubSensitive);
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k)) continue;
      clean[k] = scrubSensitive(v);
    }
    return clean;
  }
  return value;
}

export interface RecordAuditInput {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly auditRepo: AuditRepository) {}

  async record(input: RecordAuditInput) {
    const cleanBefore =
      input.before !== undefined
        ? (scrubSensitive(input.before) as Prisma.InputJsonValue)
        : Prisma.JsonNull;
    const cleanAfter =
      input.after !== undefined
        ? (scrubSensitive(input.after) as Prisma.InputJsonValue)
        : Prisma.JsonNull;

    return this.auditRepo.create({
      actorId: input.actorId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: cleanBefore,
      after: cleanAfter,
      ip: input.ip,
    });
  }

  async list(query: {
    actorId?: string;
    action?: string;
    entityType?: string;
    from?: string;
    to?: string;
    limit?: number;
    cursor?: string;
  }): Promise<PaginatedResult<unknown>> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const decoded = decodeCursor<{ createdAt: string; id: string }>(query.cursor);

    const rows = await this.auditRepo.findMany({
      actorId: query.actorId,
      action: query.action,
      entityType: query.entityType,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      limit,
      cursorCreatedAt: decoded?.createdAt ? new Date(decoded.createdAt) : undefined,
      cursorId: decoded?.id,
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    return {
      data: items.map((row) => ({
        id: row.id,
        actor: row.actor,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        before: row.before,
        after: row.after,
        ip: row.ip,
        createdAt: row.createdAt.toISOString(),
      })),
      meta: {
        nextCursor:
          hasMore && last
            ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
            : null,
      },
    };
  }
}

@Global()
@Module({
  providers: [AuditRepository, AuditService],
  exports: [AuditService],
})
export class AuditModule {}
