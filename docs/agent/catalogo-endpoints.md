# Catálogo de endpoints — Movy API `/v1`

Legenda de papéis (com `AUTH_DISABLED=false`):  
`any` = autenticado; `P` = PERSONAL; `T` = TRAINEE; `public` = sem auth.

Com `AUTH_DISABLED=true`, papéis não bloqueiam; use `X-Dev-User-Id` para identidade.

---

## Health

| Método | Path | Papel | Descrição |
|---|---|---|---|
| GET | `/health` | public | Liveness |
| GET | `/health/ready` | public | Readiness (DB) |

## Auth

| Método | Path | Papel | Descrição |
|---|---|---|---|
| POST | `/auth/register` | public | Cadastro + papéis iniciais |
| POST | `/auth/login` | public | Access + refresh |
| POST | `/auth/refresh` | public | Rotaciona refresh |
| POST | `/auth/logout` | any* | Revoga refresh (precisa access se auth ligada) |
| POST | `/auth/password/forgot` | public | Solicita reset (202) |
| POST | `/auth/password/reset` | public | Redefine senha com token |
| POST | `/auth/password/change` | any | Troca senha autenticada + revoga sessões |

## Users

| Método | Path | Papel | Descrição |
|---|---|---|---|
| GET | `/me` | any | Perfil atual + `timezone`/`cref`/`avatar` |
| PATCH | `/me` | any | Atualiza `name`/`timezone`/`cref` |
| PUT | `/me/avatar` | any | Seta foto (multipart `file` XOR JSON `{ mediaId }`) |
| DELETE | `/me/avatar` | any | Remove foto de perfil |
| DELETE | `/me` | any | Soft-delete / anonimização |

## Studios

| Método | Path | Papel | Descrição |
|---|---|---|---|
| POST | `/studios` | P | Cria studio (OWNER) |
| GET | `/studios/me` | any | Studios do usuário |
| PATCH | `/studios/:id` | P | Nome/status (OWNER/ADMIN) |
| GET | `/studios/:id/members` | P | Lista membros |
| POST | `/studios/:id/members` | P | Adiciona coach/admin |
| PATCH | `/studios/:id/members/:userId` | P | Papel ou remove |
| POST | `/studios/:id/students/invitations` | P | Convite aluno do studio |
| GET | `/studios/:id/students` | P | Alunos (COACH só os dele) |
| PATCH | `/studios/:id/students/:studentId` | P | Coach/status (OWNER/ADMIN) |
| POST | `/studios/:id/migrate-my-students` | P | Migra links do OWNER |
| GET | `/studios/:id/dashboard` | P | Adesão / treinou hoje / por coach |

## Relationships

| Método | Path | Papel | Descrição |
|---|---|---|---|
| GET | `/me/trainers` | T | Personais do aluno (+ `avatar`) |
| GET | `/me/portfolio` | P | Saúde da carteira + alertas (parado 7d / sem plano) |
| GET | `/students` | P | Alunos + convites + `avatar` + lastWorkoutAt |
| GET | `/students/:id` | P | Detalhe do aluno vinculado (+ `avatar`) |
| GET | `/students/:id/timeline` | P | Timeline unificada (sessões + planos) |
| POST | `/invitations` | P | Cria convite (token 1×) |
| POST | `/invitations/accept` | T | Aceita convite |
| POST | `/invitations/:id/resend` | P | Reenvia e-mail do convite |
| DELETE | `/invitations/:id` | P | Revoga convite |
| DELETE | `/students/:id/link` | P ou T | Encerra vínculo |

## Calendar (personal)

| Método | Path | Papel | Descrição |
|---|---|---|---|
| GET | `/me/calendar` | P | Dias com aulas presenciais + treinos propostos do plano (`from`/`to`, máx. 62 dias) |
| POST | `/me/in-person-classes` | P | Agenda aula presencial (1 aluno, vínculo ACTIVE) |
| GET | `/me/in-person-classes` | P | Lista aulas no intervalo (`from`/`to`, máx. 366 dias) |
| GET | `/me/in-person-classes/:id` | P | Detalhe |
| PATCH | `/me/in-person-classes/:id` | P | Edita horário/status/notas |
| DELETE | `/me/in-person-classes/:id` | P | Cancela (`CANCELLED`, idempotente) |

`InPersonClassStatus`: `SCHEDULED` \| `COMPLETED` \| `CANCELLED` \| `NO_SHOW`

## Workout completions (check rápido)

| Método | Path | Papel | Descrição |
|---|---|---|---|
| POST | `/me/workout-completions` | T | Marca treino (STRENGTH/RUNNING) concluído no dia |
| DELETE | `/me/workout-completions/:id` | T | Remove check |
| POST | `/students/:id/workout-completions` | P | Personal marca pelo aluno |
| DELETE | `/students/:studentId/workout-completions/:id` | P | Personal remove check |

Body: `{ workoutId, completedOn (YYYY-MM-DD), notes? }` — idempotente por aluno+treino+dia.

## Exercises & muscles

| Método | Path | Papel | Descrição |
|---|---|---|---|
| GET | `/muscles` | any | Catálogo de músculos |
| GET | `/exercises` | any | Busca (q, category, exerciseType, muscle, scope, hasMedia) |
| POST | `/exercises` | any | Cria exercício privado |
| PATCH | `/exercises/:id` | any | Atualiza (dono) |

`exerciseType`: `REPS` \| `TIME` \| `BODYWEIGHT` \| `DISTANCE`

## Media

| Método | Path | Papel | Descrição |
|---|---|---|---|
| POST | `/media` | any | Upload multipart |
| GET | `/me/media` | any | Lista mídia do usuário |
| POST | `/media/:id/signed-url` | any | URL assinada (preferir na UI) |
| GET | `/media/:id` | any | Download autenticado (+ Range) |
| GET | `/public/media/:id` | public | Acesso público quando permitido |
| DELETE | `/media/:id` | any | Remove mídia |

## Routines

| Método | Path | Papel | Descrição |
|---|---|---|---|
| GET | `/me/routines` | any | Rotinas do trainee (solo + ACTIVE de personal) |
| POST | `/me/routines` | any | Cria rotina própria (DRAFT) |
| GET | `/students/:id/routines` | P | Rotinas do personal para o aluno |
| POST | `/students/:id/routines` | P | Atribui rotina DRAFT ao aluno |
| GET | `/routines/:id` | autor ou aluno* | Detalhe (aluno só ACTIVE) |
| PUT | `/routines/:id` | autor | Upsert + `baseRevision` |
| POST | `/routines/:id/activate` | autor | DRAFT → ACTIVE |
| POST | `/routines/:id/copy` | autor | Cópia / template |
| GET | `/me/routine-templates` | P | Lista templates (scope=all\|system\|mine\|studio) |
| POST | `/routine-templates/:id/apply` | P | Aplica template a aluno (incl. isSystem) |
| POST | `/routines/:routineId/workouts/:workoutId/duplicate` | autor | Duplica treino no mesmo plano |

Workout no body: `modality` `STRENGTH`\|`RUNNING`; RUNNING exige `runType` + `segments`.

## Workout sessions (execução força)

| Método | Path | Papel | Descrição |
|---|---|---|---|
| GET | `/me/workouts` | T | Treinos ACTIVE disponíveis |
| GET | `/me/workouts/:id/offline-package` | T | Pacote offline (força ou segmentos) |
| POST | `/me/workout-sessions` | T | Submit idempotente (força); `source` opcional |
| GET | `/me/workout-sessions` | T | Histórico próprio (`source`, `personalReply`) |
| GET | `/me/workout-sessions/summary` | T | Totais força/corrida + `since` |
| GET | `/me/workout-sessions/:id` | T | Detalhe |
| PATCH | `/me/workout-sessions/:id` | T | Edição na janela |
| GET | `/students/:id/workout-sessions` | P | Sessões do aluno |
| GET | `/students/:studentId/progress-summary` | P | Resumo de aderência, volume e corrida (`from`/`to` opcionais) |

## History

| Método | Path | Papel | Descrição |
|---|---|---|---|
| GET | `/me/exercises/:id/history` | T | Histórico por exercício |
| GET | `/me/exercises/:id/load-evolution` | T | Série temporal de carga |
| GET | `/students/:studentId/exercises/:id/load-evolution` | P | Evolução do aluno |
| GET | `/students/:studentId/progress-summary` | P | Resumo comparativo planejado × executado |

## Sharing

| Método | Path | Papel | Descrição |
|---|---|---|---|
| POST | `/routines/:id/share-links` | autor | Cria link (token 1×) |
| DELETE | `/routines/:id/share-links/:linkId` | autor | Revoga |
| GET | `/public/routines/:token` | public | Leitura pública mínima |

## Chat

| Método | Path | Papel | Descrição |
|---|---|---|---|
| GET | `/me/chat/threads` | any | Threads do usuário |
| POST | `/students/:id/chat/thread` | P | Abre/obtém thread com aluno |
| POST | `/me/trainers/:id/chat/thread` | T | Abre/obtém thread com personal |
| GET | `/chat/threads/:id/messages` | participante | Lista mensagens |
| POST | `/chat/threads/:id/messages` | participante | Envia mensagem |
| POST | `/chat/threads/:id/read` | participante | Marca lidas |

## Health metrics

| Método | Path | Papel | Descrição |
|---|---|---|---|
| POST | `/me/health-metrics/batch` | T | Ingestão batch |
| GET | `/me/health-metrics` | T | Janela / filtros |
| GET | `/students/:id/health-metrics` | P | Métricas do aluno |
| GET | `/me/workout-sessions/:id/health-metrics` | T | Por sessão |
| GET | `/me/workout-sessions/:id/health-metrics/summary` | T | Summary |
| GET | `/students/:id/workout-sessions/:sessionId/health-metrics` | P | Por sessão (personal) |
| GET | `/students/:id/workout-sessions/:sessionId/health-metrics/summary` | P | Summary (personal) |

## Notifications (push)

| Método | Path | Papel | Descrição |
|---|---|---|---|
| POST | `/me/device-tokens` | any | Registra device token |
| DELETE | `/me/device-tokens/:id` | any | Revoga device token |

## Run sessions + Strava

| Método | Path | Papel | Descrição |
|---|---|---|---|
| POST | `/me/run-sessions` | T | Registra execução APP/MANUAL |
| GET | `/me/run-sessions` | T | Lista própria (cursor, `finishedAt` desc) |
| GET | `/me/run-sessions/:id` | T | Detalhe |
| GET | `/students/:id/run-sessions` | P | Sem métricas `source=STRAVA` |
| GET | `/me/integrations/strava` | T | Status conexão |
| POST | `/me/integrations/strava/connect` | T | URL OAuth |
| DELETE | `/me/integrations/strava` | T | Desconecta + purga |
| POST | `/me/integrations/strava/sync` | T | Re-sync (1/h) |
| GET | `/integrations/strava/callback` | public | OAuth callback |
| GET/POST | `/integrations/strava/webhook` | public | Verify + eventos |
| GET | `/me/external-activities` | T | Atividades importadas |
| GET | `/me/external-activities/:id` | T | Detalhe + splits |
| GET | `/me/external-activities/:id/streams` | T | Streams sob demanda |
| POST | `/me/external-activities/:id/match` | T | Match manual |
| DELETE | `/me/external-activities/:id/match` | T | Unmatch |
| POST | `/me/external-activities/:id/ignore` | T | Ignorar |
| POST | `/internal/strava/worker` | secret | Processa fila |

---

## Query comum de paginação

| Param | Tipo | Default / range |
|---|---|---|
| `limit` | int | 20 (1–100) |
| `cursor` | string | opaco; omitir na 1ª página |

Resposta: `{ "items": [...], "nextCursor": string | null }`
