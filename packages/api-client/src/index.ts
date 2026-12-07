import type { ApiErrorResponse } from '@open-gym/domain';

export interface OpenGymClientConfig {
  baseUrl: string;
  getAccessToken?: () => string | null | Promise<string | null>;
}

export class OpenGymApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiErrorResponse,
  ) {
    super(body.error.message);
    this.name = 'OpenGymApiError';
  }
}

export class OpenGymClient {
  private readonly baseUrl: string;
  private readonly getAccessToken?: () => string | null | Promise<string | null>;

  constructor(config: OpenGymClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.getAccessToken = config.getAccessToken;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has('Content-Type') && !(init.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.getAccessToken) {
      const token = await this.getAccessToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    if (!res.ok) {
      let errorBody: ApiErrorResponse | undefined;
      try {
        errorBody = (await res.json()) as ApiErrorResponse;
      } catch {
        // Fallback when server does not return JSON
      }
      throw new OpenGymApiError(
        res.status,
        errorBody ?? {
          error: {
            code: 'HTTP_ERROR',
            message: res.statusText || `HTTP ${res.status}`,
            requestId: res.headers.get('x-request-id') ?? '',
          },
        },
      );
    }

    if (res.status === 204) {
      return undefined as T;
    }

    return (await res.json()) as T;
  }
}
