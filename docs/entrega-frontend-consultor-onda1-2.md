# Entrega backend → Frontend — Consultor Onda 1 + Onda 2

**Data:** 2026-12-12  
**API:** `https://movy-api.vercel.app/v1` (produção)  
**Contrato tipado:** [`contrato-frontend-v1.types.ts`](./contrato-frontend-v1.types.ts)  
**Contrato completo:** [`contrato-frontend-v1.md`](./contrato-frontend-v1.md)  
**Plano backend:** [`plano-backend-consultor-onda1-2.md`](./plano-backend-consultor-onda1-2.md)  
**Entrega relacionada:** [`entrega-frontend-fase0-studio.md`](./entrega-frontend-fase0-studio.md) (perfil/senha + Studio)

Escopo desta entrega: destravar **biblioteca confiável**, **montagem rápida com modelos Movy**, **Início acionável** e **ficha com timeline**. Sem wearables, nutrição, WhatsApp Business API ou IA.

Diretriz de UI: manter a estética limpa atual. Reduzir cliques e estados enganosos — não construir BI, CRM nem drag-and-drop.

Base path: `/v1`. Todas as rotas abaixo exigem `Authorization: Bearer <accessToken>`.

---

## 1. O que mudou (resumo)

### Onda 1 · P0

| Capacidade | Endpoint / campo | Status |
|---|---|---|
| Origem do exercício | `ExerciseView.origin` = `SYSTEM` \| `PERSONAL` \| `STUDIO` | Novo |
| Filtro com/sem mídia | `GET /exercises?hasMedia=true\|false` | Novo |
| Modelos da Movy | `GET /me/routine-templates?scope=system` + `isSystem` | Novo |
| Escopo de modelos | `scope=all\|system\|mine\|studio` | Novo |
| Duplicar treino no plano | `POST /routines/{routineId}/workouts/{workoutId}/duplicate` | Novo |
| Aplicar modelo Movy | `POST /routine-templates/{id}/apply` (já existia; agora aceita `isSystem`) | Estendido |

### Onda 2 · P1

| Capacidade | Endpoint | Status |
|---|---|---|
| Saúde da carteira + alertas | `GET /me/portfolio` | Novo |
| Timeline unificada do aluno | `GET /students/{id}/timeline` | Novo |

### Já pronto (não reinventar)

| Capacidade | Onde |
|---|---|
| Perfil / CREF / troca de senha | Ver entrega Fase 0 |
| Copiar plano / salvar como modelo / copiar para aluno | `POST /routines/{id}/copy` |
| `lastWorkoutAt` / `daysSinceLastWorkout` | `GET /students` e `GET /students/{id}` |
| Campo WhatsApp do aluno | vínculo (`whatsapp` E.164) |
| Studio | entrega Studio separada |

---

## 2. Onda 1 — Biblioteca de exercícios

### 2.1 `GET /exercises`

Query (além do que já existia):

| Parâmetro | Tipo | Regras |
|---|---|---|
| `scope` | enum | `all` (padrão), `global`, `mine`, `studio` |
| `studioId` | uuid | obrigatório se `scope=studio` |
| `hasMedia` | boolean | `true` = tem mídia ACTIVE ou `videoUrl`; `false` = sem os dois |
| `q`, `category`, `exerciseType`, `muscle`, `limit`, `cursor` | — | iguais ao contrato atual |

Cada item inclui:

```ts
{
  id: string;
  ownerId: string | null;
  studioId: string | null;
  isGlobal: boolean;
  origin: 'SYSTEM' | 'PERSONAL' | 'STUDIO';
  name: string;
  // ...
  media: Array<{ id; mimeType; byteSize; position; source; license; attribution }>;
  videoUrl: string | null;
}
```

**UI sugerida**

1. Ativar rota `/exercicios` no painel (hoje 404 no front).
2. Filtros: modalidade/tipo, grupo muscular, “Meus exercícios” (`scope=mine`), opcional “Só com mídia”.
3. Sem mídia válida → estado neutro limpo (nunca placeholder de outro exercício).
4. Criar exercício próprio a partir da biblioteca e do editor (`POST /exercises`).

---

## 3. Onda 1 — Templates e montagem rápida

### 3.1 `GET /me/routine-templates` — Bearer + `PERSONAL`

| Query | Valores | Comportamento |
|---|---|---|
| `scope` | `all` (padrão) | Movy + meus + studios do membro |
| | `system` | só `isSystem=true` (Modelos da Movy) |
| | `mine` | autor + sem studio + não sistema |
| | `studio` | bibliotecas das unidades; opcional `studioId` |
| `status`, `limit`, `cursor` | — | iguais ao contrato atual |

**Resposta:** `PaginatedResponse<RoutineSummary>` com `isSystem: boolean`.

### 3.2 Aplicar / proteger modelos Movy

```http
POST /v1/routine-templates/{id}/apply
{ "traineeId": "<uuid>", "name": "opcional" }
```

- Funciona para templates `isSystem` e do próprio personal/studio.
- `PATCH` / `DELETE` em `isSystem` → `403 FORBIDDEN`.
- `PUT` / duplicate workout em template sistema → `403` (aplicar ou copiar antes).

### 3.3 Reaproveitar plano existente

Já coberto:

```http
POST /v1/routines/{id}/copy
{ "targetTraineeId": "<aluno>" }   // clona para o aluno (DRAFT)
{ "asTemplate": true, "name": "..." } // salva como meu modelo
{}                                 // duplica no mesmo trainee
```

Fluxo “Reaproveitar treino anterior do aluno”: listar `GET /students/{id}/routines`, escolher um, `copy` (mesmo aluno ou `targetTraineeId`).

### 3.4 `POST /routines/{routineId}/workouts/{workoutId}/duplicate`

```http
POST /v1/routines/{routineId}/workouts/{workoutId}/duplicate
Content-Type: application/json

{ "name": "Treino B" }   // opcional; default "<nome> (cópia)"
```

**Resposta 201:** `RoutineDetail` completo; `revision` incrementada; treino anexado no final (`position = max+1`).  
Sessões já finalizadas **não** são alteradas.

**UI sugerida ao “Montar treino”**

1. Do zero  
2. A partir de um modelo → abas/seções **Modelos da Movy** (`scope=system`) e **Meus modelos** (`scope=mine`)  
3. Reaproveitar treino/plano anterior do aluno  

No editor: “Duplicar treino” (endpoint acima) e reordenação por subir/descer (**sem** drag-and-drop nesta etapa).

---

## 4. Onda 2 — Início acionável

### 4.1 `GET /me/portfolio` — Bearer + `PERSONAL`

```ts
{
  inactivityDaysThreshold: 7,
  totals: {
    active: number;
    stalled: number;              // ACTIVE sem treino há >= 7 dias OU nunca
    withoutActivePlan: number;    // ACTIVE sem rotina ASSIGNED ACTIVE
    adherence7dPercent: number | null;   // % que treinaram nos últimos 7d
    adherence30dPercent: number | null;
  },
  alerts: Array<{
    studentId: string;
    name: string;
    whatsapp: string | null;
    kind: 'INACTIVE' | 'NO_ACTIVE_PLAN';
    lastWorkoutAt: string | null;       // ISO finishedAt
    daysSinceLastWorkout: number | null;
  }>  // máx. 50; NO_ACTIVE_PLAN primeiro, depois INACTIVE por dias desc
}
```

**Regras importantes**

- Só vínculos `ACTIVE` do personal.
- Inatividade usa **`finishedAt`** da sessão (não a data de sync).
- `stalled` aqui **≠** `stalled` do dashboard Studio (`active - trainedToday`). Não misturar.

**UI sugerida — Início**

1. Quatro indicadores: Alunos ativos · Adesão da semana % · Parados 7+ dias · Sem plano ativo.  
2. Lista **Precisam de atenção** a partir de `alerts`.  
3. Ações por item: abrir ficha · **Enviar lembrete no WhatsApp** via `https://wa.me/<digits>?text=...` (mensagem pré-preenchida editável).  
4. Sem `whatsapp` → CTA para completar cadastro (`PATCH /students/{id}`).

---

## 5. Onda 2 — Ficha do aluno + navegação

### 5.1 `GET /students/{id}/timeline` — Bearer + `PERSONAL`

| Query | Valores | Default |
|---|---|---|
| `periodDays` | `30` \| `90` \| `180` | `90` |
| `limit`, `cursor` | paginação | 20 |

```ts
{
  periodDays: 30 | 90 | 180;
  items: Array<
    | {
        type: 'WORKOUT_SESSION';
        id: string;
        occurredAt: string;      // finishedAt
        modality: string;
        workoutName: string;
        feedback: string | null;
        effortRating: number | null;
        startedAt: string;
        finishedAt: string;
      }
    | {
        type: 'PLAN_ACTIVATED';
        id: string;
        occurredAt: string;      // updatedAt da rotina ACTIVE
        routineId: string;
        routineName: string;
        revision: number;
      }
  >;
  nextCursor: string | null;
}
```

Sem vínculo → `404 NOT_FOUND`.

**UI sugerida**

- Linha do tempo com filtro 30/90/180.  
- Selo discreto Ativo / Parado há X dias (`daysSinceLastWorkout` do `GET /students/{id}`).  
- Navegação: Início → Alunos → Ficha → Montar treino → Biblioteca → Modelos (sem 404).  
- Perfil/CREF/senha: ver entrega Fase 0 (APIs já prontas).

### 5.2 App do aluno (Expo) — reflexo mínimo

1. Biblioteca atualizada (sem mídia errada / duplicados) na execução, inclusive cache offline.  
2. Sync offline deve enviar `startedAt` / `finishedAt` **reais** da conclusão (já suportado pela API).  
3. Sem telas novas complexas nesta rodada.

---

## 6. Impacto nas telas

| Tela / fluxo | O que fazer |
|---|---|
| `/exercicios` | Criar rota; consumir `GET /exercises` + `origin` / `hasMedia` |
| Montar treino | Três pontos de partida; Modelos Movy vs Meus |
| Editor de plano | Botão duplicar treino → `.../workouts/{id}/duplicate` |
| Início | `GET /me/portfolio` + wa.me 1-clique |
| Ficha do aluno | `GET /students/{id}/timeline` |
| `/perfil` | Ligar Fase 0 (não depende desta entrega) |
| Studio | Independente; não usar `dashboard.stalled` como “parado 7d” |

---

## 7. Erros comuns

| Situação | Código |
|---|---|
| Template sistema: rename/delete/edit | `403 FORBIDDEN` |
| Template/aluno/treino sem acesso | `404 NOT_FOUND` |
| `scope=studio` sem `studioId` válido | `404` / `400 VALIDATION_ERROR` |
| Apply sem vínculo ativo | erro de vínculo (`403` / `404` conforme assert) |

Envelope padrão inalterado (`error.code`, `message`, `requestId`).

---

## 8. Explicitamente fora desta entrega (front)

1. Garmin / Coros / natação / telas de wearable  
2. Nutrição (Erick)  
3. Automação WhatsApp / API Meta  
4. Chat ou painel de IA  
5. Drag-and-drop complexo no editor  

---

## 9. Ordem sugerida de integração no front

1. Biblioteca (`/exercicios` + filtros + estado sem mídia)  
2. Modelos Movy + apply + duplicar treino no editor  
3. Início com `GET /me/portfolio` + wa.me  
4. Timeline na ficha  
5. App: cache de mídia + timestamps offline  

---

## 10. Checklist de aceite (frontend)

- [ ] Personal monta treino a partir de modelo Movy ou plano anterior do aluno em &lt; 1 min  
- [ ] Busca de exercício sem duplicata canônica; sem foto de outra modalidade  
- [ ] Início lista parados 7+ dias e sem plano, com ficha e WhatsApp (ou CTA de cadastro)  
- [ ] Menus principais sem 404; loading / vazio / erro claros  
- [ ] App conclui offline e sincroniza com data real; mídia correta ou estado limpo  
- [ ] Template Movy não é editável/apagável no painel  

---

## 11. Referências rápidas

| Recurso | Onde |
|---|---|
| Tipos | `PortfolioResponse`, `StudentTimelineResponse`, `ExerciseOrigin`, `RoutineSummary.isSystem` em `contrato-frontend-v1.types.ts` |
| Swagger local | `http://localhost:4000/v1/docs` |
| Swagger prod | `https://movy-api.vercel.app/v1/docs` |
| Plano backend | `docs/plano-backend-consultor-onda1-2.md` |

Dúvidas de payload: OpenAPI/Swagger + types como fonte de verdade.
