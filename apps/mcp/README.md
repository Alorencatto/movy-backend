# `@open-gym/mcp` — Camada MCP do Personal (Movy API v1)

Servidor [Model Context Protocol (MCP)](https://modelcontextprotocol.io) para o personal trainer operar carteira de alunos, anamnese, análise de treinos, planejamento de planos, agenda, chat e studio diretamente sobre a **Movy API v1**.

## Princípios de segurança e sessão

- **Uma pessoa por conexão:** o servidor autentica como um único personal com `status === ACTIVE` e papel `PERSONAL` (contas apenas `TRAINEE` são recusadas).
- **Credenciais fora do modelo:** nenhuma ferramenta aceita senha, `accessToken`, `refreshToken` ou `X-Dev-User-Id`.
- **Cofre local:** a senha nunca é gravada. Apenas o `refreshToken` fica criptografado (AES-256-GCM, permissão `0600`) em `~/.config/movy-mcp/session.enc.json` (ou `MOVY_MCP_VAULT_PATH`). O `accessToken` permanece apenas em memória.
- **Proteção contra ambiente aberto:** antes de conectar, o servidor testa `GET /v1/me` sem `Bearer`. Se a API responder `2xx` (`AUTH_DISABLED=true`), o servidor recusa o ambiente.
- **Renovação e revogação:** `401` renova uma única vez via `POST /v1/auth/refresh`. Em `401 REFRESH_TOKEN_REUSED`, a sessão local é apagada e exige novo login.
- **Logout isolado:** `movy-mcp logout` envia `POST /v1/auth/logout` com `{ refreshToken }` da sessão MCP, preservando painel e app do personal.

## Uso

### 1. Build

```bash
pnpm mcp:build
```

### 2. Autenticar o personal (uma vez, fora do modelo)

```bash
MOVY_API_BASE_URL=https://movy-api.vercel.app/v1 pnpm mcp:login
```

### 3. Iniciar o servidor MCP (stdio)

```bash
MOVY_API_BASE_URL=https://movy-api.vercel.app/v1 pnpm mcp:start
```

Exemplo de configuração em cliente MCP (Claude Desktop / Cursor / etc.):

```json
{
  "mcpServers": {
    "movy-personal": {
      "command": "node",
      "args": ["/caminho/para/movy-backend/apps/mcp/dist/cli.js"],
      "env": {
        "MOVY_API_BASE_URL": "https://movy-api.vercel.app/v1"
      }
    }
  }
}
```

### 4. Diagnosticar ambiente e sessão

```bash
MOVY_API_BASE_URL=https://movy-api.vercel.app/v1 pnpm mcp:doctor
```

Verifica contrato OpenAPI (`docs/agent/openapi.json`), conectividade e política `AUTH_DISABLED=false`, cofre local e sessão ativa em `GET /v1/me`.

### 5. Desconectar

```bash
pnpm mcp:logout
```

## Prompts MCP disponíveis

O servidor publica fluxos guiados via `prompts/list` e `prompts/get`:

- `revisao-carteira`: saúde da carteira, alunos ativos e sinais de atenção (`NO_SESSION_7D`, `ADHERENCE_BELOW_50`, `VOLUME_DROP_20`).
- `planejar-proximo-treino`: ficha, anamnese, histórico e plano atual de um `studentId` antes de propor e gravar o próximo plano.
- `briefing-do-dia`: calendário, aulas presenciais do dia e conversas não lidas.
- `onboarding-aluno`: convite com lembrete do token único, anamnese inicial e aplicação opcional de template.

## Variáveis de ambiente

| Variável | Padrão | Descrição |
|---|---|---|
| `MOVY_API_BASE_URL` | `https://movy-api.vercel.app/v1` | Base URL da API v1 do Movy |
| `MOVY_MCP_VAULT_PATH` | `~/.config/movy-mcp/session.enc.json` | Caminho do cofre local criptografado |
| `MOVY_OPENAPI_PATH` | `docs/agent/openapi.json` | Caminho do contrato OpenAPI |
| `MOVY_MCP_LOG_LEVEL` | `info` | Use `silent` para desabilitar logs em stderr |

## Testes

```bash
pnpm test:mcp
```
