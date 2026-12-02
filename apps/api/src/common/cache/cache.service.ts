import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { AppConfigService } from '../../config/config.module';

@Injectable()
export class CacheService implements OnModuleDestroy {
  private redis: Redis | null = null;
  private memoryStore = new Map<string, { value: string; expiresAt: number }>();

  constructor(private readonly config: AppConfigService) {
    if (this.config.env.NODE_ENV !== 'test' && this.config.env.REDIS_ENABLED) {
      this.redis = new Redis({
        host: this.config.env.REDIS_HOST,
        port: this.config.env.REDIS_PORT,
        password: this.config.env.REDIS_PASSWORD || undefined,
        lazyConnect: true,
        maxRetriesPerRequest: 2,
      });
      this.redis.on('error', () => {
        // Handled gracefully with fallback / readiness probe
      });
    }
  }

  async get(key: string): Promise<string | null> {
    if (this.redis) {
      try {
        return await this.redis.get(key);
      } catch {
        // fall through to in-memory cache
      }
    }
    const entry = this.memoryStore.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.memoryStore.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.set(key, value, 'EX', ttlSeconds);
        return;
      } catch {
        // fall through to in-memory cache
      }
    }
    this.memoryStore.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async del(key: string): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.del(key);
      } catch {
        // ignore
      }
    }
    this.memoryStore.delete(key);
  }

  async incrWithTtl(key: string, ttlSeconds: number): Promise<number> {
    if (this.redis) {
      try {
        const count = await this.redis.incr(key);
        if (count === 1) {
          await this.redis.expire(key, ttlSeconds);
        }
        return count;
      } catch {
        // fall through
      }
    }
    const existing = await this.get(key);
    const next = existing ? Number(existing) + 1 : 1;
    await this.set(key, String(next), ttlSeconds);
    return next;
  }

  async ping(): Promise<boolean> {
    if (!this.redis) return true;
    try {
      const res = await this.redis.ping();
      return res === 'PONG';
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.redis) {
      await this.redis.quit().catch(() => undefined);
    }
  }
}

@Global()
@Module({
  providers: [CacheService],
  exports: [CacheService],
})
export class CacheModule {}
