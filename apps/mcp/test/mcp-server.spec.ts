import { SessionManager, type FetchLike } from '../src/auth/session-manager';
import { MemoryTokenVault } from '../src/auth/vault';
import { MovyApiClient } from '../src/http/api-client';
import { createMovyMcpServer } from '../src/server';
import { createStderrLogger } from '../src/utils/logger';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const silentLogger = createStderrLogger(false);

async function setupServer(handler: (method: string, url: URL, body: unknown) => Response) {
  const recordedCalls: Array<{ method: string; path: string; search: string; body: unknown }> = [];

  const fetchFn: FetchLike = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);

    // Ensure X-Dev-User-Id is NEVER sent
    expect(headers.get('x-dev-user-id')).toBeNull();

    if (method === 'GET' && url.pathname === '/v1/me' && !headers.get('authorization')) {
      return jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } });
    }
    if (method === 'POST' && url.pathname === '/v1/auth/login') {
      return jsonResponse(200, {
        accessToken: 'valid-access-token',
        refreshToken: 'valid-refresh-token',
        tokenType: 'Bearer',
        expiresIn: 900,
        user: { id: 'personal-1', email: 'personal@movy.app', status: 'ACTIVE', roles: ['PERSONAL'] },
      });
    }

    const parsedBody =
      typeof init?.body === 'string' && init.body.length > 0 ? JSON.parse(init.body) : undefined;
    recordedCalls.push({
      method,
      path: url.pathname,
      search: url.search,
      body: parsedBody,
    });
    return handler(method, url, parsedBody);
  };

  const sessionManager = new SessionManager({
    apiBaseUrl: 'https://api.example.test/v1',
    vault: new MemoryTokenVault(),
    fetchFn,
    logger: silentLogger,
  });
  await sessionManager.login('personal@movy.app', 'ValidPass123!');

  const apiClient = new MovyApiClient({ sessionManager, fetchFn, logger: silentLogger });
  const runtime = createMovyMcpServer({ sessionManager, apiClient, logger: silentLogger });

  return { runtime, recordedCalls };
}

function parseResult(result: { content: Array<{ type: string; text?: string }> }) {
  return JSON.parse(result.content[0].text ?? '{}');
}

describe('Movy MCP Server behavior (acceptance criteria)', () => {
  it('returns exact API body without invented fields for active student reads', async () => {
    const apiPayload = {
      items: [{ id: 'stu-1', name: 'Carlos', status: 'ACTIVE' }],
      nextCursor: 'opaque-cursor-xyz',
    };

    const { runtime, recordedCalls } = await setupServer(() => jsonResponse(200, apiPayload));

    const res = await runtime.callTool('students_list', {
      status: 'ACTIVE',
      limit: 20,
      cursor: 'prev-cursor',
    });

    expect(res.isError).toBeUndefined();
    expect(parseResult(res)).toEqual(apiPayload);
    expect(recordedCalls[0]).toEqual({
      method: 'GET',
      path: '/v1/students',
      search: '?limit=20&cursor=prev-cursor&status=ACTIVE',
      body: undefined,
    });
  });

  it('maps 404 NOT_FOUND on unlinked student (profile, anamnesis, health metrics) to "Sem acesso." without leaking existence', async () => {
    const { runtime } = await setupServer(() =>
      jsonResponse(404, {
        error: {
          code: 'NOT_FOUND',
          message: 'Student 00000000-0000-0000-0000-000000000999 not found in database',
          requestId: 'req-404',
        },
      }),
    );

    for (const [tool, args] of [
      ['students_get', { id: '00000000-0000-0000-0000-000000000999' }],
      ['student_anamnesis_get', { id: '00000000-0000-0000-0000-000000000999' }],
      [
        'student_health_metrics_list',
        { id: '00000000-0000-0000-0000-000000000999', from: '2026-01-01', to: '2026-01-31' },
      ],
    ] as const) {
      const res = await runtime.callTool(tool, { ...args });
      expect(res.isError).toBe(true);
      const payload = parseResult(res);
      expect(payload).toEqual({
        error: {
          code: 'NOT_FOUND',
          message: 'Sem acesso.',
          requestId: 'req-404',
        },
      });
    }
  });

  it('handles inactive student: profile and chat work, creating routine returns API error intact', async () => {
    const { runtime } = await setupServer((method, url) => {
      if (method === 'GET' && url.pathname === '/v1/students/stu-inactive') {
        return jsonResponse(200, { id: 'stu-inactive', status: 'INACTIVE' });
      }
      if (method === 'POST' && url.pathname === '/v1/students/stu-inactive/chat/thread') {
        return jsonResponse(200, { id: 'thread-1', studentId: 'stu-inactive' });
      }
      if (method === 'POST' && url.pathname === '/v1/students/stu-inactive/routines') {
        return jsonResponse(403, {
          error: {
            code: 'STUDENT_INACTIVE',
            message: 'Active trainer-student link required.',
            requestId: 'req-inact',
          },
        });
      }
      return jsonResponse(500, {});
    });

    const profile = await runtime.callTool('students_get', { id: 'stu-inactive' });
    expect(profile.isError).toBeUndefined();
    expect(parseResult(profile).status).toBe('INACTIVE');

    const chat = await runtime.callTool('student_chat_thread_open', { id: 'stu-inactive' });
    expect(chat.isError).toBeUndefined();
    expect(parseResult(chat).id).toBe('thread-1');

    const routine = await runtime.callTool('student_routines_create', {
      id: 'stu-inactive',
      name: 'Plano A',
    });
    expect(routine.isError).toBe(true);
    expect(parseResult(routine)).toEqual({
      error: {
        code: 'STUDENT_INACTIVE',
        message: 'Active trainer-student link required.',
        requestId: 'req-inact',
      },
    });
  });

  it('requires baseRevision on PUT /routines/{id} and exposes currentRevision on 409 conflict without retrying', async () => {
    const { runtime, recordedCalls } = await setupServer(() =>
      jsonResponse(409, {
        error: {
          code: 'ROUTINE_REVISION_CONFLICT',
          message: 'Routine has been modified.',
          details: { currentRevision: 7 },
          requestId: 'req-409',
        },
      }),
    );

    // Missing baseRevision: blocked before hitting API
    const missingRev = await runtime.callTool('routines_replace', {
      id: 'r1',
      name: 'Treino A',
      workouts: [],
    });
    expect(missingRev.isError).toBe(true);
    expect(recordedCalls).toHaveLength(0);

    // Stale baseRevision: 409 returned once with details.currentRevision, no auto-retry
    const conflict = await runtime.callTool('routines_replace', {
      id: 'r1',
      baseRevision: 4,
      name: 'Treino A',
      workouts: [],
    });
    expect(conflict.isError).toBe(true);
    expect(recordedCalls).toHaveLength(1);
    expect(parseResult(conflict)).toEqual({
      error: {
        code: 'ROUTINE_REVISION_CONFLICT',
        message: 'Routine has been modified.',
        details: { currentRevision: 7 },
        requestId: 'req-409',
      },
    });
  });

  it('blocks all 7 destructive actions unless confirm: true is explicitly passed', async () => {
    const { runtime, recordedCalls } = await setupServer(() => jsonResponse(200, { ok: true }));

    const destructiveCases: Array<[string, Record<string, unknown>]> = [
      ['students_end_link', { id: 's1' }],
      ['students_deactivate', { id: 's1' }],
      ['in_person_classes_cancel', { id: 'c1' }],
      ['routines_set_archive_state', { id: 'r1', action: 'archive' }],
      ['routine_templates_delete', { id: 't1' }],
      ['media_delete', { id: 'm1' }],
      ['chat_messages_delete', { threadId: 'th1', messageId: 'msg1' }],
    ];

    for (const [tool, args] of destructiveCases) {
      const blocked = await runtime.callTool(tool, args);
      expect(blocked.isError).toBe(true);
      expect(parseResult(blocked).error.code).toBe('CONFIRMATION_REQUIRED');
    }
    expect(recordedCalls).toHaveLength(0);

    for (const [tool, args] of destructiveCases) {
      const allowed = await runtime.callTool(tool, { ...args, confirm: true });
      expect(allowed.isError).toBeUndefined();
    }
    expect(recordedCalls).toHaveLength(destructiveCases.length);

    // Unarchive does NOT require confirm
    const unarchive = await runtime.callTool('routines_set_archive_state', {
      id: 'r1',
      action: 'unarchive',
    });
    expect(unarchive.isError).toBeUndefined();
    expect(recordedCalls[recordedCalls.length - 1].path).toBe('/v1/routines/r1/unarchive');
  });

  it('preserves idempotent workout completion check and propagates studio permission errors', async () => {
    const { runtime } = await setupServer((method, url) => {
      if (method === 'POST' && url.pathname === '/v1/students/s1/workout-completions') {
        return jsonResponse(200, { id: 'comp-1', workoutId: 'w1', completedOn: '2026-12-20' });
      }
      if (method === 'GET' && url.pathname === '/v1/studios/st-other/students') {
        return jsonResponse(403, {
          error: { code: 'FORBIDDEN', message: 'Not a member of this studio.', requestId: 'req-st' },
        });
      }
      return jsonResponse(500, {});
    });

    const first = await runtime.callTool('student_workout_completions_mark', {
      id: 's1',
      workoutId: 'w1',
      completedOn: '2026-12-20',
    });
    const second = await runtime.callTool('student_workout_completions_mark', {
      id: 's1',
      workoutId: 'w1',
      completedOn: '2026-12-20',
    });
    expect(parseResult(first)).toEqual(parseResult(second));

    const studioErr = await runtime.callTool('studios_students_list', { id: 'st-other' });
    expect(studioErr.isError).toBe(true);
    expect(parseResult(studioErr).error.code).toBe('FORBIDDEN');
  });

  it('rejects forbidden auth/dev parameters and out-of-range limit before calling API', async () => {
    const { runtime, recordedCalls } = await setupServer(() => jsonResponse(200, {}));

    for (const forbidden of [
      { token: 'abc' },
      { accessToken: 'abc' },
      { refreshToken: 'abc' },
      { password: 'abc' },
      { 'x-dev-user-id': 'abc' },
    ]) {
      const res = await runtime.callTool('personal_get_profile', forbidden);
      expect(res.isError).toBe(true);
      expect(parseResult(res).error.code).toBe('FORBIDDEN_INPUT');
    }

    const badLimit = await runtime.callTool('students_list', { limit: 150 });
    expect(badLimit.isError).toBe(true);
    expect(recordedCalls).toHaveLength(0);
  });
});
