#!/usr/bin/env node
/**
 * Builds an agent-oriented OpenAPI 3.0 Spec from apps/api/openapi.json:
 * - Movy branding + production + local servers
 * - security schemes (Bearer + X-Dev-User-Id)
 * - response component schemas (views) for core resources
 * - notes that Nest responses are still description-only in many routes
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = resolve(root, 'apps/api/openapi.json');
const outDir = resolve(root, 'docs/agent');
const outJson = resolve(outDir, 'openapi.json');
const outYaml = resolve(outDir, 'openapi.yaml');

const source = JSON.parse(readFileSync(sourcePath, 'utf8'));

const responseSchemas = {
  ApiError: {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message', 'requestId'],
        properties: {
          code: { type: 'string', example: 'VALIDATION_ERROR' },
          message: { type: 'string' },
          details: { type: 'object', additionalProperties: true },
          requestId: { type: 'string' },
        },
      },
    },
  },
  PaginatedMeta: {
    type: 'object',
    required: ['items', 'nextCursor'],
    properties: {
      items: { type: 'array', items: {} },
      nextCursor: { type: 'string', nullable: true },
    },
  },
  UserRole: { type: 'string', enum: ['PERSONAL', 'TRAINEE'] },
  ExerciseType: { type: 'string', enum: ['REPS', 'TIME', 'BODYWEIGHT', 'DISTANCE'] },
  WorkoutModality: { type: 'string', enum: ['STRENGTH', 'RUNNING'] },
  RunWorkoutType: {
    type: 'string',
    enum: ['EASY', 'TEMPO', 'INTERVAL', 'LONG', 'RECOVERY', 'CUSTOM'],
  },
  WorkoutSegmentRole: {
    type: 'string',
    enum: ['WARMUP', 'WORK', 'RECOVERY', 'COOLDOWN', 'REPEAT_GROUP'],
  },
  RoutineStatus: { type: 'string', enum: ['DRAFT', 'ACTIVE', 'ARCHIVED'] },
  RoutineKind: { type: 'string', enum: ['ASSIGNED', 'TEMPLATE'] },
  PlannedSetType: { type: 'string', enum: ['WORK', 'WARMUP', 'DROP'] },
  WorkoutWeekday: {
    type: 'string',
    enum: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
  },
  ProfileAvatarView: {
    type: 'object',
    properties: {
      mediaId: { type: 'string', format: 'uuid' },
      mimeType: { type: 'string', example: 'image/jpeg' },
      path: {
        type: 'string',
        description: 'Relative signed path for <img src>, e.g. /v1/public/media/{id}?exp=...&sig=...',
      },
      url: {
        type: 'string',
        description: 'Absolute when PUBLIC_API_BASE_URL is set; otherwise equals path.',
      },
      expiresAt: { type: 'string', format: 'date-time' },
    },
  },
  UserView: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string' },
      email: { type: 'string', format: 'email' },
      status: { type: 'string', enum: ['ACTIVE', 'DISABLED'] },
      roles: { type: 'array', items: { $ref: '#/components/schemas/UserRole' } },
      createdAt: { type: 'string', format: 'date-time' },
      avatar: {
        allOf: [{ $ref: '#/components/schemas/ProfileAvatarView' }],
        nullable: true,
        description: 'Present on GET /me and avatar mutations; may be omitted on auth responses until refreshed.',
      },
    },
  },
  UserProfileView: {
    allOf: [
      { $ref: '#/components/schemas/UserView' },
      {
        type: 'object',
        required: ['avatar'],
        properties: {
          avatar: {
            allOf: [{ $ref: '#/components/schemas/ProfileAvatarView' }],
            nullable: true,
          },
        },
      },
    ],
  },
  SetAvatarFromMediaDto: {
    type: 'object',
    required: ['mediaId'],
    properties: {
      mediaId: { type: 'string', format: 'uuid' },
    },
  },
  AuthTokensResponse: {
    type: 'object',
    required: ['accessToken', 'refreshToken', 'tokenType', 'expiresIn', 'user'],
    properties: {
      accessToken: { type: 'string' },
      refreshToken: { type: 'string' },
      tokenType: { type: 'string', enum: ['Bearer'], example: 'Bearer' },
      expiresIn: {
        type: 'integer',
        example: 900,
        description: 'Access token lifetime in seconds.',
      },
      user: { $ref: '#/components/schemas/UserView' },
    },
  },
  RefreshTokensResponse: {
    type: 'object',
    required: ['accessToken', 'refreshToken', 'tokenType', 'expiresIn'],
    properties: {
      accessToken: { type: 'string' },
      refreshToken: { type: 'string' },
      tokenType: { type: 'string', enum: ['Bearer'], example: 'Bearer' },
      expiresIn: {
        type: 'integer',
        example: 900,
        description: 'Access token lifetime in seconds.',
      },
    },
  },
  PlannedSetView: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      position: { type: 'integer' },
      type: { $ref: '#/components/schemas/PlannedSetType' },
      targetReps: { type: 'integer', nullable: true },
      targetSeconds: { type: 'integer', nullable: true },
      targetLoadKg: { type: 'number', nullable: true },
      restSeconds: { type: 'integer', nullable: true },
    },
  },
  WorkoutSegmentView: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      position: { type: 'integer' },
      role: { $ref: '#/components/schemas/WorkoutSegmentRole' },
      repeatCount: { type: 'integer', nullable: true },
      targetDistanceMeters: { type: 'integer', nullable: true },
      targetDurationSeconds: { type: 'integer', nullable: true },
      targetPaceSecPerKmMin: { type: 'integer', nullable: true },
      targetPaceSecPerKmMax: { type: 'integer', nullable: true },
      notes: { type: 'string', nullable: true },
      children: {
        type: 'array',
        items: { $ref: '#/components/schemas/WorkoutSegmentView' },
      },
    },
  },
  RoutineExerciseView: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      exerciseId: { type: 'string', format: 'uuid' },
      position: { type: 'integer' },
      groupKey: { type: 'string', maxLength: 16, nullable: true },
      restSeconds: { type: 'integer', nullable: true },
      notes: { type: 'string', nullable: true },
      exercise: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          category: { type: 'string' },
          exerciseType: { $ref: '#/components/schemas/ExerciseType' },
          instructions: { type: 'string', nullable: true },
        },
      },
      plannedSets: {
        type: 'array',
        items: { $ref: '#/components/schemas/PlannedSetView' },
      },
    },
  },
  RoutineWorkoutView: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string' },
      position: { type: 'integer' },
      modality: { $ref: '#/components/schemas/WorkoutModality' },
      runType: { allOf: [{ $ref: '#/components/schemas/RunWorkoutType' }], nullable: true },
      scheduledDate: {
        type: 'string',
        nullable: true,
        example: '2026-12-10',
        description: 'YYYY-MM-DD when fixed-date workout; null otherwise.',
      },
      scheduledWeekday: {
        allOf: [{ $ref: '#/components/schemas/WorkoutWeekday' }],
        nullable: true,
      },
      exercises: {
        type: 'array',
        items: { $ref: '#/components/schemas/RoutineExerciseView' },
      },
      segments: {
        type: 'array',
        items: { $ref: '#/components/schemas/WorkoutSegmentView' },
      },
    },
  },
  RoutineSummary: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      authorId: { type: 'string', format: 'uuid' },
      traineeId: { type: 'string', format: 'uuid' },
      name: { type: 'string' },
      status: { $ref: '#/components/schemas/RoutineStatus' },
      kind: { $ref: '#/components/schemas/RoutineKind' },
      revision: { type: 'integer' },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },
  RoutineDetail: {
    allOf: [
      { $ref: '#/components/schemas/RoutineSummary' },
      {
        type: 'object',
        properties: {
          workouts: {
            type: 'array',
            items: { $ref: '#/components/schemas/RoutineWorkoutView' },
          },
        },
      },
    ],
  },
  AvailableWorkoutItem: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string' },
      position: { type: 'integer' },
      modality: { $ref: '#/components/schemas/WorkoutModality' },
      runType: { allOf: [{ $ref: '#/components/schemas/RunWorkoutType' }], nullable: true },
      scheduledDate: {
        type: 'string',
        nullable: true,
        example: '2026-12-10',
      },
      scheduledWeekday: {
        allOf: [{ $ref: '#/components/schemas/WorkoutWeekday' }],
        nullable: true,
      },
      routineId: { type: 'string', format: 'uuid' },
      routineName: { type: 'string' },
      routineRevision: { type: 'integer' },
      authorId: { type: 'string', format: 'uuid' },
      exercises: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'position', 'groupKey'],
          properties: {
            id: { type: 'string', format: 'uuid' },
            position: { type: 'integer' },
            groupKey: { type: 'string', maxLength: 16, nullable: true },
          },
        },
      },
      exerciseCount: { type: 'integer' },
      segmentCount: { type: 'integer' },
    },
  },
  OfflinePackage: {
    type: 'object',
    properties: {
      fetchedAt: { type: 'string', format: 'date-time' },
      routineId: { type: 'string', format: 'uuid' },
      routineName: { type: 'string' },
      routineRevision: { type: 'integer' },
      workout: { $ref: '#/components/schemas/RoutineWorkoutView' },
    },
  },
  ActivateRoutineResponse: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      status: { type: 'string', enum: ['ACTIVE'] },
      kind: { $ref: '#/components/schemas/RoutineKind' },
      revision: { type: 'integer' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },
  MuscleView: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string' },
      slug: { type: 'string' },
    },
  },
  RunningWorkoutExample: {
    type: 'object',
    description:
      'Example shape for modality=RUNNING. Prefer CreateRoutineDto/ReplaceRoutineDto + WorkoutInputDto/WorkoutSegmentInputDto for requests.',
    properties: {
      name: { type: 'string', example: 'VO2 5x1000' },
      position: { type: 'integer', example: 1 },
      modality: { type: 'string', enum: ['RUNNING'] },
      runType: { type: 'string', enum: ['INTERVAL'] },
      exercises: { type: 'array', maxItems: 0, items: {} },
      segments: {
        type: 'array',
        items: { $ref: '#/components/schemas/WorkoutSegmentInputDto' },
      },
    },
  },
};

function yamlEscape(value) {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  const s = String(value);
  if (s === '') return "''";
  if (/[:\-?\[\]{}#&*!|>'"%@`\n,]/.test(s) || s !== s.trim()) {
    return JSON.stringify(s);
  }
  return s;
}

function toYaml(value, indent = 0) {
  const pad = '  '.repeat(indent);
  if (value === null || typeof value !== 'object') {
    return yamlEscape(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object') {
          const body = toYaml(item, indent + 1);
          return `${pad}- ${body.replace(/^\s+/, '')}`;
        }
        return `${pad}- ${yamlEscape(item)}`;
      })
      .join('\n');
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  return entries
    .map(([k, v]) => {
      if (v !== null && typeof v === 'object') {
        if (Array.isArray(v) && v.length === 0) return `${pad}${k}: []`;
        if (!Array.isArray(v) && Object.keys(v).length === 0) return `${pad}${k}: {}`;
        return `${pad}${k}:\n${toYaml(v, indent + 1)}`;
      }
      return `${pad}${k}: ${yamlEscape(v)}`;
    })
    .join('\n');
}

const doc = {
  openapi: '3.0.3',
  info: {
    title: 'Movy API',
    description: [
      'OpenAPI Spec da Movy API v1 para agentes e clientes.',
      '',
      'Base path: `/v1`.',
      'Dev (`AUTH_DISABLED=true`): não exige Bearer; use header `X-Dev-User-Id` para impersonar usuário.',
      'Prod: `Authorization: Bearer <accessToken>`.',
      '',
      'Treinos de corrida: `Workout.modality=RUNNING` + `runType` + `segments` (prescrição),',
      '`POST/GET /me/run-sessions`, `GET /students/{id}/run-sessions/{sessionId}` e integração Strava.',
      '',
      'Foto de perfil: `PUT/DELETE /me/avatar`; `GET /me` e listagens de alunos/personais incluem `avatar`.',
      '',
      'Schemas de request vêm do Nest (DTOs). Schemas `*View` / `RoutineDetail` / `OfflinePackage`',
      'foram adicionados para respostas e uso por agentes.',
      '',
      'Fontes: docs/agent/movy-api-especialista.md, docs/contrato-frontend-v1.md',
    ].join('\n'),
    version: '1.0.0',
  },
  servers: [
    {
      url: 'https://movy-api.vercel.app',
      description: 'Produção (Vercel)',
    },
    {
      url: 'http://localhost:4000',
      description: 'API local (PORT=4000)',
    },
  ],
  tags:
    Array.isArray(source.tags) && source.tags.length > 0
      ? source.tags
      : [
          { name: 'Health' },
          { name: 'Auth' },
          { name: 'Users' },
          { name: 'Relationships' },
          { name: 'Exercises' },
          { name: 'Media' },
          { name: 'Routines' },
          { name: 'Workout Sessions' },
          { name: 'History' },
          { name: 'Sharing' },
          { name: 'Chat' },
          { name: 'Health Metrics' },
          { name: 'Notifications' },
        ],
  paths: source.paths,
  components: {
    securitySchemes: {
      bearer: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Access token JWT (quando AUTH_DISABLED=false)',
      },
      devUser: {
        type: 'apiKey',
        in: 'header',
        name: 'X-Dev-User-Id',
        description:
          'UUID de usuário existente para impersonação em AUTH_DISABLED=true. Sem header usa dev@opengym.local.',
      },
    },
    schemas: {
      ...(source.components?.schemas ?? {}),
      ...responseSchemas,
    },
  },
  security: [{ bearer: [] }, { devUser: [] }],
};

const stravaCallback = doc.paths['/v1/integrations/strava/callback']?.get;
if (stravaCallback) stravaCallback.security = [];

// Attach useful response refs on key operations without rewriting Nest metadata wholesale.
const enrich = [
  ['/v1/auth/register', 'post', '201', 'AuthTokensResponse'],
  ['/v1/auth/login', 'post', '200', 'AuthTokensResponse'],
  ['/v1/auth/refresh', 'post', '200', 'RefreshTokensResponse'],
  ['/v1/me', 'get', '200', 'UserProfileView'],
  ['/v1/me/avatar', 'put', '200', 'UserProfileView'],
  ['/v1/me/avatar', 'delete', '200', 'UserProfileView'],
  ['/v1/me/routines', 'post', '201', 'RoutineDetail'],
  ['/v1/students/{id}/routines', 'post', '201', 'RoutineDetail'],
  ['/v1/routines/{id}', 'get', '200', 'RoutineDetail'],
  ['/v1/routines/{id}', 'put', '200', 'RoutineDetail'],
  ['/v1/routines/{id}/activate', 'post', '200', 'ActivateRoutineResponse'],
  ['/v1/routines/{id}/copy', 'post', '201', 'RoutineDetail'],
  ['/v1/routine-templates/{id}/apply', 'post', '201', 'RoutineDetail'],
  ['/v1/me/workouts/{id}/offline-package', 'get', '200', 'OfflinePackage'],
];

for (const [pathKey, method, status, schemaName] of enrich) {
  const op = doc.paths?.[pathKey]?.[method];
  if (!op) continue;
  op.responses = op.responses ?? {};
  op.responses[status] = {
    ...(op.responses[status] ?? { description: 'Success' }),
    content: {
      'application/json': {
        schema: { $ref: `#/components/schemas/${schemaName}` },
      },
    },
  };
}

mkdirSync(outDir, { recursive: true });
writeFileSync(outJson, JSON.stringify(doc, null, 2) + '\n', 'utf8');
writeFileSync(
  outYaml,
  `# Movy API OpenAPI 3.0 — pacote agente\n# Gerado por scripts/build-agent-openapi.mjs a partir de apps/api/openapi.json\n${toYaml(doc)}\n`,
  'utf8',
);

console.log(`Wrote ${outJson}`);
console.log(`Wrote ${outYaml}`);
console.log(`paths=${Object.keys(doc.paths).length} schemas=${Object.keys(doc.components.schemas).length}`);
