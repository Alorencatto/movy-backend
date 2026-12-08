export function buildInvitationEmailContent(input: {
  trainerName: string;
  token: string;
  expiresAt: Date;
}): { subject: string; text: string; html: string } {
  const expiresLabel = input.expiresAt.toISOString();
  const subject = `${input.trainerName} convidou você para treinar no Movy`;
  const text = [
    `Olá,`,
    ``,
    `${input.trainerName} enviou um convite para você se vincular no Movy.`,
    ``,
    `Token do convite: ${input.token}`,
    `Expira em: ${expiresLabel}`,
    ``,
    `Abra o app, faça login ou cadastro e cole o token para aceitar.`,
  ].join('\n');

  const html = `
    <p>Olá,</p>
    <p><strong>${escapeHtml(input.trainerName)}</strong> enviou um convite para você se vincular no Movy.</p>
    <p><strong>Token do convite:</strong> <code>${escapeHtml(input.token)}</code></p>
    <p>Expira em: ${escapeHtml(expiresLabel)}</p>
    <p>Abra o app, faça login ou cadastro e cole o token para aceitar.</p>
  `.trim();

  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
