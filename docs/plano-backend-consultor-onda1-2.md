# Plano backend — corte do consultor (Onda 1 + Onda 2)

**Data:** 2026-12-12  
**Escopo:** só API (`apps/api`). Entrega tipada para o frontend vem **depois**, quando estes itens estiverem estáveis.  
**Referência de produto:** análise do consultor + corte ~35% (sem Garmin/Coros/nutrição/IA/WhatsApp API).

---

## Contexto vs estado atual

Muita coisa do brief original do bot **já existe**. Este plano lista só o gap real e o que fica operacional (dados), para não reinventar Studio nem BE-5.

| Item do brief | Estado no repo (2026-12-12) | Ação |
|---|---|---|
| BE-5 perfil/CREF/senha | Pronto (`PATCH /me`, `POST /auth/password/change`) | **Não fazer** no backend |
| Studio (escopos exercício/modelo) | Pronto (`studioId`, ADR 0004) | Não remodelar; só respeitar nos novos endpoints |
| Biblioteca: busca normalizada + dedupe | Pronto (`nameNormalized`, `dedupeGlobalExercises`, `scope`) | Gap: filtro `hasMedia` + auditoria de **dados** |
| Templates pessoais / studio + copy/apply | Pronto | Gap: templates **sistema** (`isSystem`) + duplicar **treino** no mesmo plano |
| `lastWorkoutAt` / `daysSinceLastWorkout` / push `parado` | Pronto (usa `finishedAt` da sessão) | Gap: resumo da carteira + lista de alertas |
| Histórico por exercício / sessões | Pronto (rotas separadas) | Gap: timeline unificada na ficha |
| WhatsApp 1-clique | Campo `whatsapp` no vínculo | Só FE; backend já devolve o número |
| Offline timestamp | API aceita `startedAt`/`finishedAt` do cliente | Só garantir app manda data real (fora deste plano) |

**Sequência com Studio:** backend de Studio já entregue. Onda 1/2 **não** espera Studio; novos recursos devem funcionar para personal solo e, quando houver unidade, respeitar `studioId` / vínculo via studio.

---

## Onda 1 · P0

### BE-1 — Biblioteca (gap fino + operação)

**Código**
- Expor `origin`: `SYSTEM` | `PERSONAL` | `STUDIO` na serialização do exercício (além de `isGlobal`).
- Query `hasMedia=true|false` em `GET /exercises` (mídia ACTIVE purpose EXERCISE **ou** `videoUrl`).

**Operação (fora de PR de feature, mas bloqueia confiança)**
- Rodar `dedupeGlobalExercises` em produção se ainda houver colisões.
- Auditar mídias com imagem errada: desassociar ou substituir; nunca deixar mídia de outro movimento.
- Conferir `license` / `source` nas assets globais.

**Aceite**
- Busca `agachamento` / `Agachamento` → um canônico global.
- Exercício sem mídia válida → `media: []` e sem `videoUrl` enganoso; FE mostra estado neutro.

### BE-2 — Templates Movy + reaproveitamento rápido

**Schema**
- `Routine.isSystem Boolean @default(false)` (só faz sentido com `kind=TEMPLATE`).

**API**
- `GET /me/routine-templates?scope=all|system|mine|studio` (default `all`).
  - `system`: `isSystem=true`
  - `mine`: autor + `studioId=null` + `isSystem=false`
  - `studio`: templates das unidades do membro (exige ou usa `studioId` como hoje)
  - `all`: união (sistema + meus + studios)
- `POST /routine-templates/:id/apply` e leitura/cópia: aceitam template `isSystem` (somente leitura).
- `PATCH` / `DELETE` de template `isSystem` → `403`.
- `POST /routines/:routineId/workouts/:workoutId/duplicate` — clona o treino para o final do **mesmo** plano (novo UUID, position = max+1, nome `"X (cópia)"` se não vier `name`). Incrementa `revision`.
- Reaproveitar último plano do aluno: já coberto por `POST /routines/:id/copy` com `targetTraineeId` / copy no mesmo aluno; documentar no contrato de entrega FE.

**Seed**
- Usuário sistema fixo (DISABLED) + 2–3 templates `isSystem` (ex.: Hipertrofia A/B enxuto, Iniciante full-body) usando exercícios globais do seed.

**Aceite**
- Personal aplica modelo Movy em aluno com vínculo ativo → `ASSIGNED` `DRAFT` independente.
- Duplicar Treino A → Treino B no mesmo plano sem apagar histórico de sessões.

---

## Onda 2 · P1

### BE-3 — Carteira / alertas (`GET /me/portfolio`)

**Resposta (conceito)**

```ts
{
  inactivityDaysThreshold: 7,
  totals: {
    active: number;           // vínculos ACTIVE
    stalled: number;          // ACTIVE com lastWorkout há >= 7 dias OU nunca treinou
    withoutActivePlan: number; // ACTIVE sem rotina ASSIGNED ACTIVE
    adherence7dPercent: number | null;  // % alunos ACTIVE que treinaram nos últimos 7d
    adherence30dPercent: number | null;
  },
  alerts: Array<{
    studentId: string;
    name: string;
    whatsapp: string | null;
    kind: 'INACTIVE' | 'NO_ACTIVE_PLAN';
    lastWorkoutAt: string | null;      // ISO finishedAt
    daysSinceLastWorkout: number | null;
  }>
}
```

**Regras**
- Só alunos com vínculo **ACTIVE** com o personal (inclui acesso via studio nas asserts existentes).
- Inatividade usa **`finishedAt`** da sessão (não `createdAt` do sync).
- `stalled` ≠ dashboard studio atual (`active - trainedToday`). Aqui é regra de **7 dias**.
- Ordenação de alertas: `NO_ACTIVE_PLAN` primeiro, depois `INACTIVE` por `daysSinceLastWorkout` desc.
- Limite inicial de `alerts`: 50 (sem cursor nesta v1).

**Aceite**
- Aluno sem sessão há 7+ dias aparece em `alerts` com `kind=INACTIVE`.
- Sessão offline sincronizada depois com `finishedAt` recente remove o alerta.

### BE-4 — Timeline na ficha (`GET /students/:id/timeline`)

**Query:** `periodDays=30|90|180` (default 90), `limit`, `cursor`.

**Itens unificados (ordenado por `occurredAt` desc)**
- `WORKOUT_SESSION` — musculação/corrida concluída (`finishedAt`, modality, feedback, effort)
- `PLAN_ACTIVATED` — rotina ASSIGNED passou a ACTIVE (`updatedAt` no activate; se não houver audit, usar `createdAt` da rotina ACTIVE + eventos de archive quando disponível)
- Feedback já vem dentro de `WORKOUT_SESSION` quando `feedback` não nulo (não duplicar tipo só de feedback)

**Aceite**
- Uma chamada paginada; personal sem vínculo → `404`.
- Datas de sessão = execução real.

---

## Critérios gerais (todas as ondas)

1. Personal não lê/clona/alerta aluno sem vínculo ativo (ou regra studio equivalente).
2. Mesclar exercício / clonar plano / duplicar treino **nunca** altera sessões finalizadas.
3. Busca de exercício normalizada sem duplicata canônica ativa.
4. Sem endpoints de Garmin, Coros, nutrição, WhatsApp Business ou IA neste plano.

---

## Status da implementação (2026-12-12)

| Item | Status |
|---|---|
| Schema `isSystem` + migration | Feito |
| Templates scope + apply/guards + seed (2 modelos Movy) | Feito |
| `POST /routines/:routineId/workouts/:workoutId/duplicate` | Feito |
| `origin` + `hasMedia` em exercícios | Feito |
| `GET /me/portfolio` | Feito |
| `GET /students/:id/timeline` | Feito |
| Types em `contrato-frontend-v1.types.ts` + catálogo | Feito |
| Auditoria operacional de mídias erradas em prod | Pendente (dados) |
| Doc de entrega FE (fluxos/ACE) | Feito — `docs/entrega-frontend-consultor-onda1-2.md` |
| E2E portfolio / templates / timeline | `apps/api/test/consultor-onda.e2e-spec.ts` |

---

## Explicitamente fora

- Automação WhatsApp / Meta API  
- Wearables além do Strava já existente  
- Nutrição / Erick  
- Motor de IA  
- Drag-and-drop / editor FE  
- Reescrever permissões Studio  
- BE-5 (já entregue)
