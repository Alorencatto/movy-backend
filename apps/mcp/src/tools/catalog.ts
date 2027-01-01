import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { ConfirmationRequiredError } from '../errors';
import type { MovyApiClient } from '../http/api-client';
import {
  resolveOperationInfo,
  type HttpMethod,
  type JsonSchemaObject,
  type OpenApiSpec,
  type ResolvedOperationInfo,
} from '../openapi/schema-builder';

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolDefinition {
  name: string;
  section: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  routes: Array<{ method: HttpMethod; path: string }>;
  description: string;
  inputSchema: JsonSchemaObject;
  annotations: McpToolAnnotations;
  requiresConfirmation?: boolean;
  execute(args: Record<string, unknown>, client: MovyApiClient): Promise<unknown>;
}

interface SimpleRouteToolConfig {
  name: string;
  section: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  method: HttpMethod;
  path: string;
  summary: string;
  notes?: string;
  requiresConfirmation?: boolean;
  confirmationAction?: string;
  annotations?: McpToolAnnotations;
}

const CONFIRM_PROPERTY: Record<string, unknown> = {
  type: 'boolean',
  const: true,
  description:
    'Confirmação explícita obrigatória do personal nesta chamada para executar a ação destrutiva.',
};

function interpolatePath(template: string, args: Record<string, unknown>, info: ResolvedOperationInfo): string {
  let result = template;
  for (const param of info.pathParams) {
    const raw = args[param.name];
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      throw new Error(`Parâmetro de rota obrigatório ausente: ${param.name}`);
    }
    result = result.replace(`{${param.name}}`, encodeURIComponent(String(raw)));
  }
  return result.replace(/^\/v1(?=\/|$)/, '');
}

function extractQuery(
  args: Record<string, unknown>,
  info: ResolvedOperationInfo,
): Record<string, string | number | boolean | undefined> | undefined {
  if (info.queryParams.length === 0) {
    return undefined;
  }
  const query: Record<string, string | number | boolean | undefined> = {};
  let hasAny = false;
  for (const param of info.queryParams) {
    const val = args[param.name];
    if (val !== undefined && val !== null) {
      if (param.name === 'limit') {
        const num = Number(val);
        if (!Number.isInteger(num) || num < 1 || num > 100) {
          throw new Error('O parâmetro "limit" deve ser um inteiro entre 1 e 100.');
        }
        query[param.name] = num;
      } else {
        query[param.name] = val as string | number | boolean;
      }
      hasAny = true;
    }
  }
  return hasAny ? query : undefined;
}

function extractJsonBody(
  args: Record<string, unknown>,
  info: ResolvedOperationInfo,
): Record<string, unknown> | undefined {
  if (!info.bodySchema?.properties) {
    return undefined;
  }
  const body: Record<string, unknown> = {};
  let hasAny = false;
  for (const key of Object.keys(info.bodySchema.properties as Record<string, unknown>)) {
    if (args[key] !== undefined) {
      body[key] = args[key];
      hasAny = true;
    }
  }
  return hasAny || info.bodyRequired ? body : undefined;
}

function buildOpenApiCitation(infos: ResolvedOperationInfo[]): string {
  const parts = infos.map((info) => {
    const schemaPart = info.requestSchemaName ? `schema ${info.requestSchemaName}` : info.operationId ?? `${info.method} ${info.path}`;
    return `${info.method} ${info.path} (${schemaPart})`;
  });
  return `OpenAPI (docs/agent/openapi.json): ${parts.join(' | ')}.`;
}

function deriveDefaultAnnotations(cfg: SimpleRouteToolConfig): McpToolAnnotations {
  let base: McpToolAnnotations;
  switch (cfg.method) {
    case 'GET':
      base = {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      };
      break;
    case 'DELETE':
      base = {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      };
      break;
    case 'PUT':
    case 'PATCH':
      base = {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      };
      break;
    case 'POST':
    default:
      base = {
        readOnlyHint: false,
        destructiveHint: Boolean(cfg.requiresConfirmation),
        idempotentHint: false,
        openWorldHint: false,
      };
      break;
  }

  return {
    ...base,
    ...(cfg.requiresConfirmation ? { destructiveHint: true } : {}),
    ...(cfg.annotations ?? {}),
  };
}

function createSimpleTool(spec: OpenApiSpec, cfg: SimpleRouteToolConfig): McpToolDefinition {
  const info = resolveOperationInfo(spec, cfg.method, cfg.path);
  const inputSchema: JsonSchemaObject = {
    type: 'object',
    properties: {
      ...info.inputSchema.properties,
      ...(cfg.requiresConfirmation ? { confirm: CONFIRM_PROPERTY } : {}),
    },
    required: [
      ...(info.inputSchema.required ?? []),
      ...(cfg.requiresConfirmation ? ['confirm'] : []),
    ],
    additionalProperties: false,
  };
  if (inputSchema.required && inputSchema.required.length === 0) {
    delete inputSchema.required;
  }

  const descriptionParts = [
    cfg.summary,
    `Rota: ${cfg.method} ${cfg.path}.`,
    buildOpenApiCitation([info]),
  ];
  if (cfg.notes) {
    descriptionParts.push(cfg.notes);
  }
  if (cfg.requiresConfirmation) {
    descriptionParts.push(
      'Ação difícil de desfazer: exige confirm: true nesta chamada após confirmação explícita do personal.',
    );
  }

  return {
    name: cfg.name,
    section: cfg.section,
    routes: [{ method: cfg.method, path: cfg.path }],
    description: descriptionParts.join(' '),
    inputSchema,
    annotations: deriveDefaultAnnotations(cfg),
    requiresConfirmation: cfg.requiresConfirmation,
    async execute(args, client) {
      if (cfg.requiresConfirmation && args.confirm !== true) {
        throw new ConfirmationRequiredError(cfg.name, cfg.confirmationAction ?? cfg.summary);
      }
      const path = interpolatePath(cfg.path, args, info);
      const query = extractQuery(args, info);
      const jsonBody = extractJsonBody(args, info);
      return client.request({
        method: cfg.method,
        path,
        query,
        jsonBody,
      });
    },
  };
}

function buildFileBlobFromArgs(args: Record<string, unknown>): { blob: Blob; filename: string } {
  const filePath = typeof args.filePath === 'string' ? args.filePath.trim() : '';
  const fileBase64 = typeof args.fileBase64 === 'string' ? args.fileBase64.trim() : '';
  const mimeType =
    typeof args.mimeType === 'string' && args.mimeType.trim()
      ? args.mimeType.trim()
      : 'application/octet-stream';

  if (filePath) {
    const buffer = readFileSync(filePath);
    const filename =
      typeof args.filename === 'string' && args.filename.trim()
        ? args.filename.trim()
        : basename(filePath);
    return { blob: new Blob([buffer], { type: mimeType }), filename };
  }

  if (fileBase64) {
    const buffer = Buffer.from(fileBase64, 'base64');
    const filename =
      typeof args.filename === 'string' && args.filename.trim() ? args.filename.trim() : 'upload.bin';
    return { blob: new Blob([buffer], { type: mimeType }), filename };
  }

  throw new Error('Informe "filePath" ou "fileBase64" para enviar arquivo.');
}

function createAvatarTool(spec: OpenApiSpec): McpToolDefinition {
  const info = resolveOperationInfo(spec, 'PUT', '/v1/me/avatar');
  return {
    name: 'personal_set_avatar',
    section: 1,
    routes: [{ method: 'PUT', path: '/v1/me/avatar' }],
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    description: [
      'Definir ou trocar a foto de perfil do personal via mediaId (JSON) ou upload de imagem (multipart/form-data: JPEG, PNG ou WEBP).',
      'Rota: PUT /v1/me/avatar.',
      buildOpenApiCitation([info]),
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        mediaId: {
          type: 'string',
          format: 'uuid',
          description: 'UUID de uma mídia já enviada (alternativa ao envio direto de arquivo).',
        },
        filePath: {
          type: 'string',
          description: 'Caminho local do arquivo de imagem (JPEG, PNG ou WEBP) para envio multipart.',
        },
        fileBase64: {
          type: 'string',
          description: 'Conteúdo da imagem em base64 (alternativa a filePath).',
        },
        filename: {
          type: 'string',
          description: 'Nome do arquivo quando enviado via fileBase64.',
        },
        mimeType: {
          type: 'string',
          description: 'MIME type da imagem (ex.: image/jpeg, image/png, image/webp).',
        },
      },
      additionalProperties: false,
    },
    async execute(args, client) {
      if (typeof args.mediaId === 'string' && args.mediaId.trim()) {
        return client.request({
          method: 'PUT',
          path: '/me/avatar',
          jsonBody: { mediaId: args.mediaId.trim() },
        });
      }
      const { blob, filename } = buildFileBlobFromArgs(args);
      const formData = new FormData();
      formData.append('file', blob, filename);
      return client.request({
        method: 'PUT',
        path: '/me/avatar',
        formData,
      });
    },
  };
}

function createMediaUploadTool(spec: OpenApiSpec): McpToolDefinition {
  const multipartInfo = resolveOperationInfo(spec, 'POST', '/v1/media');
  const sessionInfo = resolveOperationInfo(spec, 'POST', '/v1/media/upload-session');
  const blobInfo = resolveOperationInfo(spec, 'POST', '/v1/media/blob-upload');

  return {
    name: 'media_upload',
    section: 4,
    routes: [
      { method: 'POST', path: '/v1/media' },
      { method: 'POST', path: '/v1/media/upload-session' },
      { method: 'POST', path: '/v1/media/blob-upload' },
    ],
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    description: [
      'Enviar mídia própria (imagem ou vídeo). Use mode="multipart" (padrão) para POST /v1/media; para arquivos acima do limite do multipart (~4.5MB), use mode="upload-session" (POST /v1/media/upload-session) ou mode="blob-upload" (POST /v1/media/blob-upload).',
      'Rotas: POST /v1/media, POST /v1/media/upload-session, POST /v1/media/blob-upload.',
      buildOpenApiCitation([multipartInfo, sessionInfo, blobInfo]),
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['multipart', 'upload-session', 'blob-upload'],
          default: 'multipart',
          description: 'Fluxo de upload: multipart (POST /v1/media), upload-session ou blob-upload.',
        },
        filePath: { type: 'string', description: 'Caminho local do arquivo (para mode="multipart").' },
        fileBase64: { type: 'string', description: 'Conteúdo em base64 (para mode="multipart").' },
        filename: { type: 'string', description: 'Nome do arquivo.' },
        mimeType: { type: 'string', description: 'MIME type do arquivo.' },
        ...(sessionInfo.inputSchema.properties ?? {}),
        purpose: {
          type: 'string',
          enum: ['EXERCISE', 'CHAT'],
          default: 'EXERCISE',
          description: 'Finalidade da mídia (EXERCISE ou CHAT).',
        },
        source: { type: 'string' },
        license: { type: 'string' },
        attribution: { type: 'string' },
        blobPayload: {
          type: 'object',
          description: 'Corpo HandleUploadBody enviado para POST /v1/media/blob-upload.',
        },
      },
      additionalProperties: false,
    },
    async execute(args, client) {
      const mode = (args.mode as string | undefined) ?? 'multipart';
      if (mode === 'upload-session') {
        const jsonBody = extractJsonBody(args, sessionInfo);
        return client.request({
          method: 'POST',
          path: '/media/upload-session',
          jsonBody,
        });
      }
      if (mode === 'blob-upload') {
        return client.request({
          method: 'POST',
          path: '/media/blob-upload',
          jsonBody: args.blobPayload ?? {},
        });
      }

      const { blob, filename } = buildFileBlobFromArgs(args);
      const formData = new FormData();
      formData.append('file', blob, filename);
      for (const field of ['purpose', 'source', 'license', 'attribution']) {
        if (typeof args[field] === 'string' && args[field] !== '') {
          formData.append(field, args[field] as string);
        }
      }
      return client.request({
        method: 'POST',
        path: '/media',
        formData,
      });
    },
  };
}

function createRoutinesListTool(spec: OpenApiSpec): McpToolDefinition {
  const allInfo = resolveOperationInfo(spec, 'GET', '/v1/routines');
  const ownInfo = resolveOperationInfo(spec, 'GET', '/v1/me/routines');

  return {
    name: 'routines_list',
    section: 4,
    routes: [
      { method: 'GET', path: '/v1/routines' },
      { method: 'GET', path: '/v1/me/routines' },
    ],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    description: [
      'Listar planos que eu assino ou que estão visíveis para mim. Por padrão chama GET /v1/routines; com onlyOwn=true chama GET /v1/me/routines.',
      'Rotas: GET /v1/routines e GET /v1/me/routines.',
      buildOpenApiCitation([allInfo, ownInfo]),
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        ...allInfo.inputSchema.properties,
        onlyOwn: {
          type: 'boolean',
          default: false,
          description: 'Quando true, consulta GET /v1/me/routines; quando false (padrão), consulta GET /v1/routines.',
        },
      },
      additionalProperties: false,
    },
    async execute(args, client) {
      const useOwn = args.onlyOwn === true;
      const targetInfo = useOwn ? ownInfo : allInfo;
      const query = extractQuery(args, targetInfo);
      return client.request({
        method: 'GET',
        path: useOwn ? '/me/routines' : '/routines',
        query,
      });
    },
  };
}

function createRoutinesArchiveStateTool(spec: OpenApiSpec): McpToolDefinition {
  const archiveInfo = resolveOperationInfo(spec, 'POST', '/v1/routines/{id}/archive');
  const unarchiveInfo = resolveOperationInfo(spec, 'POST', '/v1/routines/{id}/unarchive');

  return {
    name: 'routines_set_archive_state',
    section: 4,
    routes: [
      { method: 'POST', path: '/v1/routines/{id}/archive' },
      { method: 'POST', path: '/v1/routines/{id}/unarchive' },
    ],
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    description: [
      'Arquivar ou desarquivar um plano. action="archive" chama POST /v1/routines/{id}/archive e exige confirm: true após confirmação explícita do personal; action="unarchive" chama POST /v1/routines/{id}/unarchive.',
      'Rotas: POST /v1/routines/{id}/archive e POST /v1/routines/{id}/unarchive.',
      buildOpenApiCitation([archiveInfo, unarchiveInfo]),
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        ...archiveInfo.inputSchema.properties,
        action: {
          type: 'string',
          enum: ['archive', 'unarchive'],
          description: 'Ação desejada: "archive" para arquivar ou "unarchive" para desarquivar.',
        },
        confirm: {
          type: 'boolean',
          description:
            'Obrigatório (confirm: true) quando action="archive", após confirmação explícita do personal.',
        },
      },
      required: ['id', 'action'],
      additionalProperties: false,
    },
    requiresConfirmation: true,
    async execute(args, client) {
      const action = args.action;
      if (action !== 'archive' && action !== 'unarchive') {
        throw new Error('Parâmetro "action" deve ser "archive" ou "unarchive".');
      }
      if (action === 'archive' && args.confirm !== true) {
        throw new ConfirmationRequiredError('routines_set_archive_state', 'arquivar plano');
      }
      const targetInfo = action === 'archive' ? archiveInfo : unarchiveInfo;
      const path = interpolatePath(targetInfo.path, args, targetInfo);
      return client.request({
        method: 'POST',
        path,
      });
    },
  };
}

function createStudentRunSessionsTool(spec: OpenApiSpec): McpToolDefinition {
  const listInfo = resolveOperationInfo(spec, 'GET', '/v1/students/{id}/run-sessions');
  const detailInfo = resolveOperationInfo(spec, 'GET', '/v1/students/{id}/run-sessions/{sessionId}');

  return {
    name: 'student_run_sessions_get',
    section: 6,
    routes: [
      { method: 'GET', path: '/v1/students/{id}/run-sessions' },
      { method: 'GET', path: '/v1/students/{id}/run-sessions/{sessionId}' },
    ],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    description: [
      'Listar corridas do aluno (GET /v1/students/{id}/run-sessions) ou abrir o detalhe de uma corrida específica informando sessionId (GET /v1/students/{id}/run-sessions/{sessionId}). Métricas de origem STRAVA não são retornadas pela API.',
      'Rotas: GET /v1/students/{id}/run-sessions e GET /v1/students/{id}/run-sessions/{sessionId}.',
      buildOpenApiCitation([listInfo, detailInfo]),
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        ...listInfo.inputSchema.properties,
        sessionId: {
          type: 'string',
          description: 'Opcional: ID da sessão de corrida para consultar o detalhe em GET /v1/students/{id}/run-sessions/{sessionId}.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    async execute(args, client) {
      if (typeof args.sessionId === 'string' && args.sessionId.trim()) {
        const path = interpolatePath(detailInfo.path, args, detailInfo);
        return client.request({ method: 'GET', path });
      }
      const path = interpolatePath(listInfo.path, args, listInfo);
      return client.request({ method: 'GET', path });
    },
  };
}

function createStudentSessionHealthMetricsTool(spec: OpenApiSpec): McpToolDefinition {
  const listInfo = resolveOperationInfo(
    spec,
    'GET',
    '/v1/students/{id}/workout-sessions/{sessionId}/health-metrics',
  );
  const summaryInfo = resolveOperationInfo(
    spec,
    'GET',
    '/v1/students/{id}/workout-sessions/{sessionId}/health-metrics/summary',
  );

  return {
    name: 'student_session_health_metrics_get',
    section: 6,
    routes: [
      { method: 'GET', path: '/v1/students/{id}/workout-sessions/{sessionId}/health-metrics' },
      { method: 'GET', path: '/v1/students/{id}/workout-sessions/{sessionId}/health-metrics/summary' },
    ],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    description: [
      'Ler métricas de saúde de uma sessão de treino do aluno (GET /v1/students/{id}/workout-sessions/{sessionId}/health-metrics) ou o resumo agregado com summary=true (GET /v1/students/{id}/workout-sessions/{sessionId}/health-metrics/summary).',
      'Rotas: GET /v1/students/{id}/workout-sessions/{sessionId}/health-metrics e GET /v1/students/{id}/workout-sessions/{sessionId}/health-metrics/summary.',
      buildOpenApiCitation([listInfo, summaryInfo]),
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        ...listInfo.inputSchema.properties,
        summary: {
          type: 'boolean',
          default: false,
          description: 'Quando true, retorna o resumo agregado (/summary).',
        },
      },
      required: ['id', 'sessionId'],
      additionalProperties: false,
    },
    async execute(args, client) {
      const targetInfo = args.summary === true ? summaryInfo : listInfo;
      const path = interpolatePath(targetInfo.path, args, targetInfo);
      return client.request({ method: 'GET', path });
    },
  };
}

/**
 * Builds the closed list of 74 MCP tools — one for every row in Sections 1–8 of issue #25.
 * Zero routes from "Fora desta camada" (auth, trainee self-execution, Strava, internal/public, device tokens).
 */
export function buildToolCatalog(spec: OpenApiSpec): McpToolDefinition[] {
  return [
    // =========================================================================
    // 1. Conta do personal (6)
    // =========================================================================
    createSimpleTool(spec, {
      name: 'personal_get_profile',
      section: 1,
      method: 'GET',
      path: '/v1/me',
      summary: 'Ver meu perfil de personal (nome, fuso, CREF, foto).',
    }),
    createSimpleTool(spec, {
      name: 'personal_update_profile',
      section: 1,
      method: 'PATCH',
      path: '/v1/me',
      summary: 'Atualizar nome, fuso horário ou CREF do personal.',
    }),
    createAvatarTool(spec),
    createSimpleTool(spec, {
      name: 'personal_delete_avatar',
      section: 1,
      method: 'DELETE',
      path: '/v1/me/avatar',
      summary: 'Remover a foto de perfil do personal.',
    }),
    createSimpleTool(spec, {
      name: 'personal_get_notification_preferences',
      section: 1,
      method: 'GET',
      path: '/v1/me/notification-preferences',
      summary: 'Ver avisos ligados (chat, treino, aula, sessão, parado, conta).',
    }),
    createSimpleTool(spec, {
      name: 'personal_update_notification_preferences',
      section: 1,
      method: 'PATCH',
      path: '/v1/me/notification-preferences',
      summary: 'Ligar ou desligar um assunto de aviso do personal.',
    }),

    // =========================================================================
    // 2. Carteira de alunos (10)
    // =========================================================================
    createSimpleTool(spec, {
      name: 'portfolio_get_health',
      section: 2,
      method: 'GET',
      path: '/v1/me/portfolio',
      summary: 'Consultar saúde da carteira de alunos do personal.',
      notes: 'Devolve o corpo exato da API sem campos inventados.',
    }),
    createSimpleTool(spec, {
      name: 'students_list',
      section: 2,
      method: 'GET',
      path: '/v1/students',
      summary: 'Listar alunos da carteira (padrão da API: status=ACTIVE; inclui convites pendentes).',
      notes: 'Suporta status=ACTIVE|INACTIVE|ALL, limit (1 a 100) e cursor opaco.',
    }),
    createSimpleTool(spec, {
      name: 'students_get',
      section: 2,
      method: 'GET',
      path: '/v1/students/{id}',
      summary: 'Abrir a ficha do aluno (status, contato, objetivo, lastWorkoutAt, daysSinceLastWorkout, foto).',
    }),
    createSimpleTool(spec, {
      name: 'students_update',
      section: 2,
      method: 'PATCH',
      path: '/v1/students/{id}',
      summary: 'Atualizar a ficha do aluno (name, whatsapp, birthDate, goal, goalNotes, email).',
      notes:
        'O e-mail é apenas contato para o personal e não altera o login do aluno. goal: HYPERTROPHY, WEIGHT_LOSS, CONDITIONING, RUNNING, HEALTH, OTHER.',
    }),
    createSimpleTool(spec, {
      name: 'invitations_create',
      section: 2,
      method: 'POST',
      path: '/v1/invitations',
      summary: 'Convidar aluno para a carteira do personal.',
      notes:
        'Atenção: o token do convite é devolvido uma única vez nesta resposta e não volta na listagem.',
    }),
    createSimpleTool(spec, {
      name: 'invitations_resend',
      section: 2,
      method: 'POST',
      path: '/v1/invitations/{id}/resend',
      summary: 'Reenviar convite de aluno.',
      notes: 'Falha de envio de e-mail não apaga o convite.',
    }),
    createSimpleTool(spec, {
      name: 'invitations_revoke',
      section: 2,
      method: 'DELETE',
      path: '/v1/invitations/{id}',
      summary: 'Revogar convite criado por este personal.',
    }),
    createSimpleTool(spec, {
      name: 'students_deactivate',
      section: 2,
      method: 'POST',
      path: '/v1/students/{id}/deactivate',
      summary: 'Inativar aluno (pausa o vínculo e preserva o histórico).',
      notes:
        'Com vínculo pausado, ficha e conversa continuam disponíveis; criar ou listar planos exige vínculo ativo.',
      requiresConfirmation: true,
      confirmationAction: 'inativar aluno',
    }),
    createSimpleTool(spec, {
      name: 'students_activate',
      section: 2,
      method: 'POST',
      path: '/v1/students/{id}/activate',
      summary: 'Reativar aluno com vínculo pausado.',
      annotations: { idempotentHint: true },
    }),
    createSimpleTool(spec, {
      name: 'students_end_link',
      section: 2,
      method: 'DELETE',
      path: '/v1/students/{id}/link',
      summary: 'Encerrar definitivamente o vínculo com o aluno.',
      requiresConfirmation: true,
      confirmationAction: 'encerrar vínculo com o aluno',
    }),

    // =========================================================================
    // 3. Anamnese (2)
    // =========================================================================
    createSimpleTool(spec, {
      name: 'student_anamnesis_get',
      section: 3,
      method: 'GET',
      path: '/v1/students/{id}/anamnesis',
      summary: 'Ler a última anamnese do aluno com vínculo ativo.',
    }),
    createSimpleTool(spec, {
      name: 'student_anamnesis_save',
      section: 3,
      method: 'PUT',
      path: '/v1/students/{id}/anamnesis',
      summary: 'Gravar uma nova versão da anamnese do aluno com vínculo ativo.',
      notes:
        'Cada gravação cria uma nova versão (updatedAt, updatedBy). PAR-Q quando enviado traz chestPain, dizziness, boneOrJoint, bloodPressureMeds, otherReason.',
    }),

    // =========================================================================
    // 4. Planejar o próximo treino (23)
    // =========================================================================
    createSimpleTool(spec, {
      name: 'exercises_search',
      section: 4,
      method: 'GET',
      path: '/v1/exercises',
      summary: 'Buscar exercícios no catálogo.',
    }),
    createSimpleTool(spec, {
      name: 'muscles_list',
      section: 4,
      method: 'GET',
      path: '/v1/muscles',
      summary: 'Listar grupos musculares disponíveis.',
    }),
    createSimpleTool(spec, {
      name: 'exercises_create',
      section: 4,
      method: 'POST',
      path: '/v1/exercises',
      summary: 'Criar exercício privado do personal.',
    }),
    createSimpleTool(spec, {
      name: 'exercises_update',
      section: 4,
      method: 'PATCH',
      path: '/v1/exercises/{id}',
      summary: 'Editar exercício próprio do personal.',
    }),
    createMediaUploadTool(spec),
    createSimpleTool(spec, {
      name: 'media_list_mine',
      section: 4,
      method: 'GET',
      path: '/v1/me/media',
      summary: 'Listar mídias próprias ativas do personal.',
    }),
    createSimpleTool(spec, {
      name: 'media_create_signed_url',
      section: 4,
      method: 'POST',
      path: '/v1/media/{id}/signed-url',
      summary: 'Gerar URL assinada temporária para visualização de mídia.',
    }),
    createSimpleTool(spec, {
      name: 'media_delete',
      section: 4,
      method: 'DELETE',
      path: '/v1/media/{id}',
      summary: 'Apagar mídia própria e desvincular de exercícios.',
      requiresConfirmation: true,
      confirmationAction: 'apagar mídia própria',
    }),
    createRoutinesListTool(spec),
    createSimpleTool(spec, {
      name: 'student_routines_list',
      section: 4,
      method: 'GET',
      path: '/v1/students/{id}/routines',
      summary: 'Listar planos de um aluno com vínculo ativo.',
      notes:
        'Exige vínculo ACTIVE com o aluno (aluno inativo não permite listar planos; apenas ficha e conversa continuam disponíveis).',
    }),
    createSimpleTool(spec, {
      name: 'student_routines_create',
      section: 4,
      method: 'POST',
      path: '/v1/students/{id}/routines',
      summary: 'Criar plano em rascunho para um aluno com vínculo ativo.',
      notes:
        'Exige vínculo ACTIVE com o aluno (em aluno inativo a API rejeita; não tente contornar).',
    }),
    createSimpleTool(spec, {
      name: 'routines_get',
      section: 4,
      method: 'GET',
      path: '/v1/routines/{id}',
      summary: 'Ler o plano (rotina) inteiro, incluindo treinos, exercícios, séries e revision atual.',
    }),
    createSimpleTool(spec, {
      name: 'routines_replace',
      section: 4,
      method: 'PUT',
      path: '/v1/routines/{id}',
      summary: 'Gravar o plano completo com controle otimista via baseRevision, name e workouts.',
      notes:
        'baseRevision é obrigatório. Em 409 ROUTINE_REVISION_CONFLICT, devolve details.currentRevision e não reenvia automaticamente. Treinos RUNNING exigem runType e segments com exercises vazio; cada treino aceita no máximo um de scheduledDate ou scheduledWeekday.',
      annotations: { idempotentHint: false },
    }),
    createSimpleTool(spec, {
      name: 'routines_activate',
      section: 4,
      method: 'POST',
      path: '/v1/routines/{id}/activate',
      summary: 'Ativar o plano para o aluno.',
      annotations: { idempotentHint: true },
    }),
    createRoutinesArchiveStateTool(spec),
    createSimpleTool(spec, {
      name: 'routines_copy',
      section: 4,
      method: 'POST',
      path: '/v1/routines/{id}/copy',
      summary: 'Copiar plano, copiar para outro aluno ou salvar como modelo.',
    }),
    createSimpleTool(spec, {
      name: 'routines_duplicate_workout',
      section: 4,
      method: 'POST',
      path: '/v1/routines/{routineId}/workouts/{workoutId}/duplicate',
      summary: 'Duplicar um treino dentro do mesmo plano.',
    }),
    createSimpleTool(spec, {
      name: 'routine_templates_list',
      section: 4,
      method: 'GET',
      path: '/v1/me/routine-templates',
      summary: 'Listar modelos (templates) de planos do personal.',
    }),
    createSimpleTool(spec, {
      name: 'routine_templates_apply',
      section: 4,
      method: 'POST',
      path: '/v1/routine-templates/{id}/apply',
      summary: 'Aplicar modelo de plano a um aluno ativo (cria plano em rascunho).',
    }),
    createSimpleTool(spec, {
      name: 'routine_templates_rename',
      section: 4,
      method: 'PATCH',
      path: '/v1/routine-templates/{id}',
      summary: 'Renomear modelo de plano próprio.',
    }),
    createSimpleTool(spec, {
      name: 'routine_templates_delete',
      section: 4,
      method: 'DELETE',
      path: '/v1/routine-templates/{id}',
      summary: 'Apagar modelo de plano próprio.',
      requiresConfirmation: true,
      confirmationAction: 'apagar modelo de plano',
    }),
    createSimpleTool(spec, {
      name: 'routine_share_links_create',
      section: 4,
      method: 'POST',
      path: '/v1/routines/{id}/share-links',
      summary: 'Criar link público de leitura para um plano.',
    }),
    createSimpleTool(spec, {
      name: 'routine_share_links_revoke',
      section: 4,
      method: 'DELETE',
      path: '/v1/routines/{id}/share-links/{linkId}',
      summary: 'Revogar link público de leitura de um plano.',
    }),

    // =========================================================================
    // 5. Agenda (6)
    // =========================================================================
    createSimpleTool(spec, {
      name: 'calendar_get',
      section: 5,
      method: 'GET',
      path: '/v1/me/calendar',
      summary: 'Ver o calendário agregado do personal no intervalo from..to.',
    }),
    createSimpleTool(spec, {
      name: 'in_person_classes_create',
      section: 5,
      method: 'POST',
      path: '/v1/me/in-person-classes',
      summary: 'Marcar aula presencial na agenda do personal.',
    }),
    createSimpleTool(spec, {
      name: 'in_person_classes_list',
      section: 5,
      method: 'GET',
      path: '/v1/me/in-person-classes',
      summary: 'Listar aulas presenciais no intervalo from..to (filtros opcionais por studentId e status).',
    }),
    createSimpleTool(spec, {
      name: 'in_person_classes_get',
      section: 5,
      method: 'GET',
      path: '/v1/me/in-person-classes/{id}',
      summary: 'Ver detalhes de uma aula presencial.',
    }),
    createSimpleTool(spec, {
      name: 'in_person_classes_update',
      section: 5,
      method: 'PATCH',
      path: '/v1/me/in-person-classes/{id}',
      summary: 'Remarcar aula presencial, mudar status (SCHEDULED, COMPLETED, CANCELLED, NO_SHOW) ou notas.',
    }),
    createSimpleTool(spec, {
      name: 'in_person_classes_cancel',
      section: 5,
      method: 'DELETE',
      path: '/v1/me/in-person-classes/{id}',
      summary: 'Cancelar aula presencial (operação idempotente).',
      requiresConfirmation: true,
      confirmationAction: 'cancelar aula presencial',
    }),

    // =========================================================================
    // 6. Analisar o que foi treinado (9)
    // =========================================================================
    createSimpleTool(spec, {
      name: 'student_progress_summary_get',
      section: 6,
      method: 'GET',
      path: '/v1/students/{studentId}/progress-summary',
      summary: 'Ler resumo de progresso do aluno no período (padrão sem datas: últimos 28 dias no fuso do aluno).',
      notes:
        'Retorna strength, running (sem métricas STRAVA), adherence, attention (NO_SESSION_7D, ADHERENCE_BELOW_50, VOLUME_DROP_20) e lastSessionAt.',
    }),
    createSimpleTool(spec, {
      name: 'student_timeline_get',
      section: 6,
      method: 'GET',
      path: '/v1/students/{id}/timeline',
      summary: 'Ler linha do tempo do aluno (sessões e ativações de plano).',
    }),
    createSimpleTool(spec, {
      name: 'student_workout_sessions_list',
      section: 6,
      method: 'GET',
      path: '/v1/students/{id}/workout-sessions',
      summary: 'Listar sessões de força do aluno (vínculo ativo ou pausado).',
    }),
    createSimpleTool(spec, {
      name: 'student_exercise_load_evolution_get',
      section: 6,
      method: 'GET',
      path: '/v1/students/{studentId}/exercises/{id}/load-evolution',
      summary: 'Consultar evolução de carga de um exercício do aluno no período.',
    }),
    createStudentRunSessionsTool(spec),
    createSimpleTool(spec, {
      name: 'student_health_metrics_list',
      section: 6,
      method: 'GET',
      path: '/v1/students/{id}/health-metrics',
      summary: 'Listar métricas de saúde do aluno no período from..to.',
    }),
    createStudentSessionHealthMetricsTool(spec),
    createSimpleTool(spec, {
      name: 'student_workout_completions_mark',
      section: 6,
      method: 'POST',
      path: '/v1/students/{id}/workout-completions',
      summary: 'Marcar treino (força ou corrida) como feito no dia pelo personal.',
      notes: 'Idempotente por aluno, treino (workoutId) e data (completedOn YYYY-MM-DD).',
      annotations: { idempotentHint: true },
    }),
    createSimpleTool(spec, {
      name: 'student_workout_completions_unmark',
      section: 6,
      method: 'DELETE',
      path: '/v1/students/{studentId}/workout-completions/{id}',
      summary: 'Desfazer marcação de treino concluído no dia.',
    }),

    // =========================================================================
    // 7. Conversa com o aluno (7)
    // =========================================================================
    createSimpleTool(spec, {
      name: 'chat_threads_list',
      section: 7,
      method: 'GET',
      path: '/v1/me/chat/threads',
      summary: 'Listar conversas de chat do personal.',
    }),
    createSimpleTool(spec, {
      name: 'student_chat_thread_open',
      section: 7,
      method: 'POST',
      path: '/v1/students/{id}/chat/thread',
      summary: 'Abrir ou recuperar a conversa com um aluno (aceita vínculo ativo ou pausado).',
      annotations: { idempotentHint: true },
    }),
    createSimpleTool(spec, {
      name: 'chat_messages_list',
      section: 7,
      method: 'GET',
      path: '/v1/chat/threads/{id}/messages',
      summary: 'Ler mensagens de uma conversa (suporta limit 1..100 e cursor opaco).',
    }),
    createSimpleTool(spec, {
      name: 'chat_messages_send',
      section: 7,
      method: 'POST',
      path: '/v1/chat/threads/{id}/messages',
      summary: 'Enviar mensagem na conversa com o aluno.',
    }),
    createSimpleTool(spec, {
      name: 'chat_thread_mark_read',
      section: 7,
      method: 'POST',
      path: '/v1/chat/threads/{id}/read',
      summary: 'Marcar conversa como lida.',
      annotations: { idempotentHint: true },
    }),
    createSimpleTool(spec, {
      name: 'chat_messages_delete',
      section: 7,
      method: 'DELETE',
      path: '/v1/chat/threads/{threadId}/messages/{messageId}',
      summary: 'Apagar a própria mensagem na conversa (dentro da janela de 24h da API).',
      requiresConfirmation: true,
      confirmationAction: 'apagar a própria mensagem',
    }),
    createSimpleTool(spec, {
      name: 'chat_messages_report',
      section: 7,
      method: 'POST',
      path: '/v1/chat/threads/{threadId}/messages/{messageId}/report',
      summary: 'Denunciar mensagem enviada pela outra parte na conversa.',
    }),

    // =========================================================================
    // 8. Studio (11)
    // =========================================================================
    createSimpleTool(spec, {
      name: 'studios_create',
      section: 8,
      method: 'POST',
      path: '/v1/studios',
      summary: 'Criar um novo studio (o personal autenticado vira OWNER).',
    }),
    createSimpleTool(spec, {
      name: 'studios_list_mine',
      section: 8,
      method: 'GET',
      path: '/v1/studios/me',
      summary: 'Listar os studios em que o personal participa.',
    }),
    createSimpleTool(spec, {
      name: 'studios_update',
      section: 8,
      method: 'PATCH',
      path: '/v1/studios/{id}',
      summary: 'Renomear ou mudar o status do studio (OWNER ou ADMIN).',
    }),
    createSimpleTool(spec, {
      name: 'studios_dashboard_get',
      section: 8,
      method: 'GET',
      path: '/v1/studios/{id}/dashboard',
      summary: 'Consultar o painel da unidade (studio).',
    }),
    createSimpleTool(spec, {
      name: 'studios_members_list',
      section: 8,
      method: 'GET',
      path: '/v1/studios/{id}/members',
      summary: 'Listar membros do studio.',
    }),
    createSimpleTool(spec, {
      name: 'studios_members_add',
      section: 8,
      method: 'POST',
      path: '/v1/studios/{id}/members',
      summary: 'Incluir coach ou admin no studio (OWNER ou ADMIN).',
    }),
    createSimpleTool(spec, {
      name: 'studios_members_update',
      section: 8,
      method: 'PATCH',
      path: '/v1/studios/{id}/members/{userId}',
      summary: 'Mudar papel ou remover membro do studio (OWNER ou ADMIN).',
    }),
    createSimpleTool(spec, {
      name: 'studios_migrate_my_students',
      section: 8,
      method: 'POST',
      path: '/v1/studios/{id}/migrate-my-students',
      summary: 'Levar meus alunos ativos para o studio (operação idempotente).',
      annotations: { idempotentHint: true },
    }),
    createSimpleTool(spec, {
      name: 'studios_students_list',
      section: 8,
      method: 'GET',
      path: '/v1/studios/{id}/students',
      summary: 'Listar alunos da unidade (COACH vê apenas os seus alunos).',
    }),
    createSimpleTool(spec, {
      name: 'studios_students_invite',
      section: 8,
      method: 'POST',
      path: '/v1/studios/{id}/students/invitations',
      summary: 'Convidar aluno para a unidade (primaryCoachId opcional).',
      notes: 'O token do convite é devolvido uma única vez nesta resposta.',
    }),
    createSimpleTool(spec, {
      name: 'studios_students_update',
      section: 8,
      method: 'PATCH',
      path: '/v1/studios/{id}/students/{studentId}',
      summary: 'Trocar coach principal ou status do aluno na unidade (OWNER ou ADMIN).',
    }),
  ];
}
