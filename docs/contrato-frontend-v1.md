# Contrato de Dados — Movy API v1

**Status:** rascunho inicial para alinhamento com o frontend  
**Versão do contrato:** 1.0-draft  
**Data:** 2026-12-07  
**Fonte:** código atual de `apps/api` (NestJS + Prisma) e `packages/domain`  
**Documentação interativa:** `http://localhost:4000/v1/docs`  
**Coleção Insomnia:** `docs/insomnia/opengym-insomnia.json`

> Este documento descreve o formato real das requisições e respostas do backend atual.  
> Ele não substitui o Swagger, mas complementa o Swagger porque hoje as respostas de sucesso **não têm schema** no OpenAPI.  
> Tipos TypeScript prontos para copiar: [`docs/contrato-frontend-v1.types.ts`](./contrato-frontend-v1.types.ts).

---

## TL;DR para o dev frontend

- **Base:** `http://localhost:4000/v1`.
- **Auth em desenvolvimento:** o backend está com `AUTH_DISABLED=true`; **nenhuma rota exige `Authorization`**. Sem header adicional, a API usa um usuário dev com os dois papéis (`PERSONAL` + `TRAINEE`). Para simular outro usuário, envie `X-Dev-User-Id: <uuid>`.
- **Auth em produção:** quando `AUTH_DISABLED=false`, todas as rotas protegidas exigem `Authorization: Bearer <accessToken>`.
- **Fluxo completo de auth (para quando for reativado):** access token de 15 min + refresh rotativo. Guarde **os dois** tokens; o refresh antigo morre a cada rotação.
- **Erros:** sempre `{ error: { code, message, details?, requestId } }`. `404` também significa “sem permissão”.
- **Listas:** `{ items, nextCursor }`; `limit` 1–100; cursor é opaco.
- **Datas:** ISO-8601 UTC. **Cargas:** número em kg. **IDs:** UUID (use v4 no cliente).
- **Sessão offline:** UUIDs gerados no cliente; reenvie o **mesmo payload** para idempotência (201 na primeira, 200 no replay, 409 se mudar o conteúdo).
- **Mídia:** preferir `POST /media/{id}/signed-url` e usar a URL em `<img>`/`<video>`; `GET /media/{id}` com Bearer continua disponível (fetch + blob).
- **Papéis:** `PERSONAL` para área de personal; `TRAINEE` para aluno. Um usuário pode ter os dois.
- **Lacunas já conhecidas:** sem listagem de share links, sem excluir rotina e sem arquivar/excluir exercício/mídia, sem filtros de histórico. Veja a seção 7.
- **Tipos prontos:** [`contrato-frontend-v1.types.ts`](./contrato-frontend-v1.types.ts).

---

## 1. Fundamentos

### 1.1 Base URL e versionamento

| Item | Valor |
|---|---|
| Base URL local | `http://localhost:4000/v1` |
| Versionamento | prefixo de path `/v1` |
| Formato | JSON (`application/json`), exceto upload e download de mídia |
| Autenticação | desativada em dev (`AUTH_DISABLED=true`); Bearer quando reativada |
| Request ID | header `X-Request-Id` (aceito e devolvido) |

### 1.2 Headers

**Modo atual de desenvolvimento (`AUTH_DISABLED=true`):**

Nenhum header de autenticação é necessário.

```http
Content-Type: application/json
```

Opcionalmente, para simular um usuário específico já existente:

```http
X-Dev-User-Id: <uuid>
```

- Sem `X-Dev-User-Id`, a API usa o usuário dev padrão `dev@opengym.local`, criado automaticamente com os papéis `PERSONAL` e `TRAINEE`.
- Com o header, a API usa o usuário informado (precisa existir e estar `ACTIVE`); papéis e permissões passam a ser os desse usuário.
- UUID inválido ou usuário inexistente/inativo retorna `400 VALIDATION_ERROR`.
- Papéis (`@Roles`) **não bloqueiam** nenhuma rota enquanto `AUTH_DISABLED=true`.
- `AUTH_DISABLED=true` é rejeitado pelo backend quando `NODE_ENV=production`.

**Quando a autenticação for reativada (`AUTH_DISABLED=false`):**

```http
Authorization: Bearer <accessToken>
Content-Type: application/json
```

**Opcional, recomendado:**

```http
X-Request-Id: <id-de-8-a-64-caracteres-[a-zA-Z0-9_-]>
```

Se o `X-Request-Id` não for enviado, o servidor gera um UUID e devolve no header da resposta. O mesmo valor aparece em `error.requestId` quando há erro.

**Headers expostos pelo CORS:** `X-Request-Id`.  
**Headers aceitos pelo CORS:** `Content-Type`, `Authorization`, `X-Request-Id`, `X-Dev-User-Id`.

### 1.3 Autenticação e sessão

> **Modo atual:** `AUTH_DISABLED=true` em desenvolvimento. As rotas não exigem token; a identidade vem do header `X-Dev-User-Id` ou do usuário dev padrão. O restante desta seção descreve o comportamento quando a autenticação for reativada (`AUTH_DISABLED=false`).

- **Access token:** JWT Bearer, TTL padrão de **900 segundos** (15 min).
- **Refresh token:** token opaco, TTL padrão de **30 dias**, rotativo.
- **Rotação:** cada `POST /auth/refresh` invalida o refresh token anterior e devolve um novo.
- **Reuso:** usar um refresh token já rotacionado revoga **todas** as sessões ativas do usuário e retorna `401 REFRESH_TOKEN_REUSED`.
- **Logout:** com access token válido, revoga um refresh token específico ou todas as sessões.
- O access token carrega `sub` (user id), `roles` e `type: "access"`, mas o backend recarrega usuário e papéis do banco a cada requisição.
- **Papéis:** `PERSONAL` e `TRAINEE`. Um usuário pode ter os dois.
- **Não existe** endpoint de troca de papel, reset de senha, alteração de perfil ou exclusão de conta no MVP.

Fluxo recomendado:

1. `POST /auth/register` ou `POST /auth/login` → guardar `accessToken` e `refreshToken`.
2. Usar `accessToken` nas rotas protegidas.
3. Em `401`, chamar `POST /auth/refresh`.
4. Guardar **os dois** tokens novos; o refresh antigo deixa de valer.
5. Após refresh, chamar `GET /me` se precisar do usuário novamente (o refresh não devolve `user`).
6. Em `401 REFRESH_TOKEN_REUSED` ou `TOKEN_EXPIRED` no refresh, limpar sessão e voltar ao login.

### 1.4 Formato de erro

Todas as falhas usam o mesmo envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed.",
    "details": {
      "issues": ["name must be longer than or equal to 2 characters"]
    },
    "requestId": "3f7c0b1e-9a4d-4f0e-8a1c-2d6b5e4f7a90"
  }
}
```

```ts
interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    requestId: string;
  };
}
```

Observações:

- `details` é opcional.
- Em erros de validação, `details.issues` é um array de strings.
- Hoje as mensagens de validação **não vêm com o nome do campo em uma chave estruturada**. Para mapear erro por campo, será necessário combinar com validação local no frontend ou evoluir o backend.
- Em conflito de revisão de rotina, `details.currentRevision` traz a revisão atual.
- **404 é usado propositalmente para recursos sem permissão**, para não vazar existência. Não trate todo 404 como “bug de rota”.
- Exceções recuperáveis no envio offline: `403 LINK_REVOKED` e `404 WORKOUT_UNAVAILABLE`.

### 1.5 Códigos de erro

| Código | HTTP típico | Quando acontece |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Payload, query, cursor ou UUID inválido |
| `UNAUTHORIZED` | 401 | Token ausente/inválido, sessão inválida |
| `INVALID_CREDENTIALS` | 401 | Email/senha incorretos ou usuário inativo |
| `TOKEN_EXPIRED` | 401 | Refresh token expirado |
| `REFRESH_TOKEN_REUSED` | 401 | Refresh token já rotacionado/revogado |
| `FORBIDDEN` | 403 | Papel insuficiente ou rotina de outro autor |
| `NOT_FOUND` | 404 | Recurso inexistente ou sem permissão |
| `EMAIL_ALREADY_IN_USE` | 409 | Email já cadastrado |
| `INVITATION_INVALID` | 404 | Token de convite inexistente |
| `INVITATION_EXPIRED` | 409 | Convite expirado |
| `INVITATION_REVOKED` | 409 | Convite revogado |
| `INVITATION_ALREADY_USED` | 409 | Convite já aceito |
| `INVITATION_SELF_ACCEPT` | 400 | Personal tentou aceitar o próprio convite |
| `LINK_ALREADY_EXISTS` | 409 | Vínculo ativo já existe |
| `LINK_REVOKED` | 403 | Vínculo encerrado durante execução offline |
| `WORKOUT_UNAVAILABLE` | 404 | Treino removido/indisponível no envio offline |
| `ROUTINE_REVISION_CONFLICT` | 409 | `baseRevision` desatualizado no `PUT /routines/:id` |
| `IDEMPOTENCY_CONFLICT` | 409 | Mesmo ID de sessão com payload diferente, ou conflito de unicidade |
| `PAYLOAD_TOO_LARGE` | 413 | Upload acima do limite |
| `RATE_LIMIT_EXCEEDED` | 429 | Limite de requisições excedido |
| `INTERNAL_ERROR` | 500 / 503 | Erro inesperado ou banco indisponível |

### 1.6 Paginação por cursor

Listagens paginadas respondem no formato:

```json
{
  "items": [],
  "nextCursor": null
}
```

```ts
interface PaginatedResponse<T> {
  items: T[];
  nextCursor: string | null;
}
```

Regras:

- `limit`: inteiro de **1 a 100**, padrão **20**.
- `cursor`: string opaca. **Não parseie, não monte manualmente.** Envie exatamente o `nextCursor` recebido.
- `nextCursor: null` indica última página.
- **Não existe `total` nem `page`.** Para contadores, o frontend precisa manter os itens carregados ou pedir um endpoint novo.
- Cursor inválido retorna `400 VALIDATION_ERROR`.
- Ordenações são fixas por endpoint (documentadas abaixo).

### 1.7 Convenções de dados

| Tipo | Convenção |
|---|---|
| IDs | UUID em string. O backend aceita qualquer versão de UUID, mas o padrão do projeto é **UUID v4** |
| Datas/horas | ISO-8601 em string. Respostas sempre em UTC com `Z` |
| Cargas | número em **kg**, até 2 casas decimais. `0` é diferente de `null` |
| Repetições/segundos | inteiros |
| Campos opcionais | podem ser `null`; arrays sempre presentes, podendo ser `[]` |
| Booleanos | `true`/`false` |
| Enums | strings em maiúsculas |
| Campos extras | rejeitados com `400` (`forbidNonWhitelisted`) |
| Números em JSON | devem ser enviados como número, não string (`enableImplicitConversion: false`) |

### 1.8 Limites de requisição (rate limit)

A chave do limite depende de a rota exigir ou não autenticação Bearer:

- **Rotas com Bearer (autenticadas):** contadas **por usuário autenticado (`user.id`)** — dois personais atrás do mesmo IP (ex.: proxy Next.js na Vercel) **não** dividem o mesmo limite.
- **Rotas públicas e de autenticação (`@Public()`):** contadas **por IP do cliente** (`X-Forwarded-For` / `X-Real-Ip` / `req.ip`).

| Rota | Chave | Limite padrão |
|---|---|---|
| Global autenticado (rotas com Bearer) | `user.id` | 300 req / 60 s (`USER_THROTTLE_LIMIT`) |
| Global público (rotas sem Bearer) | IP | 120 req / 60 s (`THROTTLE_LIMIT`) |
| `POST /auth/register`, `/auth/login`, `/auth/refresh` | IP | 60 req / 60 s |
| `POST /auth/password/forgot` | IP **e** e-mail | 5 req / 60 min |
| `POST /auth/password/reset` | IP | 10 req / 60 min |
| `POST /invitations` | `user.id` | 30 req / 60 s |
| `POST /invitations/accept` | `user.id` | 20 req / 60 s |
| `POST /invitations/{id}/resend` | `user.id` | 10 req / 60 s |
| `POST /chat/threads/{threadId}/messages/{messageId}/report` | `user.id` | 20 req / 60 min |
| `DELETE /me` | `user.id` | 10 req / 60 s |
| `GET /public/routines/:token` | IP | 60 req / 60 s |
| `GET /public/media/:id` | IP | 120 req / 60 s |

Ao exceder: `429 RATE_LIMIT_EXCEEDED`. O frontend deve fazer backoff e evitar retry agressivo.

---

## 2. Enums

```ts
type UserRole = 'PERSONAL' | 'TRAINEE';

type UserStatus = 'ACTIVE' | 'DISABLED';          // DISABLED não é exposto no MVP

type ExerciseType = 'REPS' | 'TIME' | 'BODYWEIGHT' | 'DISTANCE';

type WorkoutModality = 'STRENGTH' | 'RUNNING';

type RunWorkoutType = 'EASY' | 'TEMPO' | 'INTERVAL' | 'LONG' | 'RECOVERY' | 'CUSTOM';

type WorkoutSegmentRole = 'WARMUP' | 'WORK' | 'RECOVERY' | 'COOLDOWN' | 'REPEAT_GROUP';

type ExerciseStatus = 'ACTIVE' | 'ARCHIVED';      // ARCHIVED ainda não é produzido pela API

type MuscleRole = 'PRIMARY' | 'SECONDARY';

type RoutineStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
// DRAFT: criada, ainda não liberada para execução
// ACTIVE: aparece em GET /me/workouts
// ARCHIVED: arquivada pelo autor ou substituída por outra rotina ativa

type PlannedSetType = 'WORK' | 'WARMUP' | 'DROP';

type WorkoutSessionStatus = 'COMPLETED';          // único status existente hoje

type InPersonClassStatus = 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

type WorkoutWeekday =
  | 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY' | 'SATURDAY' | 'SUNDAY';

type LinkStatus = 'ACTIVE' | 'INACTIVE' | 'ENDED';
```

Enums que existem no banco mas **não aparecem nas respostas** hoje:

```ts
type MediaStatus = 'ACTIVE' | 'DELETED';
```

> Rotinas podem ser arquivadas e recuperadas com `archive` e `unarchive`. Exercícios e mídias não têm rotas individuais para arquivar ou excluir.

---

## 3. Modelos de resposta

Os modelos abaixo refletem o JSON real. A versão completa em TypeScript está em [`contrato-frontend-v1.types.ts`](./contrato-frontend-v1.types.ts).

### 3.1 Usuário e autenticação

```ts
interface AuthUserSummary {
  id: string;
  name: string;
  email: string;
  status: UserStatus;       // hoje sempre 'ACTIVE'
  roles: UserRole[];        // não confie na ordem
  createdAt: string;        // ISO
  timezone?: string;        // presente em GET/PATCH /me
  cref?: string | null;     // CREF do personal; presente em GET/PATCH /me
}

interface AuthSessionResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;        // segundos
  user: AuthUserSummary;
}

interface RefreshSessionResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

type UserProfile = AuthUserSummary;
```

> `expiresIn` é **duração em segundos**, não timestamp. Para saber a hora de expiração, calcule `Date.now() + expiresIn * 1000` no momento da resposta.

### 3.2 Alunos, convites e vínculos

```ts
interface StudentListItem {
  linkId: string;
  studentId: string;
  name: string;
  acceptedAt: string;
  lastWorkoutAt: string | null;
  daysSinceLastWorkout: number | null; // dias civis UTC
}

type EmailDeliveryStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

interface PendingInvitation {
  id: string;
  expiresAt: string;
  createdAt: string;
  /** Nome informado na criação do convite (cartão em Alunos → Convites). */
  name: string | null;
  goal: StudentGoal | null;
  /** Sempre `PENDING` nesta listagem (não inclui aceitos/revogados/expirados). */
  status: 'PENDING';
  inviteeEmail: string | null;
  emailDeliveryStatus: EmailDeliveryStatus;
  lastEmailSentAt: string | null;
}

interface StudentListResponse extends PaginatedResponse<StudentListItem> {
  pendingInvitations: PendingInvitation[]; // não paginado
}

interface InvitationCreated {
  id: string;
  token: string;            // criação e resend (resend rotaciona o token)
  expiresAt: string;
  createdAt: string;
  inviteeEmail: string | null;
  emailDeliveryStatus: EmailDeliveryStatus;
  lastEmailSentAt: string | null;
}

interface InvitationAccepted {
  linkId: string;
  trainerId: string;
  studentId: string;
  status: 'ACTIVE';
  acceptedAt: string;
  trainer: { id: string; name: string };
}

interface TrainerListItem {
  linkId: string;
  trainerId: string;
  name: string;
  acceptedAt: string;
}

interface TrainerListResponse {
  items: TrainerListItem[];
}

interface MuscleListItem {
  id: string;
  name: string;
  slug: string;
}

interface MuscleListResponse {
  items: MuscleListItem[];
}

interface MediaSignedUrlResponse {
  path: string;   // relativo, ex.: /v1/public/media/{id}?exp=...&sig=...
  url: string;    // absoluto se PUBLIC_API_BASE_URL estiver definido; senão igual a path
  expiresAt: string;
}

interface StudentSummary {
  id: string;
  name: string;
  linkId: string;
  linkedAt: string;
  lastWorkoutAt: string | null;
  daysSinceLastWorkout: number | null;
}

interface EndLinkResponse {
  ended: true;
  endedAt: string;
}
```

### 3.3 Exercícios

```ts
interface MuscleReference {
  id: string;
  name: string;
  slug: string;
  role: MuscleRole;
}

interface ExerciseMediaView {
  id: string;
  mimeType: string;
  byteSize: number;
  position: number;
  source: string;
  license: string;
  attribution: string | null;
}

interface ExerciseView {
  id: string;
  ownerId: string | null;   // null = exercício global
  isGlobal: boolean;        // atalho para ownerId === null
  name: string;
  instructions: string | null;
  category: string;
  exerciseType: ExerciseType;
  status: ExerciseStatus;   // hoje sempre 'ACTIVE'
  videoUrl: string | null;  // https opcional; independente do upload de arquivo
  muscles: MuscleReference[];
  media: ExerciseMediaView[];
  createdAt: string;
  updatedAt: string;
}
```

> `videoUrl` é um link https externo. Upload de arquivo próprio continua via `media` + `GET /media/:id`.

### 3.4 Rotinas

```ts
type RoutineKind = 'ASSIGNED' | 'TEMPLATE';

interface RoutineSummary {
  id: string;
  authorId: string;
  traineeId: string;
  name: string;
  status: RoutineStatus;
  kind: RoutineKind;
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** Quantidade de treinos no plano/modelo (cartão /treinos). */
  workoutCount: number;
  /** Soma das estimatedDurationMinutes de cada treino (calculada no servidor). */
  estimatedDurationMinutes: number;
}

interface PlannedSetView {
  id: string;
  position: number;
  type: PlannedSetType;
  targetReps: number | null;
  targetSeconds: number | null;
  targetLoadKg: number | null; // kg, número
  restSeconds: number | null;  // descanso após esta série (0–3600); preferir sobre o do exercício
}

interface RoutineExerciseView {
  id: string;               // id do item "workout_exercise"
  exerciseId: string;
  position: number;
  restSeconds: number | null; // legado/default; preferir plannedSets[].restSeconds
  notes: string | null;
  exercise: {
    id: string;
    name: string;
    category: string;
    exerciseType: ExerciseType;
    instructions: string | null;
  };
  plannedSets: PlannedSetView[];
}

interface WorkoutSegmentView {
  id: string;
  position: number;
  role: WorkoutSegmentRole;
  repeatCount: number | null;
  targetDistanceMeters: number | null;
  targetDurationSeconds: number | null;
  targetPaceSecPerKmMin: number | null;
  targetPaceSecPerKmMax: number | null;
  notes: string | null;
  children: WorkoutSegmentView[];
}

interface RoutineWorkoutView {
  id: string;
  name: string;
  position: number;
  modality: WorkoutModality;
  runType: RunWorkoutType | null;
  /** Duração estimada em minutos, calculada no servidor a partir da prescrição (BUG-03). */
  estimatedDurationMinutes: number;
  exercises: RoutineExerciseView[];
  segments: WorkoutSegmentView[];
}

interface RoutineDetail {
  id: string;
  authorId: string;
  traineeId: string;
  name: string;
  status: RoutineStatus;
  kind: RoutineKind;
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** Soma das estimatedDurationMinutes dos treinos. */
  estimatedDurationMinutes: number;
  workouts: RoutineWorkoutView[];
}
```

> `RoutineDetail` não traz músculos, mídia, nome do autor nem nome do aluno. Para a tela de execução, use o **offline package**, que traz o exercício mais completo.
>
> Treinos `RUNNING` usam `segments` (com `REPEAT_GROUP` aninhando folhas). Treinos `STRENGTH` usam `exercises`/`plannedSets` como antes. Execução de corrida: `POST /me/run-sessions` e integração Strava — ver [`docs/spec-strava-integracao-v1.md`](./spec-strava-integracao-v1.md).
>
> #### Duração estimada (BUG-03) — fonte única no servidor
>
> `estimatedDurationMinutes` é **calculado na leitura** a partir do conteúdo prescrito (não é persistido). Mesmo conteúdo ⇒ mesmo número em modelo, editor, plano e link público.
>
> - **Musculação:** para cada série planejada, `execução + descanso`, com `execução = targetSeconds` ou `targetReps × 3s` ou `40s` (fallback); `descanso = plannedSets[].restSeconds` ou `restSeconds` do exercício ou `60s`.
> - **Corrida:** soma dos segmentos folha; `REPEAT_GROUP` multiplica os filhos por `repeatCount`. Folha: `targetDurationSeconds`, senão `distância_km × pace` (média min/max, ou o disponível, ou `360s/km` = 6:00).
> - Resultado: `ceil(totalSeconds / 60)`.

### 3.5 Execução e sessões

```ts
interface AvailableWorkoutItem {
  id: string;
  name: string;
  position: number;
  modality: WorkoutModality;
  runType: RunWorkoutType | null;
  routineId: string;
  routineName: string;
  routineRevision: number;
  authorId: string;
  exerciseCount: number;
  segmentCount: number; // segmentos raiz
  estimatedDurationMinutes: number; // BUG-03, mesma regra do detalhe
}

interface ExerciseLastLoad {
  loadKg: number | null;
  reps: number | null;
  durationSeconds: number | null;
  recordedAt: string;
}

interface OfflinePackage {
  fetchedAt: string;
  routineId: string;
  routineName: string;
  routineRevision: number;
  workout: {
    id: string;
    name: string;
    position: number;
    modality: WorkoutModality;
    runType: RunWorkoutType | null;
    estimatedDurationMinutes: number;
    segments: WorkoutSegmentView[];
    exercises: Array<{
      id: string;             // id do item "workout_exercise"
      exerciseId: string;
      position: number;
      restSeconds: number | null;
      notes: string | null;
      exercise: {
        id: string;
        name: string;
        instructions: string | null;
        category: string;
        exerciseType: ExerciseType;
        muscles: MuscleReference[];
        media: Array<{
          id: string;
          mimeType: string;
          byteSize: number;
          position: number;
        }>;
      };
      lastLoad: ExerciseLastLoad | null;
      plannedSets: PlannedSetView[];
    }>;
  };
}
```

Sessão registrada:

```ts
interface SessionSetView {
  id: string;
  plannedSetId: string | null;
  position: number;
  type: PlannedSetType;
  reps: number | null;
  loadKg: number | null;
  durationSeconds: number | null;
  notes: string | null; // máx. 500; útil em DROP
  completedAt: string | null;
  /**
   * Snapshot do alvo no submit. `null` em sessões anteriores a este campo
   * ou quando não havia `plannedSetId` do próprio treino. Não inferir.
   */
  target: { reps: number | null; loadKg: number | null } | null;
}

interface SessionExerciseView {
  id: string;
  exerciseId: string | null; // pode virar null se o exercício for removido no futuro
  nameSnapshot: string;
  position: number;
  sets: SessionSetView[];
}

type WorkoutSessionSource = 'PHONE' | 'APPLE_WATCH' | 'WEAR_OS' | 'LIVE_CLASS';

interface WorkoutSessionPersonalReply {
  body: string;
  senderId: string;
  createdAt: string; // ISO
}

interface WorkoutSessionView {
  id: string;
  traineeId: string;
  routineId: string | null;
  workoutId: string | null;
  routineRevision: number | null;
  workoutNameSnapshot: string;
  startedAt: string;
  finishedAt: string;
  status: 'COMPLETED';
  feedback: string | null;
  avgHeartRate: number | null; // 30–250 ou null
  maxHeartRate: number | null; // 30–250 ou null
  calories: number | null; // 0–5000 ou null
  source: WorkoutSessionSource; // sessões antigas → PHONE
  personalReply: WorkoutSessionPersonalReply | null; // resposta do personal ligada à sessão
  editedAt: string | null; // preenchido após PATCH
  createdAt: string;
  exercises: SessionExerciseView[];
}

interface SubmitWorkoutSessionResponse extends WorkoutSessionView {
  planUpdateAvailable: boolean;
  currentRoutineRevision: number | null;
}

interface WorkoutSessionsSummary {
  strength: number;
  running: number;
  since: string | null; // finishedAt do primeiro treino, ou null
}
```

> `planUpdateAvailable` e `currentRoutineRevision` **só aparecem na resposta do POST**. As listagens e o detalhe retornam apenas `WorkoutSessionView`.

### 3.6 Histórico

```ts
interface ExerciseHistorySet {
  id: string;
  position: number;
  type: PlannedSetType;
  reps: number | null;
  loadKg: number | null;
  durationSeconds: number | null;
  completedAt: string | null;
}

interface ExerciseHistoryEntry {
  sessionExerciseId: string;
  sessionId: string;
  workoutNameSnapshot: string;
  exerciseNameSnapshot: string;
  startedAt: string;
  finishedAt: string;
  sets: ExerciseHistorySet[];
}

interface ExerciseHistoryResponse {
  exercise: {
    id: string;
    name: string;
    exerciseType: ExerciseType;
  };
  lastLoad: ExerciseLastLoad | null;
  items: ExerciseHistoryEntry[];
  nextCursor: string | null;
}
```

### 3.7 Compartilhamento público

```ts
interface ShareLinkCreated {
  id: string;
  token: string;              // aparece UMA vez, somente na criação
  expiresAt: string | null;   // null = sem expiração
  createdAt: string;
}

interface PublicRoutine {
  routineName: string;
  revision: number;
  workouts: Array<{
    name: string;
    position: number;
    modality: WorkoutModality;
    runType: RunWorkoutType | null;
    exercises: Array<{
      name: string;
      category: string;
      exerciseType: ExerciseType;
      position: number;
      restSeconds: number | null;
      notes: string | null;
      plannedSets: Array<{
        position: number;
        type: PlannedSetType;
        targetReps: number | null;
        targetSeconds: number | null;
        targetLoadKg: number | null;
        restSeconds: number | null;
      }>;
    }>;
    segments: Array<{
      position: number;
      role: WorkoutSegmentRole;
      repeatCount: number | null;
      targetDistanceMeters: number | null;
      targetDurationSeconds: number | null;
      targetPaceSecPerKmMin: number | null;
      targetPaceSecPerKmMax: number | null;
      notes: string | null;
      children: Array</* mesma forma, sem nested REPEAT_GROUP */ any>;
    }>;
  }>;
}
```

> O compartilhamento público **não expõe** IDs, autor, aluno, email, nomes de pessoas nem mídia. É uma projeção mínima e somente leitura.

---

## 4. Endpoints

### 4.1 Visão geral

> Com `AUTH_DISABLED=true`, a coluna **Auth** é informativa: `Bearer` não é exigido e a coluna **Papel** não bloqueia. A identidade usada é a do header `X-Dev-User-Id` ou do usuário dev padrão.

| Método | Rota | Auth | Papel | Descrição |
|---|---|---|---|---|
| GET | `/health` | público | — | Liveness |
| GET | `/health/ready` | público | — | Readiness + banco |
| POST | `/auth/register` | público | — | Cria conta e emite sessão |
| POST | `/auth/login` | público | — | Login |
| POST | `/auth/refresh` | público | — | Rotaciona refresh token |
| POST | `/auth/logout` | Bearer | qualquer | Revoga refresh token(s) |
| POST | `/auth/password/forgot` | público | — | Solicita link de redefinição de senha (`202`) |
| POST | `/auth/password/reset` | público | — | Redefine senha com token de uso único |
| POST | `/auth/password/change` | Bearer | qualquer | Troca senha autenticada e revoga sessões |
| GET | `/me` | Bearer | qualquer | Perfil do usuário |
| PATCH | `/me` | Bearer | qualquer | Atualiza nome, timezone e CREF |
| DELETE | `/me` | Bearer | qualquer | Soft-delete da conta |
| POST | `/studios` | Bearer | PERSONAL | Cria studio (vira OWNER) |
| GET | `/studios/me` | Bearer | qualquer | Lista studios do usuário |
| PATCH | `/studios/{id}` | Bearer | PERSONAL | Atualiza nome/status (OWNER/ADMIN) |
| GET | `/studios/{id}/members` | Bearer | PERSONAL | Lista membros |
| POST | `/studios/{id}/members` | Bearer | PERSONAL | Adiciona coach/admin |
| PATCH | `/studios/{id}/members/{userId}` | Bearer | PERSONAL | Altera papel ou remove |
| POST | `/studios/{id}/students/invitations` | Bearer | PERSONAL | Convite de aluno do studio |
| GET | `/studios/{id}/students` | Bearer | PERSONAL | Lista alunos (COACH só os dele) |
| PATCH | `/studios/{id}/students/{studentId}` | Bearer | PERSONAL | Troca coach/status (OWNER/ADMIN) |
| POST | `/studios/{id}/migrate-my-students` | Bearer | PERSONAL | Migra links ACTIVE do OWNER |
| GET | `/studios/{id}/dashboard` | Bearer | PERSONAL | Adesão / treinou hoje / por coach |
| GET | `/me/trainers` | Bearer | qualquer | Personais vinculados ao aluno |
| GET | `/me/portfolio` | Bearer | PERSONAL | Saúde da carteira + alertas acionáveis |
| GET | `/students` | Bearer | PERSONAL | Alunos ativos + convites pendentes |
| POST | `/invitations` | Bearer | PERSONAL | Cria convite |
| POST | `/invitations/{id}/resend` | Bearer | PERSONAL | Reenvia e-mail (rotaciona token) |
| POST | `/invitations/accept` | Bearer | qualquer | Aceita convite |
| DELETE | `/invitations/{id}` | Bearer | PERSONAL | Revoga convite |
| GET | `/students/{id}` | Bearer | PERSONAL | Resumo do aluno |
| PATCH | `/students/{id}` | Bearer | PERSONAL | Atualiza dados no vínculo |
| POST | `/students/{id}/deactivate` | Bearer | PERSONAL | Inativa o aluno |
| POST | `/students/{id}/activate` | Bearer | PERSONAL | Reativa o aluno |
| GET, PUT | `/me/anamnesis` | Bearer | TRAINEE | Lê ou salva anamnese própria |
| GET, PUT | `/students/{id}/anamnesis` | Bearer | PERSONAL | Lê ou salva anamnese com vínculo ativo |
| DELETE | `/students/{id}/link` | Bearer | qualquer | Encerra vínculo |
| GET | `/me/calendar` | Bearer | PERSONAL, TRAINEE | Calendário agregado (aulas + treinos propostos, com `scope`) |
| POST | `/me/in-person-classes` | Bearer | PERSONAL | Agenda aula presencial |
| GET | `/me/in-person-classes` | Bearer | PERSONAL | Lista aulas no intervalo |
| GET | `/me/in-person-classes/{id}` | Bearer | PERSONAL | Detalhe da aula |
| PATCH | `/me/in-person-classes/{id}` | Bearer | Participante | Edita aula conforme o papel |
| DELETE | `/me/in-person-classes/{id}` | Bearer | Participante | Cancela aula (`CANCELLED`) |
| POST | `/me/workout-completions` | Bearer | qualquer | Check rápido de treino (aluno) |
| DELETE | `/me/workout-completions/{id}` | Bearer | qualquer | Remove check (aluno) |
| POST | `/students/{id}/workout-completions` | Bearer | PERSONAL | Check rápido pelo personal |
| DELETE | `/students/{studentId}/workout-completions/{id}` | Bearer | PERSONAL | Remove check (personal) |
| GET | `/muscles` | Bearer | qualquer | Catálogo de músculos |
| GET | `/exercises` | Bearer | qualquer | Busca exercícios |
| POST | `/exercises` | Bearer | qualquer | Cria exercício privado |
| PATCH | `/exercises/{id}` | Bearer | qualquer | Edita exercício próprio |
| POST | `/media` | Bearer | qualquer | Upload de mídia (multipart, até ~4,5 MB na Vercel) |
| POST | `/media/upload-session` | Bearer | qualquer | Sessão de upload direto ao Vercel Blob |
| POST | `/media/blob-upload` | público* | — | Token/webhook de upload `@vercel/blob/client` |
| POST | `/media/{id}/signed-url` | Bearer | qualquer | Cria URL assinada de curta duração |
| GET | `/media/{id}` | Bearer | qualquer | Download/stream de mídia |
| GET | `/public/media/{id}` | público | — | Stream via `exp` + `sig` assinados |
| GET | `/me/routines` | Bearer | qualquer | Rotinas ASSIGNED do usuário |
| POST | `/me/routines` | Bearer | qualquer | Cria rotina ASSIGNED própria |
| GET | `/me/routine-templates` | Bearer | PERSONAL | Lista modelos TEMPLATE |
| PATCH | `/routine-templates/{id}` | Bearer | PERSONAL | Renomeia modelo (só nome) |
| DELETE | `/routine-templates/{id}` | Bearer | PERSONAL | Exclui modelo (não afeta planos aplicados) |
| POST | `/routine-templates/{id}/apply` | Bearer | PERSONAL | Aplica template a aluno (DRAFT) |
| PATCH | `/me` | Bearer | qualquer | Atualiza nome e/ou CREF |
| POST | `/auth/password/change` | Bearer | qualquer | Troca senha (exige senha atual) |
| GET | `/students/{id}/routines` | Bearer | PERSONAL | Rotinas do personal para o aluno |
| POST | `/students/{id}/routines` | Bearer | PERSONAL | Cria rotina para aluno |
| GET | `/routines/{id}` | Bearer | qualquer | Detalhe da rotina |
| PUT | `/routines/{id}` | Bearer | autor | Upsert do plano (preserva IDs) |
| POST | `/routines/{id}/copy` | Bearer | autor | Duplica / copia / salva como TEMPLATE |
| POST | `/routines/{routineId}/workouts/{workoutId}/duplicate` | Bearer | autor | Duplica treino no mesmo plano |
| GET | `/routines` | Bearer | qualquer | Lista rotinas com filtro de status |
| POST | `/routines/{id}/activate` | Bearer | autor | Ativa rotina ASSIGNED |
| POST | `/routines/{id}/archive` | Bearer | autor | Arquiva rotina |
| POST | `/routines/{id}/unarchive` | Bearer | autor | Recupera rotina como rascunho |
| GET | `/me/workouts` | Bearer | qualquer | Treinos disponíveis para executar |
| GET | `/me/workouts/{id}/offline-package` | Bearer | qualquer | Pacote offline |
| POST | `/me/workout-sessions` | Bearer | qualquer | Envia sessão concluída |
| GET | `/me/workout-sessions` | Bearer | qualquer | Lista sessões próprias |
| GET | `/me/workout-sessions/summary` | Bearer | qualquer | Totais força/corrida + `since` |
| GET | `/me/workout-sessions/{id}` | Bearer | qualquer | Detalhe de sessão própria |
| PATCH | `/me/workout-sessions/{id}` | Bearer | dono | Edita data/duração/feedback |
| GET | `/students/{id}/workout-sessions` | Bearer | PERSONAL | Sessões do aluno |
| GET | `/students/{id}/progress-summary` | Bearer | PERSONAL | Resumo de aderência, volume e corrida |
| POST | `/me/run-sessions` | Bearer | qualquer | Registra execução de corrida |
| GET | `/me/run-sessions` | Bearer | qualquer | Lista corridas próprias (cursor) |
| GET | `/me/run-sessions/{id}` | Bearer | qualquer | Detalhe de corrida própria |
| GET | `/students/{id}/run-sessions` | Bearer | PERSONAL | Lista corridas do aluno |
| GET | `/students/{id}/timeline` | Bearer | PERSONAL | Timeline unificada (sessões + planos) |
| GET | `/me/exercises/{id}/history` | Bearer | qualquer | Histórico por exercício |
| GET | `/me/exercises/{id}/load-evolution` | Bearer | qualquer | Evolução de carga |
| GET | `/students/{studentId}/exercises/{id}/load-evolution` | Bearer | PERSONAL | Evolução do aluno |
| GET | `/me/media` | Bearer | qualquer | Lista mídias próprias |
| DELETE | `/media/{id}` | Bearer | dono | Soft-delete de mídia |
| GET, PATCH | `/me/notification-preferences` | Bearer | qualquer | Consulta ou atualiza preferências de push |
| POST | `/me/device-tokens` | Bearer | qualquer | Registra token push |
| DELETE | `/me/device-tokens/{id}` | Bearer | dono | Revoga token push |
| GET | `/me/chat/threads` | Bearer | qualquer | Lista threads (com `unreadCount`) |
| POST | `/students/{id}/chat/thread` | Bearer | PERSONAL | Abre thread do aluno |
| POST | `/me/trainers/{id}/chat/thread` | Bearer | TRAINEE | Aluno abre thread com personal |
| GET | `/chat/threads/{id}/messages` | Bearer | participante | Mensagens |
| POST | `/chat/threads/{id}/messages` | Bearer | participante | Envia mensagem |
| DELETE | `/chat/threads/{threadId}/messages/{messageId}` | Bearer | remetente | Apaga mensagem em até 24 h |
| POST | `/chat/threads/{id}/read` | Bearer | participante | Marca mensagens do outro como lidas |
| POST | `/chat/threads/{threadId}/messages/{messageId}/report` | Bearer | participante | Denuncia mensagem do outro participante (Apple 1.2) |
| POST | `/me/health-metrics/batch` | Bearer | qualquer | Ingestão de métricas |
| GET | `/me/health-metrics` | Bearer | qualquer | Métricas por janela (`from`/`to`) |
| GET | `/students/{id}/health-metrics` | Bearer | PERSONAL | Métricas do aluno por janela |
| GET | `/me/workout-sessions/{id}/health-metrics` | Bearer | dono | Métricas da sessão |
| GET | `/me/workout-sessions/{id}/health-metrics/summary` | Bearer | dono | Resumo agregado da sessão |
| GET | `/students/{id}/workout-sessions/{sessionId}/health-metrics` | Bearer | PERSONAL | Métricas do aluno |
| GET | `/students/{id}/workout-sessions/{sessionId}/health-metrics/summary` | Bearer | PERSONAL | Resumo do aluno |
| POST | `/routines/{id}/share-links` | Bearer | autor | Cria link público |
| DELETE | `/routines/{id}/share-links/{linkId}` | Bearer | autor | Revoga link público |
| GET | `/public/routines/{token}` | público | — | Lê rotina compartilhada |

---

### 4.2 Health

#### `GET /health`

```json
{ "status": "ok", "timestamp": "2026-12-07T12:00:00.000Z" }
```

#### `GET /health/ready`

```json
{ "status": "ready", "database": "ok", "timestamp": "2026-12-07T12:00:00.000Z" }
```

Falha de banco: `503 INTERNAL_ERROR`.

---

### 4.3 Auth

#### `POST /auth/register`

**Request:**

```json
{
  "name": "Ana Silva",
  "email": "ana@opengym.local",
  "password": "Str0ngP@ssw0rd!",
  "roles": ["TRAINEE"]
}
```

| Campo | Obrigatório | Regras |
|---|---|---|
| `name` | sim | 2–120 caracteres |
| `email` | sim | email válido, máx. 255; normalizado para minúsculo |
| `password` | sim | 8–128 caracteres |
| `roles` | não | array com ao menos 1 item único; padrão `["TRAINEE"]`; aceita `PERSONAL` e `TRAINEE` |

**Resposta 201:** `AuthSessionResponse`.

Erros: `409 EMAIL_ALREADY_IN_USE`, `400 VALIDATION_ERROR`, `429 RATE_LIMIT_EXCEEDED`.

> Não há verificação de email nem validação de credencial de personal trainer. Qualquer pessoa pode se cadastrar como `PERSONAL`.

#### `POST /auth/login`

```json
{ "email": "ana@opengym.local", "password": "Str0ngP@ssw0rd!" }
```

**Resposta 200:** `AuthSessionResponse`.

Erros: `401 INVALID_CREDENTIALS` (mesmo para email inexistente), `429`.

#### `POST /auth/refresh`

```json
{ "refreshToken": "<token-opaco>" }
```

**Resposta 200:** `RefreshSessionResponse` (sem `user`).

Erros: `401 UNAUTHORIZED`, `401 TOKEN_EXPIRED`, `401 REFRESH_TOKEN_REUSED`.

#### `POST /auth/logout` — Bearer

```json
{ "refreshToken": "<token-opaco>" }
```

Body opcional. Se `refreshToken` for omitido, revoga **todas** as sessões ativas do usuário.

**Resposta 200:**
```json
{ "success": true }
```

#### `POST /auth/password/forgot` — público

Solicita link de uso único (validade padrão de 1 h) para redefinição de senha.

```json
{ "email": "ana@opengym.local" }
```

**Resposta 202:** `{ "sent": true }` (sempre responde `202`, exista o e-mail ou não, para não vazar quem possui conta).

- Envia e-mail com link `${PASSWORD_RESET_URL_BASE}?token=<token>` (ex.: `https://painel.movy.app/redefinir-senha?token=...`).
- Limite: **5 por hora por e-mail e por IP** (`429 RATE_LIMIT_EXCEEDED`).

#### `POST /auth/password/reset` — público

Troca a senha usando o token de uso único e revoga todas as sessões (`RefreshSession`) ativas do usuário.

```json
{ "token": "<token-do-email>", "password": "N3wStr0ngP@ss!" }
```

**Resposta 200:** `{ "reset": true }`.

Erros: `400 RESET_TOKEN_INVALID` (token vencido, já utilizado ou inválido), `400 VALIDATION_ERROR` (senha fora de 8–128 caracteres), `429 RATE_LIMIT_EXCEEDED`.

#### `POST /auth/password/change` — Bearer

Troca a senha autenticada e revoga todas as sessões (`RefreshSession`) ativas do usuário.

```json
{ "currentPassword": "Str0ngP@ssw0rd!", "newPassword": "N3wStr0ngP@ss!" }
```

**Resposta 200:** `{ "changed": true }`.

Erros: `400 CURRENT_PASSWORD_INVALID` (senha atual incorreta), `400 VALIDATION_ERROR`, `429 RATE_LIMIT_EXCEEDED`.

---

### 4.4 Usuário

#### `GET /me` — Bearer

**Resposta 200:** `UserProfile` (inclui `timezone`, `cref`, `avatar: ProfileAvatarView | null`).

#### `PATCH /me` — Bearer

Atualiza o próprio perfil. Campos omitidos são preservados. Envie `cref: null` para limpar.

```json
{ "name": "Ana Personal", "timezone": "America/Sao_Paulo", "cref": "123456-G/SP" }
```

- `name`: 2–120 caracteres.
- `timezone`: IANA (ex. `America/Sao_Paulo`).
- `cref`: formato `####-G/UF` ou `####-P/UF` (4–6 dígitos); `null` limpa.
- Não altera e-mail de login.

**Resposta 200:** `UserProfile`.

#### `PUT /me/avatar` — Bearer

Cria ou substitui a foto de perfil do usuário autenticado (aluno ou personal).

Dois formatos aceitos (não misturar):

1. `multipart/form-data` com campo `file` (JPEG, PNG ou WEBP).
2. `application/json` `{ "mediaId": "<uuid>" }` apontando para mídia própria já enviada via `POST /media` (ou blob upload).

**Resposta 200:** `UserProfile` atualizado.

Ao substituir, a mídia anterior com `source=profile_avatar` é soft-deletada.

#### `DELETE /me/avatar` — Bearer

Remove a foto de perfil. **Resposta 200:** `UserProfile` com `avatar: null`.

### 4.4.1 Studios

Studio é opcional. Personal solo permanece válido. Papéis: `OWNER` | `ADMIN` | `COACH` (em `StudioMembership`). COACH só acessa alunos com `primaryCoachId` igual a ele; OWNER/ADMIN veem todos.

- `POST /studios` `{ "name": "Studio Centro" }` → studio + membership OWNER.
- `POST /studios/{id}/members` `{ "userId"|"email", "role": "COACH"|"ADMIN" }`.
- `POST /studios/{id}/students/invitations` `{ "primaryCoachId?", "name?", "email?", "expiresInHours?" }` — ao aceitar (`POST /invitations/accept`), cria `TrainerStudentLink` + `StudioStudent`.
- `POST /studios/{id}/migrate-my-students` (OWNER) — idempotente.
- `GET /studios/{id}/dashboard` — `{ totals: { active, inactive, trainedToday, stalled }, byCoach: [...] }`.
- Exercícios: `POST /exercises` aceita `studioId`; listagem `scope=studio&studioId=`.
- Modelos: `POST /routines/{id}/copy` com `{ asTemplate: true, studioId }`.

Detalhes de ownership: [`docs/decisions/0004-studio-mode.md`](./decisions/0004-studio-mode.md).

#### `DELETE /me` — Bearer

Soft-delete da conta autenticada.

```json
{ "confirmEmail": "aluno@example.com" }
```

`confirmEmail` deve coincidir com o e-mail da conta (case-insensitive).

Efeitos (executados imediatamente na mesma transação + remoção de arquivos no storage):

1. Revoga todas as `RefreshSession`s ativas, apaga tokens de redefinição de senha (`PasswordResetToken`), tokens de push (`DevicePushToken`) e notificações pendentes.
2. `status = DISABLED` e senha inutilizada.
3. Anonimiza `name` (`"Conta excluída"`) e `email` (`"deleted+<uuid>@deleted.invalid"` — libera imediatamente o mesmo e-mail para novo cadastro).
4. Apaga todas as mídias enviadas pelo usuário (incluindo foto de perfil) do banco (`status = DELETED`, `avatarMediaId = null`) e remove os arquivos do storage (`local`/`s3`/`blob`).
5. Apaga todas as mensagens de chat enviadas pelo usuário (`ChatMessage`).
6. Apaga o histórico de anamnese do aluno e amostras de saúde (`HealthMetricSample`), limpa percursos de GPS (`routePolyline` / `routeTrimmedMeters`) de corridas, purga conexões/atividades/métricas do Strava e limpa textos livres (`feedback` e `notes`) dos registros numéricos de treino remanescentes.
7. Vínculos `ACTIVE` (como personal ou aluno) → `ENDED`; convites pendentes e share links criados → revogados.

**Resposta 200:**

```json
{ "deleted": true }
```

Após a exclusão, o access token atual passa a falhar em rotas autenticadas (`401 UNAUTHORIZED`).

Erros: `400 VALIDATION_ERROR` se o e-mail não bater.

---

### 4.5 Alunos, convites e vínculos

#### `GET /me/portfolio` — Bearer + `PERSONAL`

Resumo da carteira para o Início do personal.

**Resposta 200:**

```json
{
  "inactivityDaysThreshold": 7,
  "totals": {
    "active": 12,
    "stalled": 3,
    "withoutActivePlan": 1,
    "adherence7dPercent": 67,
    "adherence30dPercent": 83
  },
  "alerts": [
    {
      "studentId": "uuid",
      "name": "João Souza",
      "whatsapp": "+5511999998888",
      "kind": "INACTIVE",
      "lastWorkoutAt": "2026-12-01T18:00:00.000Z",
      "daysSinceLastWorkout": 11
    }
  ]
}
```

- Só vínculos `ACTIVE`.
- `stalled` / `INACTIVE`: último `finishedAt` há ≥ 7 dias **ou** nunca treinou (não usar data de sync).
- `withoutActivePlan` / `NO_ACTIVE_PLAN`: sem rotina `ASSIGNED` `ACTIVE`.
- Alertas: até 50; `NO_ACTIVE_PLAN` antes de `INACTIVE`; dentro de `INACTIVE`, mais dias primeiro.
- Diferente do `stalled` do dashboard Studio (`active - trainedToday`).

#### `GET /students` — Bearer + `PERSONAL`

Query: `limit`, `cursor`, `status=ACTIVE|INACTIVE|ALL` (padrão `ACTIVE`). O filtro se aplica aos alunos vinculados.

**Resposta 200:** `StudentListResponse`.

```json
{
  "items": [
    {
      "linkId": "uuid",
      "studentId": "uuid",
      "name": "João Souza",
      "status": "ACTIVE",
      "email": "aluno@example.com",
      "whatsapp": "+5511999998888",
      "birthDate": "1996-04-12",
      "goal": "HYPERTROPHY",
      "goalNotes": null,
      "acceptedAt": "2026-12-07T10:00:00.000Z"
    }
  ],
  "nextCursor": null,
  "pendingInvitations": [
    {
      "id": "uuid",
      "expiresAt": "2026-12-14T10:00:00.000Z",
      "createdAt": "2026-12-07T10:00:00.000Z",
      "inviteeEmail": "aluno@example.com",
      "emailDeliveryStatus": "SENT",
      "lastEmailSentAt": "2026-12-07T10:00:01.000Z"
    }
  ]
}
```

- `items`: ordenado por `acceptedAt` desc.
- `pendingInvitations`: **não paginado**, ordenado por `createdAt` desc.

#### `POST /invitations` — Bearer + `PERSONAL`

```json
{ "expiresInHours": 168, "email": "aluno@example.com", "name": "João Souza", "whatsapp": "+5511999998888", "birthDate": "1996-04-12", "goal": "HYPERTROPHY" }
```

- `expiresInHours`: opcional, inteiro 1–720; padrão 168h (7 dias).
- `email`: opcional. Se omitido, `emailDeliveryStatus = SKIPPED`.
- `name`, `whatsapp` (E.164), `birthDate` (YYYY-MM-DD), `goal` e `goalNotes` são opcionais. Objetivos: `HYPERTROPHY`, `WEIGHT_LOSS`, `CONDITIONING`, `RUNNING`, `HEALTH`, `OTHER`. Os dados do convite são copiados para o vínculo no aceite.
- Falha de envio **não** impede criar o convite (`FAILED` fica visível no painel).

**Resposta 201:** `InvitationCreated` (inclui `token`, `inviteeEmail`, `emailDeliveryStatus`, `lastEmailSentAt`).

> O `token` aparece na criação e no resend. Não há endpoint só para “recuperar” o token antigo: use `POST /invitations/{id}/resend` (rotaciona) ou crie outro convite.

#### `POST /invitations/{id}/resend` — Bearer + `PERSONAL`

```json
{ "email": "aluno@example.com" }
```

- Rotaciona o token (invalida o anterior) e tenta reenviar o e-mail.
- `email` é obrigatório se o convite ainda não tem `inviteeEmail`.
- Convite aceito/revogado/expirado → `409` com o código correspondente.

**Resposta 200:** `InvitationCreated` (novo `token`).

#### `POST /invitations/accept` — Bearer

```json
{ "token": "<token-do-convite>" }
```

**Resposta 200:** `InvitationAccepted` (inclui `trainer: { id, name }`).

- O usuário que aceita recebe automaticamente o papel `TRAINEE`, se ainda não tiver.
- Não é idempotente: aceitar de novo retorna `409 INVITATION_ALREADY_USED`.
- Erros: `404 INVITATION_INVALID`, `400 INVITATION_SELF_ACCEPT`, `409 INVITATION_ALREADY_USED`, `409 INVITATION_REVOKED`, `409 INVITATION_EXPIRED`, `409 LINK_ALREADY_EXISTS`.

> Não existe endpoint para visualizar o convite antes de aceitar. Após o aceite, use `trainer` na resposta ou `GET /me/trainers`.

#### `GET /me/trainers` — Bearer

**Resposta 200:** `TrainerListResponse` — vínculos `ACTIVE` em que o usuário autenticado é o aluno, ordenados por `acceptedAt` desc.

#### `DELETE /invitations/{id}` — Bearer + `PERSONAL`

**Resposta 200:**

```json
{ "revoked": true }
```

- Idempotente para convite já revogado.
- `409 INVITATION_ALREADY_USED` se já foi aceito.
- `404 NOT_FOUND` se não pertence ao personal.

#### `GET /students/{id}` — Bearer + `PERSONAL`

**Resposta 200:** `StudentSummary`.

- `404 NOT_FOUND` se o aluno não existe ou o vínculo foi encerrado.

#### `PATCH /students/{id}` — Bearer + `PERSONAL`

Edita `name`, `email` de contato, `whatsapp`, `birthDate`, `goal` e `goalNotes` no vínculo ativo ou inativo. Campos omitidos são preservados. Envie `null` para limpar um campo. Limpar o nome volta a mostrar o nome da conta. O e-mail de contato não altera o login. Retorna `200 StudentSummary`.

#### `POST /students/{id}/deactivate` e `POST /students/{id}/activate` — Bearer + `PERSONAL`

Retornam `200 { "status": "INACTIVE" }` e `200 { "status": "ACTIVE" }`, respectivamente. São idempotentes. O aluno inativo mantém login, rotinas existentes, sessões e conversa. O personal precisa reativá-lo para prescrever ou ativar um novo treino.

#### Anamnese

| Método | Rota | Acesso |
|---|---|---|
| GET, PUT | `/me/anamnesis` | Aluno autenticado |
| GET, PUT | `/students/{id}/anamnesis` | Personal com vínculo ativo |

`GET` retorna `200 AnamnesisView` ou JSON `null` quando ainda não há versão. `PUT` recebe `SaveAnamnesisRequest`, grava uma nova versão completa e retorna `200 AnamnesisView` com `updatedAt` e `updatedBy`. Campos omitidos são gravados como `null`, e `conditions` como `[]`. Se informado, `parqAnswers` contém os cinco campos booleanos descritos no OpenAPI.

Um personal sem vínculo ativo recebe `404`. As respostas usam `Cache-Control: no-store`. A exclusão da conta do aluno apaga todas as versões.

#### `DELETE /students/{id}/link` — Bearer

O `{id}` é o **outro lado do vínculo**:

- Chamado pelo personal: `{id}` = id do aluno.
- Chamado pelo aluno: `{id}` = id do personal.

**Resposta 200:** `EndLinkResponse`.

- Não é idempotente: encerrar de novo retorna `404 NOT_FOUND`.
- Encerrar o vínculo faz o personal perder acesso imediato a perfil, rotinas e sessões do aluno.
- O aluno mantém suas sessões registradas.
- Rotinas autorais do personal deixam de ficar disponíveis para o aluno.

### 4.4b Calendário (personal e aluno)

Spec de UI: [`spec-front-calendario-personal-v1.md`](./spec-front-calendario-personal-v1.md).

#### `GET /me/calendar` — Bearer + `PERSONAL` ou `TRAINEE`

Query obrigatória: `from`, `to` (`YYYY-MM-DD`). Janela máxima **62 dias**.

**Resposta 200:** `TrainerCalendarResponse` — dias no `timezone` do usuário (com fallback para o `timezone` do personal ativo quando aluno), cada um com:

- `inPersonClasses` (omite `CANCELLED`; traz `trainer`, `student` e `scope: 'PERSONAL' | 'TRAINEE'`)
- `proposedWorkouts` de rotinas `ACTIVE`/`ASSIGNED` com `scheduledDate` ou `scheduledWeekday` no intervalo (`scope: 'PERSONAL' | 'TRAINEE'`)

> Quando o usuário possui ambos os papéis (`PERSONAL` e `TRAINEE`), o calendário retorna os itens dos dois papéis, distinguindo cada item pelo campo `scope: 'PERSONAL' | 'TRAINEE'`.

Musculação sem agenda **não** entra em `proposedWorkouts`.

Em cada proposto: `isCompleted`, `hasDetailedSession`, `completionId` (check rápido; STRENGTH e RUNNING).

#### Check rápido — `POST /me/workout-completions` / `POST /students/{id}/workout-completions`

Body: `{ workoutId, completedOn: "YYYY-MM-DD", notes? }`. STRENGTH ou RUNNING. Idempotente. Spec: [`spec-front-workout-completions-v1.md`](./spec-front-workout-completions-v1.md).

DELETE correspondente remove o check.

#### `POST /me/in-person-classes` — Bearer + `PERSONAL`

Body: `studentId`, `startsAt`, `endsAt` (obrigatórios); `title`, `location`, `notes` opcionais. Duração ≤ 8h. Exige vínculo ACTIVE (`404` caso contrário).

**Resposta 201:** `InPersonClassView`.

#### `GET /me/in-person-classes` — Bearer + `PERSONAL`

Query: `from`, `to` (obrigatórios, máx. 366 dias); `studentId?`, `status?`, `limit`, `cursor`.

**Resposta 200:** `PaginatedResponse<InPersonClassView>`.

#### `GET|PATCH|DELETE /me/in-person-classes/{id}` — Bearer

- GET: personal da aula.
- PATCH: o personal pode editar os campos e o status. O aluno vinculado à aula pode alterar `startsAt`, `endsAt`, `location` ou cancelar com `status: "CANCELLED"`. Campos reservados ao personal retornam 403.
- DELETE: o personal ou aluno da aula pode cancelar. Retorna status `CANCELLED` e aceita repetição.
- Ao remarcar ou cancelar, o servidor avisa o outro participante. Avisos ao personal incluem `alunoId` no push nativo.

---

### 4.6 Exercícios

#### `GET /muscles` — Bearer

**Resposta 200:**

```json
{
  "items": [
    { "id": "uuid", "name": "Peitoral", "slug": "peitoral" }
  ]
}
```

Ordenado por `name` asc. Use estes IDs em `muscles[].muscleId` ao criar/editar exercício.

#### `GET /exercises` — Bearer

Query:

| Parâmetro | Tipo | Regras |
|---|---|---|
| `limit` | int | 1–100, padrão 20 |
| `cursor` | string | cursor opaco |
| `q` | string | busca em nome e instruções, máx. 100, case-insensitive (normaliza acentos) |
| `category` | string | máx. 80; o servidor aplica `trim().toLowerCase()` |
| `exerciseType` | enum | `REPS`, `TIME`, `BODYWEIGHT`, `DISTANCE` |
| `muscle` | string | slug do músculo, máx. 80 |
| `scope` | enum | `all` (padrão), `global`, `mine`, `studio` |
| `studioId` | uuid | obrigatório quando `scope=studio` |
| `hasMedia` | boolean | `true` = mídia ACTIVE (purpose EXERCISE) **ou** `videoUrl`; `false` = sem os dois |

**Resposta 200:** `PaginatedResponse<ExerciseView>`, ordenado por `name` asc. Cada item inclui `origin`: `SYSTEM` \| `PERSONAL` \| `STUDIO` (além de `isGlobal` / `studioId`).

Regras de visibilidade:

- `all`: globais (`ownerId: null`, `studioId: null`) + privados do usuário + studios do membro.
- `global`: apenas globais do sistema.
- `mine`: apenas do próprio usuário (sem studio).
- `studio`: biblioteca da unidade (`studioId` obrigatório).
- Apenas exercícios `ACTIVE`.
- **O aluno não vê exercícios privados do personal na biblioteca**, mesmo vinculado. Eles aparecem na rotina e no offline package.

#### `POST /exercises` — Bearer

```json
{
  "name": "Agachamento Búlgaro",
  "instructions": "Mantenha o tronco estável.",
  "category": "legs",
  "exerciseType": "REPS",
  "muscles": [
    { "muscleId": "uuid", "role": "PRIMARY" }
  ],
  "mediaIds": ["uuid"],
  "videoUrl": "https://example.com/agachamento.mp4"
}
```

| Campo | Obrigatório | Regras |
|---|---|---|
| `name` | sim | 2–150 |
| `instructions` | não | máx. 4000 |
| `category` | sim | 2–80; salvo em minúsculo |
| `exerciseType` | sim | enum |
| `muscles` | não | sem IDs duplicados; todos os músculos precisam existir |
| `mediaIds` | não | UUIDs únicos; mídia precisa existir, estar ativa e ser global ou do próprio usuário; a ordem define `position` |
| `videoUrl` | não | URL `https` (máx. 2048); no PATCH, `null` limpa |

**Resposta 201:** `ExerciseView`.

> Use `GET /muscles` para montar o formulário com todos os IDs de músculo do catálogo.

#### `PATCH /exercises/{id}` — Bearer

Body: todos os campos de criação, todos opcionais.

Semântica importante:

- Omitir um campo = manter.
- Enviar `muscles` ou `mediaIds` = **substituir a lista inteira**.
- Enviar `[]` = limpar a lista.
- Enviar `instructions: ""` = limpar instruções.
- `category` é salvo em minúsculo.
- Não é possível alterar `status`, `ownerId` nem arquivar/excluir.

**Resposta 200:** `ExerciseView`.

Erros:

- `403 FORBIDDEN` ao tentar editar exercício global (`isGlobal: true`).
- `404 NOT_FOUND` se não existe ou não é do usuário.

> Não existe `GET /exercises/{id}`. O detalhe pode ser obtido pela listagem ou pelo objeto embutido em rotina/offline package.

---

### 4.7 Mídia

#### `POST /media` — Bearer

`multipart/form-data`:

| Campo | Obrigatório | Regras |
|---|---|---|
| `file` | sim | JPEG, PNG, WEBP ou MP4; validado por magic bytes; máx. 10 MB por padrão |
| `purpose` | não | `EXERCISE` (padrão) ou `CHAT`, com limites próprios descritos na seção de chat |
| `source` | não | máx. 120; padrão `user_upload` |
| `license` | não | máx. 120; padrão `proprietary` |
| `attribution` | não | máx. 255 |

**Resposta 201:**

```json
{
  "id": "uuid",
  "mimeType": "image/png",
  "byteSize": 12345,
  "source": "user_upload",
  "license": "proprietary",
  "attribution": null,
  "createdAt": "2026-12-07T12:00:00.000Z"
}
```

Erros: `400 VALIDATION_ERROR` (arquivo vazio, tipo inválido, extensão inválida), `413 PAYLOAD_TOO_LARGE`.

#### `POST /media/upload-session` e `POST /media/blob-upload` — Upload direto ao Vercel Blob (> 4,5 MB)

Quando `STORAGE_DRIVER=blob` (produção Vercel), arquivos maiores que o limite de body de Serverless Functions (~4,5 MB) devem usar o fluxo de client upload do `@vercel/blob/client`:

1. Chamar `POST /media/upload-session` (com Bearer):
   ```json
   {
     "contentType": "video/mp4",
     "source": "user_upload",
     "license": "proprietary",
     "attribution": null
   }
   ```
   **Resposta 201 (`BlobUploadSessionResponse`):**
   ```json
   {
     "mediaId": "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e",
     "pathname": "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e.mp4",
     "contentType": "video/mp4",
     "maximumSizeInBytes": 104857600,
     "handleUploadUrl": "/v1/media/blob-upload",
     "access": "private",
     "clientPayload": "{\"mediaId\":\"...\",\"source\":\"user_upload\",...}"
   }
   ```
2. No cliente, chamar `upload(session.pathname, file, { access: 'private', handleUploadUrl: `${API_BASE}${session.handleUploadUrl}`, headers: { Authorization: `Bearer ${accessToken}` }, clientPayload: session.clientPayload })` de `@vercel/blob/client`.
3. Ao finalizar, o webhook `onUploadCompleted` persiste automaticamente o `MediaAsset` com `id === session.mediaId`.

#### `POST /media/{id}/signed-url` — Bearer

Cria URL de curta duração (padrão 300s, `MEDIA_SIGNED_URL_TTL_SECONDS`) para uso em `<img src>` / `<video src>` sem Bearer.

**Resposta 201:** `MediaSignedUrlResponse`.

- Mesmas regras de autorização de `GET /media/{id}`.
- Sem permissão: `404 NOT_FOUND`.

#### `GET /media/{id}` — Bearer

Resposta: **binário**, não JSON.

Headers de resposta:

- `Content-Type`
- `Content-Length`
- `Content-Disposition: inline`
- `X-Content-Type-Options: nosniff`
- `Cache-Control: private, max-age=3600`

Regras de acesso:

- Mídia global (`ownerId: null`) ou do próprio usuário: liberada.
- Aluno com vínculo ativo pode acessar mídia privada do personal **se** ela estiver anexada a um exercício dentro de uma rotina que o personal criou para esse aluno.
- Caso contrário: `404 NOT_FOUND`.

#### `GET /public/media/{id}?exp=&sig=` — público

Stream binário via assinatura HMAC. Query:

| Parâmetro | Tipo | Regras |
|---|---|---|
| `exp` | int | Unix timestamp (segundos) de expiração |
| `sig` | string | HMAC-SHA256 base64url de `{mediaId}.{exp}` |

Assinatura inválida, expirada ou mídia inexistente → `404 NOT_FOUND`.
`Cache-Control: private, max-age=60`.

> **Suporte a vídeo e tags `<img src>` / `<video src>`:** use `POST /media/{id}/signed-url` para obter a URL assinada pública (`/v1/public/media/{id}?exp=...&sig=...`). Tanto `GET /media/{id}` quanto `GET /public/media/{id}` **suportam HTTP `Range` (`206 Partial Content`, `Accept-Ranges: bytes`, `Content-Range`)**, permitindo seek de vídeo nativamente.

---

### 4.8 Rotinas

#### `GET /me/routines` — Bearer

Query: `limit`, `cursor`.

**Resposta 200:** `PaginatedResponse<RoutineSummary>`, ordenado por `createdAt` desc.

O que retorna:

- Rotinas em que o usuário é `traineeId`.
- Inclui rotinas próprias (`authorId === traineeId`).
- Inclui rotinas de personal com vínculo ativo ou inativo.
- **Não inclui** rotinas que o usuário (personal) criou para outros alunos. Para isso, use `GET /students/{id}/routines`.
- Rotinas **próprias** (`authorId` = usuário): todos os status, inclusive `DRAFT` e `ARCHIVED`.
- Rotinas **atribuídas por personal**: apenas `ACTIVE` (rascunhos ficam ocultos ao aluno).
- Use `status=DRAFT|ACTIVE|ARCHIVED` para filtrar. `GET /routines` também inclui rotinas e modelos do usuário como autor, inclusive prescrições para alunos.

#### `POST /me/routines` — Bearer

Cria rotina em que autor e aluno são o próprio usuário.

```json
{
  "name": "Hipertrofia ABC",
  "workouts": [
    {
      "name": "Treino A",
      "position": 1,
      "exercises": [
        {
          "exerciseId": "uuid",
          "position": 1,
          "restSeconds": 90,
          "notes": "Controlar a fase excêntrica.",
          "plannedSets": [
            {
              "position": 1,
              "type": "WORK",
              "targetReps": 10,
              "targetSeconds": null,
              "targetLoadKg": 40,
              "restSeconds": 60
            },
            {
              "position": 2,
              "type": "WORK",
              "targetReps": 8,
              "targetSeconds": null,
              "targetLoadKg": 50,
              "restSeconds": 120
            }
          ]
        }
      ]
    }
  ]
}
```

- `name`: 2–150.
- `workouts`: opcional na criação; pode ser `[]`.
- A rotina nasce com `status: "DRAFT"` e `revision: 1`.
- `modality` default `STRENGTH`. Em `RUNNING`, envie `runType`, `exercises: []` e `segments` não vazio.

Exemplo de treino de corrida intervalado no mesmo payload:

```json
{
  "name": "Plano Corrida VO2",
  "workouts": [
    {
      "name": "VO2 5x1000",
      "position": 1,
      "modality": "RUNNING",
      "runType": "INTERVAL",
      "exercises": [],
      "segments": [
        {
          "position": 1,
          "role": "WARMUP",
          "targetDurationSeconds": 600,
          "targetPaceSecPerKmMin": 330,
          "targetPaceSecPerKmMax": 360
        },
        {
          "position": 2,
          "role": "REPEAT_GROUP",
          "repeatCount": 5,
          "children": [
            {
              "position": 1,
              "role": "WORK",
              "targetDistanceMeters": 1000,
              "targetPaceSecPerKmMin": 230,
              "targetPaceSecPerKmMax": 240
            },
            {
              "position": 2,
              "role": "RECOVERY",
              "targetDurationSeconds": 120
            }
          ]
        },
        {
          "position": 3,
          "role": "COOLDOWN",
          "targetDurationSeconds": 600
        }
      ]
    }
  ]
}
```

Regras de segmentos:

- Folhas (`WARMUP|WORK|RECOVERY|COOLDOWN`): sem `children`; pelo menos um alvo (distância, duração, pace) ou `notes`.
- `REPEAT_GROUP`: `repeatCount ≥ 2`, sem métricas próprias, ≥1 filho folha; sem grupo dentro de grupo.
- Pace em **segundos por km** (ex.: 4:00/km → `240`).

**Resposta 201:** `RoutineDetail`.

#### `GET /students/{id}/routines` — Bearer + `PERSONAL`

Lista rotinas **autorais do personal** para o aluno com vínculo ativo ou inativo. Query: `limit`, `cursor`, `status`.

**Resposta 200:** `PaginatedResponse<RoutineSummary>`.

- `404 NOT_FOUND` se não há vínculo ou se foi encerrado.

#### `POST /students/{id}/routines` — Bearer + `PERSONAL`

Mesmo body de `POST /me/routines`, mas `authorId` = personal e `traineeId` = aluno.

**Resposta 201:** `RoutineDetail` com `status: "DRAFT"`.

- `404 NOT_FOUND` se não há vínculo ativo.
- Exercícios referenciados precisam ser visíveis ao **autor** (personal): globais ou privados dele.

#### `GET /routines/{id}` — Bearer

**Resposta 200:** `RoutineDetail`.

Acesso permitido se:

- o requisitante é o autor; ou
- o requisitante é o aluno e existe vínculo ativo com o autor.

Caso contrário: `404 NOT_FOUND`.

> Aluno (não autor) só lê rotinas `ACTIVE`. Autor continua lendo `DRAFT`.

#### `PUT /routines/{id}` — Bearer (somente autor)

Faz **upsert** do plano com controle de concorrência otimista (não apaga o grafo inteiro).

```json
{
  "baseRevision": 1,
  "name": "Hipertrofia ABC - Fase 2",
  "workouts": [
    {
      "id": "uuid-do-workout-existente",
      "name": "Treino A",
      "position": 1,
      "modality": "STRENGTH",
      "exercises": [
        {
          "id": "uuid-do-workout-exercise",
          "exerciseId": "uuid",
          "position": 1,
          "restSeconds": 90,
          "notes": null,
          "plannedSets": [
            {
              "id": "uuid-do-planned-set",
              "position": 1,
              "type": "WORK",
              "targetReps": 12,
              "targetLoadKg": 45,
              "restSeconds": 90
            }
          ]
        }
      ],
      "segments": []
    }
  ]
}
```

Regras:

- `baseRevision` deve ser a revisão atual conhecida pelo cliente.
- `workouts` é obrigatório (pode ser `[]`, o que remove todos os treinos).
- Envie `id` de workout / workout-exercise / planned-set / **segment** existentes para preservar identidade entre revisões.
- Em `RUNNING`, preserve também `id` dos `children` dentro de `REPEAT_GROUP`.
- Se `id` for omitido, o backend tenta preservar pelo mesmo `position`.
- Nós omitidos do payload são removidos; nós novos são criados.
- Trocar `modality` de um workout limpa o grafo da modalidade anterior (exercícios ↔ segmentos).
- `revision` incrementa em 1.

**Resposta 200:** `RoutineDetail` atualizado.

Erros:

- `409 ROUTINE_REVISION_CONFLICT` com `details.currentRevision` → refazer o fetch e reaplicar a edição.
- `403 FORBIDDEN` se o aluno tentar editar rotina do personal (com vínculo ativo).
- `404 NOT_FOUND` se sem acesso.
- `400 VALIDATION_ERROR` para posições/ids duplicados ou exercícios indisponíveis.

#### `POST /routines/{id}/copy` — Bearer (somente autor)

```json
{
  "targetTraineeId": "uuid-opcional",
  "asTemplate": false,
  "name": "Nome opcional"
}
```

- Sem `targetTraineeId` e sem `asTemplate`: duplica para o mesmo trainee (`ASSIGNED` `DRAFT`).
- Com `targetTraineeId`: copia para o aluno (exige vínculo ativo).
- Com `asTemplate: true`: cria `TEMPLATE` do autor (`traineeId = authorId`). Não combine com `targetTraineeId`.

**Resposta 201:** `RoutineDetail` (novos UUIDs no grafo).

#### `GET /me/routine-templates` — Bearer + `PERSONAL`

Lista rotinas `kind=TEMPLATE` visíveis ao personal.

| Query | Valores | Comportamento |
|---|---|---|
| `scope` | `all` (padrão) | sistema + meus + studios do membro |
| | `system` | só `isSystem=true` (Modelos da Movy) |
| | `mine` | autor, `studioId=null`, `isSystem=false` |
| | `studio` | templates das unidades; opcional `studioId` |
| `status`, `limit`, `cursor` | — | iguais às demais listagens de rotina |

**Resposta 200:** `PaginatedResponse<RoutineSummary>` (inclui `name`, `workoutCount`, `estimatedDurationMinutes`, `isSystem`).

#### `PATCH /routine-templates/{id}` — Bearer + `PERSONAL`

Renomeia o modelo. Body: `{ "name": "Novo nome" }` (2–150). Não altera o conteúdo prescrito.

**Resposta 200:** `RoutineSummary`. Modelo de outro autor → `404`. Template `isSystem` → `403 FORBIDDEN`.

#### `DELETE /routine-templates/{id}` — Bearer + `PERSONAL`

Exclui fisicamente o `TEMPLATE` do autor. Planos `ASSIGNED` já aplicados a alunos **não** são alterados (são clones independentes).

**Resposta 200:** `{ "deleted": true, "id": "<uuid>" }`. Modelo de outro autor → `404`. Template `isSystem` → `403 FORBIDDEN`.

#### `POST /routine-templates/{id}/apply` — Bearer + `PERSONAL`

```json
{ "traineeId": "uuid", "name": "opcional" }
```

Cria rotina `ASSIGNED` `DRAFT` a partir do template (exige vínculo ativo). Aceita templates do autor, do studio e **sistema** (`isSystem`).

**Resposta 201:** `RoutineDetail` (clone independente; `isSystem=false`).

#### `POST /routines/{routineId}/workouts/{workoutId}/duplicate` — Bearer (somente autor)

```json
{ "name": "Treino B" }
```

Clona o treino para o **final** do mesmo plano (`position = max+1`). Nome opcional; padrão `"<nome> (cópia)"`. Incrementa `revision`. Não altera sessões finalizadas. Template `isSystem` → `403`.

**Resposta 201:** `RoutineDetail`.

#### `POST /routines/{id}/activate` — Bearer (somente autor)

**Resposta 200:**

```json
{
  "id": "uuid",
  "status": "ACTIVE",
  "kind": "ASSIGNED",
  "revision": 1,
  "updatedAt": "2026-12-07T12:00:00.000Z"
}
```

- Não incrementa `revision`.
- Não valida se a rotina tem treinos. Uma rotina vazia pode ser ativada.
- `TEMPLATE` não pode ser ativada (`400`).
- A ativação arquiva a outra rotina `ASSIGNED` ativa do mesmo aluno, inclusive quando ela tem outro autor.

#### `POST /routines/{id}/archive` e `POST /routines/{id}/unarchive` — Bearer (somente autor)

`archive` muda o status para `ARCHIVED`. `unarchive` recupera uma rotina arquivada como `DRAFT`. Use `/activate` para publicá-la. Ambas retornam `200 RoutineStatusResponse` e preservam a revisão e as sessões.

#### Bi-set e tri-set

Em cada exercício, envie `groupKey` opcional (até 16 caracteres). Exercícios consecutivos com a mesma chave formam o grupo e o descanso do exercício vale após o último. A chave retorna na rotina, no pacote offline e no link público. `GET /me/workouts` traz um resumo dos exercícios com `id`, `position` e `groupKey`. Reenvie a chave ao salvar com `PUT /routines/{id}`.

---

### Strava

Envie `{ "returnTo": "app" }` ou `{ "returnTo": "web" }` em `POST /me/integrations/strava/connect` e abra o `authorizationUrl` até `expiresAt`. O destino padrão é o app. O callback público `GET /integrations/strava/callback` responde com redirecionamento para o app ou painel com `status=ok` ou `status=erro` e `motivo`. Após sucesso, consulte `GET /me/integrations/strava` para atualizar o estado da interface.

O limite de sincronização manual retorna `429 RATE_LIMIT_EXCEEDED` com `error.details.retryAfterSeconds`. Os formatos de status, atividades, vínculo com sessão e séries estão na [especificação Strava](./spec-strava-integracao-v1.md).

### 4.9 Execução de treinos

`effortRating` é opcional nos envios de sessões de musculação e corrida e na edição de sessão. Aceita inteiro de 1 a 10 ou `null` para limpar. As leituras retornam o campo, inclusive nas listas do personal.

#### `GET /me/workouts` — Bearer

Lista treinos de rotinas `ACTIVE` atribuídas ao usuário (próprias ou de personal com vínculo ativo ou inativo).

Query: `limit`, `cursor`.

**Resposta 200:** `PaginatedResponse<AvailableWorkoutItem>`, ordenado por `position` asc.

#### `GET /me/workouts/{id}/offline-package` — Bearer

**Resposta 200:** `OfflinePackage`.

- Requer que a rotina seja do usuário, esteja `ACTIVE` e, se for de personal, o vínculo esteja ativo.
- Traz plano completo, revisão, mídia (IDs/metadados) e `lastLoad` por exercício.
- `lastLoad` é a última série `WORK` registrada (ou a primeira série disponível), não necessariamente o recorde pessoal.
- `media` traz apenas IDs/metadados; baixe cada mídia via `GET /media/:id`.

Erros: `404 NOT_FOUND` se o treino não existe, não é do usuário, a rotina não está ativa ou o vínculo foi encerrado.

#### `POST /me/workout-sessions` — Bearer

Envio idempotente de sessão concluída.

```json
{
  "id": "uuid-gerado-no-cliente",
  "workoutId": "uuid",
  "routineRevision": 1,
  "workoutNameSnapshot": "Treino A",
  "startedAt": "2026-12-07T10:00:00.000Z",
  "finishedAt": "2026-12-07T10:45:00.000Z",
  "feedback": "Treino concluído",
  "source": "APPLE_WATCH",
  "exercises": [
    {
      "id": "uuid-gerado-no-cliente",
      "exerciseId": "uuid",
      "nameSnapshot": "Agachamento",
      "position": 1,
      "sets": [
        {
          "id": "uuid-gerado-no-cliente",
          "plannedSetId": "uuid-ou-null",
          "position": 1,
          "type": "WORK",
          "reps": 10,
          "loadKg": 52.5,
          "durationSeconds": null,
          "completedAt": "2026-12-07T10:10:00.000Z"
        }
      ]
    }
  ]
}
```

Regras:

| Campo | Obrigatório | Regras |
|---|---|---|
| `id` | sim | UUID gerado pelo cliente; chave de idempotência |
| `workoutId` | sim | treino existente do usuário |
| `routineRevision` | sim | inteiro ≥ 1; use a revisão do offline package |
| `workoutNameSnapshot` | sim | 1–150 |
| `startedAt` / `finishedAt` | sim | ISO date-time; `finishedAt >= startedAt` |
| `feedback` | não | máx. 2000 |
| `source` | não | `PHONE` \| `APPLE_WATCH` \| `WEAR_OS` \| `LIVE_CLASS`; omitido → `PHONE` |
| `exercises` | sim | ao menos 1; IDs e posições únicos |
| `exercises[].sets` | sim | ao menos 1 por exercício; IDs e posições únicos |
| `sets[].type` | sim | `WORK`, `WARMUP` ou `DROP` |
| `sets[].reps` | não | inteiro 0–10000 |
| `sets[].loadKg` | não | número 0–5000, até 2 casas |
| `sets[].durationSeconds` | não | inteiro 0–86400 |
| `sets[].notes` | não | máx. 500; entra no hash de idempotência |
| `sets[].completedAt` | não | ISO date-time; se omitido, o servidor grava `finishedAt` |
| `sets[].plannedSetId` | não | UUID; hoje o backend só verifica se existe, não se pertence ao treino |

**Idempotência:**

- Primeiro envio: **201** com sessão criada.
- Reenvio com o **mesmo payload canônico**: **200** com a sessão existente.
- Mesmo `id` com payload diferente: **409 IDEMPOTENCY_CONFLICT**.
- Mesmo `id` de outro usuário: **409 IDEMPOTENCY_CONFLICT**, sem vazar dados.
- O hash considera timestamps normalizados, `feedback`, exercícios, séries e `notes`. **Reenvie exatamente o mesmo payload** (mesmos campos, mesma decisão de omitir/`null` em `completedAt`).
- Se o vínculo com o personal foi encerrado: **403 LINK_REVOKED** (preserve os dados locais e mostre uma ação de resolução).
- Se o treino foi removido por edição da rotina: **404 WORKOUT_UNAVAILABLE** (preserve os dados locais até resolver).

**Resposta 201/200:** `SubmitWorkoutSessionResponse`.

```json
{
  "id": "uuid",
  "traineeId": "uuid",
  "routineId": "uuid",
  "workoutId": "uuid",
  "routineRevision": 1,
  "workoutNameSnapshot": "Treino A",
  "startedAt": "2026-12-07T10:00:00.000Z",
  "finishedAt": "2026-12-07T10:45:00.000Z",
  "status": "COMPLETED",
  "feedback": "Treino concluído",
  "avgHeartRate": 128,
  "maxHeartRate": 171,
  "calories": 312,
  "source": "APPLE_WATCH",
  "personalReply": null,
  "editedAt": null,
  "createdAt": "2026-12-07T10:45:01.000Z",
  "exercises": [],
  "planUpdateAvailable": true,
  "currentRoutineRevision": 2
}
```

> `planUpdateAvailable: true` indica que a rotina mudou desde o pacote baixado. Ofereça “atualizar plano”.

#### `GET /me/workout-sessions` — Bearer

Query: `limit`, `cursor`.

**Resposta 200:** `PaginatedResponse<WorkoutSessionView>`, ordenado por `startedAt` desc. Cada item inclui `source` e `personalReply`.

> A listagem retorna o detalhe completo (exercícios e séries) de cada sessão. Com `limit=100`, o payload pode ficar pesado.

#### `GET /me/workout-sessions/summary` — Bearer

Totais para o topo da lista “Treinos feitos”.

**Resposta 200:**

```json
{
  "strength": 42,
  "running": 11,
  "since": "2025-09-15T18:30:00.000Z"
}
```

- `strength` / `running`: contagem de sessões `COMPLETED` por modalidade.
- `since`: `finishedAt` da sessão mais antiga do aluno, ou `null` se ainda não há treinos.

#### `GET /me/workout-sessions/{id}` — Bearer

**Resposta 200:** `WorkoutSessionView` (com `source` e `personalReply`).

Exemplo com resposta do personal:

```json
{
  "id": "uuid",
  "traineeId": "uuid",
  "routineId": "uuid",
  "workoutId": "uuid",
  "routineRevision": 1,
  "workoutNameSnapshot": "Treino A",
  "startedAt": "2026-12-07T10:00:00.000Z",
  "finishedAt": "2026-12-07T10:45:00.000Z",
  "status": "COMPLETED",
  "feedback": "Pernas cansadas",
  "effortRating": 7,
  "avgHeartRate": 128,
  "maxHeartRate": 171,
  "calories": 312,
  "source": "PHONE",
  "personalReply": {
    "body": "Boa! Na próxima baixa 5 kg no agachamento.",
    "senderId": "uuid-do-personal",
    "createdAt": "2026-12-07T12:10:00.000Z"
  },
  "editedAt": null,
  "createdAt": "2026-12-07T10:45:01.000Z",
  "exercises": []
}
```

`404 NOT_FOUND` se não é do usuário.

#### `GET /me/run-sessions` — Bearer

Lista corridas próprias. Query: `limit`, `cursor`. Ordenado por `finishedAt` desc.

**Resposta 200:** `PaginatedResponse<RunSessionListItem>` (mesmo shape de `StudentRunSessionItem`).

```json
{
  "items": [
    {
      "id": "uuid",
      "traineeId": "uuid",
      "workoutId": "uuid",
      "workoutNameSnapshot": "Fácil 8 km",
      "modality": "RUNNING",
      "startedAt": "2026-12-07T07:00:00.000Z",
      "finishedAt": "2026-12-07T07:48:00.000Z",
      "status": "COMPLETED",
      "effortRating": 6,
      "executed": true,
      "source": "APP",
      "distanceMeters": 8021,
      "movingSeconds": 2760,
      "avgPaceSecPerKm": 344
    }
  ],
  "nextCursor": null
}
```

Inclui fontes `APP`, `MANUAL` e `STRAVA` do próprio atleta. Detalhe completo continua em `GET /me/run-sessions/{id}`.

#### `PATCH /me/workout-sessions/{id}` — Bearer

Edita metadados da sessão própria dentro da janela configurável (`SESSION_EDIT_WINDOW_DAYS`, default 7 dias após `createdAt`).

**Body:**
```json
{
  "startedAt": "2026-03-10T18:00:00.000Z",
  "finishedAt": "2026-03-10T18:55:00.000Z",
  "feedback": "ajuste pós-treino",
  "avgHeartRate": 128,
  "maxHeartRate": 171,
  "calories": 312
}
```

Todos os campos são opcionais; ao menos um deve ser enviado. `finishedAt >= startedAt` e duração máx. `SESSION_MAX_DURATION_HOURS` (default 8h). `avgHeartRate`/`maxHeartRate` aceitam `30–250` (ou `null`); `calories` aceita `0–5000` (ou `null`).

**Resposta 200:** `WorkoutSessionView` (com `editedAt` atualizado).

Erros: `404 NOT_FOUND`, `400/409 VALIDATION_ERROR` (payload inválido ou fora da janela de edição).

#### `GET /students/{id}/timeline` — Bearer + `PERSONAL`

Linha do tempo unificada da ficha. Query: `periodDays=30|90|180` (padrão `90`), `limit`, `cursor`.

**Resposta 200:** `{ periodDays, items, nextCursor }` onde cada item é `WORKOUT_SESSION` (ordenado por `finishedAt`) ou `PLAN_ACTIVATED` (rotina `ASSIGNED` `ACTIVE` do autor com `updatedAt` na janela). Sem vínculo → `404`.

#### `GET /students/{id}/workout-sessions` — Bearer + `PERSONAL`

**Resposta 200:** `PaginatedResponse<WorkoutSessionView>`.

`404 NOT_FOUND` se não há vínculo ativo.

Cada série inclui `target: { reps, loadKg } | null` — snapshot gravado no submit. Sessões antigas vêm com `target: null`; não reconstruir o prescrito a partir da rotina atual.

#### `GET /students/{id}/progress-summary` — Bearer + `PERSONAL`

Query opcional: `from` e `to` em ISO-8601. Sem ambos, a janela é os últimos 28 dias civis no fuso do aluno (`User.timezone`). Teto de 366 dias. `from > to`, data inválida ou janela maior → `400 VALIDATION_ERROR`.

Acesso: personal com vínculo `ACTIVE`. Sem vínculo, aluno inexistente, conta `DISABLED` ou UUID inválido → `404 NOT_FOUND`, sem revelar existência. Aluno sem dado → `200` com zeros e `pct: null`.

**Resposta 200:** `StudentProgressSummary`.

Regras:

- `strength.volumeKg` soma `loadKg * reps` só em séries `WORK`/`DROP` com os dois valores.
- `strength.sessionsWithTarget` conta sessões do período com ao menos uma série com `target` preenchido.
- `previous` repete a agregação na janela imediatamente anterior, com a mesma duração, ancorada em `from`.
- `*DeltaPct` é `null` quando a base anterior é zero.
- Corrida considera só `SessionRun.source = APP | MANUAL`. Strava fica fora de `running`, `adherence`, `extraSessions` e `lastSessionAt`.
- `adherence.planned` expande `scheduledDate` (uma vez) e `scheduledWeekday` (uma vez por semana) das rotinas `ACTIVE`, só até hoje no fuso do aluno. Workout sem agenda não gera ocorrência.
- `adherence.completed` casa sessão visível com o mesmo `workoutId` no dia local da ocorrência (`startedAt`).
- `extraSessions` são sessões visíveis do período que não casaram com ocorrência.
- `attention` tem no máximo 3 códigos, nesta ordem: `NO_SESSION_7D` (`daysSinceLastSession >= 7`), `ADHERENCE_BELOW_50` (`planned >= 4` e `pct < 50`), `VOLUME_DROP_20` (`previous.volumeKg > 0` e `volumeDeltaPct <= -20`).

---

### 4.10 Histórico por exercício

#### `GET /me/exercises/{id}/history` — Bearer

Query: `limit`, `cursor`.

**Resposta 200:** `ExerciseHistoryResponse`, ordenado por `startedAt` desc.

Regras de acesso:

- Exercício global: liberado.
- Exercício do próprio usuário: liberado.
- Exercício privado de outro: liberado apenas se o usuário já executou esse exercício no próprio histórico.
- Caso contrário: `404 NOT_FOUND`.

> `lastLoad` é a última carga registrada, não o recorde. A resposta traz todas as séries de cada execução.

---

### 4.11 Compartilhamento público

#### `POST /routines/{id}/share-links` — Bearer (somente autor)

```json
{ "expiresInHours": 168 }
```

`expiresInHours`: opcional, 1–8760; se omitido, o link **não expira**.

**Resposta 201:** `ShareLinkCreated`.

> O `token` aparece **somente nesta resposta**. Não existe endpoint para listar links de uma rotina. Se perder, crie outro.

#### `DELETE /routines/{id}/share-links/{linkId}` — Bearer (somente autor)

**Resposta 200:**

```json
{ "revoked": true }
```

Idempotente para link já revogado. `404 NOT_FOUND` se não pertence à rotina/usuário.

#### `GET /public/routines/{token}` — público

**Resposta 200:** `PublicRoutine`.

- Sem `Authorization`.
- Retorna `404 NOT_FOUND` para token inválido, expirado, revogado, rotina indisponível ou vínculo encerrado.
- Headers: `Referrer-Policy: no-referrer`, `Cache-Control: no-store`.
- Projeção mínima: sem IDs de usuários, autor, aluno ou e-mails. Cada exercício pode retornar `media` com `kind`, `url`, `thumbnailUrl` e `expiresAt`. A URL assinada abre sem login até o vencimento.

> Hoje o link público não verifica o status da rotina: uma rotina `DRAFT` também pode ser lida publicamente se o link for criado. Correção registrada no documento de revisão.

---

### 4.12 Chat e denúncia de mensagem (Apple Guideline 1.2)

#### Anexos e exclusão de mensagens

Use `POST /media` ou `POST /media/upload-session` com `purpose: CHAT` para enviar mídia antes de criar a mensagem. Mídia de chat fica fora de `GET /me/media` e da biblioteca de exercícios.

| Tipo | MIME | Limite |
|---|---|---|
| Foto | `image/jpeg`, `image/png`, `image/webp`, `image/heic` | 10 MB |
| Vídeo | `video/mp4`, `video/quicktime` | 60 s e 50 MB, via `upload-session` |
| Áudio | `audio/mp4`, `audio/aac`, `audio/mpeg` | 3 min e 10 MB |

Em `POST /chat/threads/{id}/messages`, envie texto de até 2.000 caracteres, até quatro anexos em `attachments: [{ mediaId }]` ou ambos. Áudio precisa ser o único anexo. Cada mídia deve pertencer ao remetente, ter propósito `CHAT` e ser usada em uma única mensagem. Os dois participantes podem abrir o anexo e pedir outra URL em `POST /media/{id}/signed-url`.

Campo opcional `workoutSessionId` (UUID): liga a mensagem a uma sessão do **aluno daquela conversa**. Use ao responder a partir do cartão do treino. Se o id não for de uma sessão desse aluno → `400 VALIDATION_ERROR`. Mensagens antigas e novas sem o campo retornam `workoutSessionId: null`.

A resposta mais recente do personal com esse vínculo aparece em `WorkoutSessionView.personalReply`.

As mensagens retornam `attachments` (array vazio quando não houver), `workoutSessionId` e `deletedAt`. O resumo da conversa traz `lastMessage.attachmentKind`. O remetente pode usar `DELETE /chat/threads/{threadId}/messages/{messageId}` nas primeiras 24 horas. A rota retorna `{ "deleted": true }` e mantém na conversa uma entrada com texto vazio, sem anexos e com a data de exclusão.

#### Preferências de notificações

`GET /me/notification-preferences` retorna as chaves `chat`, `treino`, `aula`, `sessao`, `parado` e `conta`. Todas vêm ligadas por padrão, exceto `parado`. Envie um subconjunto em `PATCH /me/notification-preferences` para atualizar. Uma preferência desligada vale para todos os dispositivos do usuário.

Em `POST /me/device-tokens`, registre o token nativo para `IOS` ou `ANDROID`. Para `WEB`, envie a inscrição Web Push como string JSON no campo `token`. O iOS recebe os campos de navegação na raiz, e o Android usa apenas `data`, com todos os valores como strings. No FCM, o título vai em `title` e o texto em `message`. Chat inclui `sender` e `alunoId` ou `personalId`. Sessões usam `tipo=sessao` e inatividade usa `tipo=parado`. A notificação do navegador inclui a rota do painel em `url`.

#### `POST /chat/threads/{threadId}/messages/{messageId}/report` — Bearer

Permite que um participante da conversa denuncie uma mensagem **do outro participante** dentro do app.

```json
{ "reason": "Conteúdo ofensivo ou inadequado" }
```

- `reason`: obrigatório, 1 a 500 caracteres (após `trim`).
- Primeira denúncia do usuário sobre aquela mensagem: **`201 { "reported": true }`** (persiste no banco e avisa o suporte em `SUPPORT_EMAIL`).
- Denúncia repetida da mesma mensagem pelo mesmo usuário: **`200 { "reported": true }`** (idempotente, sem duplicar).
- Erros:
  - `400 VALIDATION_ERROR`: `reason` inválido ou tentativa de denunciar mensagem própria.
  - `404 NOT_FOUND`: thread ou mensagem inexistente, ou usuário não é participante da conversa.
  - `429 RATE_LIMIT_EXCEEDED`: limite de 20 denúncias por hora por usuário.
- **Bloqueio de abuso:** encerrar o vínculo (`DELETE /students/{id}/link`) bloqueia imediatamente o envio de novas mensagens na conversa para os dois lados (`403 LINK_REVOKED`).

---

## 5. Fluxos recomendados

### 5.1 Aluno solo

1. `POST /auth/register` com `roles: ["TRAINEE"]`.
2. `GET /exercises?scope=all` para montar a biblioteca.
3. `POST /me/routines` com os treinos.
4. `PUT /routines/{id}` para editar (usar `baseRevision`).
5. `POST /routines/{id}/activate`.
6. `GET /me/workouts` → escolher treino.
7. `GET /me/workouts/{id}/offline-package` → baixar e cachear.
8. Executar offline gerando UUIDs de sessão/exercício/série.
9. `POST /me/workout-sessions` (com retry do mesmo payload).
10. `GET /me/workout-sessions` e `GET /me/exercises/{id}/history` para histórico.

### 5.2 Personal + aluno

1. Personal se cadastra com `roles: ["PERSONAL"]`.
2. `POST /invitations` → copiar `token` (exibido uma vez).
3. Enviar token ao aluno por fora do app.
4. Aluno se cadastra/loga e chama `POST /invitations/accept`.
5. Personal usa `GET /students` para ver alunos e convites pendentes.
6. Personal cria rotina via `POST /students/{id}/routines` (`DRAFT`).
7. Personal edita via `PUT /routines/{id}` e ativa via `POST /routines/{id}/activate`.
8. Aluno usa `GET /me/workouts` e segue o fluxo de execução.
9. Personal acompanha via `GET /students/{id}/workout-sessions`.
10. Qualquer lado encerra com `DELETE /students/{id}/link`.

### 5.2.1 Montar e executar treino de corrida

1. Personal (ou aluno solo) cria/edita rotina com `modality: "RUNNING"`, `runType`, `scheduledDate`/`scheduledWeekday` (opcional) e `segments`.
2. Intervalados: um nó `REPEAT_GROUP` com `repeatCount` e filhos `WORK`/`RECOVERY`.
3. Ativar a rotina; o aluno vê o treino em `GET /me/workouts` (`segmentCount` > 0, `scheduledDate`, `scheduledWeekday`).
4. `GET /me/workouts/{id}/offline-package` devolve a árvore de segmentos e a agenda (`scheduledDate`/`scheduledWeekday`) para exibição offline.
5. A execução de corrida é enviada em `POST /me/run-sessions` (com parciais e `route` opcional) ou importada do Strava (`/me/integrations/strava*`, `/me/external-activities*`), listada em `GET /me/run-sessions` e lida em `GET /me/run-sessions/{id}` e `GET /students/{id}/run-sessions/{sessionId}`.

### 5.3 Convite e vínculo — regras de UI

- O token do convite é **single-use** e exibido na criação e no reenvio (`POST /invitations/{id}/resend`).
- Após aceitar (`POST /invitations/accept`), a resposta já devolve `trainer` (`id`, `name`, `avatar`), e o aluno lista seus personais ativos em `GET /me/trainers`.
- Encerrar o vínculo (`DELETE /students/{id}/link`) faz o personal perder acesso aos dados do aluno e **bloqueia imediatamente o envio de novas mensagens no chat** (`403 LINK_REVOKED`); o aluno mantém suas sessões.
- Convites pendentes não são paginados.

### 5.4 Execução offline — regras de UI

- Guarde o pacote offline com `routineRevision`.
- Gere UUID v4 no cliente para `session.id`, `exercise.id` e `set.id`.
- Ao reenviar, reuse **exatamente** o mesmo payload e os mesmos IDs.
- Se receber `403 LINK_REVOKED`: não descarte a sessão; ofereça exportar/retentar após resolver o vínculo.
- Se receber `404 WORKOUT_UNAVAILABLE`: o treino não está mais disponível (removido em edição de rotina). Preserve os dados locais e permita registrar como sessão avulsa no futuro (funcionalidade ainda inexistente).
- `PATCH /me/workout-sessions/{id}` ajusta `startedAt`/`finishedAt`/`feedback` dentro de 7 dias; a resposta traz `editedAt`.
- Se `planUpdateAvailable: true`: atualize o pacote e avise o usuário.
- `completedAt` omitido vira `finishedAt`; se enviar, use o horário real da série.

### 5.5 Compartilhamento

- `POST /routines/{id}/share-links` → copiar `token` e montar a URL pública no frontend.
- Não existe endpoint de listagem; guarde `id` e `token` se quiser gerenciar.
- Revogar usa `linkId`, não o token.
- Link sem `expiresInHours` não expira.
- A página pública é somente leitura e sem mídia/pessoas.

---

## 6. Regras de negócio e limites

### 6.1 Limites de campos

| Campo | Limite |
|---|---|
| Nome de usuário | 2–120 |
| Email | máx. 255 |
| Senha | 8–128 |
| Nome de exercício | 2–150 |
| Instruções de exercício | máx. 4000 |
| Categoria | 2–80 |
| Nome de rotina | 2–150 |
| Nome de treino | 1–150 |
| Notas de exercício no treino | máx. 1000 |
| Feedback de sessão | máx. 2000 |
| `restSeconds` (exercício ou série) | 0–3600 |
| `targetReps` | 1–1000 |
| `targetSeconds` | 1–86400 |
| `targetLoadKg` | 0–5000, 2 casas |
| `reps` executadas | 0–10000 |
| `loadKg` executado | 0–5000, 2 casas |
| `durationSeconds` executado | 0–86400 |
| Posição de workout | 1–100 |
| Posição de exercício | 1–200 |
| Posição de série planejada | 1–100 |
| Posição de série executada | 1–100 |
| `expiresInHours` de convite | 1–720 |
| `expiresInHours` de share link | 1–8760 |
| Upload | 10 MB padrão |
| Paginação | 1–100, padrão 20 |

### 6.2 Regras que o frontend deve respeitar

- **Não envie campos extras.** O backend rejeita com `400`.
- **Não envie números como string.**
- **Datas sempre ISO-8601.** Para timestamps, prefira UTC.
- **Cargas são kg.** Não há conversão para lb.
- **`null` e `0` são diferentes.**
- **`type` de série planejada é obrigatório no payload**, mesmo o banco tendo default.
- **`plannedSets` é obrigatório dentro de exercício de rotina**, mas pode ser `[]`.
- **`plannedSets[].restSeconds` é o descanso após aquela série.** Use valores diferentes por série quando necessário. Se for `null`, o cliente pode cair no `restSeconds` do exercício (legado).
- **`exercises` é obrigatório dentro de workout.**
- **`workouts` é opcional na criação e obrigatório no PUT.**
- **Posições são únicas dentro do pai.**
- **`baseRevision` é obrigatório no PUT.** `scheduledDate` e `scheduledWeekday` voltam em `GET /routines/{id}`, `GET /me/workouts` e `GET /me/workouts/{id}/offline-package`; reenvie-os no `PUT /routines/{id}` para preservá-los.
- **Metadados de sessão (`startedAt`, `finishedAt`, `feedback`, `avgHeartRate`, `maxHeartRate`, `calories`) podem ser editados via `PATCH /me/workout-sessions/{id}`** dentro de `SESSION_EDIT_WINDOW_DAYS` (default 7 dias); não há exclusão de sessão individual.
- **Sessões não têm status `IN_PROGRESS`**; o progresso é local até o envio.
- **O backend não valida coerência entre `exerciseType` e campos** (ex.: `TIME` com `targetReps`). A UX deve orientar.
- **O backend não valida se o exercício pertence ao workout** no envio da sessão; ele valida visibilidade do exercício. A UX deve enviar apenas o que veio do pacote.
- **`plannedSetId` inválido é silenciosamente convertido em `null`** no envio (se não existir). Se existir em outro treino, hoje é aceito; correção pendente.

### 6.3 Semântica de erros para UX

| Cenário | HTTP/código | Ação de UI |
|---|---|---|
| Não autenticado / token inválido | 401 `UNAUTHORIZED` | Tentar refresh; se falhar, login |
| Refresh reusado/expirado | 401 `REFRESH_TOKEN_REUSED` / `TOKEN_EXPIRED` | Logout local |
| Sem papel PERSONAL | 403 `FORBIDDEN` | Esconder área de personal |
| Recurso de outro usuário | 404 `NOT_FOUND` | Tratar como “não encontrado”, não como bug |
| Vínculo encerrado durante offline | 403 `LINK_REVOKED` | Preservar sessão local e orientar |
| Revisão desatualizada | 409 `ROUTINE_REVISION_CONFLICT` | Refetch + reaplicar edição |
| Sessão já enviada com mesmo payload | 200 | Sucesso silencioso/idempotente |
| Sessão com mesmo ID e payload diferente | 409 `IDEMPOTENCY_CONFLICT` | Não reenviar; gerar novo ID ou investigar |
| Payload inválido | 400 `VALIDATION_ERROR` | Exibir `details.issues` |
| Limite de requisições | 429 | Backoff exponencial |
| Arquivo grande | 413 | Validar tamanho antes do upload |
| Banco indisponível | 503 | Tela de indisponibilidade |

---

## 7. Lacunas e decisões pendentes

As lacunas abaixo **não impedem começar o frontend**, mas precisam de decisão antes de telas específicas.

1. **Lista de categorias:** categoria é string livre; não há endpoint de categorias.
2. **Detalhe de exercício:** não existe `GET /exercises/{id}`.
3. **Preview de convite:** não há endpoint para mostrar “Personal X te convidou” antes de aceitar (após aceite há `trainer` + `GET /me/trainers`).
4. **Listagem de share links:** não há `GET /routines/{id}/share-links`; o token só aparece na criação.
5. **Excluir rotina, exercício ou mídia individualmente:** essas operações ainda não têm endpoints.
6. **Sessão em andamento / excluir sessão:** não existe status `IN_PROGRESS` nem exclusão individual; edição de metadados existe via `PATCH /me/workout-sessions/{id}` (janela de 7 dias).
7. **Filtros de histórico:** não há filtro por data, treino ou período nas listagens de sessões e histórico (há janela `from`/`to` em `load-evolution` e `health-metrics`).
8. **Contagem total:** paginação por cursor não retorna `total` (exceto `GET /me/external-activities`, que usa `page`/`perPage`/`total`). Para totais de treinos feitos, use `GET /me/workout-sessions/summary`.
9. **Range de mídia / vídeo seek:** resolvido — `POST /media/{id}/signed-url`, `GET /media/{id}` e `GET /public/media/{id}` suportam HTTP `Range` (`206 Partial Content`).
10. **Share link de rotina DRAFT:** decidir se deve ser bloqueado.
11. **Ativar rotina vazia:** decidir se deve ser proibido.
12. **Validação de coerência do exercício:** decidir se o backend deve validar `exerciseType` × campos.
13. **`plannedSetId` de outro treino:** corrigir validação de escopo.
14. **Erros por campo:** evoluir `details.issues` para incluir chave do campo.
15. **Unidade de carga:** hoje só kg; decidir se haverá preferência lb.
16. **Esforço percebido (RPE):** `effortRating` aceita inteiro de 1 a 10 ou `null` em `POST /me/workout-sessions`, `PATCH /me/workout-sessions/{id}` e `POST /me/run-sessions`. As leituras do aluno e do personal devolvem o campo. Sessões anteriores retornam `null`.
17. **Cadastro como PERSONAL:** decidir se precisa de verificação/aprovação.
18. **Origem da sessão / resposta do personal / lista de corridas / summary:** `source` e `personalReply` em `WorkoutSessionView`; `workoutSessionId` no chat; `GET /me/run-sessions` paginado; `GET /me/workout-sessions/summary`.

---

## 8. Checklist de integração para o frontend

- [ ] Guardar `accessToken`, `refreshToken` e calcular expiração local.
- [ ] Implementar refresh automático em `401` com rotação dos dois tokens.
- [ ] Limpar sessão em `REFRESH_TOKEN_REUSED` / `TOKEN_EXPIRED`.
- [ ] Enviar `Authorization: Bearer` em todas as rotas protegidas.
- [ ] Propagar/gerar `X-Request-Id` e exibir em tela de erro/suporte.
- [ ] Tratar 404 como “sem acesso” em recursos de outros usuários.
- [ ] Tratar 403 `LINK_REVOKED` de forma especial no envio offline.
- [ ] Usar cursor opaco; nunca montar cursor manualmente.
- [ ] Implementar “carregar mais” com `nextCursor`.
- [ ] Gerar UUID v4 para IDs de sessão/exercício/série.
- [ ] Reenviar sessão com o mesmo payload em caso de falha de rede.
- [ ] Persistir o pacote offline com `routineRevision`.
- [ ] Baixar mídia autenticada via `fetch` + blob.
- [ ] Respeitar `isGlobal` para esconder edição de exercício.
- [ ] Respeitar papéis (`PERSONAL`) para esconder áreas de personal.
- [ ] Não enviar campos extras.
- [ ] Validar limites localmente antes de enviar.
- [ ] Exibir `422`? Não: o backend usa `400` para validação.
- [ ] Fazer backoff em `429`.
- [ ] Não assumir ordem de `roles`.
- [ ] Não assumir que listas vêm completas: paginar.
- [ ] Não usar URL de mídia direto em `<img>`.
- [ ] Tratar `completedAt` omitido como `finishedAt` no servidor.

---

## 9. Exemplo completo de rotina

```json
{
  "id": "0f8fad5b-d9cb-469f-a165-70867728950e",
  "authorId": "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e",
  "traineeId": "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e",
  "name": "Hipertrofia ABC",
  "status": "ACTIVE",
  "revision": 2,
  "createdAt": "2026-12-07T10:00:00.000Z",
  "updatedAt": "2026-12-07T11:00:00.000Z",
  "workouts": [
    {
      "id": "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e",
      "name": "Treino A",
      "position": 1,
      "exercises": [
        {
          "id": "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f",
          "exerciseId": "10000000-0000-4000-8000-000000000001",
          "position": 1,
          "restSeconds": 90,
          "notes": "Controlar a fase excêntrica.",
          "exercise": {
            "id": "10000000-0000-4000-8000-000000000001",
            "name": "Agachamento Livre",
            "category": "legs",
            "exerciseType": "REPS",
            "instructions": "Pés na largura dos ombros..."
          },
          "plannedSets": [
            {
              "id": "3d4e5f6a-7b8c-4d9e-0f1a-2b3c4d5e6f7a",
              "position": 1,
              "type": "WORK",
              "targetReps": 10,
              "targetSeconds": null,
              "targetLoadKg": 40.5,
              "restSeconds": 90
            }
          ]
        }
      ]
    }
  ]
}
```

---

## 10. Exemplo completo de projeção pública

```json
{
  "routineName": "Hipertrofia ABC",
  "revision": 2,
  "workouts": [
    {
      "name": "Treino A",
      "position": 1,
      "exercises": [
        {
          "name": "Agachamento Livre",
          "category": "legs",
          "exerciseType": "REPS",
          "position": 1,
          "restSeconds": 90,
          "notes": "Controlar a fase excêntrica.",
          "plannedSets": [
            {
              "position": 1,
              "type": "WORK",
              "targetReps": 10,
              "targetSeconds": null,
              "targetLoadKg": 40.5,
              "restSeconds": 90
            }
          ]
        }
      ]
    }
  ]
}
```

---

## 11. Referências

- `apps/api/openapi.json` — OpenAPI exportado (request bodies tipados; respostas de sucesso sem schema).
- `docs/insomnia/opengym-insomnia.json` — coleção com todas as 35 operações.
- `docs/decisions/0001-architecture-decisions.md` — decisões arquiteturais (idempotência, versionamento, vínculo, mídia).
- `docs/revisao-funcionalidades.md` — revisão técnica completa, riscos e recomendações.
- `packages/domain/src/index.ts` — enums e códigos de erro compartilhados.
