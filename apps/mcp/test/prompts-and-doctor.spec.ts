import { SessionManager, type FetchLike } from '../src/auth/session-manager';
import { MemoryTokenVault } from '../src/auth/vault';
import { runDoctor } from '../src/doctor';
import { loadOpenApiSpec } from '../src/openapi/schema-builder';
import { buildPromptCatalog } from '../src/prompts/catalog';
import { createMovyMcpServer } from '../src/server';
import { buildToolCatalog } from '../src/tools/catalog';
import { createStderrLogger } from '../src/utils/logger';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const silentLogger = createStderrLogger(false);

describe('MCP Prompts catalog', () => {
  const spec = loadOpenApiSpec();
  const toolNames = new Set(buildToolCatalog(spec).map((t) => t.name));
  const prompts = buildPromptCatalog();

  it('publishes all 4 personal trainer workflow prompts', () => {
    expect(prompts.map((p) => p.name)).toEqual([
      'revisao-carteira',
      'planejar-proximo-treino',
      'briefing-do-dia',
      'onboarding-aluno',
    ]);
  });

  it('renders each prompt referencing only valid published MCP tool names', () => {
    const sampleArgs: Record<string, Record<string, string>> = {
      'revisao-carteira': { from: '2026-12-01', to: '2026-12-28' },
      'planejar-proximo-treino': {
        studentId: '00000000-0000-0000-0000-000000000001',
        goalNotes: 'Foco em hipertrofia de membros inferiores',
      },
      'briefing-do-dia': { date: '2026-12-20' },
      'onboarding-aluno': {
        email: 'novo@movy.app',
        name: 'Lucas',
        goal: 'HYPERTROPHY',
      },
    };

    const server = createMovyMcpServer({
      sessionManager: new SessionManager({
        vault: new MemoryTokenVault(),
        logger: silentLogger,
      }),
      openApiSpec: spec,
      logger: silentLogger,
    });

    for (const prompt of prompts) {
      const rendered = server.getPrompt(prompt.name, sampleArgs[prompt.name]);
      expect(rendered.messages).toHaveLength(1);
      const text = rendered.messages[0].content.text;
      expect(text.length).toBeGreaterThan(50);

      // Every snake_case tool identifier mentioned in backticks must exist in our catalog
      const backtickMatches = text.match(/`([a-z][a-z0-9_]+)`/g) ?? [];
      for (const match of backtickMatches) {
        const candidate = match.slice(1, -1);
        if (candidate.includes('_')) {
          expect(toolNames.has(candidate)).toBe(true);
        }
      }
    }
  });

  it('validates required prompt arguments', () => {
    const server = createMovyMcpServer({
      sessionManager: new SessionManager({
        vault: new MemoryTokenVault(),
        logger: silentLogger,
      }),
      openApiSpec: spec,
      logger: silentLogger,
    });

    expect(() => server.getPrompt('planejar-proximo-treino', {})).toThrow(/studentId/);
    expect(() => server.getPrompt('onboarding-aluno', {})).toThrow(/email/);
    expect(() => server.getPrompt('inexistente', {})).toThrow(/Prompt desconhecido/);
  });
});

describe('movy-mcp doctor', () => {
  it('passes all 4 checks for an authenticated PERSONAL session without leaking tokens', async () => {
    const vault = new MemoryTokenVault();
    const fetchFn: FetchLike = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);

      if (method === 'GET' && url.pathname === '/v1/me' && !headers.get('authorization')) {
        return jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } });
      }
      if (method === 'POST' && url.pathname === '/v1/auth/login') {
        return jsonResponse(200, {
          accessToken: 'secret-access-token',
          refreshToken: 'secret-refresh-token',
          tokenType: 'Bearer',
          expiresIn: 900,
          user: {
            id: 'p1',
            email: 'personal@movy.app',
            status: 'ACTIVE',
            roles: ['PERSONAL'],
          },
        });
      }
      if (method === 'GET' && url.pathname === '/v1/me' && headers.get('authorization') === 'Bearer secret-access-token') {
        return jsonResponse(200, {
          id: 'p1',
          email: 'personal@movy.app',
          status: 'ACTIVE',
          roles: ['PERSONAL'],
        });
      }
      throw new Error(`Unexpected call: ${method} ${url.pathname}`);
    };

    const sessionManager = new SessionManager({
      apiBaseUrl: 'https://api.example.test/v1',
      vault,
      fetchFn,
      logger: silentLogger,
    });
    await sessionManager.login('personal@movy.app', 'ValidPass123!');

    const report = await runDoctor({ sessionManager, fetchFn, logger: silentLogger });
    expect(report.ok).toBe(true);
    expect(report.checks.map((c) => [c.name, c.status])).toEqual([
      ['openapi', 'pass'],
      ['api_auth_policy', 'pass'],
      ['local_vault', 'pass'],
      ['live_session', 'pass'],
    ]);

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain('secret-access-token');
    expect(serialized).not.toContain('secret-refresh-token');
  });

  it('fails api_auth_policy and skips live_session when API has AUTH_DISABLED=true', async () => {
    const fetchFn: FetchLike = async () =>
      jsonResponse(200, { id: 'dev-user', roles: ['PERSONAL'] });

    const sessionManager = new SessionManager({
      apiBaseUrl: 'https://open.example.test/v1',
      vault: new MemoryTokenVault(),
      fetchFn,
      logger: silentLogger,
    });

    const report = await runDoctor({ sessionManager, fetchFn, logger: silentLogger });
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.name === 'api_auth_policy')?.status).toBe('fail');
    expect(report.checks.find((c) => c.name === 'live_session')?.status).toBe('skip');
  });

  it('fails local_vault and skips live_session when not logged in yet', async () => {
    const fetchFn: FetchLike = async () =>
      jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } });

    const sessionManager = new SessionManager({
      apiBaseUrl: 'https://api.example.test/v1',
      vault: new MemoryTokenVault(),
      fetchFn,
      logger: silentLogger,
    });

    const report = await runDoctor({ sessionManager, fetchFn, logger: silentLogger });
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.name === 'openapi')?.status).toBe('pass');
    expect(report.checks.find((c) => c.name === 'api_auth_policy')?.status).toBe('pass');
    expect(report.checks.find((c) => c.name === 'local_vault')?.status).toBe('fail');
    expect(report.checks.find((c) => c.name === 'live_session')?.status).toBe('skip');
  });
});
