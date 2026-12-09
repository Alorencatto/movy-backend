# Spec frontend — Calendário híbrido do personal

**Produto:** Movy  
**Audiência:** time de frontend (área do personal)  
**API:** Movy `/v1` — ver [`contrato-frontend-v1.md`](./contrato-frontend-v1.md)  
**Data:** 2026-12-09  
**Status:** pronta para implementação UI (API disponível)

---

## 1. Objetivo

Dar ao personal uma **agenda unificada** com:

1. **Aulas presenciais** — compromissos que ele cria/edita/cancela (aluno + horário + status).
2. **Treinos propostos do plano** — workouts de rotinas `ACTIVE` com `scheduledDate` ou `scheduledWeekday`, só leitura nesta tela.

Não misturar os dois conceitos no mesmo card: são tipos de evento diferentes.

---

## 2. Superfície principal

### Vista

- Calendário **mensal** (default) e/ou **semana**.
- Timezone: usar `timezone` da resposta de `GET /me/calendar` (hoje default do personal = `America/Sao_Paulo`).
- Ao mudar mês/semana, chamar de novo `GET /me/calendar?from=&to=` com janela ≤ **62 dias**.

### Dia selecionado

Lista em duas seções:

| Seção | Fonte | Ações |
|---|---|---|
| Aulas presenciais | `days[].inPersonClasses` | criar / editar / concluir / no-show / cancelar |
| Treinos propostos | `days[].proposedWorkouts` | check concluído (STRENGTH/RUNNING); abrir aluno / rotina; se `hasDetailedSession`, link para sessão |

Badge de modalidade nos propostos: **Musculação** vs **Corrida** (+ `runType`).

---

## 3. Endpoints

| Uso | Método | Path |
|---|---|---|
| Agenda agregada | GET | `/me/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` |
| Criar aula | POST | `/me/in-person-classes` |
| Listar aulas | GET | `/me/in-person-classes?from&to&studentId?&status?` |
| Detalhe | GET | `/me/in-person-classes/:id` |
| Editar | PATCH | `/me/in-person-classes/:id` |
| Cancelar | DELETE | `/me/in-person-classes/:id` → `CANCELLED` (idempotente) |

Papel: **PERSONAL**. Aluno sem vínculo → `404` na criação.

### Criar aula (body)

```json
{
  "studentId": "<uuid>",
  "startsAt": "2026-12-10T17:00:00.000Z",
  "endsAt": "2026-12-10T18:00:00.000Z",
  "title": "Aula presencial",
  "location": "Studio A",
  "notes": null
}
```

Regras UI: aluno obrigatório (picker de vinculados); `endsAt > startsAt`; duração ≤ 8h.

### Status da aula

| Status | Uso na UI |
|---|---|
| `SCHEDULED` | Default / agendada |
| `COMPLETED` | Aula realizada |
| `NO_SHOW` | Aluno faltou |
| `CANCELLED` | Cancelada (via DELETE ou PATCH); some do calendário agregado |

O calendário agregado **omite** `CANCELLED`. A listagem CRUD ainda pode filtrar por `status`.

---

## 4. Treinos propostos (somente leitura)

Vêm do plano, não são aulas.

- `scheduleSource: "DATE"` → data fixa (`scheduledDate`).
- `scheduleSource: "WEEKDAY"` → recorrência semanal (`scheduledWeekday`).
- Musculação **sem** agenda **não** aparece.
- `isCompleted`: check rápido **ou** sessão detalhada naquele dia (força e corrida).
- `completionId`: usar em DELETE para desmarcar o check.
- `hasDetailedSession`: existe execução detalhada (séries/pace) no dia.

**Check rápido:** ver [`spec-front-workout-completions-v1.md`](./spec-front-workout-completions-v1.md).

Copy: “Treino do plano” / “Proposto”, nunca “aula”.

Deep-links sugeridos:

- aluno → tela do aluno
- rotina → `GET /routines/{routineId}` / editor
- execução detalhada → sessões do aluno quando `hasDetailedSession`

---

## 5. Empty states e erros

| Situação | UI |
|---|---|
| Dia sem eventos | “Nenhuma aula nem treino agendado” + CTA “Agendar aula” |
| Só propostos | Mostrar seção de aulas vazia com CTA |
| Janela > 62 dias | Evitar na UI; API retorna `400 VALIDATION_ERROR` |
| Vínculo encerrado | `404` ao criar/editar aluno |

---

## 6. Critérios de aceite

1. Personal vê, por dia, aulas presenciais e treinos propostos separados.
2. Consegue criar, editar status (`COMPLETED`/`NO_SHOW`) e cancelar aula.
3. Treino `STRENGTH` sem agenda não aparece; com `scheduledWeekday`/`scheduledDate` aparece.
4. Corrida agendada aparece com badge de corrida.
5. Cancelar aula remove do calendário agregado; DELETE repetido não quebra.
6. Não existe fluxo de “aula” para o papel aluno nesta versão.

---

## 7. Referências

- Contrato: [`contrato-frontend-v1.md`](./contrato-frontend-v1.md)
- Tipos: [`contrato-frontend-v1.types.ts`](./contrato-frontend-v1.types.ts)
- Spec acompanhamento: [`spec-front-acompanhamento-prescricao-v1.md`](./spec-front-acompanhamento-prescricao-v1.md)
