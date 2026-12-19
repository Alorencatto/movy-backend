# Movy API v1 — Manual do agente especialista

**Produto:** Movy  
**Stack:** NestJS + TypeScript + PostgreSQL + Prisma  
**Base URL produção:** `https://movy-api.vercel.app/v1`  
**Base URL local:** `http://localhost:4000/v1`  
**Swagger local:** `http://localhost:4000/v1/docs`  
**Atualizado em:** 2026-12-09

Este documento é a **fonte de verdade operacional** (regras e fluxos).  
Para rotas, request/response schemas e enums detalhados, use **somente** [[movi-openapi-spec]]. Não invente recursos fora deste manual + OpenAPI.

---

## 1. Missão do produto (o que a API faz)

A API serve:

| Persona | Capacidade |
|---|---|
| **Personal (`PERSONAL`)** | Convidar alunos, montar/atribuir rotinas (força e corrida), acompanhar sessões, chat, métricas de saúde do aluno |
| **Aluno vinculado (`TRAINEE`)** | Ver planos ACTIVE, executar treinos offline (força), histórico, chat com personal |
| **Aluno solo (`TRAINEE`)** | Criar rotinas próprias, ativar, executar, compartilhar link público |

**Não faz (ainda):** anamnese, cobrança, IA de prescrição, upload para Strava, GPS persistido, arquivar/excluir rotina.  
**Já faz:** execução de corrida (`POST /me/run-sessions`) e integração Strava (OAuth/webhook/sync) — métricas Strava só para o atleta.

---

## 2. Regras de ouro para o agente

1. **Prefixo:** toda rota sob `/v1`.
2. **Erros:** envelope único `{ error: { code, message, details?, requestId } }`.
3. **`404 NOT_FOUND` = inexistente OU sem permissão** (não vazar existência).
4. **Listas:** `{ items, nextCursor }`; `limit` 1–100; cursor opaco — não parsear.
5. **Datas:** ISO-8601 UTC. **Cargas:** número kg. **IDs:** UUID (cliente gera v4 em sessões).
6. **Auth desligada:** com `AUTH_DISABLED=true`, não exige Bearer; identidade = `X-Dev-User-Id` ou usuário `dev@opengym.local` (PERSONAL+TRAINEE). Papéis não bloqueiam rotas nesse modo (também válido em PRD se a env estiver ligada).
7. **Auth ligada:** Bearer access JWT (~15 min) + refresh opaco rotativo. Refresh reusado → `401 REFRESH_TOKEN_REUSED` e revoga todas as sessões.
8. **Foto de perfil:** `GET /me` inclui `avatar` assinado (ou `null`). `PUT /me/avatar` aceita multipart `file` **ou** JSON `{ mediaId }` (JPEG/PNG/WEBP; não misturar). `DELETE /me/avatar` remove. Listagens de alunos/personais também retornam `avatar`.
9. **Lock de rotina:** `PUT /routines/:id` exige `baseRevision`; conflito → `409 ROUTINE_REVISION_CONFLICT` + `details.currentRevision`.
10. **Sessão offline (força):** UUIDs no cliente; mesmo payload = idempotente (201 depois 200); payload diferente com mesmo id → `409 IDEMPOTENCY_CONFLICT`.
11. **Corrida:** só **prescrição** (`modality: RUNNING` + `segments`). Não envie sessão de corrida — não há modelo de execução ainda.
12. **Agenda/programação de treino:** `scheduledDate` (data específica) e `scheduledWeekday` (recorrência semanal) existem para corrida e musculação.
13. **Exclusividade da agenda:** nunca enviar `scheduledDate` e `scheduledWeekday` juntos no mesmo workout (gera `400 VALIDATION_ERROR`).

---

## 3. Domínio mental (mapa)

```text
User (PERSONAL | TRAINEE)
  ├── TrainerStudentLink (ACTIVE | ENDED)
  ├── Invitation
  ├── Exercise (global ownerId=null | privado) + Muscle + Media
  ├── Routine (DRAFT | ACTIVE | ARCHIVED*)
  │     kind: ASSIGNED | TEMPLATE
  │     revision (optimistic lock)
  │     └── Workout
  │           modality: STRENGTH | RUNNING
  │           STRENGTH → WorkoutExercise → PlannedSet
  │           RUNNING  → WorkoutSegment (árvore; REPEAT_GROUP → filhos)
  ├── WorkoutSession (COMPLETED) → SessionExercise → SessionSet   [força]
  ├── HealthMetricSample (opcionalmente ligada à sessão)
  ├── InPersonClass (aula presencial personal↔aluno)
  ├── WorkoutCompletion (check rápido STRENGTH/RUNNING por dia)
  ├── ChatThread / ChatMessage
  ├── ShareLink (token opaco hasheado)
  └── DevicePushToken + OutboxNotification
```

\* `ARCHIVED` existe no banco; a API **não** arquiva ainda.

### Modalidades de treino

| modality | runType | Conteúdo |
|---|---|---|
| `STRENGTH` (default) | `null` | `exercises[]` com `plannedSets` (cada série pode ter `restSeconds` próprio) |
| `RUNNING` | obrigatório (`EASY\|TEMPO\|INTERVAL\|LONG\|RECOVERY\|CUSTOM`) | `segments[]` (não vazio); `exercises` deve ser `[]` |

### Agenda/programação do workout

Válido para os dois tipos (`STRENGTH` e `RUNNING`):

- `scheduledDate` (YYYY-MM-DD): treino para uma data específica.
- `scheduledWeekday` (`MONDAY`..`SUNDAY`): treino recorrente por dia da semana.
- Regra: preencher **no máximo um** desses campos por workout.

### Segmentos de corrida

| role | Uso |
|---|---|
| `WARMUP` / `WORK` / `RECOVERY` / `COOLDOWN` | Folha: distância e/ou duração e/ou pace e/ou notes |
| `REPEAT_GROUP` | `repeatCount ≥ 2`, sem métricas próprias, filhos só folhas (1 nível) |

Pace: **segundos por km** (ex.: 4:00/km = `240`).

---

## 4. Capacidades por domínio

### 4.1 Health
- `GET /health` — liveness
- `GET /health/ready` — readiness (Postgres)

### 4.2 Auth
- `POST /auth/register` — `{ name, email, password, roles? }`
- `POST /auth/login` — `{ email, password }` → access + refresh + user
- `POST /auth/refresh` — `{ refreshToken }`
- `POST /auth/logout` — `{ refreshToken? }` (omitido = todas)

### 4.3 Users / avatar
- `GET /me` — perfil + `avatar` assinado (ou `null`)
- `PUT /me/avatar` — multipart `file` **ou** JSON `{ mediaId }` (JPEG/PNG/WEBP; XOR)
- `DELETE /me/avatar` — remove foto; resposta com `avatar: null`
- `DELETE /me` — soft-delete / anonimização (`DISABLED`)

`avatar` (quando presente): `{ mediaId, mimeType, path, url, expiresAt }`. Preferir `url`/`path` em `<img>`; renovar via `GET /me` se expirar.

### 4.4 Relationships (personal ↔ aluno)
- `POST /invitations` — cria convite; **token exibido uma vez**
- `POST /invitations/accept` — `{ token }`
- `POST /invitations/:id/resend` — reenvia e-mail (se provider ativo)
- `DELETE /invitations/:id`
- `GET /students` / `GET /students/:id` — inclui `avatar`, `lastWorkoutAt`, `daysSinceLastWorkout`
- `DELETE /students/:id/link` — encerra vínculo
- `GET /me/trainers` — personais do aluno (inclui `avatar`)

### 4.5 Exercises & muscles
- `GET /exercises` — filtros `q`, `category`, `exerciseType`, `muscle`, `scope`
- `POST /exercises` / `PATCH /exercises/:id`
- `GET /muscles` — catálogo `{ id, name, slug }`
- Tipos: `REPS | TIME | BODYWEIGHT | DISTANCE`
- Seed: musculação + `Corrida` / `Trote` (DISTANCE)

### 4.6 Media
- `POST /media` — multipart
- `POST /media/:id/signed-url` — preferir para `<img>`/`<video>`
- `GET /media/:id` — Bearer + Range
- `GET /public/media/:id` — quando aplicável
- `GET /me/media` / `DELETE /media/:id`

### 4.7 Routines (núcleo do plano)
- Solo: `GET|POST /me/routines`
- Personal→aluno: `GET|POST /students/:id/routines`
- `GET /routines/:id`
- `PUT /routines/:id` — upsert completo + `baseRevision`
- `POST /routines/:id/activate` — DRAFT → ACTIVE
- `POST /routines/:id/copy` — `{ targetTraineeId?, asTemplate?, name? }`
- `GET /me/routine-templates`
- `POST /routine-templates/:id/apply` — `{ traineeId, name? }`

**Leitura:** autor vê DRAFT; aluno (não autor) só ACTIVE.

**Agenda no workout:** respostas de rotina retornam `scheduledDate` e `scheduledWeekday`.

### 4.8 Calendário do personal
- `GET /me/calendar?from&to` — dias (TZ do personal) com aulas presenciais + treinos propostos (`scheduledDate`/`scheduledWeekday` em rotinas ACTIVE); janela máx. 62 dias
- CRUD aulas: `POST|GET|PATCH|DELETE /me/in-person-classes` (+ `GET :id`); DELETE = `CANCELLED`
- Status: `SCHEDULED` \| `COMPLETED` \| `CANCELLED` \| `NO_SHOW`
- Musculação sem agenda **não** aparece como proposto
- Propostos incluem `isCompleted` / `hasDetailedSession` / `completionId` (STRENGTH e RUNNING)

### 4.8b Check rápido de conclusão
- Aluno: `POST|DELETE /me/workout-completions`
- Personal: `POST /students/:id/workout-completions` e `DELETE /students/:studentId/workout-completions/:id`
- Body: `{ workoutId, completedOn (YYYY-MM-DD), notes? }` — força ou corrida; sem séries/pace
- Idempotente por `(traineeId, workoutId, completedOn)`
- Sessões detalhadas (devices/Strava) continuam em `/workout-sessions` e `/run-sessions`

### 4.9 Execução (força)
- `GET /me/workouts` — treinos de rotinas ACTIVE (`modality`, `runType`, agenda, counts)
- `GET /me/workouts/:id/offline-package` — plano + lastLoad (+ segments e agenda se RUNNING)
- `POST /me/workout-sessions` — submit idempotente (estrutura de força)
- `GET /me/workout-sessions` / `GET /me/workout-sessions/:id`
- `PATCH /me/workout-sessions/:id` — edição dentro da janela
- `GET /students/:id/workout-sessions`
- `GET /students/:studentId/progress-summary` — aderência, volume e corrida; `from`/`to` opcionais; Strava fora

### 4.10 History
- `GET /me/exercises/:id/history`
- `GET /me/exercises/:id/load-evolution`
- `GET /students/:studentId/exercises/:id/load-evolution`
- `GET /students/:studentId/progress-summary`

### 4.11 Sharing
- `POST /routines/:id/share-links` — token uma vez
- `DELETE /routines/:id/share-links/:linkId`
- `GET /public/routines/:token` — sem auth; projeção mínima (inclui segments)

### 4.12 Chat
- `GET /me/chat/threads`
- `POST /students/:id/chat/thread` / `POST /me/trainers/:id/chat/thread`
- `GET|POST /chat/threads/:id/messages`
- `POST /chat/threads/:id/read`

### 4.13 Health metrics (wearables)
- `POST /me/health-metrics/batch`
- `GET /me/health-metrics` / `GET /students/:id/health-metrics`
- métricas e summary por sessão (aluno e personal)

### 4.14 Push
- `POST /me/device-tokens` / `DELETE /me/device-tokens/:id`
- Outbox interno (noop/FCM conforme env)

---

## 5. Fluxos canônicos (passo a passo)

### 5.1 Personal atribui plano de força
1. Personal: `POST /invitations` → guardar `token`
2. Aluno: `POST /invitations/accept` `{ token }`
3. Personal: `GET /exercises` / `GET /muscles`
4. Personal: `POST /students/{studentId}/routines` com workouts STRENGTH
5. Opcional: `PUT /routines/{id}` com `baseRevision`
6. `POST /routines/{id}/activate`
7. Aluno: `GET /me/workouts` → `offline-package` → executar → `POST /me/workout-sessions`

### 5.2 Montar treino de corrida (prescrição)
1. Criar/editar rotina com workout:
   - `modality: "RUNNING"`
   - `runType: "INTERVAL"` (ou EASY/TEMPO/LONG/…)
   - `scheduledDate` **ou** `scheduledWeekday`
   - `exercises: []`
   - `segments: [...]` (schemas em [[movi-openapi-spec]]: `WorkoutSegmentInputDto`)
2. Ativar rotina
3. Aluno baixa `offline-package` e **exibe** o plano
4. Para execução de corrida use `POST /me/run-sessions` (APP/MANUAL); Strava via `/me/integrations/strava*`

### 5.3 Template de plano
1. `POST /routines/{id}/copy` `{ asTemplate: true, name }`
2. `GET /me/routine-templates`
3. `POST /routine-templates/{id}/apply` `{ traineeId }` → DRAFT ASSIGNED
4. Editar + activate

### 5.4 Aluno solo
1. `POST /me/routines` (authorId = traineeId)
2. activate → workouts → offline-package → sessions

### 5.5 Programação por dia/data (força e corrida)

- Para treino fixo no calendário: enviar `scheduledDate` (ex.: `2026-12-22`).
- Para treino recorrente semanal: enviar `scheduledWeekday` (ex.: `TUESDAY`).
- Nunca combinar os dois no mesmo workout.

### 5.6 Foto de perfil

1. Upload direto: `PUT /me/avatar` com `multipart/form-data` campo `file` (JPEG/PNG/WEBP)
2. Ou reutilizar mídia: `POST /media` → `PUT /me/avatar` JSON `{ "mediaId": "<uuid>" }`
3. Conferir: `GET /me` → `avatar.url` / `avatar.path`
4. Remover: `DELETE /me/avatar`

Não misture `file` e `mediaId` no mesmo request.

---

## 6. Códigos de erro relevantes

| code | HTTP | Quando |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Body/query inválido; segmentos/modality inconsistentes |
| `UNAUTHORIZED` / `INVALID_CREDENTIALS` / `TOKEN_EXPIRED` | 401 | Auth |
| `REFRESH_TOKEN_REUSED` | 401 | Refresh já rotacionado |
| `FORBIDDEN` | 403 | Papel insuficiente (com auth ligada) |
| `NOT_FOUND` | 404 | Ausente ou sem acesso |
| `LINK_REVOKED` | 403 | Vínculo encerrado em sync offline |
| `WORKOUT_UNAVAILABLE` | 404 | Treino removido após edição de rotina |
| `ROUTINE_REVISION_CONFLICT` | 409 | `baseRevision` desatualizado |
| `IDEMPOTENCY_CONFLICT` | 409 | Mesmo session id, payload diferente |
| `EMAIL_ALREADY_IN_USE` | 409 | Registro |
| `RATE_LIMIT_EXCEEDED` | 429 | Throttle |
| Convite: `INVITATION_*` | 4xx | Token inválido/expirado/usado/etc. |

---

## 7. Limites e armadilhas

- Não arquivar/excluir rotina, exercício ou share link listável (token só na criação).
- Não filtrar histórico por data/treino na listagem atual.
- `plannedSetId` em sessão: existência global; escopo estrito ainda frágil.
- RUNNING sem execução: não invente `SessionSegment` nem campos de pace realizado.
- Agenda inválida: `scheduledDate` + `scheduledWeekday` juntos quebram validação.
- Em upsert, **sempre** reenviar `baseRevision` e `id`s que devem ser preservados.
- Trocar `modality` de um workout limpa o grafo da modalidade anterior.
- Com `AUTH_DISABLED=true`, para simular personal vs aluno use `X-Dev-User-Id` de cada um.

---

## 8. Fonte de contrato

Única referência externa disponível para este agente:

[[movi-openapi-spec]] — rotas, parâmetros, request DTOs, enums e schemas de resposta.

Detalhe de path/body/query: consulte [[movi-openapi-spec]].  
Regras de negócio e limites: este manual.  
Se algo não estiver em [[movi-openapi-spec]] nem aqui, trate como inexistente.
