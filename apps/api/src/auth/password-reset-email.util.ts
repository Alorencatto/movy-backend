export function buildPasswordResetUrl(baseUrl: string, token: string): string {
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}token=${encodeURIComponent(token)}`;
}

export function buildPasswordResetEmailContent(input: {
  userName: string;
  resetUrl: string;
  expiresInMinutes: number;
}): { subject: string; text: string; html: string } {
  const subject = 'Redefinição de senha — Movy';
  const text = [
    `Olá, ${input.userName},`,
    ``,
    `Recebemos um pedido para redefinir a senha da sua conta no Movy.`,
    ``,
    `Use o link abaixo (válido por ${input.expiresInMinutes} minutos, uso único):`,
    input.resetUrl,
    ``,
    `Se você não pediu a troca de senha, ignore este e-mail.`,
  ].join('\n');

  const html = `
    <p>Olá, <strong>${escapeHtml(input.userName)}</strong>,</p>
    <p>Recebemos um pedido para redefinir a senha da sua conta no Movy.</p>
    <p><a href="${escapeHtml(input.resetUrl)}">Redefinir minha senha</a></p>
    <p>Este link é de uso único e expira em ${input.expiresInMinutes} minutos.</p>
    <p>Se você não pediu a troca de senha, ignore este e-mail.</p>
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
