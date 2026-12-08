import { anonymizedDeletedEmail, anonymizedDeletedName } from './account-deletion.util';

describe('account-deletion.util', () => {
  it('builds a unique anonymized email that frees the original unique constraint', () => {
    const userId = '11111111-1111-1111-1111-111111111111';
    expect(anonymizedDeletedEmail(userId)).toBe(`deleted+${userId}@deleted.invalid`);
    expect(anonymizedDeletedName()).toBe('Conta excluída');
  });
});
