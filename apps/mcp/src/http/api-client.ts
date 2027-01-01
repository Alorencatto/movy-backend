import { McpApiError, normalizeApiErrorEnvelope } from '../errors';
import { safeReadJson, type FetchLike, type SessionManager } from '../auth/session-manager';
import { createStderrLogger, type SafeLogger } from '../utils/logger';

export interface ApiRequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path relative to /v1, e.g. "/students" or "/students/123" */
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  jsonBody?: unknown;
  formData?: FormData;
}

export interface MovyApiClientOptions {
  sessionManager: SessionManager;
  fetchFn?: FetchLike;
  logger?: SafeLogger;
}

export class MovyApiClient {
  private readonly sessionManager: SessionManager;
  private readonly fetchFn: FetchLike;
  private readonly logger: SafeLogger;

  constructor(options: MovyApiClientOptions) {
    this.sessionManager = options.sessionManager;
    this.fetchFn = options.fetchFn ?? fetch;
    this.logger = options.logger ?? createStderrLogger();
  }

  async request<T = unknown>(options: ApiRequestOptions): Promise<T> {
    const token = await this.sessionManager.getValidAccessToken();
    const firstAttempt = await this.executeOnce(options, token);

    if (firstAttempt.status === 401) {
      // Refresh once and retry the original request once with the new Bearer token.
      const refreshedToken = await this.sessionManager.refresh();
      const retryAttempt = await this.executeOnce(options, refreshedToken);
      return this.handleResponse<T>(options, retryAttempt);
    }

    return this.handleResponse<T>(options, firstAttempt);
  }

  private async executeOnce(options: ApiRequestOptions, accessToken: string): Promise<Response> {
    const normalizedPath = options.path.startsWith('/') ? options.path : `/${options.path}`;
    const url = new URL(`${this.sessionManager.apiBaseUrl}${normalizedPath}`);

    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined && value !== null && value !== '') {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    };

    let body: BodyInit | undefined;
    if (options.formData) {
      body = options.formData;
    } else if (options.jsonBody !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.jsonBody);
    }

    return this.fetchFn(url.toString(), {
      method: options.method,
      headers,
      body,
    });
  }

  private async handleResponse<T>(options: ApiRequestOptions, res: Response): Promise<T> {
    if (res.status === 204) {
      return {} as T;
    }

    const parsed = await safeReadJson(res);

    if (!res.ok) {
      const envelope = normalizeApiErrorEnvelope(
        res.status,
        parsed,
        `API request failed with HTTP ${res.status}.`,
      );

      // Rule 3 & Criteria 4, 9: 404 NOT_FOUND means absent or no permission -> respond "sem acesso"
      // without revealing whether the identifier exists, while preserving error.code verbatim.
      if (res.status === 404 || envelope.error.code === 'NOT_FOUND') {
        envelope.error.message = 'Sem acesso.';
        delete envelope.error.details;
      }

      this.logger.warn('api.request_error', {
        method: options.method,
        path: options.path,
        status: res.status,
        code: envelope.error.code,
        requestId: envelope.error.requestId,
      });

      throw new McpApiError(res.status, envelope);
    }

    return parsed as T;
  }
}
