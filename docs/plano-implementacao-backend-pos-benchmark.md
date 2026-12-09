# Plano de implementação — Backend Movy (pós-benchmark)

**Data:** 2026-12-07  
**Base:** benchmark Movy vs MFIT Personal e concorrentes (dados de 07/12/2026) + estado atual do MVP em `apps/api`  
**Escopo:** apenas backend (NestJS + Prisma). App/web consomem os contratos.  
**Time:** duas pessoas; PRs pequenos e focados.  
**Referências:** [`revisao-funcionalidades.md`](./revisao-funcionalidades.md), [`contrato-frontend-v1.md`](./contrato-frontend-v1.md), [`decisions/0001-architecture-decisions.md`](./decisions/0001-architecture-decisions.md)

---

## 1. Recomendação de produto (resumo)

Não competir em amplitude (anamnese, cobrança, IA, loja, marca própria) no curto prazo. Competir em **execução confiável** e em **quem treina sozinho**.

O MVP atual já cobre o núcleo. Este plano acrescenta:

1. **Paridade imediata** (7 itens do benchmark + fundação).
2. **Pós-MVP prioritário** alinhado às hipóteses do benchmark e ao pedido do time: gráfico de evolução de carga, push, wearables, chat bidirecional e upload de vídeo próprio.

**Fora deste ciclo (só após entrevistas H1):** anamnese, cobrança/financeiro, IA de prescrição, página de vendas, desafios/pontos, dieta.

---

## 2. Como ler este documento

| Classificação | Significado |
|---|---|
| Já no MVP | Existe no backend; só ajustes pontuais se necessário |
| Entrar no MVP | Paridade pedida pelo benchmark; implementar agora |
| Pós-MVP | Hipótese validável; ordem definida abaixo |
| Critério de aceite | Não é feature nova; qualidade mínima do que já existe |

Preço da Movy, diferenciais e demanda de anamnese/cobrança continuam **hipóteses**. Não inferir preço dos concorrentes.

---

## 3. Estado atual vs gaps

| Item | Status backend | Migração? |
|---|---|---|
| Cadastro, papéis, convite por token, alunos, rotinas, sessões offline idempotentes | Já no MVP | — |
| Histórico / última carga por exercício | Já no MVP (corrigir limite da query) | Não |
| Link revogável de rotina | Já no MVP | — |
| Rotina solo (`authorId = traineeId`) | Já no MVP | — |
| Duplicar / modelos de treino | Ausente | Sim |
| Editar rotina atribuída sem perder histórico | Parcial (`deleteMany` zera FKs) | Não* |
| Finalização robusta (PATCH data/duração) | Ausente | Sim |
| Carga numérica + observação / drop set | Parcial (`loadKg` sim; `notes`/DROP não) | Sim |
| “Último treino há X dias” | Ausente | Não |
| Exclusão de conta | Ausente | Não* |
| Link de vídeo (URL) | Ausente | Sim |
| E-mail transacional do convite | Ausente | Sim |
| Gráfico de evolução de carga | Ausente (dados brutos existem) | Não |
| Push remoto | Ausente | Sim |
| Wearables / Apple Saúde | Ausente | Sim |
| Chat bidirecional | Ausente (só feedback one-way) | Sim |
| Upload de vídeo próprio | Parcial (MP4 existe; falta ciclo de vida/produção) | Sim** |
| Prescrição de corrida (segmentos, pace, intervalados) | **Entregue (2026-12-08)** | Sim (feita) |
| Execução de corrida / Strava | Ausente (próximo ciclo) | Sim |

\*pode bastar serviço/DTO.  
\*\*storage externo e limites de vídeo longos.

---

## 4. Decisões fixadas

| Tema | Decisão |
|---|---|
| Modelos de treino | `RoutineKind = ASSIGNED \| TEMPLATE` (sem entidade separada) |
| Drop set | Várias linhas `SessionSet` com `type = DROP` + `notes` por série |
| Exclusão de conta | Soft-delete: `DISABLED` + anonimização + revoke de refresh |
| E-mail | Abstração `EmailProvider`; primeiro provedor **Resend** (+ noop em teste) |
| Vídeo por URL | Campo `Exercise.videoUrl` (https), independente do upload |
| Upload de vídeo | Evoluir `MediaAsset` + storage (local → S3-compatível); sem re-encode no primeiro corte |
| Gráfico de carga | Endpoint de série temporal agregado; UI no app |
| Push | Provider FCM/APNs via abstração; eventos de domínio enfileirados |
| Wearables | Ingestão de métricas externas em tabela própria; sem depender de HealthKit no server |
| Chat | Threads por vínculo personal↔aluno; mensagens persistidas; sem WhatsApp no MVP |
| Anamnese / cobrança / IA | Fora até validar H1 |

---

## 5. Visão das fases

```mermaid
flowchart LR
  subgraph f0 [Fase 0 Fundacao]
    P1[P1 bloqueadores]
    Email[EmailProvider]
  end
  subgraph f1 [Fase 1 Personal]
    LastWO[lastWorkoutAt]
    Copy[copy e templates]
    Upsert[replace upsert]
  end
  subgraph f2 [Fase 2 Execucao]
    Notes[notes e DROP]
    Patch[PATCH sessao]
    VideoUrl[videoUrl]
  end
  subgraph f3 [Fase 3 Conta]
    Delete[DELETE me]
    InviteMail[convite email]
  end
  subgraph f4 [Fase 4 Pos-MVP]
    Chart[evolucao carga]
    Upload[upload video]
    Push[push]
    Chat[chat]
    Wear[wearables]
  end
  f0 --> f1 --> f2 --> f3 --> f4
```

---

## 6. Fase 0 — Fundação

> **Status (2026-12-07):** implementada no backend (P1-01..P1-04 + EmailProvider). Convite por e-mail continua na Fase 3.

Objetivo: destravar frontend e funil de convite.

### 6.1 Bloqueadores P1 ([`revisao-funcionalidades.md`](./revisao-funcionalidades.md))

| ID | Entrega | Arquivos |
|---|---|---|
| P1-01 | `GET /v1/muscles` → `{ id, name, slug }` | `exercises/` |
| P1-02 | `GET /v1/me/trainers` + `trainer: { id, name }` no aceite | `relationships/` |
| P1-03 | Aluno só lê rotinas `ACTIVE`; autor vê `DRAFT` | `routines/` |
| P1-04 | URL assinada de curta duração para mídia (ou proxy documentado) | `media/` |

### 6.2 Provedor de e-mail transacional

- Novo módulo `apps/api/src/email/`.
- Interface `EmailProvider.send({ to, subject, html, text })`.
- `ResendEmailProvider` + `NoopEmailProvider`.
- Env: `EMAIL_PROVIDER=resend|noop`, `RESEND_API_KEY`, `EMAIL_FROM`.
- Log estruturado `email.sent` / `email.failed` (sem corpo completo).
- Nesta subtarefa: só infra; envio de convite na Fase 3.

**Testes:** unitário noop + mock Resend.

---

## 7. Fase 1 — Paridade do painel do personal

> **Status (2026-12-08):** implementada no backend (`lastWorkoutAt`, copy/templates, upsert de rotina).

### 7.1 “Último treino há X dias”

- `GET /students` e `GET /students/:id`:
  - `lastWorkoutAt: string | null`
  - `daysSinceLastWorkout: number | null` (UTC)
- Query com índice `idx_workout_sessions_trainee_started`.
- Sem migração.

### 7.2 Duplicar rotina e modelos

**Migração:** enum `RoutineKind { ASSIGNED, TEMPLATE }` (default `ASSIGNED`).  
Templates: `authorId = traineeId = personal`, `kind = TEMPLATE`.

| Endpoint | Comportamento |
|---|---|
| `POST /v1/routines/:id/copy` | Body `{ targetTraineeId?, asTemplate?, name? }`; copia grafo com novos UUIDs |
| `GET /v1/me/routine-templates` | Lista templates do autor |
| `POST /v1/routine-templates/:id/apply` | Body `{ traineeId }` → cria `ASSIGNED` `DRAFT` |

Exige vínculo ativo ao copiar/aplicar para aluno.

### 7.3 Editar rotina atribuída sem perder histórico

Trocar `deleteMany` + recreate em `RoutinesService.replaceRoutine` por **diff/upsert atômico**:

1. Lock `baseRevision` (mantém).
2. Upsert workouts / exercises / planned sets por `id` quando enviado.
3. Remover só nós omitidos do payload.
4. Sessões antigas preservam `workoutId` / `plannedSetId` quando o ID permanece.
5. Snapshots continuam sendo a fonte do que foi executado.

**Testes e2e:** editar exercício mantém FK; conflito 409; histórico por snapshot intacto.

---

## 8. Fase 2 — Execução do aluno

> **Status (2026-12-08):** implementada no backend (`notes`/`DROP`, PATCH de sessão, `videoUrl`, `WORKOUT_UNAVAILABLE`).

### 8.1 Observação por série + drop set

**Migração:**
- `SessionSet.notes String?` (máx. ~500).
- `PlannedSetType` + valor `DROP`.

- Incluir `notes` no DTO de submit e no hash canônico de idempotência.
- Offline package e history devolvem `notes` e `DROP`.
- Drop set = N sets consecutivos `type=DROP`, cada um com `loadKg` / `reps` / `notes?`.

### 8.2 Finalização robusta

- Manter `POST` idempotente (cliente já envia `startedAt`/`finishedAt`).
- `PATCH /v1/me/workout-sessions/:id`: `startedAt?`, `finishedAt?`, `feedback?`.
- Regras: dono; `finishedAt >= startedAt`; duração máx. 8h; janela de edição 7 dias após `createdAt`.
- **Migração:** `editedAt DateTime?`.
- Sync com treino removido → código `WORKOUT_UNAVAILABLE` (não 404 genérico).

### 8.3 Link de vídeo próprio (URL)

**Migração:** `Exercise.videoUrl String?` (`VarChar(2048)`).

- Validar apenas `https`.
- Create/Update/GET/offline-package expõem o campo.
- Independente do upload de arquivo (Fase 4.2).

---

## 9. Fase 3 — Conta e entrega do convite

> **Status (2026-12-08):** implementada no backend (`DELETE /me`, convite por e-mail + `resend`).

### 9.1 Exclusão de conta

`DELETE /v1/me` com body `{ confirmEmail }`:

1. Confere e-mail.
2. Revoga refresh tokens.
3. `status = DISABLED`.
4. Anonimiza `name`/`email` (libera unique).
5. Vínculos ativos → `ENDED`; convites e share links → revogados.

Soft-delete no MVP; purge hard-delete fica documentado como pós-piloto. Validação jurídica fica com o time.

### 9.2 Convite por e-mail

**Migração:** em `Invitation`: `inviteeEmail?`, `lastEmailSentAt?`, `emailDeliveryStatus` (`PENDING|SENT|FAILED|SKIPPED`).

- `CreateInvitationDto.email?` → envia via `EmailProvider`; token continua no response (WhatsApp/manual).
- `POST /invitations/:id/resend` com throttle.
- Falha de e-mail **não** impede criar o convite (`FAILED` visível no painel).

---

## 10. Fase 4 — Pós-MVP (incluído neste plano)

> **Status (2026-12-08):** implementada no backend (load evolution, media Range/list/delete + storage local|s3 opcional, push outbox noop|fcm, chat, health metrics). Defaults locais: `AUTH_DISABLED=true`, `STORAGE_DRIVER=local`, `EMAIL_PROVIDER=noop`, `PUSH_PROVIDER=noop`.

Ordem de hipótese do benchmark, ajustada com os itens pedidos:

1. Gráfico de evolução de carga  
2. Upload de vídeo próprio (produção)  
3. Push  
4. Chat bidirecional  
5. Wearables  

Reordenar após entrevistas se H1 (anamnese/cobrança) falhar.

### 10.1 Gráfico de evolução de carga

**Por quê:** Tecnofit, O Personal Digital e Hevy têm; avaliações do MFIT pedem; dados de sessão já existem; forte para solo.

**Backend:**

| Endpoint | Descrição |
|---|---|
| `GET /v1/me/exercises/:id/load-evolution` | Série temporal do trainee autenticado |
| `GET /v1/students/:studentId/exercises/:id/load-evolution` | Personal com vínculo ativo |

**Query params:** `from`, `to`, `bucket=session|day|week` (default `session`).

**Resposta (contrato):**

```json
{
  "exerciseId": "...",
  "unit": "kg",
  "points": [
    {
      "at": "2026-12-01T18:00:00.000Z",
      "sessionId": "...",
      "bestLoadKg": 80,
      "bestReps": 8,
      "volumeKg": 1920,
      "setsCount": 3
    }
  ]
}
```

**Regras:**
- Considerar sets `WORK` e `DROP` com `loadKg != null`.
- `bestLoadKg` = maior carga na sessão; `volumeKg` = soma `loadKg * reps` (reps null → 0).
- Paginação desnecessária se `from`/`to` forem obrigatórios com teto (ex.: 366 dias).
- Corrigir `getLastLoadsForExercises` (limite de 50 linhas) no mesmo PR.

**Migração:** não.  
**Esforço relativo:** Backend P; App M.  
**Testes:** seed com 3 sessões; buckets; 403 sem vínculo; exercício sem carga → `points: []`.

### 10.2 Upload de vídeo próprio

**Por quê:** MFIT, Tecnofit, O Personal Digital e Nexur permitem vídeo próprio; URL (8.3) dá paridade barata; upload fecha a lacuna de marca/demo do personal.

**Estado atual:** `POST /media` já aceita MP4 com magic bytes, limite `UPLOAD_MAX_BYTES`, storage local.

**Evolução em cortes:**

| Corte | Entrega |
|---|---|
| 4.2.a | Aumentar/documentar limite de vídeo; `GET` com HTTP Range (seek); URL assinada (P1-04) |
| 4.2.b | `StorageProvider` S3-compatível (env `STORAGE_DRIVER=local|s3`); upload multipart ou presigned PUT |
| 4.2.c | Vincular mídia ao exercício (já existe `mediaIds`); listar/remover mídia do exercício; status `DELETED` |
| 4.2.d (opcional) | Thumbnail / duração metadata; fila de processamento — só se piloto exigir |

**Regras:**
- Autorização: dono; aluno vê via rotina/offline package.
- Sem scan de malware no primeiro corte; magic bytes mantidos.
- Preferir stream/disco ou presigned em vez de `memoryStorage()` em produção (P3-18).
- Vídeo por URL e upload podem coexistir no mesmo exercício.

**Migração:** campos opcionais em `MediaAsset` (`durationSeconds?`, `width?`, `height?`) no corte 4.2.d; S3 não exige schema.  
**Esforço relativo:** Backend M–G.  
**Testes:** Range 206; presigned (mock); autorização; delete soft.

### 10.3 Notificações push remotas

**Por quê:** MFIT, Tecnofit, O Personal Digital e TrueCoach têm; no MVP o personal só vê sessões no painel.

**Backend:**

**Migração:**

```text
DevicePushToken { id, userId, platform: IOS|ANDROID|WEB, token, appVersion?, lastSeenAt, revokedAt? }
OutboxNotification { id, userId, type, payload Json, status, createdAt, sentAt?, error? }
```

| Endpoint | Descrição |
|---|---|
| `POST /v1/me/device-tokens` | Registra/atualiza token FCM/APNs |
| `DELETE /v1/me/device-tokens/:id` | Revoga |
| Worker interno | Consome outbox e chama `PushProvider` |

**Eventos iniciais (mínimo):**
- `WORKOUT_SESSION_COMPLETED` → personal do vínculo ativo.
- `ROUTINE_ASSIGNED_OR_ACTIVATED` → aluno.
- Lembrete de inatividade: **fora** do primeiro corte (depende de job + H5).

**Env:** `PUSH_PROVIDER=noop|fcm`, credenciais FCM.  
**Esforço relativo:** Backend M; App M.  
**Testes:** registro de token; outbox criada no submit de sessão; noop não chama rede.

### 10.4 Chat bidirecional

**Por quê:** Trainerize, TrueCoach e Hevy Coach têm chat; validar se feedback one-way basta antes de investir — se entrar, modelo abaixo.

**Backend:**

**Migração:**

```text
ChatThread { id, trainerId, studentId, createdAt, updatedAt }  // unique ativo por par
ChatMessage { id, threadId, senderId, body, createdAt, readAt? }
```

| Endpoint | Descrição |
|---|---|
| `GET /v1/me/chat/threads` | Lista threads do usuário |
| `GET /v1/chat/threads/:id/messages` | Cursor pagination |
| `POST /v1/chat/threads/:id/messages` | Envia mensagem (máx. ~2000 chars) |
| `POST /v1/students/:id/chat/thread` | Personal abre/obtém thread do vínculo |

**Regras:**
- Só existe thread se houver vínculo `ACTIVE` (ou histórico read-only se `ENDED` — decidir: MVP = só ACTIVE).
- Autorização por participação no thread.
- Opcional: evento outbox `CHAT_MESSAGE_RECEIVED` para push (depende de 10.3).
- Sem anexos no primeiro corte; sem WhatsApp.

**Esforço relativo:** Backend M; Web/App M.  
**Testes:** isolamento entre personais; 404 sem vínculo; paginação.

### 10.5 Wearables e Apple Saúde

**Por quê:** 33/250 avaliações recentes do MFIT pedem; Hevy/Trainerize/TrueCoach integram. Alto custo no app nativo; backend só ingere e expõe.

**Backend (primeiro corte — ingestão genérica):**

**Migração:**

```text
HealthMetricSample {
  id, traineeId, source: HEART_RATE|ACTIVE_ENERGY|STEPS|WORKOUT_HEART_RATE,
  recordedAt, value Double, unit String, source: APPLE_HEALTH|APPLE_WATCH|GOOGLE_FIT|MANUAL,
  sessionId?, rawRef?, createdAt
}
```

| Endpoint | Descrição |
|---|---|
| `POST /v1/me/health-metrics/batch` | Upsert idempotente por `(traineeId, source, rawRef)` ou id cliente |
| `GET /v1/me/workout-sessions/:id/health-metrics` | Métricas ligadas à sessão |
| `GET /v1/students/:id/workout-sessions/:sessionId/health-metrics` | Personal com vínculo |

**Regras:**
- Server **não** fala com Apple/Google; o app lê HealthKit/Health Connect e envia.
- Escopo inicial: amostras vinculadas a `sessionId` opcional.
- Sem cálculos clínicos; sem dados sensíveis em logs.
- LGPD: exclusão de conta (9.1) deve anonimizar/apagar samples do usuário.

**Esforço relativo:** Backend P–M; App G (nativo).  
**Testes:** batch idempotente; autorização; cascade na exclusão.

---

## 11. Ordem de PRs sugerida

| PR | Escopo | Fase | Migração? |
|---|---|---|---|
| 1 | `GET /muscles` + DRAFT oculto + `me/trainers` | 0 | Não |
| 2 | `EmailProvider` + env Resend/noop | 0 | Não |
| 3 | `lastWorkoutAt` / `daysSinceLastWorkout` | 1 | Não |
| 4 | `Exercise.videoUrl` | 2 | Sim |
| 5 | `SessionSet.notes` + enum `DROP` + hash | 2 | Sim |
| 6 | `POST routines/:id/copy` + `RoutineKind` + apply | 1 | Sim |
| 7 | `replaceRoutine` por upsert | 1 | Não* |
| 8 | `PATCH workout-sessions` + `WORKOUT_UNAVAILABLE` | 2 | Sim |
| 9 | `DELETE /me` | 3 | Não* |
| 10 | Convite por e-mail + resend | 3 | Sim |
| 11 | Load evolution + fix lastLoad query | 4 | Não |
| 12 | Media Range + URL assinada + limites vídeo | 4 | Não |
| 13 | Storage S3 + delete/list mídia de exercício | 4 | Não* |
| 14 | Device tokens + outbox + push noop/FCM | 4 | Sim |
| 15 | Chat threads/messages | 4 | Sim |
| 16 | Health metrics batch + leitura por sessão | 4 | Sim |
| 17 | Prescrição de corrida (`WorkoutModality` + `WorkoutSegment`) | Entregue | Sim |
| 18 | Execução de corrida + sync Strava | Próximo ciclo | Sim |

\*DTO/serviço; campos opcionais se necessário.

### 11.1 Entrega: prescrição de corrida (2026-12-08)

Implementado conforme [`decisions/0002-running-workout-segments.md`](./decisions/0002-running-workout-segments.md):

- Enums `WorkoutModality`, `RunWorkoutType`, `WorkoutSegmentRole`; `ExerciseType.DISTANCE`.
- Modelo `WorkoutSegment` (árvore com `REPEAT_GROUP`).
- Create/upsert/copy/activate/share/offline-package leem e persistem segmentos.
- Seed `Corrida` / `Trote`.
- Fora deste PR: submit de sessão RUNNING, GPS, Strava.

---

## 12. Critérios de aceite transversais

- Offline: só execução/registro; envio idempotente intacto; sem editar rotina offline.
- Autorização: posse/vínculo em todo endpoint novo; 404 sem vazar existência.
- Contrato: atualizar `docs/contrato-frontend-v1.md` + types a cada PR.
- Testes: unitários para hash/canonicalização; e2e para cada endpoint novo.
- Sem anamnese, cobrança ou IA neste plano.
- Dados de saúde (wearables, exclusão): não logar PII/méticas em claro além do necessário.

---

## 13. Hipóteses a validar (roteiro curto)

| ID | Hipótese | Impacto no plano | Decisão (2026-12-08) |
|---|---|---|---|
| H1 | Personal migra sem anamnese/cobrança | Se falhar, reordenar pós-MVP antes de push/chat | Pendente |
| H2 | Offline que funciona é motivo de escolha | Critério de aceite; não feature nova | Pendente |
| H3 | Última carga à vista reduz planilha | Já no MVP; gráfico (10.1) reforça | Pendente |
| H4 | Solo usa Movy sem personal | Manter rotina própria; evolução de carga ajuda | Pendente |
| H5 | Push é necessário agora (além da coluna “último treino”) | Se sim, priorizar 10.3 (FCM real + eventos) | **SIM — priorizar push** |
| H6 | Link revogável é usado | Já no MVP; medir antes de investir | Pendente |
| H7 | Convite por e-mail entrega de forma confiável | Bloqueia qualidade da Fase 3 | Pendente |
| H8 | Upload de vídeo > URL externa para o personal | Se não, manter só `videoUrl` | **Só URL — sem investir em upload de vídeo** |
| H9 | Chat bidirecional > comentário one-way | Se não, pular PR 15 | **SIM — chat bidirecional** |
| H10 | Aluno pede Apple Watch o suficiente para priorizar | Se sim, aprofundar 10.5 como diferencial | **SIM — wearables como diferencial** |

### 13.1 Próximo ciclo de implementação (branch `feat/push-wearables-url-only`)

Escopo derivado das decisões acima:

1. **Push (H5)** — endurecer 10.3: FCM em staging, worker outbox confiável, eventos mínimos estáveis; lembrete de inatividade só se ainda fizer sentido após smoke.
2. **Chat (H9)** — bidirecional completo para o app: aluno abre thread, `unreadCount`, marcar como lida, push `CHAT_MESSAGE_RECEIVED` (já na base).
3. **Wearables (H10)** — diferencial: query por janela (`from`/`to`), summary por sessão, batch transacional, LGPD no `DELETE /me`; app nativo continua dono do HealthKit/Health Connect.
4. **Vídeo (H8)** — manter apenas `Exercise.videoUrl` (https); **não** priorizar S3/multipart/thumbnail/ciclo de vida de upload de vídeo neste ciclo.

Base: `main` remota pós-merge do PR #1 (fases 0–4).

---

## 14. Explicitamente fora (até nova decisão)

- Anamnese e avaliação física  
- Cobrança / Carteira / Stripe  
- IA de prescrição  
- App com marca própria, página de vendas, perfil público  
- Desafios, pontos, fidelidade  
- Dieta / nutrição  
- Retenção avançada (níveis semanais, WhatsApp em massa)  
- Offline de montagem de rotina  
- Re-encode/transcoding de vídeo e antivírus de upload (produção futura)  
- **Upload de vídeo próprio como prioridade** (H8: só URL neste ciclo)

---

## 15. Checklist de fechamento de tarefa

Ao concluir cada PR:

1. O que mudou (endpoints, schema, contrato).  
2. Testes executados e resultado (`pnpm test`, `pnpm test:e2e`, lint/build).  
3. Código compilável; gaps explícitos se houver.  
4. Abrir PR para revisão humana antes do merge.
