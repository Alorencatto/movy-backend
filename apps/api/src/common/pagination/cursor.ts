import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { AppException } from '../errors/app.exception';

export function encodeCursor(payload: Record<string, string | number>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor<T extends object>(cursor: string): T {
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid cursor structure');
    }
    return parsed as T;
  } catch {
    throw new AppException(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, 'Invalid cursor.');
  }
}

export function buildPaginatedResponse<T>(
  rows: T[],
  limit: number,
  cursorFactory: (lastItem: T) => Record<string, string | number>,
): { items: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore && items.length > 0 ? encodeCursor(cursorFactory(items[items.length - 1])) : null;
  return { items, nextCursor };
}
