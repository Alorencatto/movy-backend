import type { FetchLike, SessionManager } from './auth/session-manager';
import { AuthDisabledEnvironmentError, McpApiError, PersonalRoleRequiredError } from './errors';
import { MovyApiClient } from './http/api-client';
import { findDefaultOpenApiPath, loadOpenApiSpec, type OpenApiSpec } from './openapi/schema-builder';
import { buildToolCatalog } from './tools/catalog';
import { createStderrLogger, type SafeLogger } from './utils/logger';

export type DoctorCheckStatus = 'pass' | 'fail' | 'skip';

export interface DoctorCheck {
  name: 'openapi' | 'api_auth_policy' | 'local_vault' | 'live_session';
  status: DoctorCheckStatus;
  message: string;
  details?: Record<string, unknown>;
}

export interface DoctorReport {
  ok: boolean;
  apiBaseUrl: string;
  checks: DoctorCheck[];
}

export interface RunDoctorOptions {
  sessionManager: SessionManager;
  fetchFn?: FetchLike;
  openApiPath?: string;
  openApiSpec?: OpenApiSpec;
  logger?: SafeLogger;
}

export async function runDoctor(options: RunDoctorOptions): Promise<DoctorReport> {
  const { sessionManager } = options;
  const logger = options.logger ?? createStderrLogger(false);
  const checks: DoctorCheck[] = [];

  // 1. OpenAPI & tool catalog check
  try {
    const resolvedPath = options.openApiPath ?? findDefaultOpenApiPath();
    const spec = options.openApiSpec ?? loadOpenApiSpec(resolvedPath);
    const tools = buildToolCatalog(spec);
    checks.push({
      name: 'openapi',
      status: 'pass',
      message: `Contrato OpenAPI carregado com sucesso (${tools.length} ferramentas validadas).`,
      details: {
        toolCount: tools.length,
        openApiPath: options.openApiSpec ? '<in-memory>' : resolvedPath,
      },
    });
  } catch (error) {
    checks.push({
      name: 'openapi',
      status: 'fail',
      message: error instanceof Error ? error.message : 'Falha ao carregar docs/agent/openapi.json.',
    });
  }

  // 2. API connectivity & AUTH_DISABLED=false check
  let authPolicyOk = false;
  try {
    await sessionManager.verifyAuthEnforced(true);
    authPolicyOk = true;
    checks.push({
      name: 'api_auth_policy',
      status: 'pass',
      message: 'API acessível e exigindo Bearer (AUTH_DISABLED=false).',
      details: { apiBaseUrl: sessionManager.apiBaseUrl },
    });
  } catch (error) {
    if (error instanceof AuthDisabledEnvironmentError) {
      checks.push({
        name: 'api_auth_policy',
        status: 'fail',
        message: error.message,
        details: { code: 'AUTH_DISABLED_ENVIRONMENT' },
      });
    } else if (error instanceof McpApiError) {
      checks.push({
        name: 'api_auth_policy',
        status: 'fail',
        message: error.envelope.error.message,
        details: { status: error.status, code: error.envelope.error.code },
      });
    } else {
      checks.push({
        name: 'api_auth_policy',
        status: 'fail',
        message:
          error instanceof Error
            ? `Não foi possível alcançar ${sessionManager.apiBaseUrl}: ${error.message}`
            : `Não foi possível alcançar ${sessionManager.apiBaseUrl}.`,
      });
    }
  }

  // 3. Local encrypted vault check (never exposes refreshToken)
  let hasVaultSession = false;
  try {
    const status = await sessionManager.getStatus();
    if (status.authenticated) {
      hasVaultSession = true;
      checks.push({
        name: 'local_vault',
        status: 'pass',
        message: `Sessão local encontrada para ${status.email ?? status.userId}.`,
        details: {
          email: status.email,
          roles: status.roles,
          apiBaseUrl: status.apiBaseUrl,
          savedAt: status.savedAt,
        },
      });
    } else {
      checks.push({
        name: 'local_vault',
        status: 'fail',
        message: 'Nenhuma sessão salva no cofre local. Execute "pnpm mcp:login" para autenticar.',
      });
    }
  } catch (error) {
    checks.push({
      name: 'local_vault',
      status: 'fail',
      message:
        error instanceof Error
          ? `Falha ao ler o cofre local: ${error.message}`
          : 'Falha ao ler o cofre local.',
    });
  }

  // 4. End-to-end live session check (GET /v1/me with refresh if needed)
  if (!authPolicyOk || !hasVaultSession) {
    checks.push({
      name: 'live_session',
      status: 'skip',
      message: 'Verificação de sessão ativa ignorada (resolva os itens anteriores primeiro).',
    });
  } else {
    try {
      const apiClient = new MovyApiClient({
        sessionManager,
        fetchFn: options.fetchFn,
        logger,
      });
      const me = (await apiClient.request<{
        id: string;
        email?: string;
        status?: string;
        roles?: string[];
      }>({
        method: 'GET',
        path: '/me',
      })) ?? { id: '' };

      const isActive = me.status === undefined || me.status === 'ACTIVE';
      const hasPersonal = Array.isArray(me.roles) && me.roles.includes('PERSONAL');

      if (!isActive || !hasPersonal) {
        throw new PersonalRoleRequiredError();
      }

      checks.push({
        name: 'live_session',
        status: 'pass',
        message: `Sessão ativa validada em GET /v1/me (${me.email ?? me.id}).`,
        details: {
          userId: me.id,
          roles: me.roles,
        },
      });
    } catch (error) {
      checks.push({
        name: 'live_session',
        status: 'fail',
        message:
          error instanceof McpApiError
            ? `${error.envelope.error.code}: ${error.envelope.error.message}`
            : error instanceof Error
              ? error.message
              : 'Falha ao validar sessão ativa em GET /v1/me.',
      });
    }
  }

  const ok = checks.every((check) => check.status === 'pass');
  return {
    ok,
    apiBaseUrl: sessionManager.apiBaseUrl,
    checks,
  };
}
