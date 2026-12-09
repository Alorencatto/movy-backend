# Spec frontend — Acompanhamento do personal + prescrição por modalidade

**Produto:** Movy  
**Audiência:** time de frontend (área do personal e fluxos de plano)  
**API:** Movy `/v1` — ver [`contrato-frontend-v1.md`](./contrato-frontend-v1.md) e [`contrato-frontend-v1.types.ts`](./contrato-frontend-v1.types.ts)  
**Data:** 2026-12-09  
**Status:** pronta para implementação UI (sem mudança de backend obrigatória)

---

## 1. Objetivo

Substituir a tela/conceito de **“recorde de peso”** no acompanhamento do personal por uma **análise de execução por treino e por série** (musculação), usando os dados que a API já entrega.

Ao mesmo tempo, **separar de forma explícita** os fluxos de **musculação (`STRENGTH`)** e **corrida (`RUNNING`)** na prescrição e no acompanhamento — são produtos diferentes na UI, mesmo compartilhando `Routine → Workout`.

---

## 2. O que muda (resumo)

| Antes (evitar) | Depois (fazer) |
|---|---|
| Tela focada em “recorde” / PR de peso | Detalhe da **sessão concluída**: exercícios → séries realizadas |
| `lastLoad` tratado como recorde | `lastLoad` só como **“última carga”** (contexto de execução), nunca como PR |
| UI única para qualquer treino | Dois modos claros: **Musculação** vs **Corrida** |
| Agenda opcional/igual para os dois | **Corrida: agenda obrigatória**; **Musculação: sem agenda por padrão** (opcional) |

---

## 3. Princípios de produto

1. **Modalidade primeiro.** Em toda lista, card e formulário de workout, o front decide layout e validações por `modality`.
2. **Não inventar análise no backend.** Volume, aderência planejado×realizado, tendência etc. são calculados no cliente a partir de `WorkoutSessionView` / `load-evolution`.
3. **Não chamar de recorde.** Copy e componentes devem usar “última carga”, “carga da sessão”, “melhor carga no período” (só quando derivado de `load-evolution`), nunca “PR” / “recorde” salvo se o produto criar essa métrica depois.
4. **Corrida ainda é só prescrição.** Não há submit de sessão de corrida; o acompanhamento de corrida no personal mostra o **plano** (e status de agenda), não splits realizados.

---

## 4. Separação Musculação × Corrida

### 4.1 Matriz de comportamento

| Aspecto | Musculação (`STRENGTH`) | Corrida (`RUNNING`) |
|---|---|---|
| Conteúdo do workout | `exercises[]` + `plannedSets` | `segments[]` (+ `runType`) |
| Campos proibidos | `runType` null; `segments: []` | `exercises: []` |
| Agenda | **Opcional**; default = **sem agenda** (`scheduledDate` e `scheduledWeekday` = `null`) | **Obrigatória na UI**; personal/aluno deve escolher data **ou** dia da semana |
| Execução registrada | Sim — `POST /me/workout-sessions` | Não nesta versão |
| Acompanhamento personal | Sessões com séries + evolução de carga | Plano prescrito + calendário; empty state de execução |
| Empty state tipográfico | “Nenhuma sessão de musculação ainda” | “Corrida ainda sem registro de execução — acompanhe o plano agendado” |

### 4.2 Agenda (regras de UI + API)

API aceita agenda nos dois tipos, com exclusividade:

- `scheduledDate` (YYYY-MM-DD) **ou**
- `scheduledWeekday` (`MONDAY`…`SUNDAY`)
- Nunca os dois juntos → `400 VALIDATION_ERROR`

**Regras de produto no front:**

| Modalidade | Default no formulário | Validação ao salvar |
|---|---|---|
| `STRENGTH` | Sem programação (toggle “Agendar treino” **desligado**) | Agenda só se o usuário ligar o toggle e preencher um dos campos |
| `RUNNING` | Bloco de agenda **sempre visível e obrigatório** | Bloquear save se faltar `scheduledDate` **xor** `scheduledWeekday` |

Sugestão de UX do bloco de agenda (corrida):

- Segmented control: **Data específica** | **Dia da semana**
- Data: date picker → `scheduledDate`
- Dia: chips `Seg`…`Dom` → `scheduledWeekday`
- Helper: “Treinos de corrida entram na agenda do aluno.”

Musculação (quando toggle ligado): o mesmo controle, com copy “Opcional — use se quiser fixar este treino no calendário.”

### 4.3 Prescrição — fluxos separados

Na criação/edição de workout dentro da rotina:

1. **Passo 0 — escolher tipo** (se ainda não existe): “Musculação” | “Corrida”.  
   Após criado, **não** oferecer troca casual de `modality` (trocar limpa o grafo no backend). Se precisar trocar, confirmar destruição do conteúdo.
2. **Editor STRENGTH:** lista de exercícios, séries planejadas (`WORK` / `WARMUP` / `DROP`), reps/carga/tempo/descanso, notas; agenda opcional.
3. **Editor RUNNING:** `runType` (`EASY` | `TEMPO` | `INTERVAL` | `LONG` | `RECOVERY` | `CUSTOM`); árvore de segmentos (`WARMUP` / `WORK` / `RECOVERY` / `COOLDOWN` / `REPEAT_GROUP`); agenda obrigatória.

Na listagem da rotina, cards distintos:

- Badge **Musculação** vs **Corrida** (+ `runType` quando corrida).
- Linha de agenda: “Sem agenda” | “Toda terça” | “22/12/2026”.
- Corrida sem agenda válida: indicador de erro / incompleto (não ativar rotina se a UX exigir planos “prontos”).

### 4.4 Acompanhamento — abas / filtros

No perfil do aluno (área `PERSONAL`):

```text
[ Visão geral ]  [ Musculação ]  [ Corrida ]
```

- **Musculação:** histórico de sessões + detalhe série a série + evolução por exercício.
- **Corrida:** treinos prescritos da(s) rotina(s) `ACTIVE` com `modality: RUNNING`, ordenados por agenda; sem lista de sessões executadas (ainda).
- **Visão geral:** últimas sessões de força + próximos treinos de corrida agendados (leitura de rotina + `scheduled*`).

Filtrar no cliente por `modality` nos workouts das rotinas; sessões de força vêm de `GET /students/{id}/workout-sessions` (só força existe hoje).

---

## 5. Acompanhamento musculação — em vez do “recorde de peso”

### 5.1 Telas

#### A) Lista de sessões do aluno

- Fonte: `GET /v1/students/{studentId}/workout-sessions?limit=&cursor=`
- Cada item já traz `WorkoutSessionView` completo (exercícios + séries).
- Card sugerido:
  - `workoutNameSnapshot`
  - data (`startedAt` / duração = `finishedAt - startedAt`)
  - contagem: N exercícios · M séries
  - volume da sessão (soma no cliente: `Σ loadKg * reps` em séries `WORK`/`DROP` com ambos preenchidos)
  - preview do feedback (se houver)

**Não** destacar “recorde” nesta lista.

#### B) Detalhe da sessão (substitui a tela de recorde)

Entrada: tap no card da lista (usar o objeto já carregado; não há `GET /students/.../workout-sessions/:id` — a listagem já traz o detalhe).

Estrutura:

1. Cabeçalho: nome do treino, data/hora, duração, feedback.
2. Por exercício (`SessionExerciseView`), ordenado por `position`:
   - nome (`nameSnapshot`)
   - tabela/lista de séries (`SessionSetView`):
     | # | Tipo | Reps | Carga | Duração | Notas | Concluída |
     |---|---|---|---|---|---|---|
     | `position` | `WORK`/`WARMUP`/`DROP` | `reps` | `loadKg` | `durationSeconds` | `notes` | `completedAt` |
3. Ações secundárias por exercício:
   - “Ver evolução de carga” → tela C com esse `exerciseId`
4. Opcional: métricas de saúde da sessão  
   `GET /students/{id}/workout-sessions/{sessionId}/health-metrics/summary`

Comparação planejado × realizado (quando houver `plannedSetId`):

- Buscar o plano atual via rotina do aluno **não** é snapshot histórico completo; o snapshot confiável da execução é a própria sessão.
- Se a UI quiser comparar com o plano vigente, usar `GET /routines/{id}` / offline package do aluno só como “plano atual”, com disclaimer “plano pode ter mudado desde a sessão” (`routineRevision` na sessão ajuda).

#### C) Evolução de carga (por exercício) — não “recorde”

- Fonte personal:  
  `GET /v1/students/{studentId}/exercises/{exerciseId}/load-evolution?from=&to=&bucket=session|day|week`
- Resposta: `LoadEvolutionResponse` com pontos `bestLoadKg`, `bestReps`, `volumeKg`, `setsCount`.
- UI: gráfico de linha (melhor carga no bucket) + opcional barras de volume.
- Título: **“Evolução de carga”** / subtítulo com período.
- Evitar labels “PR”, “recorde pessoal”, “1RM”.

`lastLoad` (offline package / history do aluno) permanece útil **só na execução do aluno** (“última vez: 80 kg × 8”), não como hero do personal.

### 5.2 Cálculos no cliente (sugestão)

```ts
// Volume de uma sessão (kg·reps)
function sessionVolumeKg(session: WorkoutSessionView): number {
  return session.exercises.flatMap((e) => e.sets)
    .filter((s) => (s.type === 'WORK' || s.type === 'DROP') && s.loadKg != null && s.reps != null)
    .reduce((acc, s) => acc + Number(s.loadKg) * Number(s.reps), 0);
}

function setCount(session: WorkoutSessionView): number {
  return session.exercises.reduce((n, e) => n + e.sets.length, 0);
}
```

Outras métricas opcionais (todas client-side):

- Séries `WORK` vs `WARMUP` / `DROP`
- Carga máxima da sessão por exercício
- Tendência vs sessão anterior do mesmo `workoutId` (filtrar items já carregados)

### 5.3 Endpoints usados (personal)

| Uso | Método | Path |
|---|---|---|
| Sessões + séries | GET | `/students/{id}/workout-sessions` |
| Evolução | GET | `/students/{studentId}/exercises/{id}/load-evolution` |
| Health da sessão | GET | `/students/{id}/workout-sessions/{sessionId}/health-metrics` (+ `/summary`) |
| Plano / agenda corrida | GET | `/students/{id}/routines` → workouts `RUNNING` |
| Contexto aluno | GET | `/students/{id}` (`lastWorkoutAt`, `daysSinceLastWorkout`) |

Não usar (nesta tela do personal):

- `GET /me/exercises/{id}/history` — só do aluno autenticado
- Qualquer endpoint de “PR” — não existe

---

## 6. Acompanhamento corrida (escopo atual)

### 6.1 O que mostrar

Para cada workout `RUNNING` em rotinas `ACTIVE` do aluno (autor = personal):

- Nome, `runType`, agenda (`scheduledDate` / `scheduledWeekday`)
- Resumo dos segmentos (ex.: “Aquecimento 10 min · 5× (1 km + 2 min) · Desaquecimento”)
- Estado de calendário: “Hoje”, “Próxima terça”, “Em 22/12”, “Sem data” (este último não deve ocorrer se a validação de prescrição estiver correta)

### 6.2 O que não mostrar

- Histórico de pace/distância realizados
- Botão “ver sessão de corrida”
- Comparativo GPS/Strava

Empty state único e honesto: execução de corrida ainda não está na API.

---

## 7. Prescrição — checklist de implementação

### 7.1 Musculação

- [ ] Formulario default **sem** `scheduledDate` / `scheduledWeekday`
- [ ] Toggle opcional “Agendar”
- [ ] Editor de exercícios + `plannedSets` (descansos preferencialmente em `plannedSets[].restSeconds`)
- [ ] Em listas, badge Musculação; se sem agenda, texto secundário “Livre / sem dia fixo”

### 7.2 Corrida

- [ ] Exigir `runType`
- [ ] Exigir agenda (data xor weekday) antes de salvar
- [ ] Editor de segmentos + `REPEAT_GROUP` (1 nível)
- [ ] `exercises` sempre `[]` no payload
- [ ] Em listas, badge Corrida + `runType` + linha de agenda sempre preenchida

### 7.3 Rotina mista

Uma rotina **pode** misturar workouts STRENGTH e RUNNING (API permite). Na UI:

- Manter ordem por `position`
- Separar visualmente (ícone/cor/badge)
- Na ativação, validar no cliente: todo `RUNNING` tem agenda; avisar se STRENGTH ficou sem conteúdo

---

## 8. Copy (PT-BR)

| Contexto | Usar | Evitar |
|---|---|---|
| Última série registrada | “Última carga” | “Recorde”, “PR”, “melhor marca” |
| Tela de sessão | “Detalhe do treino” / “Séries realizadas” | “Recordes do aluno” |
| Gráfico | “Evolução de carga” | “Progressão de recordes” |
| STRENGTH sem agenda | “Sem dia fixo” | “Não agendado (erro)” |
| RUNNING | “Treino de corrida” + tipo | Tratar como exercício de musculação |
| RUNNING sem execução | “Plano prescrito — execução em breve” | “0 km corridos” como se fosse dado real |

---

## 9. Estados vazios e erros

| Situação | UI |
|---|---|
| Aluno sem sessões de força | Empty: “Quando o aluno concluir um treino de musculação, as séries aparecem aqui.” |
| Só planos de corrida | Aba Musculação vazia; aba Corrida com planos |
| `404` em sessões / evolução | Tratar como sem acesso ou vínculo encerrado (não “bug”) |
| Payload pesado na listagem | Paginar (`limit` 20); detalhe a partir do item já na memória; evitar `limit=100` sem necessidade |
| Corrida na lista de “executar” do aluno | Mostrar plano / offline-package; **não** oferecer fluxo de submit de séries |

---

## 10. Fora de escopo (esta spec)

- Endpoints novos de agregação, filtros por data/treino, ou `GET` de sessão do aluno para o personal
- PR / 1RM estimado no backend
- Submit / sync de execução de corrida (Strava, GPS, splits)
- Anamnese, cobrança, IA de prescrição

Se o front precisar de filtros server-side ou resumo leve na listagem, abrir pedido de API à parte (já listado como lacuna em `revisao-funcionalidades.md`).

---

## 11. Critérios de aceite

1. Na área do personal, **não existe** tela cujo foco seja “recorde de peso”.
2. Personal consegue abrir uma sessão do aluno e ver **cada série** (tipo, reps, carga, notas).
3. Personal consegue abrir **evolução de carga** por exercício com copy correta (não “recorde”).
4. Criar workout de **corrida** exige agenda; criar **musculação** nasce sem agenda.
5. UI de prescrição e de acompanhamento **separa** claramente corrida e musculação (navegação, badges, editores, empty states).
6. Nenhum fluxo de UI tenta registrar sessão de corrida nesta versão.

---

## 12. Referências

- Contrato: [`docs/contrato-frontend-v1.md`](./contrato-frontend-v1.md)
- Tipos: [`docs/contrato-frontend-v1.types.ts`](./contrato-frontend-v1.types.ts)
- ADR corrida: [`docs/decisions/0002-running-workout-segments.md`](./decisions/0002-running-workout-segments.md)
- Manual API: [`docs/agent/movy-api-especialista.md`](./agent/movy-api-especialista.md)
