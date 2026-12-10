import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHash } from 'node:crypto';

export interface ClientIpRequestLike {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

export interface RateLimitRequestLike extends ClientIpRequestLike {
  user?: { id?: string; roles?: unknown };
}

/**
 * Extrai o IP real do cliente para rotas públicas/auth (#19).
 */
export function extractClientIp(req: ClientIpRequestLike): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  const rawForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (rawForwarded) {
    const first = rawForwarded.split(',')[0]?.trim();
    if (first) return first;
  }

  const realIp = req.headers?.['x-real-ip'];
  const rawRealIp = Array.isArray(realIp) ? realIp[0] : realIp;
  if (rawRealIp?.trim()) {
    return rawRealIp.trim();
  }

  return req.ip?.trim() || req.socket?.remoteAddress?.trim() || 'unknown';
}

/**
 * Resolve o identificador de rate limit (#19):
 * - Rotas autenticadas (após JwtAuthGuard): `user:<userId>`
 * - Rotas públicas / login / cadastro / reset / links públicos: `ip:<clientIp>`
 */
export function resolveRateLimitTracker(req: RateLimitRequestLike): string {
  if (req.user?.id) {
    return `user:${req.user.id}`;
  }
  return `ip:${extractClientIp(req)}`;
}

const THROTTLER_LIMIT_METADATA_PREFIX = 'THROTTLER:LIMIT';

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    return resolveRateLimitTracker(req as RateLimitRequestLike);
  }

  protected override generateKey(
    context: ExecutionContext,
    suffix: string,
    name: string,
  ): string {
    const customLimit = this.reflector.getAllAndOverride<unknown>(
      `${THROTTLER_LIMIT_METADATA_PREFIX}${name}`,
      [context.getHandler(), context.getClass()],
    );
    const scope =
      customLimit !== undefined
        ? `${context.getClass().name}-${context.getHandler().name}-${name}`
        : `global-${name}`;
    return createHash('sha256').update(`${scope}-${suffix}`).digest('hex');
  }
}
