import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface AuthenticatedRequest extends Request {
  requestId?: string;
  user?: {
    id: string;
    roles: string[];
  };
}

const SAFE_REQUEST_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

@Injectable()
export class RequestLoggingMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const incomingId = req.header('x-request-id');
    const requestId =
      incomingId && SAFE_REQUEST_ID_RE.test(incomingId) ? incomingId : randomUUID();
    req.requestId = requestId;
    res.setHeader('x-request-id', requestId);

    const startHr = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startHr) / 1_000_000;
      const rawPath = (req.originalUrl || req.url || '').split('?')[0];
      // Redact public share token from logs so URLs do not leak tokens
      const sanitizedPath = rawPath.replace(
        /^(\/v1\/public\/routines\/)([^/]+)$/,
        '$1[REDACTED]',
      );

      this.logger.log(
        JSON.stringify({
          requestId,
          method: req.method,
          path: sanitizedPath,
          statusCode: res.statusCode,
          durationMs: Number(durationMs.toFixed(2)),
          userId: req.user?.id ?? null,
        }),
      );
    });

    next();
  }
}
