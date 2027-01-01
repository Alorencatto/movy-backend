export interface ApiErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  requestId?: string;
}

export interface ApiErrorEnvelope {
  error: ApiErrorBody;
}

export class McpApiError extends Error {
  public readonly status: number;
  public readonly envelope: ApiErrorEnvelope;

  constructor(status: number, envelope: ApiErrorEnvelope) {
    super(envelope.error.message);
    this.name = 'McpApiError';
    this.status = status;
    this.envelope = envelope;
  }
}

export class AuthDisabledEnvironmentError extends Error {
  constructor(apiBaseUrl: string) {
    super(
      `Ambiente recusado: a API em ${apiBaseUrl} aceitou requisição sem Bearer (AUTH_DISABLED=true). O servidor MCP exige AUTH_DISABLED=false.`,
    );
    this.name = 'AuthDisabledEnvironmentError';
  }
}

export class PersonalRoleRequiredError extends Error {
  constructor(reason?: string) {
    super(
      reason ??
        'Conexão recusada: a conta precisa estar com status ACTIVE e possuir o papel PERSONAL. Contas apenas TRAINEE não podem conectar ao MCP do personal.',
    );
    this.name = 'PersonalRoleRequiredError';
  }
}

export class RefreshTokenReusedError extends Error {
  public readonly code = 'REFRESH_TOKEN_REUSED';

  constructor() {
    super(
      'Sessão encerrada por reutilização de refresh token (REFRESH_TOKEN_REUSED). A API revogou as sessões ativas; faça login novamente fora do modelo.',
    );
    this.name = 'RefreshTokenReusedError';
  }
}

export class SessionNotAuthenticatedError extends Error {
  constructor(
    message = 'Sessão do personal não iniciada. Execute o login na configuração do MCP (ex.: movy-mcp login) antes de usar as ferramentas.',
  ) {
    super(message);
    this.name = 'SessionNotAuthenticatedError';
  }
}

export class ConfirmationRequiredError extends Error {
  public readonly toolName: string;

  constructor(toolName: string, actionDescription: string) {
    super(
      `Confirmação explícita obrigatória antes de executar "${toolName}" (${actionDescription}). Pergunte ao personal e chame novamente com confirm: true.`,
    );
    this.name = 'ConfirmationRequiredError';
    this.toolName = toolName;
  }
}

export class ForbiddenInputError extends Error {
  constructor(fieldName: string) {
    super(
      `Parâmetro "${fieldName}" não é aceito por ferramentas MCP. Credenciais, tokens e X-Dev-User-Id são gerenciados exclusivamente pelo servidor.`,
    );
    this.name = 'ForbiddenInputError';
  }
}

export function normalizeApiErrorEnvelope(
  status: number,
  rawBody: unknown,
  fallbackMessage: string,
): ApiErrorEnvelope {
  if (
    rawBody &&
    typeof rawBody === 'object' &&
    'error' in rawBody &&
    (rawBody as Record<string, unknown>).error &&
    typeof (rawBody as Record<string, unknown>).error === 'object'
  ) {
    const err = (rawBody as { error: Record<string, unknown> }).error;
    const code = typeof err.code === 'string' && err.code.length > 0 ? err.code : statusToFallbackCode(status);
    const message =
      typeof err.message === 'string' && err.message.length > 0 ? err.message : fallbackMessage;
    const envelope: ApiErrorEnvelope = {
      error: {
        code,
        message,
        ...(err.details && typeof err.details === 'object'
          ? { details: err.details as Record<string, unknown> }
          : {}),
        ...(typeof err.requestId === 'string' ? { requestId: err.requestId } : {}),
      },
    };
    return envelope;
  }

  return {
    error: {
      code: statusToFallbackCode(status),
      message: fallbackMessage,
    },
  };
}

function statusToFallbackCode(status: number): string {
  switch (status) {
    case 400:
      return 'VALIDATION_ERROR';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMIT_EXCEEDED';
    default:
      return `HTTP_${status}`;
  }
}
