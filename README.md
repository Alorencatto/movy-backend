# Movy — Backend MVP

API REST/JSON em NestJS + TypeScript + PostgreSQL + Prisma para atender personal trainers, alunos vinculados e praticantes individuais, incluindo execução offline idempotente e **prescrição de treinos de corrida** (intervalados, easy, tempo, etc.).

## Estrutura do Monorepo

- `apps/api` — API NestJS (`/v1`), Prisma ORM, OpenAPI/Swagger (`/v1/docs`)
- `packages/domain` — enums compartilhados, códigos de erro e contratos básicos
- `packages/api-client` — cliente HTTP tipado mínimo para consumo pelo painel web e app mobile
- `docs/decisions` — registros de decisões arquiteturais (ADRs)
- `docs/contrato-frontend-v1.md` — contrato de dados da API v1 para o frontend
- `docs/contrato-frontend-v1.types.ts` — tipos TypeScript do contrato
- `docs/revisao-funcionalidades.md` — revisão técnica das funcionalidades e lacunas
- `docs/plano-implementacao-backend-pos-benchmark.md` — roadmap pós-MVP
- `docs/agent/` — pacote para atualizar o **agente especialista** da API (manual, catálogo, receitas, system prompt)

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

3. Instale dependências, aplique migrações e popule a biblioteca piloto de exercícios (força + cardio `Corrida`/`Trote`):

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

A API responderá em `http://localhost:4000/v1`, health check em `http://localhost:4000/v1/health` e documentação Swagger em `http://localhost:4000/v1/docs`.

**Produção (Vercel):** `https://movy-api.vercel.app/v1`

## Treinos de corrida (prescrição)

Uma rotina pode misturar dias de musculação e corrida no mesmo plano:

| `modality` | Conteúdo |
|---|---|
| `STRENGTH` (default) | `exercises` → `plannedSets` (reps/carga/tempo) |
| `RUNNING` | `runType` + `segments` (distância, duração, faixa de pace; `REPEAT_GROUP` para intervalados) |

Endpoints iguais aos de rotina (`POST/PUT /routines`, copy, activate, share, offline-package). Detalhes de prescrição: [`docs/contrato-frontend-v1.md`](docs/contrato-frontend-v1.md) e ADR [`docs/decisions/0002-running-workout-segments.md`](docs/decisions/0002-running-workout-segments.md).

## Execução de corrida + Strava

- `POST /v1/me/run-sessions` — registra execução (`APP`/`MANUAL`) com idempotência por UUID.
- Integração Strava: OAuth, webhook, backfill, matching atividade→treino. Spec: [`docs/spec-strava-integracao-v1.md`](docs/spec-strava-integracao-v1.md), ADR [`docs/decisions/0003-strava-run-execution.md`](docs/decisions/0003-strava-run-execution.md).
- Sem `STRAVA_*` (dev ou prod), as rotas de integração retornam `503 STRAVA_NOT_CONFIGURED`.
- Worker: `POST /v1/internal/strava/worker` (disparo manual/externo; cron Vercel removido).
- Métricas Strava ficam restritas ao atleta; `GET /students/:id/run-sessions` exclui `source=STRAVA`.

## Agente especialista da API

Pacote pronto para colar/atualizar um agente de IA que opera a API:

Wiki mínima do agente (só estes):

1. [`docs/agent/SYSTEM_PROMPT.md`](docs/agent/SYSTEM_PROMPT.md)
2. [`docs/agent/movy-api-especialista.md`](docs/agent/movy-api-especialista.md)
3. [`docs/agent/openapi.yaml`](docs/agent/openapi.yaml)

Índice do pacote: [`docs/agent/README.md`](docs/agent/README.md). Regenerar Spec: `pnpm openapi:agent`

## Autenticação em desenvolvimento

O `.env.example` vem com `AUTH_DISABLED=true`. Nesse modo:

- Nenhuma rota exige `Authorization: Bearer`.
- Sem header adicional, a API usa o usuário dev `dev@opengym.local` (criado sob demanda com os papéis `PERSONAL` e `TRAINEE`).
- Para simular outro usuário já cadastrado, envie `X-Dev-User-Id: <uuid>`.
- Restrições de papel (`@Roles`) não bloqueiam nenhuma rota.
- Em `NODE_ENV=production`, `AUTH_DISABLED=true` é aceito com warning nos logs (não use em ambiente real com usuários finais).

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

### Catálogo de exercícios

Depois de aplicar as migrations, execute o seed com a configuração da API e do storage do ambiente de destino:

```sh
pnpm --filter @open-gym/api exec tsx --env-file-if-exists=.env prisma/seed-exercise-catalog.ts
```

O seed inclui 173 exercícios em português, com músculos primários e secundários e imagens de demonstração do Free Exercise DB. A revisão do acervo está fixada no script, e cada mídia registra fonte, licença e atribuição. O seed pode ser executado novamente com os mesmos IDs.

### Worker de notificações

Para envio a dispositivos reais, configure `PUSH_PROVIDER=fcm` ou `PUSH_PROVIDER=multi` e as credenciais de FCM, APNs e VAPID do ambiente conforme [`.env.example`](.env.example). Configure no painel a mesma chave pública VAPID usada no backend.

Em um servidor persistente, `OUTBOX_POLL_INTERVAL_MS` controla a frequência do worker. Em serverless, configure um agendador externo para chamar `GET /v1/internal/notifications/tick` periodicamente, com `Authorization: Bearer <CRON_SECRET>`. A chamada processa a fila e agenda os avisos que já estão no horário.


O Android recebe apenas `data` no FCM, com `title`, `message`, `channelId`, `tipo` e `categoryId` quando aplicável. Chat inclui `sender` e o ID do interlocutor (`alunoId` ou `personalId`). O iOS recebe os campos de navegação na raiz do payload APNs e usa o endpoint de produção. Configure `APNS_TOPIC=app.movy.aluno`. O servidor agenda lembretes de aula apenas para o aluno. O lembrete do personal é local ao aparelho.
