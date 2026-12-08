export function anonymizedDeletedEmail(userId: string): string {
  return `deleted+${userId}@deleted.invalid`;
}

export function anonymizedDeletedName(): string {
  return 'Conta excluída';
}
