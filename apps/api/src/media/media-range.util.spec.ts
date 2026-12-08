import { parseBytesRange } from './media-range.util';

describe('parseBytesRange', () => {
  it('parses closed and open ranges', () => {
    expect(parseBytesRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9, length: 10 });
    expect(parseBytesRange('bytes=50-', 100)).toEqual({ start: 50, end: 99, length: 50 });
    expect(parseBytesRange('bytes=-10', 100)).toEqual({ start: 90, end: 99, length: 10 });
  });

  it('rejects invalid ranges', () => {
    expect(parseBytesRange(undefined, 100)).toBeNull();
    expect(parseBytesRange('bytes=200-300', 100)).toBeNull();
    expect(parseBytesRange('items=0-1', 100)).toBeNull();
  });
});
