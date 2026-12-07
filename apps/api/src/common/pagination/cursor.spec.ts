import { AppException } from '../errors/app.exception';
import { buildPaginatedResponse, decodeCursor, encodeCursor } from './cursor';

describe('cursor pagination', () => {
  it('encodes and decodes cursor payloads round-trip', () => {
    const cursor = encodeCursor({ id: 'abc', position: 3 });
    expect(decodeCursor<{ id: string; position: number }>(cursor)).toEqual({
      id: 'abc',
      position: 3,
    });
  });

  it('throws AppException for malformed cursor', () => {
    expect(() => decodeCursor('not-valid-json-base64!')).toThrow(AppException);
  });

  it('builds paginated response with nextCursor only when rows exceed limit', () => {
    const rows = [
      { id: '1', name: 'A' },
      { id: '2', name: 'B' },
      { id: '3', name: 'C' },
    ];
    const page1 = buildPaginatedResponse(rows, 2, (last) => ({ id: last.id }));
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const lastPage = buildPaginatedResponse(rows.slice(0, 2), 2, (last) => ({ id: last.id }));
    expect(lastPage.items).toHaveLength(2);
    expect(lastPage.nextCursor).toBeNull();
  });
});
