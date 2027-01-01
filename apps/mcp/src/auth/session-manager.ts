import {
  AuthDisabledEnvironmentError,
  McpApiError,
  PersonalRoleRequiredError,
  RefreshTokenReusedError,
  SessionNotAuthenticatedError,
  normalizeApiErrorEnvelope,
} from '../errors';
import { createStderrLogger, type SafeLogger } from '../utils/logger';
import { EncryptedFileTokenVault, type TokenVault, type VaultSessionData } from './vault';

export const DEFAULT_API_BASE_URL = 'https://movy-api.vercel.app/v1';

export type FetchLike = typeof fetch;

export interface AuthUserSummary {
  id: string;
  name?: string;
  email: string;
  status: string;
  roles: string[];
}

interface LoginResponseBody {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  user: AuthUserSummary;
}

interface RefreshResponseBody {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
}

export interface SessionManagerOptions {
  apiBaseUrl?: string;
  vault?: TokenVault;
  fetchFn?: FetchLike;
  logger?: SafeLogger;
  nowFn?: () => number;
  refreshBufferMs?: number;
}

export function normalizeApiBaseUrl(rawUrl?: string): string {
  const trimmed = (rawUrl?.trim() || DEFAULT_API_BASE_URL).replace(/\/+$/, '');
  if (trimmed.endsWith('/v1')) {
    return trimmed;
  }
  return `${trimmed}/v1`;
}

export class SessionManager {
  public readonly apiBaseUrl: string;
  private readonly vault: TokenVault;
  private readonly fetchFn: FetchLike;
  private readonly logger: SafeLogger;
  private readonly nowFn: () => number;
  private readonly refreshBufferMs: number;

  // Strictly in-memory; never written to disk or exposed to tools/model.
  private accessToken: string | null = null;
  private accessExpiresAtMs = 0;
  private authEnforcedVerified = false;
  private activeRefreshPromise: Promise<string> | null = null;
  private sessionMeta: Omit<VaultSessionData, 'refreshToken'> | null = null;

  constructor(options: SessionManagerOptions = {}) {
    this.apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? process.env.MOVY_API_BASE_URL);
    this.vault = options.vault ?? new EncryptedFileTokenVault();
    this.fetchFn = options.fetchFn ?? fetch;
    this.logger = options.logger ?? createStderrLogger();
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.refreshBufferMs = options.refreshBufferMs ?? 30_000;
  }

  /**
   * Verifies that the target API rejects unauthenticated requests (AUTH_DISABLED=false).
   * Never sends X-Dev-User-Id or Bearer.
   */
  async verifyAuthEnforced(force = false): Promise<void> {
    if (this.authEnforcedVerified && !force) {
      return;
    }

    const res = await this.fetchFn(`${this.apiBaseUrl}/me`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    });

    if (res.ok) {
      this.authEnforcedVerified = false;
      this.logger.error('auth.environment_open', { apiBaseUrl: this.apiBaseUrl, status: res.status });
      throw new AuthDisabledEnvironmentError(this.apiBaseUrl);
    }

    if (res.status !== 401) {
      const body = await safeReadJson(res);
      const envelope = normalizeApiErrorEnvelope(
        res.status,
        body,
        `Falha ao verificar política de autenticação da API (HTTP ${res.status}).`,
      );
      throw new McpApiError(res.status, envelope);
    }

    this.authEnforcedVerified = true;
  }

  /**
   * Performs personal login via POST /v1/auth/login.
   * Only succeeds when user.status === 'ACTIVE' and user.roles includes 'PERSONAL'.
   * Password is never stored.
   */
  async login(email: string, password: string): Promise<AuthUserSummary> {
    await this.verifyAuthEnforced();

    const res = await this.fetchFn(`${this.apiBaseUrl}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ email, password }),
    });

    const body = await safeReadJson(res);
    if (!res.ok) {
      throw new McpApiError(
        res.status,
        normalizeApiErrorEnvelope(res.status, body, 'Falha na autenticação.'),
      );
    }

    const parsed = body as Partial<LoginResponseBody>;
    if (
      !parsed ||
      typeof parsed.accessToken !== 'string' ||
      typeof parsed.refreshToken !== 'string' ||
      typeof parsed.expiresIn !== 'number' ||
      !parsed.user
    ) {
      throw new McpApiError(502, {
        error: {
          code: 'INVALID_AUTH_RESPONSE',
          message: 'Resposta inválida de POST /v1/auth/login.',
        },
      });
    }

    const user = parsed.user;
    const isActive = user.status === 'ACTIVE';
    const isPersonal = Array.isArray(user.roles) && user.roles.includes('PERSONAL');

    if (!isActive || !isPersonal) {
      // Revoke the server-side refresh session immediately so we leave no dangling session.
      await this.bestEffortRevoke(parsed.accessToken, parsed.refreshToken);
      this.clearMemory();
      this.logger.warn('auth.login_rejected_role_or_status', {
        userId: user.id,
        status: user.status,
        roles: user.roles,
      });
      throw new PersonalRoleRequiredError();
    }

    this.accessToken = parsed.accessToken;
    this.accessExpiresAtMs = this.nowFn() + parsed.expiresIn * 1000;
    const meta: Omit<VaultSessionData, 'refreshToken'> = {
      apiBaseUrl: this.apiBaseUrl,
      userId: user.id,
      email: user.email,
      ...(user.name ? { name: user.name } : {}),
      roles: [...user.roles],
      savedAt: new Date(this.nowFn()).toISOString(),
    };
    this.sessionMeta = meta;

    await this.vault.save({
      ...meta,
      refreshToken: parsed.refreshToken,
    });

    this.logger.info('auth.login_success', {
      userId: user.id,
      roles: user.roles,
      expiresIn: parsed.expiresIn,
    });

    return user;
  }

  /**
   * Ensures there is an active, valid PERSONAL session (using stored vault refresh token
   * or one-time startup credentials if provided).
   */
  async connect(oneTimeCredentials?: { email: string; password: string }): Promise<AuthUserSummary> {
    await this.verifyAuthEnforced();

    const stored = await this.vault.load();
    if (stored && stored.apiBaseUrl === this.apiBaseUrl && stored.refreshToken) {
      const accessToken = await this.refresh();
      const me = await this.fetchCurrentUser(accessToken);
      if (me.status !== 'ACTIVE' || !me.roles.includes('PERSONAL')) {
        await this.logout().catch(() => undefined);
        throw new PersonalRoleRequiredError();
      }
      this.sessionMeta = {
        apiBaseUrl: this.apiBaseUrl,
        userId: me.id,
        email: me.email,
        ...(me.name ? { name: me.name } : {}),
        roles: [...me.roles],
        savedAt: new Date(this.nowFn()).toISOString(),
      };
      return me;
    }

    if (oneTimeCredentials?.email && oneTimeCredentials?.password) {
      return this.login(oneTimeCredentials.email, oneTimeCredentials.password);
    }

    throw new SessionNotAuthenticatedError();
  }

  /**
   * Returns a valid in-memory access token, proactively refreshing if expired or near expiry.
   */
  async getValidAccessToken(): Promise<string> {
    await this.verifyAuthEnforced();

    if (this.accessToken && this.nowFn() < this.accessExpiresAtMs - this.refreshBufferMs) {
      return this.accessToken;
    }

    return this.refresh();
  }

  /**
   * Rotates the refresh token via POST /v1/auth/refresh (single-flight locked).
   * On 401 REFRESH_TOKEN_REUSED, clears local session and asks for a fresh login.
   */
  async refresh(): Promise<string> {
    if (this.activeRefreshPromise) {
      return this.activeRefreshPromise;
    }

    const promise = this.performRefresh().finally(() => {
      this.activeRefreshPromise = null;
    });
    this.activeRefreshPromise = promise;
    return promise;
  }

  private async performRefresh(): Promise<string> {
    await this.verifyAuthEnforced();

    const stored = await this.vault.load();
    if (!stored || !stored.refreshToken) {
      this.clearMemory();
      throw new SessionNotAuthenticatedError();
    }

    const res = await this.fetchFn(`${this.apiBaseUrl}/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ refreshToken: stored.refreshToken }),
    });

    const body = await safeReadJson(res);
    if (!res.ok) {
      const envelope = normalizeApiErrorEnvelope(
        res.status,
        body,
        'Falha ao renovar a sessão do personal.',
      );

      if (res.status === 401 && envelope.error.code === 'REFRESH_TOKEN_REUSED') {
        this.clearMemory();
        await this.vault.clear();
        this.logger.warn('auth.refresh_token_reused', { userId: stored.userId });
        throw new RefreshTokenReusedError();
      }

      if (res.status === 401) {
        this.clearMemory();
        await this.vault.clear();
      }

      throw new McpApiError(res.status, envelope);
    }

    const parsed = body as Partial<RefreshResponseBody>;
    if (
      !parsed ||
      typeof parsed.accessToken !== 'string' ||
      typeof parsed.refreshToken !== 'string' ||
      typeof parsed.expiresIn !== 'number'
    ) {
      throw new McpApiError(502, {
        error: {
          code: 'INVALID_REFRESH_RESPONSE',
          message: 'Resposta inválida de POST /v1/auth/refresh.',
        },
      });
    }

    this.accessToken = parsed.accessToken;
    this.accessExpiresAtMs = this.nowFn() + parsed.expiresIn * 1000;

    const updated: VaultSessionData = {
      ...stored,
      refreshToken: parsed.refreshToken,
      savedAt: new Date(this.nowFn()).toISOString(),
    };
    this.sessionMeta = {
      apiBaseUrl: updated.apiBaseUrl,
      userId: updated.userId,
      email: updated.email,
      ...(updated.name ? { name: updated.name } : {}),
      roles: [...updated.roles],
      savedAt: updated.savedAt,
    };
    await this.vault.save(updated);

    this.logger.info('auth.refresh_success', {
      userId: updated.userId,
      expiresIn: parsed.expiresIn,
    });

    return this.accessToken;
  }

  /**
   * Logs out ONLY this MCP session by sending Bearer + { refreshToken } to POST /v1/auth/logout.
   * If the access token is missing or expired, refreshes first and logs out with the new refresh token.
   */
  async logout(): Promise<{ loggedOut: true; hadSession: boolean }> {
    const stored = await this.vault.load();
    if (!stored || !stored.refreshToken) {
      this.clearMemory();
      return { loggedOut: true, hadSession: false };
    }

    try {
      let bearer = this.accessToken;
      let currentRefreshToken = stored.refreshToken;

      if (!bearer || this.nowFn() >= this.accessExpiresAtMs - this.refreshBufferMs) {
        bearer = await this.refresh();
        const refreshed = await this.vault.load();
        if (refreshed?.refreshToken) {
          currentRefreshToken = refreshed.refreshToken;
        }
      }

      const res = await this.fetchFn(`${this.apiBaseUrl}/auth/logout`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ refreshToken: currentRefreshToken }),
      });

      if (!res.ok) {
        const body = await safeReadJson(res);
        this.logger.warn('auth.logout_api_error', {
          status: res.status,
          code: normalizeApiErrorEnvelope(res.status, body, 'Logout failed').error.code,
        });
      } else {
        this.logger.info('auth.logout_success', { userId: stored.userId });
      }
    } finally {
      this.clearMemory();
      await this.vault.clear();
    }

    return { loggedOut: true, hadSession: true };
  }

  async getStatus(): Promise<{
    authenticated: boolean;
    apiBaseUrl: string;
    userId?: string;
    email?: string;
    roles?: string[];
    savedAt?: string;
  }> {
    const stored = await this.vault.load();
    if (!stored) {
      return { authenticated: false, apiBaseUrl: this.apiBaseUrl };
    }
    return {
      authenticated: true,
      apiBaseUrl: stored.apiBaseUrl,
      userId: stored.userId,
      email: stored.email,
      roles: [...stored.roles],
      savedAt: stored.savedAt,
    };
  }

  getSessionMeta(): Omit<VaultSessionData, 'refreshToken'> | null {
    return this.sessionMeta ? { ...this.sessionMeta, roles: [...this.sessionMeta.roles] } : null;
  }

  private async fetchCurrentUser(accessToken: string): Promise<AuthUserSummary> {
    const res = await this.fetchFn(`${this.apiBaseUrl}/me`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    const body = await safeReadJson(res);
    if (!res.ok) {
      throw new McpApiError(
        res.status,
        normalizeApiErrorEnvelope(res.status, body, 'Falha ao consultar GET /v1/me.'),
      );
    }
    return body as AuthUserSummary;
  }

  private async bestEffortRevoke(accessToken: string, refreshToken: string): Promise<void> {
    try {
      await this.fetchFn(`${this.apiBaseUrl}/auth/logout`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // Ignore cleanup errors during rejected login.
    }
  }

  private clearMemory(): void {
    this.accessToken = null;
    this.accessExpiresAtMs = 0;
    this.sessionMeta = null;
  }
}

export async function safeReadJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}
