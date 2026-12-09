# Receitas de payload — Movy API

Use estes exemplos como templates. Substitua UUIDs reais.

**Produção:** `https://movy-api.vercel.app/v1`  
**Local:** `http://localhost:4000/v1`

Headers típicos com `AUTH_DISABLED=true`:

```http
Content-Type: application/json
X-Dev-User-Id: <uuid-do-usuario>
```

Com auth ligada: `Authorization: Bearer <accessToken>`.

---

## 1. Auth

### Register (personal)

```json
{
  "name": "Ana Personal",
  "email": "ana@example.com",
  "password": "SenhaForte123!",
  "roles": ["PERSONAL"]
}
```

### Register (aluno)

```json
{
  "name": "Bruno Aluno",
  "email": "bruno@example.com",
  "password": "SenhaForte123!",
  "roles": ["TRAINEE"]
}
```

### Login

```json
{
  "email": "ana@example.com",
  "password": "SenhaForte123!"
}
```

### Refresh

```json
{
  "refreshToken": "<refresh>"
}
```

---

## 1b. Foto de perfil

### Upload multipart

`PUT /v1/me/avatar`

```http
Content-Type: multipart/form-data
Authorization: Bearer <accessToken>

file: <imagem.jpeg|png|webp>
```

### Via mediaId (mídia já enviada)

`PUT /v1/me/avatar`

```json
{
  "mediaId": "<uuid-media-propria>"
}
```

### Remover

`DELETE /v1/me/avatar` — body vazio.

### Resposta típica (`GET /me` ou após PUT/DELETE)

```json
{
  "id": "<uuid>",
  "name": "Bruno Aluno",
  "email": "bruno@example.com",
  "status": "ACTIVE",
  "roles": ["TRAINEE"],
  "createdAt": "2026-12-08T12:00:00.000Z",
  "avatar": {
    "mediaId": "<uuid>",
    "mimeType": "image/jpeg",
    "path": "/v1/public/media/<uuid>?exp=...&sig=...",
    "url": "https://movy-api.vercel.app/v1/public/media/<uuid>?exp=...&sig=...",
    "expiresAt": "2026-12-09T13:00:00.000Z"
  }
}
```

Sem foto: `"avatar": null`.

---

## 2. Convite e vínculo

### Criar convite (personal)

`POST /v1/invitations` — body `{}` ou com opções de e-mail se disponíveis.

Guarde `token` da resposta (aparece uma vez).

### Aceitar (aluno)

```json
{
  "token": "<invitation-token>"
}
```

---

## 3. Rotina de musculação (STRENGTH)

### Criar para aluno

`POST /v1/students/{studentId}/routines`

```json
{
  "name": "Hipertrofia ABC",
  "workouts": [
    {
      "name": "Treino A",
      "position": 1,
      "modality": "STRENGTH",
      "exercises": [
        {
          "exerciseId": "<uuid-agachamento>",
          "position": 1,
          "restSeconds": 90,
          "notes": "Profundidade controlada",
          "plannedSets": [
            {
              "position": 1,
              "type": "WARMUP",
              "targetReps": 10,
              "targetLoadKg": 40,
              "restSeconds": 45
            },
            {
              "position": 2,
              "type": "WORK",
              "targetReps": 8,
              "targetLoadKg": 80,
              "restSeconds": 90
            },
            {
              "position": 3,
              "type": "WORK",
              "targetReps": 8,
              "targetLoadKg": 80,
              "restSeconds": 120
            }
          ]
        }
      ],
      "segments": []
    }
  ]
}
```

### Upsert (preservar IDs)

`PUT /v1/routines/{routineId}`

```json
{
  "baseRevision": 1,
  "name": "Hipertrofia ABC - Fase 2",
  "workouts": [
    {
      "id": "<workout-id>",
      "name": "Treino A",
      "position": 1,
      "modality": "STRENGTH",
      "exercises": [
        {
          "id": "<workout-exercise-id>",
          "exerciseId": "<uuid-agachamento>",
          "position": 1,
          "restSeconds": 120,
          "plannedSets": [
            {
              "id": "<planned-set-id>",
              "position": 1,
              "type": "WORK",
              "targetReps": 10,
              "targetLoadKg": 85,
              "restSeconds": 150
            }
          ]
        }
      ],
      "segments": []
    }
  ]
}
```

### Ativar

`POST /v1/routines/{routineId}/activate` — sem body.

### Template

```json
{
  "asTemplate": true,
  "name": "Modelo Hipertrofia"
}
```

`POST /v1/routines/{routineId}/copy`

### Aplicar template

```json
{
  "traineeId": "<student-id>",
  "name": "Plano do João"
}
```

`POST /v1/routine-templates/{templateId}/apply`

---

## 4. Rotina de corrida (RUNNING) — prescrição

### Intervalado 5×1000 m

`POST /v1/me/routines` ou `POST /v1/students/{id}/routines`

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
    },
    {
      "name": "Easy 8k",
      "position": 2,
      "modality": "RUNNING",
      "runType": "EASY",
      "exercises": [],
      "segments": [
        {
          "position": 1,
          "role": "WORK",
          "targetDistanceMeters": 8000,
          "targetPaceSecPerKmMin": 330,
          "targetPaceSecPerKmMax": 360,
          "notes": "Ritmo conversacional"
        }
      ]
    }
  ]
}
```

### Plano misto (força + corrida)

```json
{
  "name": "Semana mista",
  "workouts": [
    {
      "name": "Lower strength",
      "position": 1,
      "modality": "STRENGTH",
      "exercises": [
        {
          "exerciseId": "<uuid>",
          "position": 1,
          "plannedSets": [
            { "position": 1, "type": "WORK", "targetReps": 8, "targetLoadKg": 70 }
          ]
        }
      ],
      "segments": []
    },
    {
      "name": "Tempo 5k",
      "position": 2,
      "modality": "RUNNING",
      "runType": "TEMPO",
      "exercises": [],
      "segments": [
        {
          "position": 1,
          "role": "WARMUP",
          "targetDurationSeconds": 600
        },
        {
          "position": 2,
          "role": "WORK",
          "targetDistanceMeters": 5000,
          "targetPaceSecPerKmMin": 255,
          "targetPaceSecPerKmMax": 270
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

### Conversão de pace (referência rápida)

| Pace | `targetPaceSecPerKm` |
|---|---|
| 3:30/km | 210 |
| 4:00/km | 240 |
| 4:30/km | 270 |
| 5:00/km | 300 |
| 5:30/km | 330 |
| 6:00/km | 360 |

---

## 5. Execução offline (força)

### Offline package

`GET /v1/me/workouts/{workoutId}/offline-package`

Para RUNNING: use `workout.segments` na UI; **não** monte submit de sessão de corrida.

### Submit de sessão (STRENGTH)

`POST /v1/me/workout-sessions`

```json
{
  "id": "<uuid-v4-gerado-no-cliente>",
  "workoutId": "<workout-id>",
  "routineId": "<routine-id>",
  "routineRevision": 1,
  "startedAt": "2026-12-08T10:00:00.000Z",
  "finishedAt": "2026-12-08T11:00:00.000Z",
  "feedback": "Boa sessão",
  "exercises": [
    {
      "id": "<uuid-v4>",
      "exerciseId": "<exercise-id>",
      "position": 1,
      "sets": [
        {
          "id": "<uuid-v4>",
          "plannedSetId": "<planned-set-id>",
          "position": 1,
          "type": "WORK",
          "reps": 8,
          "loadKg": 80,
          "durationSeconds": null,
          "notes": null,
          "completedAt": "2026-12-08T10:15:00.000Z"
        }
      ]
    }
  ]
}
```

Replay idempotente: reenvie **o mesmo JSON** com os mesmos UUIDs.

### Patch de sessão

`PATCH /v1/me/workout-sessions/{sessionId}`

```json
{
  "feedback": "Ajuste pós-treino",
  "finishedAt": "2026-12-08T11:05:00.000Z"
}
```

---

## 6. Share público

### Criar link

`POST /v1/routines/{routineId}/share-links`

```json
{
  "expiresInHours": 168
}
```

Guarde `token`. Público: `GET /v1/public/routines/{token}`.

---

## 7. Health metrics (batch)

`POST /v1/me/health-metrics/batch`

```json
{
  "items": [
    {
      "type": "HEART_RATE",
      "value": 150,
      "unit": "bpm",
      "recordedAt": "2026-12-08T10:20:00.000Z",
      "source": "APPLE_WATCH",
      "sessionId": "<session-id-opcional>",
      "rawRef": "client-unique-ref-1"
    }
  ]
}
```

---

## 8. Chat

### Abrir thread (personal)

`POST /v1/students/{studentId}/chat/thread` — body `{}`

### Enviar mensagem

`POST /v1/chat/threads/{threadId}/messages`

```json
{
  "body": "Como foi o longão de domingo?"
}
```

---

## 9. Checklist de validação (corrida)

Antes de `POST`/`PUT` RUNNING, o agente deve garantir:

- [ ] `modality === "RUNNING"`
- [ ] `runType` presente
- [ ] `exercises` é `[]`
- [ ] `segments.length >= 1`
- [ ] `REPEAT_GROUP` tem `repeatCount >= 2` e `children` não vazio
- [ ] filhos de grupo são folhas (sem outro `REPEAT_GROUP`)
- [ ] folhas têm distância **ou** duração **ou** pace **ou** notes
- [ ] se min e max de pace: `min <= max`
- [ ] no PUT: `baseRevision` atual + `id`s a preservar
