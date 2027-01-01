import { loadOpenApiSpec } from '../src/openapi/schema-builder';
import { buildToolCatalog } from '../src/tools/catalog';

const FORBIDDEN_ROUTE_PATTERNS: RegExp[] = [
  /\/v1\/auth\//,
  /^DELETE \/v1\/me$/,
  /\/v1\/invitations\/accept$/,
  /\/v1\/me\/trainers/,
  /^POST \/v1\/me\/routines$/,
  /\/v1\/me\/workouts/,
  /\/v1\/me\/workout-sessions/,
  /\/v1\/me\/workout-completions/,
  /\/v1\/me\/exercises/,
  /\/v1\/me\/run-sessions/,
  /\/v1\/me\/anamnesis/,
  /\/v1\/me\/health-metrics/,
  /strava/i,
  /external-activities/i,
  /\/v1\/internal\//,
  /\/v1\/health/,
  /\/v1\/public\//,
  /\/v1\/me\/device-tokens/,
];

describe('MCP tool catalog vs docs/agent/openapi.json', () => {
  const spec = loadOpenApiSpec();
  const tools = buildToolCatalog(spec);

  it('publishes exactly 74 tools matching every row of sections 1 through 8', () => {
    expect(tools).toHaveLength(74);

    const bySection = tools.reduce<Record<number, number>>((acc, tool) => {
      acc[tool.section] = (acc[tool.section] ?? 0) + 1;
      return acc;
    }, {});

    expect(bySection).toEqual({
      1: 6,
      2: 10,
      3: 2,
      4: 23,
      5: 6,
      6: 9,
      7: 7,
      8: 11,
    });

    const uniqueNames = new Set(tools.map((t) => t.name));
    expect(uniqueNames.size).toBe(tools.length);
  });

  it('every tool route exists in docs/agent/openapi.json and is cited in its description', () => {
    for (const tool of tools) {
      expect(tool.description).toContain('OpenAPI (docs/agent/openapi.json)');
      for (const route of tool.routes) {
        const specPath = spec.paths[route.path];
        expect(specPath).toBeDefined();
        expect(specPath?.[route.method.toLowerCase()]).toBeDefined();
        expect(tool.description).toContain(`${route.method} ${route.path}`);
      }
    }
  });

  it('never exposes any route from "Fora desta camada" (auth, trainee self-execution, Strava, public/internal, device tokens)', () => {
    for (const tool of tools) {
      for (const route of tool.routes) {
        const signature = `${route.method} ${route.path}`;
        for (const forbidden of FORBIDDEN_ROUTE_PATTERNS) {
          expect(signature).not.toMatch(forbidden);
        }
      }
    }
  });

  it('marks every OpenAPI required field as required on the corresponding tool input schema', () => {
    const byName = new Map(tools.map((t) => [t.name, t]));

    expect(byName.get('routines_replace')?.inputSchema.required).toEqual(
      expect.arrayContaining(['id', 'baseRevision', 'name', 'workouts']),
    );
    expect(byName.get('calendar_get')?.inputSchema.required).toEqual(
      expect.arrayContaining(['from', 'to']),
    );
    expect(byName.get('student_health_metrics_list')?.inputSchema.required).toEqual(
      expect.arrayContaining(['id', 'from', 'to']),
    );
    expect(byName.get('student_workout_completions_mark')?.inputSchema.required).toEqual(
      expect.arrayContaining(['id', 'workoutId', 'completedOn']),
    );

    // Exhaustively verify single-route JSON tools preserve every OpenAPI required param & body field
    for (const tool of tools) {
      if (tool.routes.length !== 1 || tool.name === 'personal_set_avatar') {
        continue;
      }
      const route = tool.routes[0];
      const op = spec.paths[route.path]?.[route.method.toLowerCase()];
      const expectedRequired = new Set<string>();
      for (const param of op?.parameters ?? []) {
        if (param.required || param.in === 'path') {
          expectedRequired.add(param.name);
        }
      }
      const bodySchemaRef = op?.requestBody?.content?.['application/json']?.schema?.$ref as
        | string
        | undefined;
      if (bodySchemaRef?.startsWith('#/components/schemas/')) {
        const schemaName = bodySchemaRef.replace('#/components/schemas/', '');
        const bodySchema = spec.components?.schemas?.[schemaName];
        if (Array.isArray(bodySchema?.required)) {
          for (const field of bodySchema.required) {
            if (typeof field === 'string') {
              expectedRequired.add(field);
            }
          }
        }
      }

      if (expectedRequired.size > 0) {
        expect(tool.inputSchema.required).toEqual(
          expect.arrayContaining(Array.from(expectedRequired)),
        );
      }
    }
  });

  it('documents one-time invitation token behavior on invitations_create', () => {
    const inviteTool = tools.find((t) => t.name === 'invitations_create');
    expect(inviteTool).toBeDefined();
    expect(inviteTool?.description).toMatch(/uma única vez/i);
    expect(inviteTool?.description).toMatch(/não volta na listagem/i);
  });

  it('marks all 7 destructive tools as requiring explicit confirmation', () => {
    const destructiveNames = [
      'students_end_link',
      'students_deactivate',
      'in_person_classes_cancel',
      'routines_set_archive_state',
      'routine_templates_delete',
      'media_delete',
      'chat_messages_delete',
    ];

    for (const name of destructiveNames) {
      const tool = tools.find((t) => t.name === name);
      expect(tool).toBeDefined();
      expect(tool?.requiresConfirmation).toBe(true);
      expect(tool?.annotations.destructiveHint).toBe(true);
      expect(tool?.annotations.readOnlyHint).toBe(false);
      expect(tool?.inputSchema.properties.confirm).toBeDefined();
    }
  });

  it('publishes accurate MCP tool annotations for read-only, idempotent, and mutating tools', () => {
    const byName = new Map(tools.map((t) => [t.name, t]));

    for (const tool of tools) {
      expect(tool.annotations).toBeDefined();
      expect(tool.annotations.openWorldHint).toBe(false);
      const isAllGet = tool.routes.every((r) => r.method === 'GET');
      if (isAllGet) {
        expect(tool.annotations.readOnlyHint).toBe(true);
        expect(tool.annotations.destructiveHint).toBe(false);
        expect(tool.annotations.idempotentHint).toBe(true);
      } else {
        expect(tool.annotations.readOnlyHint).toBe(false);
      }
    }

    expect(byName.get('student_workout_completions_mark')?.annotations.idempotentHint).toBe(true);
    expect(byName.get('in_person_classes_cancel')?.annotations).toMatchObject({
      destructiveHint: true,
      idempotentHint: true,
    });
    expect(byName.get('studios_migrate_my_students')?.annotations.idempotentHint).toBe(true);
    expect(byName.get('routines_replace')?.annotations.idempotentHint).toBe(false);
  });
});
