# Spec frontend — Check rápido de conclusão de treino

**Produto:** Movy  
**Data:** 2026-12-09  
**Status:** API disponível

## Objetivo

Permitir que **aluno** e **personal** marquem treinos de **musculação** e **corrida** como concluídos com **1 toque**, sem séries/pace. Detalhamento virá depois de dispositivos/apps.

## Endpoints

| Quem | Método | Path |
|---|---|---|
| Aluno | POST | `/me/workout-completions` |
| Aluno | DELETE | `/me/workout-completions/:id` |
| Personal | POST | `/students/:id/workout-completions` |
| Personal | DELETE | `/students/:studentId/workout-completions/:id` |

### Body (POST)

```json
{
  "workoutId": "<uuid>",
  "completedOn": "2026-12-11",
  "notes": "opcional"
}
```

- `completedOn`: dia civil `YYYY-MM-DD`
- Idempotente: mesmo aluno + treino + dia → atualiza e devolve o mesmo registro
- Só rotinas `ACTIVE` / `ASSIGNED` acessíveis ao ator

### Resposta

```json
{
  "id": "<uuid>",
  "traineeId": "<uuid>",
  "workoutId": "<uuid>",
  "workoutName": "Push",
  "modality": "STRENGTH",
  "completedOn": "2026-12-11",
  "markedById": "<uuid>",
  "notes": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

## Calendário (`GET /me/calendar`)

Em `proposedWorkouts[]`:

| Campo | Significado |
|---|---|
| `isCompleted` | Check rápido **ou** sessão detalhada naquele dia |
| `hasDetailedSession` | Existe `WorkoutSession` detalhada no dia |
| `completionId` | ID do check rápido (se houver) — usar no DELETE |
| `hasCompletedStrengthSession` | legado; preferir `isCompleted` |

UI: toggle “Concluído” em musculação e corrida; se `completionId`, DELETE para desmarcar.

## Aceite

1. Aluno marca STRENGTH e RUNNING.
2. Personal marca pelo aluno vinculado.
3. Calendário reflete `isCompleted` nos dois.
4. Desmarcar remove o check; sessão detalhada futura permanece independente.
