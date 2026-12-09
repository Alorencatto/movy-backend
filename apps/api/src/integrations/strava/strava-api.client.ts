import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../config/env.schema';

export class StravaRateLimitError extends Error {
  constructor(
    message: string,
    public readonly retryAfterSeconds: number,
  ) {
    super(message);
    this.name = 'StravaRateLimitError';
  }
}

export class StravaApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = 'StravaApiError';
  }
}

export interface StravaTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  expires_in: number;
  athlete?: { id: number };
  scope?: string;
}

export interface StravaActivitySummary {
  id: number;
  name: string;
  sport_type: string;
  start_date: string;
  start_date_local: string;
  elapsed_time: number;
  moving_time: number;
  distance: number;
  total_elevation_gain?: number;
  average_speed?: number;
  max_speed?: number;
  average_heartrate?: number;
  max_heartrate?: number;
  average_cadence?: number;
  calories?: number;
  manual?: boolean;
  visibility?: string;
  splits_metric?: Array<Record<string, unknown>>;
}

export interface QuotaSnapshot {
  shortUsed: number;
  shortLimit: number;
  dailyUsed: number;
  dailyLimit: number;
  readShortUsed: number;
  readDailyUsed: number;
}

@Injectable()
export class StravaApiClient {
  private readonly logger = new Logger(StravaApiClient.name);
  private readonly apiBase: string;
  private readonly oauthBase: string;
  private readonly clientId: string | undefined;
  private readonly clientSecret: string | undefined;
  private lastQuota: QuotaSnapshot | null = null;

  constructor(config: ConfigService<EnvConfig, true>) {
    this.apiBase = config.get('STRAVA_API_BASE_URL', { infer: true });
    this.oauthBase = config.get('STRAVA_OAUTH_BASE_URL', { infer: true });
    this.clientId = config.get('STRAVA_CLIENT_ID', { infer: true });
    this.clientSecret = config.get('STRAVA_CLIENT_SECRET', { infer: true });
  }

  getLastQuota(): QuotaSnapshot | null {
    return this.lastQuota;
  }

  async exchangeCode(code: string): Promise<StravaTokenResponse> {
    return this.postForm(`${this.oauthBase}/oauth/token`, {
      client_id: this.clientId!,
      client_secret: this.clientSecret!,
      code,
      grant_type: 'authorization_code',
    });
  }

  async refreshToken(refreshToken: string): Promise<StravaTokenResponse> {
    return this.postForm(`${this.oauthBase}/oauth/token`, {
      client_id: this.clientId!,
      client_secret: this.clientSecret!,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
  }

  async deauthorize(accessToken: string): Promise<void> {
    await this.request('POST', `${this.oauthBase}/oauth/deauthorize`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      form: { access_token: accessToken },
    });
  }

  async listActivities(
    accessToken: string,
    params: { after?: number; before?: number; page?: number; perPage?: number },
  ): Promise<StravaActivitySummary[]> {
    const qs = new URLSearchParams();
    if (params.after != null) qs.set('after', String(params.after));
    if (params.before != null) qs.set('before', String(params.before));
    qs.set('page', String(params.page ?? 1));
    qs.set('per_page', String(params.perPage ?? 100));
    return this.request('GET', `${this.apiBase}/athlete/activities?${qs}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  }

  async getActivity(accessToken: string, activityId: string): Promise<StravaActivitySummary> {
    return this.request('GET', `${this.apiBase}/activities/${activityId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  }

  async getActivityStreams(
    accessToken: string,
    activityId: string,
  ): Promise<Record<string, unknown>> {
    const keys = 'time,distance,heartrate,velocity_smooth,altitude,latlng';
    return this.request(
      'GET',
      `${this.apiBase}/activities/${activityId}/streams?keys=${keys}&key_by_type=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
  }

  private async postForm(url: string, body: Record<string, string>): Promise<StravaTokenResponse> {
    return this.request('POST', url, { form: body });
  }

  private async request<T>(
    method: string,
    url: string,
    opts: { headers?: Record<string, string>; form?: Record<string, string> } = {},
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const init: RequestInit = {
        method,
        headers: { ...(opts.headers ?? {}) },
        signal: controller.signal,
      };
      if (opts.form) {
        init.headers = {
          ...init.headers,
          'Content-Type': 'application/x-www-form-urlencoded',
        };
        init.body = new URLSearchParams(opts.form).toString();
      }

      const res = await fetch(url, init);
      this.captureQuota(res.headers);

      const text = await res.text();
      let json: unknown = null;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          json = text;
        }
      }

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('Retry-After') ?? 900);
        this.logger.warn({
          event: 'strava.rate_limited',
          usage: res.headers.get('X-ReadRateLimit-Usage') ?? res.headers.get('X-RateLimit-Usage'),
        });
        throw new StravaRateLimitError('Strava rate limit exceeded', retryAfter);
      }

      if (!res.ok) {
        throw new StravaApiError(`Strava API ${res.status}`, res.status, this.redact(json));
      }

      return json as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private captureQuota(headers: Headers): void {
    const parsePair = (value: string | null): [number, number] | null => {
      if (!value) return null;
      const [a, b] = value.split(',').map((s) => Number(s.trim()));
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      return [a!, b!];
    };

    const limit = parsePair(headers.get('X-RateLimit-Limit'));
    const usage = parsePair(headers.get('X-RateLimit-Usage'));
    const readLimit = parsePair(headers.get('X-ReadRateLimit-Limit'));
    const readUsage = parsePair(headers.get('X-ReadRateLimit-Usage'));

    if (usage && limit) {
      this.lastQuota = {
        shortUsed: usage[0],
        shortLimit: limit[0],
        dailyUsed: usage[1],
        dailyLimit: limit[1],
        readShortUsed: readUsage?.[0] ?? usage[0],
        readDailyUsed: readUsage?.[1] ?? usage[1],
      };
      if (readLimit) {
        this.lastQuota.shortLimit = readLimit[0];
        this.lastQuota.dailyLimit = readLimit[1];
      }
    }
  }

  private redact(value: unknown): unknown {
    if (!value || typeof value !== 'object') return value;
    const clone = { ...(value as Record<string, unknown>) };
    for (const key of Object.keys(clone)) {
      if (/token|secret|authorization/i.test(key)) {
        clone[key] = '[redacted]';
      }
    }
    return clone;
  }
}
