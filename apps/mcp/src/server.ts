import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import type { SessionManager } from './auth/session-manager';
import {
  AuthDisabledEnvironmentError,
  ConfirmationRequiredError,
  ForbiddenInputError,
  McpApiError,
  PersonalRoleRequiredError,
  RefreshTokenReusedError,
  SessionNotAuthenticatedError,
} from './errors';
import { MovyApiClient } from './http/api-client';
import { loadOpenApiSpec, type OpenApiSpec } from './openapi/schema-builder';
import { buildPromptCatalog, type McpPromptDefinition } from './prompts/catalog';
import { buildToolCatalog, type McpToolDefinition } from './tools/catalog';
import { createStderrLogger, type SafeLogger } from './utils/logger';

const FORBIDDEN_INPUT_KEYS = new Set([
  'token',
  'accesstoken',
  'refreshtoken',
  'password',
  'authorization',
  'x-dev-user-id',
  'xdevuserid',
]);

export interface MovyMcpServerOptions {
  sessionManager: SessionManager;
  apiClient?: MovyApiClient;
  openApiSpec?: OpenApiSpec;
  openApiPath?: string;
  logger?: SafeLogger;
}

export interface MovyMcpRuntime {
  server: Server;
  tools: McpToolDefinition[];
  toolMap: Map<string, McpToolDefinition>;
  prompts: McpPromptDefinition[];
  promptMap: Map<string, McpPromptDefinition>;
  callTool(name: string, rawArgs?: Record<string, unknown>): Promise<CallToolResult>;
  getPrompt(
    name: string,
    rawArgs?: Record<string, string | undefined>,
  ): ReturnType<McpPromptDefinition['render']>;
}

export function createMovyMcpServer(options: MovyMcpServerOptions): MovyMcpRuntime {
  const logger = options.logger ?? createStderrLogger();
  const apiClient =
    options.apiClient ??
    new MovyApiClient({
      sessionManager: options.sessionManager,
      logger,
    });
  const spec = options.openApiSpec ?? loadOpenApiSpec(options.openApiPath);
  const tools = buildToolCatalog(spec);
  const toolMap = new Map<string, McpToolDefinition>(tools.map((tool) => [tool.name, tool]));
  const prompts = buildPromptCatalog();
  const promptMap = new Map<string, McpPromptDefinition>(prompts.map((p) => [p.name, p]));

  const server = new Server(
    {
      name: 'movy-personal-mcp',
      version: '0.1.0',
    },
    {
      capabilities: {
        tools: {},
        prompts: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.annotations,
    })),
  }));

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: prompts.map((prompt) => ({
      name: prompt.name,
      description: prompt.description,
      arguments: prompt.arguments,
    })),
  }));

  function getPrompt(
    name: string,
    rawArgs: Record<string, string | undefined> = {},
  ): ReturnType<McpPromptDefinition['render']> {
    const prompt = promptMap.get(name);
    if (!prompt) {
      throw new Error(`Prompt desconhecido: ${name}`);
    }
    return prompt.render(rawArgs);
  }

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const args = (request.params.arguments ?? {}) as Record<string, string | undefined>;
    return getPrompt(request.params.name, args);
  });

  async function callTool(
    name: string,
    rawArgs: Record<string, unknown> = {},
  ): Promise<CallToolResult> {
    const tool = toolMap.get(name);
    if (!tool) {
      return formatErrorResult('TOOL_NOT_FOUND', `Ferramenta desconhecida: ${name}`);
    }

    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

    try {
      for (const key of Object.keys(args)) {
        if (FORBIDDEN_INPUT_KEYS.has(key.toLowerCase())) {
          throw new ForbiddenInputError(key);
        }
      }

      if (tool.inputSchema.required) {
        for (const reqField of tool.inputSchema.required) {
          if (reqField === 'confirm') {
            continue;
          }
          if (args[reqField] === undefined || args[reqField] === null || args[reqField] === '') {
            return formatErrorResult(
              'VALIDATION_ERROR',
              `Campo obrigatório ausente para "${tool.name}": ${reqField}.`,
            );
          }
        }
      }

      const result = await tool.execute(args, apiClient);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (error) {
      return mapErrorToToolResult(error);
    }
  }

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    return callTool(request.params.name, args);
  });

  return {
    server,
    tools,
    toolMap,
    prompts,
    promptMap,
    callTool,
    getPrompt,
  };
}

function formatErrorResult(code: string, message: string, details?: Record<string, unknown>): CallToolResult {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            error: {
              code,
              message,
              ...(details ? { details } : {}),
            },
          },
          null,
          2,
        ),
      },
    ],
  };
}

function mapErrorToToolResult(error: unknown): CallToolResult {
  if (error instanceof McpApiError) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify(error.envelope, null, 2),
        },
      ],
    };
  }

  if (error instanceof ConfirmationRequiredError) {
    return formatErrorResult('CONFIRMATION_REQUIRED', error.message, {
      tool: error.toolName,
      requiredArgument: { confirm: true },
    });
  }

  if (error instanceof RefreshTokenReusedError) {
    return formatErrorResult('REFRESH_TOKEN_REUSED', error.message);
  }

  if (error instanceof AuthDisabledEnvironmentError) {
    return formatErrorResult('AUTH_DISABLED_ENVIRONMENT', error.message);
  }

  if (error instanceof PersonalRoleRequiredError) {
    return formatErrorResult('PERSONAL_ROLE_REQUIRED', error.message);
  }

  if (error instanceof SessionNotAuthenticatedError) {
    return formatErrorResult('SESSION_NOT_AUTHENTICATED', error.message);
  }

  if (error instanceof ForbiddenInputError) {
    return formatErrorResult('FORBIDDEN_INPUT', error.message);
  }

  const message = error instanceof Error ? error.message : 'Erro interno no servidor MCP.';
  return formatErrorResult('VALIDATION_ERROR', message);
}
