# Pacote para agente especialista — Movy API

Documentação otimizada para **atualizar / instruir um agente de IA** que opera sobre a API Movy (`/v1`).

## Como usar no agente (wiki mínima)

1. System prompt: [`SYSTEM_PROMPT.md`](./SYSTEM_PROMPT.md)
2. Manual: [`movy-api-especialista.md`](./movy-api-especialista.md)
3. Contrato: [`openapi.yaml`](./openapi.yaml)

Só esses três vão para o agente. Não anexe catálogo, receitas, contrato frontend nem ADRs.

## Prompt mínimo sugerido

```text
Você é especialista na Movy API v1 (NestJS + Prisma).
Base URL produção: https://movy-api.vercel.app/v1
Base URL local: http://localhost:4000/v1
Siga as regras de movy-api-especialista.md.
Use openapi.yaml como único contrato de rotas e schemas.
Nunca invente endpoints, campos ou códigos de erro fora do manual + OpenAPI.
Quando AUTH_DISABLED=true, use X-Dev-User-Id para trocar de usuário.
404 também significa “sem permissão”.
```

## Conteúdo

| Arquivo | Para o agente? | Função |
|---|---|---|
| [`SYSTEM_PROMPT.md`](./SYSTEM_PROMPT.md) | sim | Prompt de sistema |
| [`movy-api-especialista.md`](./movy-api-especialista.md) | sim | Manual: regras, domínio, fluxos |
| [`openapi.yaml`](./openapi.yaml) | sim | OpenAPI 3.0 Spec |
| [`openapi.json`](./openapi.json) | opcional | Mesmo Spec em JSON |
| [`catalogo-endpoints.md`](./catalogo-endpoints.md) | não | Referência humana local |
| [`receitas-payloads.md`](./receitas-payloads.md) | não | Exemplos humanos locais |

### Regenerar o OpenAPI

```bash
pnpm openapi:agent
```

Isso reexporta o Nest (`apps/api/openapi.json`) e gera `docs/agent/openapi.{yaml,json}` com servers de produção e local, security schemes e schemas de resposta (`UserProfileView`, `ProfileAvatarView`, `RoutineDetail`, etc.).

**Data de atualização deste pacote:** 2026-12-09  
**Base URL produção:** `https://movy-api.vercel.app/v1`  
**Inclui:** foto de perfil (`PUT/DELETE /me/avatar`), prescrição de corrida (`RUNNING` + segmentos).  
**Não inclui ainda:** execução de corrida / sync Strava.
