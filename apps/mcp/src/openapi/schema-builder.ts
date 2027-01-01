import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface OpenApiParameter {
  name: string;
  in: 'path' | 'query' | 'header' | 'cookie';
  required?: boolean;
  description?: string;
  schema?: Record<string, unknown>;
}

export interface OpenApiOperation {
  operationId?: string;
  summary?: string;
  description?: string;
  parameters?: OpenApiParameter[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: Record<string, unknown> }>;
  };
  responses?: Record<string, unknown>;
}

export interface OpenApiSpec {
  openapi: string;
  paths: Record<string, Record<string, OpenApiOperation>>;
  components?: {
    schemas?: Record<string, Record<string, unknown>>;
  };
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, Record<string, unknown>>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ResolvedOperationInfo {
  method: HttpMethod;
  path: string;
  operationId?: string;
  requestSchemaName?: string;
  pathParams: OpenApiParameter[];
  queryParams: OpenApiParameter[];
  bodyRequired: boolean;
  bodySchema?: Record<string, unknown>;
  inputSchema: JsonSchemaObject;
}

export function findDefaultOpenApiPath(): string {
  const candidates = [
    process.env.MOVY_OPENAPI_PATH?.trim(),
    resolve(__dirname, '../../../../docs/agent/openapi.json'),
    resolve(__dirname, '../../../docs/agent/openapi.json'),
    resolve(process.cwd(), 'docs/agent/openapi.json'),
    resolve(process.cwd(), '../../docs/agent/openapi.json'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Não foi possível localizar docs/agent/openapi.json. Defina MOVY_OPENAPI_PATH ou execute pnpm openapi:agent.`,
  );
}

export function loadOpenApiSpec(filePath: string = findDefaultOpenApiPath()): OpenApiSpec {
  const raw = readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as OpenApiSpec;
  if (!parsed || typeof parsed !== 'object' || !parsed.paths) {
    throw new Error(`Arquivo OpenAPI inválido em ${filePath}.`);
  }
  return parsed;
}

export function resolveSchemaNode(
  spec: OpenApiSpec,
  node: unknown,
  seenRefs = new Set<string>(),
): Record<string, unknown> {
  if (!node || typeof node !== 'object') {
    return {};
  }

  const record = node as Record<string, unknown>;
  if (typeof record.$ref === 'string') {
    const ref = record.$ref;
    if (seenRefs.has(ref)) {
      return { type: 'object' };
    }
    const prefix = '#/components/schemas/';
    if (ref.startsWith(prefix)) {
      const schemaName = ref.slice(prefix.length);
      const target = spec.components?.schemas?.[schemaName];
      if (!target) {
        return { type: 'object' };
      }
      const nextSeen = new Set(seenRefs);
      nextSeen.add(ref);
      return resolveSchemaNode(spec, target, nextSeen);
    }
    return { type: 'object' };
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === 'nullable') {
      continue;
    }
    if (key === 'properties' && value && typeof value === 'object') {
      const resolvedProps: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(value as Record<string, unknown>)) {
        resolvedProps[propName] = resolveSchemaNode(spec, propSchema, seenRefs);
      }
      out.properties = resolvedProps;
    } else if (key === 'items') {
      out.items = resolveSchemaNode(spec, value, seenRefs);
    } else if ((key === 'oneOf' || key === 'anyOf' || key === 'allOf') && Array.isArray(value)) {
      out[key] = value.map((item) => resolveSchemaNode(spec, item, seenRefs));
    } else if (key === 'additionalProperties' && value && typeof value === 'object') {
      out.additionalProperties = resolveSchemaNode(spec, value, seenRefs);
    } else {
      out[key] = value;
    }
  }

  if (record.nullable === true && typeof out.type === 'string') {
    out.type = [out.type, 'null'];
  }

  return out;
}

export function extractRequestSchemaName(op: OpenApiOperation): string | undefined {
  const jsonSchema = op.requestBody?.content?.['application/json']?.schema;
  if (jsonSchema && typeof jsonSchema.$ref === 'string') {
    return jsonSchema.$ref.replace('#/components/schemas/', '');
  }
  const multipartSchema = op.requestBody?.content?.['multipart/form-data']?.schema;
  if (multipartSchema && typeof multipartSchema.$ref === 'string') {
    return multipartSchema.$ref.replace('#/components/schemas/', '');
  }
  return undefined;
}

export function resolveOperationInfo(
  spec: OpenApiSpec,
  method: HttpMethod,
  path: string,
): ResolvedOperationInfo {
  const pathEntry = spec.paths[path];
  if (!pathEntry) {
    throw new Error(`Rota não encontrada em docs/agent/openapi.json: ${method} ${path}`);
  }
  const op = pathEntry[method.toLowerCase()];
  if (!op) {
    throw new Error(`Método ${method} não encontrado para ${path} em docs/agent/openapi.json`);
  }

  const params = op.parameters ?? [];
  const pathParams = params.filter((p) => p.in === 'path');
  const queryParams = params.filter((p) => p.in === 'query');

  const properties: Record<string, Record<string, unknown>> = {};
  const required = new Set<string>();

  for (const param of [...pathParams, ...queryParams]) {
    const resolved = resolveSchemaNode(spec, param.schema ?? { type: 'string' });
    if (param.description && !resolved.description) {
      resolved.description = param.description;
    }
    if (param.name === 'limit') {
      resolved.minimum = resolved.minimum ?? 1;
      resolved.maximum = resolved.maximum ?? 100;
    }
    properties[param.name] = resolved;
    if (param.required || param.in === 'path') {
      required.add(param.name);
    }
  }

  const rawJsonBodySchema = op.requestBody?.content?.['application/json']?.schema;
  const resolvedBodySchema = rawJsonBodySchema
    ? resolveSchemaNode(spec, rawJsonBodySchema)
    : undefined;

  if (resolvedBodySchema?.properties && typeof resolvedBodySchema.properties === 'object') {
    for (const [propName, propSchema] of Object.entries(
      resolvedBodySchema.properties as Record<string, Record<string, unknown>>,
    )) {
      properties[propName] = propSchema;
    }
    if (Array.isArray(resolvedBodySchema.required)) {
      for (const reqField of resolvedBodySchema.required) {
        if (typeof reqField === 'string') {
          required.add(reqField);
        }
      }
    }
  }

  const inputSchema: JsonSchemaObject = {
    type: 'object',
    properties,
    ...(required.size > 0 ? { required: Array.from(required) } : {}),
    additionalProperties: false,
  };

  return {
    method,
    path,
    operationId: op.operationId,
    requestSchemaName: extractRequestSchemaName(op),
    pathParams,
    queryParams,
    bodyRequired: Boolean(op.requestBody?.required),
    bodySchema: resolvedBodySchema,
    inputSchema,
  };
}
