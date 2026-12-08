# Open Gym — Backend MVP

API REST/JSON em NestJS + TypeScript + PostgreSQL + Prisma para atender personal trainers, alunos vinculados e praticantes individuais, incluindo execução offline idempotente.

## Estrutura do Monorepo

- `apps/api` — API NestJS (`/v1`), Prisma ORM, OpenAPI/Swagger (`/v1/docs`)
- `packages/domain` — enums compartilhados, códigos de erro e contratos básicos
- `packages/api-client` — cliente HTTP tipado mínimo para consumo pelo painel web e app mobile
- `docs/decisions` — registros de decisões arquiteturais (ADRs)
- `docs/contrato-frontend-v1.md` — contrato de dados da API v1 para o frontend
- `docs/contrato-frontend-v1.types.ts` — tipos TypeScript do contrato
- `docs/revisao-funcionalidades.md` — revisão técnica das funcionalidades e lacunas

## Pré-requisitos

- Node.js 20+
- pnpm 11+
- Docker e Docker Compose

## Subindo localmente

1. Copie as variáveis de ambiente (nunca commite segredos reais):

```bash
cp .env.example .env
cp .env.example apps/api/.env
```

2. Suba o PostgreSQL com Docker Compose:

```bash
docker compose up -d postgres
```

3. Instale dependências, aplique migrações e popule a biblioteca piloto de exercícios:

```bash
pnpm install
pnpm prisma:generate
pnpm prisma:migrate:deploy
pnpm prisma:seed
```

4. Inicie a API em modo desenvolvimento:

```bash
pnpm dev:api
```

A API responderá em `http://localhost:3000/v1`, health check em `http://localhost:3000/v1/health` e documentação Swagger em `http://localhost:3000/v1/docs`.

## Autenticação em desenvolvimento

O `.env.example` vem com `AUTH_DISABLED=true`. Nesse modo:

- Nenhuma rota exige `Authorization: Bearer`.
- Sem header adicional, a API usa o usuário dev `dev@opengym.local` (criado sob demanda com os papéis `PERSONAL` e `TRAINEE`).
- Para simular outro usuário já cadastrado, envie `X-Dev-User-Id: <uuid>`.
- Restrições de papel (`@Roles`) não bloqueiam nenhuma rota.
- `AUTH_DISABLED=true` é rejeitado quando `NODE_ENV=production`.

Para reativar a autenticação, defina `AUTH_DISABLED=false` e reinicie a API. As rotas `/v1/auth/*` continuam funcionando nos dois modos.

## Dependências externas (opcionais)

O padrão local não exige serviços externos:

| Variável | Default | Quando configurar |
|---|---|---|
| `STORAGE_DRIVER` | `local` | `s3` + credenciais S3/MinIO |
| `EMAIL_PROVIDER` | `noop` | `resend` + `RESEND_API_KEY` / `EMAIL_FROM` |
| `PUSH_PROVIDER` | `noop` | `fcm` + credenciais FCM |
| `OUTBOX_POLL_INTERVAL_MS` | `5000` | `0` desliga o worker de push (útil em testes) |

## Scripts úteis

- `pnpm build` — compila pacotes e API
- `pnpm lint` — executa ESLint e checagem de tipos TypeScript
- `pnpm test` — executa testes unitários
- `pnpm test:e2e` — executa suíte de integração contra PostgreSQL real
- `pnpm openapi:export` — gera `apps/api/openapi.json` a partir dos DTOs
