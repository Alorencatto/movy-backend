import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionManager, type FetchLike } from '../src/auth/session-manager';
import { EncryptedFileTokenVault, MemoryTokenVault } from '../src/auth/vault';
import {
  AuthDisabledEnvironmentError,
  PersonalRoleRequiredError,
  RefreshTokenReusedError,
} from '../src/errors';
import { MovyApiClient } from '../src/http/api-client';
import { createStderrLogger, redactValue } from '../src/utils/logger';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const silentLogger = createStderrLogger(false);

describe('SessionManager & TokenVault', () => {
  it('refuses open API environments (AUTH_DISABLED=true) and never sends X-Dev-User-Id', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchFn: FetchLike = async (input, init) => {
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      calls.push({ url: String(input), headers });
      // Simulates AUTH_DISABLED=true returning 200 without Bearer
      return jsonResponse(200, { id: 'dev-user', roles: ['PERSONAL', 'TRAINEE'] });
    };

    const manager = new SessionManager({
      apiBaseUrl: 'https://api.example.test/v1',
      vault: new MemoryTokenVault(),
      fetchFn,
      logger: silentLogger,
    });

    await expect(manager.login('personal@movy.app', 'Secret123!')).rejects.toThrow(
      AuthDisabledEnvironmentError,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].headers['x-dev-user-id']).toBeUndefined();
    expect(calls[0].headers['authorization']).toBeUndefined();
  });

  it('rejects TRAINEE-only account, revokes its session, and stores nothing in vault', async () => {
    const vault = new MemoryTokenVault();
    const loggedCalls: string[] = [];

    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      loggedCalls.push(`${method} ${url}`);

      if (method === 'GET' && url.endsWith('/v1/me')) {
        return jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } });
      }
      if (method === 'POST' && url.endsWith('/v1/auth/login')) {
        return jsonResponse(200, {
          accessToken: 'trainee-access',
          refreshToken: 'trainee-refresh',
          tokenType: 'Bearer',
          expiresIn: 900,
          user: {
            id: 'u-trainee',
            email: 'aluno@movy.app',
            status: 'ACTIVE',
            roles: ['TRAINEE'],
          },
        });
      }
      if (method === 'POST' && url.endsWith('/v1/auth/logout')) {
        expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: 'trainee-refresh' });
        return jsonResponse(200, { success: true });
      }
      throw new Error(`Unexpected call: ${method} ${url}`);
    };

    const manager = new SessionManager({
      apiBaseUrl: 'https://api.example.test/v1',
      vault,
      fetchFn,
      logger: silentLogger,
    });

    await expect(manager.login('aluno@movy.app', 'Secret123!')).rejects.toThrow(
      PersonalRoleRequiredError,
    );
    expect(await vault.load()).toBeNull();
    expect(loggedCalls).toContain('POST https://api.example.test/v1/auth/logout');
  });

  it('persists only encrypted refreshToken on disk (never password or accessToken)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'movy-mcp-vault-'));
    const vaultPath = join(dir, 'session.enc.json');
    try {
      const vault = new EncryptedFileTokenVault(vaultPath, 'test-vault-key');
      const fetchFn: FetchLike = async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (method === 'GET' && url.endsWith('/v1/me')) {
          return jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } });
        }
        if (method === 'POST' && url.endsWith('/v1/auth/login')) {
          return jsonResponse(200, {
            accessToken: 'super-secret-access-jwt',
            refreshToken: 'super-secret-refresh-opaque',
            tokenType: 'Bearer',
            expiresIn: 900,
            user: {
              id: 'u-personal',
              name: 'Ana Personal',
              email: 'ana@movy.app',
              status: 'ACTIVE',
              roles: ['PERSONAL', 'TRAINEE'],
            },
          });
        }
        throw new Error(`Unexpected call: ${method} ${url}`);
      };

      const manager = new SessionManager({
        apiBaseUrl: 'https://api.example.test/v1',
        vault,
        fetchFn,
        logger: silentLogger,
      });

      const user = await manager.login('ana@movy.app', 'MyUltraSecretPassword!');
      expect(user.roles).toContain('PERSONAL');

      const rawDisk = readFileSync(vaultPath, 'utf8');
      expect(rawDisk).not.toContain('MyUltraSecretPassword!');
      expect(rawDisk).not.toContain('super-secret-access-jwt');
      expect(rawDisk).not.toContain('super-secret-refresh-opaque');

      const loaded = await vault.load();
      expect(loaded?.refreshToken).toBe('super-secret-refresh-opaque');
      expect((loaded as unknown as Record<string, unknown>).password).toBeUndefined();
      expect((loaded as unknown as Record<string, unknown>).accessToken).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refreshes once on 401 TOKEN_EXPIRED and retries original request with rotated token', async () => {
    const vault = new MemoryTokenVault();
    let studentsCalls = 0;
    let refreshCalls = 0;

    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);

      if (method === 'GET' && url.endsWith('/v1/me') && !headers.get('authorization')) {
        return jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } });
      }
      if (method === 'POST' && url.endsWith('/v1/auth/login')) {
        return jsonResponse(200, {
          accessToken: 'access-v1',
          refreshToken: 'refresh-v1',
          tokenType: 'Bearer',
          expiresIn: 900,
          user: { id: 'p1', email: 'p@movy.app', status: 'ACTIVE', roles: ['PERSONAL'] },
        });
      }
      if (method === 'GET' && url.endsWith('/v1/students')) {
        studentsCalls += 1;
        if (headers.get('authorization') === 'Bearer access-v1') {
          return jsonResponse(401, { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } });
        }
        expect(headers.get('authorization')).toBe('Bearer access-v2');
        expect(headers.get('x-dev-user-id')).toBeNull();
        return jsonResponse(200, { items: [{ id: 's1' }], nextCursor: null });
      }
      if (method === 'POST' && url.endsWith('/v1/auth/refresh')) {
        refreshCalls += 1;
        expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: 'refresh-v1' });
        return jsonResponse(200, {
          accessToken: 'access-v2',
          refreshToken: 'refresh-v2',
          tokenType: 'Bearer',
          expiresIn: 900,
        });
      }
      throw new Error(`Unexpected call: ${method} ${url}`);
    };

    const manager = new SessionManager({
      apiBaseUrl: 'https://api.example.test/v1',
      vault,
      fetchFn,
      logger: silentLogger,
    });
    await manager.login('p@movy.app', 'pass');

    const client = new MovyApiClient({ sessionManager: manager, fetchFn, logger: silentLogger });
    const data = await client.request({ method: 'GET', path: '/students' });

    expect(data).toEqual({ items: [{ id: 's1' }], nextCursor: null });
    expect(studentsCalls).toBe(2);
    expect(refreshCalls).toBe(1);
    expect((await vault.load())?.refreshToken).toBe('refresh-v2');
  });

  it('clears session and refuses to resend old token on 401 REFRESH_TOKEN_REUSED', async () => {
    const vault = new MemoryTokenVault();
    await vault.save({
      refreshToken: 'stale-refresh',
      apiBaseUrl: 'https://api.example.test/v1',
      userId: 'p1',
      email: 'p@movy.app',
      roles: ['PERSONAL'],
      savedAt: new Date().toISOString(),
    });

    let refreshAttempts = 0;
    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/v1/me')) {
        return jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } });
      }
      if (url.endsWith('/v1/auth/refresh')) {
        refreshAttempts += 1;
        return jsonResponse(401, {
          error: { code: 'REFRESH_TOKEN_REUSED', message: 'Refresh token is no longer valid.' },
        });
      }
      throw new Error(`Unexpected call: ${init?.method} ${url}`);
    };

    const manager = new SessionManager({
      apiBaseUrl: 'https://api.example.test/v1',
      vault,
      fetchFn,
      logger: silentLogger,
    });

    await expect(manager.refresh()).rejects.toThrow(RefreshTokenReusedError);
    expect(refreshAttempts).toBe(1);
    expect(await vault.load()).toBeNull();

    // Subsequent call must NOT resend stale-refresh
    await expect(manager.refresh()).rejects.toThrow(/não iniciada/i);
    expect(refreshAttempts).toBe(1);
  });

  it('refreshes expired access token before logout and sends { refreshToken } to preserve panel/app sessions', async () => {
    let now = 1_000_000;
    const vault = new MemoryTokenVault();
    let logoutBody: unknown = null;
    let logoutAuth: string | null = null;

    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);

      if (method === 'GET' && url.endsWith('/v1/me')) {
        return jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } });
      }
      if (method === 'POST' && url.endsWith('/v1/auth/login')) {
        return jsonResponse(200, {
          accessToken: 'access-1',
          refreshToken: 'refresh-1',
          tokenType: 'Bearer',
          expiresIn: 60,
          user: { id: 'p1', email: 'p@movy.app', status: 'ACTIVE', roles: ['PERSONAL'] },
        });
      }
      if (method === 'POST' && url.endsWith('/v1/auth/refresh')) {
        return jsonResponse(200, {
          accessToken: 'access-2',
          refreshToken: 'refresh-2',
          tokenType: 'Bearer',
          expiresIn: 900,
        });
      }
      if (method === 'POST' && url.endsWith('/v1/auth/logout')) {
        logoutAuth = headers.get('authorization');
        logoutBody = JSON.parse(String(init?.body));
        return jsonResponse(200, { success: true });
      }
      throw new Error(`Unexpected call: ${method} ${url}`);
    };

    const manager = new SessionManager({
      apiBaseUrl: 'https://api.example.test/v1',
      vault,
      fetchFn,
      logger: silentLogger,
      nowFn: () => now,
    });

    await manager.login('p@movy.app', 'pass');
    // Advance past 60s access TTL
    now += 120_000;

    await manager.logout();
    expect(logoutAuth).toBe('Bearer access-2');
    expect(logoutBody).toEqual({ refreshToken: 'refresh-2' });
    expect(await vault.load()).toBeNull();
  });

  it('redacts sensitive credentials and health/anamnesis fields in logs', () => {
    const redacted = redactValue({
      password: 'abc',
      accessToken: 'jwt',
      refreshToken: 'opaque',
      authorization: 'Bearer xyz',
      anamnesis: { injuries: 'knee' },
      safeField: 'visible',
    }) as Record<string, unknown>;

    expect(redacted.password).toBe('[REDACTED]');
    expect(redacted.accessToken).toBe('[REDACTED]');
    expect(redacted.refreshToken).toBe('[REDACTED]');
    expect(redacted.authorization).toBe('[REDACTED]');
    expect(redacted.anamnesis).toBe('[REDACTED]');
    expect(redacted.safeField).toBe('visible');
  });
});
