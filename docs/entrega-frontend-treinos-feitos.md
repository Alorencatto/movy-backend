# Entrega backend → Frontend — Treinos feitos (aluno)

**Data:** 2026-12-14  
**API:** `https://movy-api.vercel.app/v1` (produção — após o deploy desta entrega)  
**Contrato tipado:** [`contrato-frontend-v1.types.ts`](./contrato-frontend-v1.types.ts)  
**Contrato completo:** [`contrato-frontend-v1.md`](./contrato-frontend-v1.md)  
**OpenAPI:** [`../apps/api/openapi.json`](../apps/api/openapi.json)

Pedido do app do aluno (telas **Treinos feitos** / **Treino feito**). Tudo é **additive**: nenhum campo existente mudou de nome ou de tipo. Sessões e mensagens antigas voltam com defaults seguros (`PHONE`, `null`).

Base path: `/v1`. Rotas abaixo exigem `Authorization: Bearer <accessToken>`.

---

## 1. O que destrava no app

| Prioridade | Capacidade | O que muda no app |
|---|---|---|
| Alta | Origem do treino | Selo “pelo relógio” na lista e na ficha |
| Alta | Resposta do personal | Resposta no detalhe do treino |
| Média | Lista de corridas | Km de cada corrida sem um GET por id |
| Baixa | Total de treinos | Número do topo sem “desde 15 set” inventado |

---

## 2. Checklist de contrato

- [x] Só acrescenta campo / rota: nada existente renomeado
- [x] Sessões antigas: `source: "PHONE"`, `personalReply: null`
- [x] Mensagens antigas: `workoutSessionId: null`
- [x] Exemplos de resposta no `.md` para cada rota nova
- [x] `contrato-frontend-v1.types.ts` atualizado
- [x] `openapi.json` atualizado
- [ ] Deploy em `movy-api.vercel.app` + migrate (avisar quando estiver no ar)

---

## 3. Origem do treino (`source`)

### Tipos

```ts
type WorkoutSessionSource = 'PHONE' | 'APPLE_WATCH' | 'WEAR_OS' | 'LIVE_CLASS';
```

| Valor | Uso |
|---|---|
| `PHONE` | App no celular (default se omitido) |
| `APPLE_WATCH` | Relógio Apple |
| `WEAR_OS` | Relógio Wear OS |
| `LIVE_CLASS` | Marcado pelo personal na aula |

### Request — `POST /me/workout-sessions`

Campo **opcional** novo:

```ts
source?: WorkoutSessionSource; // omitido → PHONE
```

Exemplo:

```json
{
  "id": "uuid-gerado-no-cliente",
  "workoutId": "uuid",
  "routineRevision": 1,
  "workoutNameSnapshot": "Treino A",
  "startedAt": "2026-12-07T10:00:00.000Z",
  "finishedAt": "2026-12-07T10:45:00.000Z",
  "source": "APPLE_WATCH",
  "exercises": [ /* igual ao contrato atual */ ]
}
```

### Response — `WorkoutSessionView`

Campo **obrigatório** novo em listagem, detalhe, POST e na ficha do personal (`GET /students/{id}/workout-sessions`):

```ts
source: WorkoutSessionSource;
```

Sessões gravadas antes desta entrega sempre voltam `PHONE`.

**UI:** selo “pelo relógio” quando `source` for `APPLE_WATCH` ou `WEAR_OS` (e o que fizer sentido para `LIVE_CLASS`).

> Não confundir com `source` de corrida (`APP` \| `MANUAL` \| `STRAVA` em `RunSessionDataView`) nem com `HealthMetricSource`.

---

## 4. Resposta do personal no treino

### Chat — enviar com vínculo à sessão

`POST /chat/threads/{id}/messages`

```ts
interface SendChatMessageRequest {
  body?: string;
  attachments?: Array<{ mediaId: string }>;
  workoutSessionId?: string | null; // novo
}
```

```ts
interface ChatMessageView {
  // ...campos existentes
  workoutSessionId: string | null; // novo; antigas → null
}
```

**Regras**

- O painel / app do personal manda `workoutSessionId` ao responder a partir do cartão do treino.
- O id **tem** que ser de uma sessão do **aluno daquela conversa**. Caso contrário → `400 VALIDATION_ERROR`.
- Demais regras de chat (texto, anexos, vínculo aberto) continuam iguais.

Exemplo:

```http
POST /v1/chat/threads/{threadId}/messages
Content-Type: application/json

{
  "body": "Boa! Na próxima baixa 5 kg no agachamento.",
  "workoutSessionId": "uuid-da-sessao"
}
```

### Sessão — `personalReply`

Em todo `WorkoutSessionView` (aluno e personal):

```ts
personalReply: {
  body: string;
  senderId: string;   // UUID do personal
  createdAt: string;  // ISO
} | null;
```

É a mensagem **mais recente do personal** (não deletada) ligada àquela sessão. Sem resposta → `null`.

Exemplo de detalhe:

```json
{
  "id": "uuid",
  "workoutNameSnapshot": "Treino A",
  "source": "PHONE",
  "personalReply": {
    "body": "Boa! Na próxima baixa 5 kg no agachamento.",
    "senderId": "uuid-do-personal",
    "createdAt": "2026-12-07T12:10:00.000Z"
  },
  "exercises": []
}
```

**UI:** no detalhe do treino, mostrar o bloco da resposta quando `personalReply != null`.

---

## 5. Lista de corridas do aluno

### Nova rota

```http
GET /v1/me/run-sessions?limit=20&cursor=...
```

- Query: `limit` (1–100, default 20) e `cursor` opaco (igual às outras listagens).
- Ordem: `finishedAt` **desc** (mais novo → mais antigo).
- Inclui fontes do próprio atleta: `APP`, `MANUAL` e `STRAVA`.

**Resposta 200:** `PaginatedResponse<RunSessionListItem>`

`RunSessionListItem` é alias de `StudentRunSessionItem` (mesmo shape que o personal já recebe em `GET /students/{id}/run-sessions`):

```ts
{
  id: string;
  traineeId: string;
  workoutId: string | null;
  workoutNameSnapshot: string;
  modality: 'RUNNING';
  startedAt: string;
  finishedAt: string;
  status: 'COMPLETED';
  effortRating: number | null;
  executed: true;
  source: 'APP' | 'MANUAL' | 'STRAVA' | null;
  distanceMeters: number | null;
  movingSeconds: number | null;
  avgPaceSecPerKm: number | null;
}
```

Exemplo:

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

Detalhe completo (rota GPS, segmentos, etc.) continua em `GET /me/run-sessions/{id}`.  
`POST /me/run-sessions` e a lista do personal **não mudam**.

**UI:** na lista de corridas, usar `distanceMeters` / pace desta listagem — sem N+1 de detalhe.

---

## 6. Total de treinos — summary

Em vez de `total` na paginação, rota dedicada:

```http
GET /v1/me/workout-sessions/summary
```

**Resposta 200:**

```ts
interface WorkoutSessionsSummary {
  strength: number;
  running: number;
  since: string | null; // finishedAt do primeiro treino, ou null
}
```

```json
{
  "strength": 42,
  "running": 11,
  "since": "2025-09-15T18:30:00.000Z"
}
```

| Campo | Uso sugerido na UI |
|---|---|
| `strength` | Contagem de musculação no topo |
| `running` | Contagem de corridas (se a tela misturar ou tiver aba) |
| `since` | Texto “desde 15 set” — `null` se ainda não há treinos |

`PaginatedResponse` das listagens **continua** `{ items, nextCursor }` (sem `total`).

---

## 7. Diff de tipos (copiar do `.types.ts`)

Novos / estendidos:

| Tipo | Mudança |
|---|---|
| `WorkoutSessionSource` | Novo |
| `WorkoutSessionPersonalReply` | Novo |
| `WorkoutSessionsSummary` | Novo |
| `SubmitWorkoutSessionRequest.source?` | Novo |
| `WorkoutSessionView.source` | Novo |
| `WorkoutSessionView.personalReply` | Novo |
| `SendChatMessageRequest.workoutSessionId?` | Novo |
| `ChatMessageView.workoutSessionId` | Novo |
| `RunSessionListItem` | Alias de `StudentRunSessionItem` |

---

## 8. Rotas (mapa rápido)

| Método | Path | Papel | Nota |
|---|---|---|---|
| POST | `/me/workout-sessions` | aluno | aceita `source?` |
| GET | `/me/workout-sessions` | aluno | itens com `source` + `personalReply` |
| GET | `/me/workout-sessions/summary` | aluno | **nova** |
| GET | `/me/workout-sessions/{id}` | aluno | `source` + `personalReply` |
| GET | `/students/{id}/workout-sessions` | personal | mesmos campos novos |
| POST | `/chat/threads/{id}/messages` | participante | `workoutSessionId?` |
| GET | `/me/run-sessions` | aluno | **nova** (lista) |
| GET | `/me/run-sessions/{id}` | aluno | detalhe (já existia) |

---

## 9. Ordem sugerida no cliente

1. Atualizar cliente OpenAPI / tipos a partir desta entrega.
2. Mandar `source` no submit de musculação; mostrar selo na lista/ficha.
3. Personal: ao responder do cartão do treino, enviar `workoutSessionId`; aluno lê `personalReply` no detalhe.
4. Trocar o N+1 de corridas por `GET /me/run-sessions`.
5. Topo da lista: `GET /me/workout-sessions/summary`.

Mocks: acrescentar os campos novos com defaults (`PHONE`, `null`) para não quebrar telas antigas.

---

## 10. Status de produção

Código e contrato prontos neste repositório. Assim que a migrate + deploy estiverem ativos em `movy-api.vercel.app`, confirmação em seguida (esta seção / mensagem no canal).

Até lá, integrar contra local (`http://localhost:4000/v1`) com a migration `20261214120000_workout_session_source_and_chat_reply` aplicada.
