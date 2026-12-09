# ADR-0002: Prescrição de treinos de corrida via segmentos

Status: Aceita  
Data: 2026-12-08

## Contexto

O domínio de rotinas cobria apenas musculação (`Workout → WorkoutExercise → PlannedSet` com reps/carga/tempo). O produto precisa montar e atribuir treinos de corrida (easy, tempo, intervalado, longão) com alvos de distância, duração e pace, inclusive estruturas como `5×(1000 m + 2 min)`.

Execução registrada (pace realizado, GPS, Strava) fica fora deste ciclo.

## Decisão

1. **Mesma hierarquia de rotina** — `Routine → Workout` continua único. Um plano pode misturar dias `STRENGTH` e `RUNNING`.
2. **`Workout.modality`** — `STRENGTH` (default) ou `RUNNING`.
3. **`Workout.runType`** — obrigatório em `RUNNING`: `EASY | TEMPO | INTERVAL | LONG | RECOVERY | CUSTOM`.
4. **Segmentos em vez de séries** — modelo `WorkoutSegment` sob o workout:
   - papéis folha: `WARMUP | WORK | RECOVERY | COOLDOWN`;
   - `REPEAT_GROUP` com `repeatCount ≥ 2` e filhos folha (profundidade máxima 1);
   - alvos opcionais: `targetDistanceMeters`, `targetDurationSeconds`, `targetPaceSecPerKmMin/Max`, `notes`.
5. **Mutuamente exclusivo** — `STRENGTH` usa `exercises`/`plannedSets` e `segments` vazio; `RUNNING` usa `segments` não vazio e `exercises` vazio.
6. **Catálogo** — `ExerciseType.DISTANCE` e seed global de `Corrida` / `Trote` (rótulos futuros; a prescrição RUNNING não exige `WorkoutExercise`).
7. **API** — reutilizar create/replace/copy/activate/share/offline-package; upsert preserva IDs de segmentos como no grafo de força.
8. **Índices únicos** — unicidade de posição entre irmãos via índices parciais SQL (`parent_id IS NULL` vs `IS NOT NULL`), por causa da semântica de `NULL` no PostgreSQL.

## Consequências

- Frontend monta intervalados com a mesma API de rotinas; listagens e offline-package expõem `modality`, `runType` e `segments`.
- Sessões de execução de corrida / Strava poderão mapear activity → sessão sem redesenhar a árvore de prescrição.
- Validação de coerência `exerciseType` × campos de força permanece pendente; corrida tem validação própria de segmentos no service.
