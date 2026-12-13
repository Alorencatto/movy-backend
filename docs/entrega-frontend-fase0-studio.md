# Entrega backend → Frontend — Fase 0 (base) + Modo Studio

**Data:** 2026-12-12  
**API:** `https://movy-api.vercel.app/v1` (produção)  
**Contrato tipado:** [`contrato-frontend-v1.types.ts`](./contrato-frontend-v1.types.ts)  
**Contrato completo:** [`contrato-frontend-v1.md`](./contrato-frontend-v1.md)  
**ADR Studio:** [`decisions/0004-studio-mode.md`](./decisions/0004-studio-mode.md)

Esta entrega fecha acabamentos do painel atual e libera a camada **Studio** (equipes de personais). O fluxo **personal solo** continua válido e inalterado se o usuário não criar studio.

---

## 1. O que mudou (resumo)

### Fase 0 — base do painel

| Capacidade | Endpoint | Status |
|---|---|---|
| Editar nome / timezone / CREF | `PATCH /me` | Novo / pronto |
| Ler perfil com `timezone` e `cref` | `GET /me` | Campos novos |
| Troca de senha logado | `POST /auth/password/change` | Novo / pronto |

### Fase 1 — Studio

| Capacidade | Status |
|---|---|
| Criar studio, membros, papéis | Pronto |
| Alunos da unidade + coach responsável | Pronto |
| COACH vê só os alunos dele | Pronto |
| OWNER/ADMIN veem todos | Pronto |
| Dashboard consolidado | Pronto |
| Migrar alunos do personal → studio | Pronto |
| Exercícios e modelos da unidade (`studioId`) | Pronto |
| Turmas em grupo / cobrança / catraca | **Fora do escopo** |

---

## 2. Fase 0 — Perfil e senha

Base path: `/v1`. Todas as rotas abaixo exigem `Authorization: Bearer <accessToken>`.

### 2.1 `GET /me`

Resposta inclui:

```ts
{
  id: string;
  name: string;
  email: string;
  status: 'ACTIVE' | 'DISABLED';
  roles: Array<'PERSONAL' | 'TRAINEE'>;
  createdAt: string;          // ISO
  timezone: string;           // ex. "America/Sao_Paulo"
  cref: string | null;        // CREF do personal
  avatar: ProfileAvatarView | null;
}
```

### 2.2 `PATCH /me`

Atualização parcial. Campos omitidos são preservados.

```http
PATCH /v1/me
Content-Type: application/json

{ "name": "Ana Personal", "timezone": "America/Sao_Paulo", "cref": "123456-G/SP" }
```

| Campo | Regra |
|---|---|
| `name` | 2–120 chars |
| `timezone` | IANA (ex. `America/Sao_Paulo`) |
| `cref` | Formato `####-G/UF` ou `####-P/UF` (4–6 dígitos). Envie `null` para limpar |
| e-mail | **Não** é editável por esta rota |

**Resposta 200:** mesmo shape de `GET /me`.

**UI sugerida:** tela de perfil do personal — remover “em breve” / “peça ao suporte” para CREF e troca de senha.

### 2.3 `POST /auth/password/change`

```http
POST /v1/auth/password/change
Authorization: Bearer <access>
Content-Type: application/json

{ "currentPassword": "Str0ngP@ssw0rd!", "newPassword": "N3wStr0ngP@ss!" }
```

**Resposta 200:** `{ "changed": true }`

**Importante:** após sucesso, **todas** as refresh sessions são revogadas. O front deve:

1. Limpar tokens locais  
2. Redirecionar para login (ou forçar novo login)

| Erro | Código |
|---|---|
| Senha atual errada | `400 CURRENT_PASSWORD_INVALID` |
| Nova senha inválida | `400 VALIDATION_ERROR` (8–128 chars) |

> Continua existindo o fluxo “esqueci a senha”: `POST /auth/password/forgot` + `POST /auth/password/reset`.

---

## 3. Modo Studio — conceitos

```text
Studio
 ├── StudioMembership  (OWNER | ADMIN | COACH)
 └── StudioStudent     (aluno da unidade + primaryCoachId)
```

- Papéis de studio **não** alteram `UserRole` global (`PERSONAL` / `TRAINEE`).
- Conta sem studio = comportamento atual (personal → aluno 1:1).
- **COACH** só enxerga alunos com `primaryCoachId === ele`.
- **OWNER** e **ADMIN** enxergam todos os alunos do studio.
- Trocar coach **não** apaga histórico, anamnese nem sessões.
- Chat e agenda 1:1 continuam ligados ao `TrainerStudentLink` com o coach responsável.

---

## 4. Endpoints Studio

Prefixo: `/v1/studios`. Quase todas exigem papel global `PERSONAL` (exceto `GET /studios/me`).

### 4.1 Criar e listar

#### `POST /studios` → `201`

```json
{ "name": "Studio Centro" }
```

Resposta:

```json
{
  "id": "<uuid>",
  "name": "Studio Centro",
  "status": "ACTIVE",
  "role": "OWNER",
  "createdAt": "...",
  "updatedAt": "..."
}
```

#### `GET /studios/me` → `200`

```json
{ "items": [ /* StudioSummary[] com role do usuário em cada um */ ] }
```

#### `PATCH /studios/:id` → `200` (OWNER/ADMIN)

```json
{ "name": "Novo nome", "status": "ACTIVE" }
```

`status`: `ACTIVE` | `DISABLED`.

---

### 4.2 Membros

#### `GET /studios/:id/members` → `200`

```json
{
  "items": [
    {
      "id": "<membershipId>",
      "role": "COACH",
      "createdAt": "...",
      "user": { "id": "...", "name": "...", "email": "...", "status": "ACTIVE" }
    }
  ]
}
```

#### `POST /studios/:id/members` → `201` (OWNER/ADMIN)

Usuário precisa existir e ter papel `PERSONAL`. Envie **um** de:

```json
{ "userId": "<uuid>", "role": "COACH" }
```

ou

```json
{ "email": "coach@example.com", "role": "ADMIN" }
```

`role` padrão: `COACH`. Não dá para atribuir `OWNER` por esta rota.

#### `PATCH /studios/:id/members/:userId` → `200` (OWNER/ADMIN)

Alterar papel:

```json
{ "role": "ADMIN" }
```

Remover:

```json
{ "remove": true }
```

Não é possível remover/despromover o **último** OWNER.

---

### 4.3 Alunos da unidade

#### `POST /studios/:id/students/invitations` → `201`

```json
{
  "primaryCoachId": "<uuid opcional>",
  "name": "Aluno Exemplo",
  "email": "aluno@example.com",
  "expiresInHours": 168
}
```

| Regra | Detalhe |
|---|---|
| `primaryCoachId` omitido | Usa quem está convidando |
| COACH | Só pode convidar com `primaryCoachId` = ele mesmo |
| Aceite | Mesmo fluxo: `POST /invitations/accept` com o `token` |

Resposta inclui `token` (mostrar uma vez), `studioId`, `primaryCoachId`, etc.

Ao aceitar, o backend cria:

1. `TrainerStudentLink` com o coach responsável  
2. `StudioStudent` na unidade  

#### `GET /studios/:id/students` → `200`

Query:

| Param | Valores | Default |
|---|---|---|
| `status` | `ACTIVE` \| `INACTIVE` \| `ENDED` \| `ALL` | `ACTIVE` |
| `coachId` | uuid | só OWNER/ADMIN filtram; COACH sempre vê só os dele |
| `limit` / `cursor` | paginação | — |

```json
{
  "items": [
    {
      "id": "<studioStudentId>",
      "status": "ACTIVE",
      "acceptedAt": "...",
      "endedAt": null,
      "student": { "id": "...", "name": "...", "email": "...", "status": "ACTIVE" },
      "primaryCoach": { "id": "...", "name": "...", "email": "..." }
    }
  ],
  "nextCursor": null
}
```

#### `PATCH /studios/:id/students/:studentId` → `200` (OWNER/ADMIN)

```json
{ "primaryCoachId": "<uuid>", "status": "INACTIVE" }
```

`status` aceito: `ACTIVE` | `INACTIVE`.

---

### 4.4 Migrar alunos existentes (personal → studio)

#### `POST /studios/:id/migrate-my-students` → `201` (OWNER)

Idempotente. Para cada `TrainerStudentLink` ACTIVE do OWNER, cria `StudioStudent` com `primaryCoachId = owner` se ainda não existir.

```json
{ "migrated": 3, "skipped": 1, "totalLinks": 4 }
```

**UX sugerida:** botão “Trazer meus alunos para o studio” após criar a unidade.

---

### 4.5 Dashboard

#### `GET /studios/:id/dashboard` → `200`

```json
{
  "studioId": "<uuid>",
  "totals": {
    "active": 12,
    "inactive": 2,
    "trainedToday": 5,
    "stalled": 7
  },
  "byCoach": [
    {
      "coachId": "<uuid>",
      "coachName": "Ana",
      "active": 8,
      "inactive": 1,
      "trainedToday": 3
    }
  ]
}
```

COACH recebe totais/breakdown **apenas dos alunos dele**.

---

## 5. Conteúdo compartilhado da unidade

### 5.1 Exercícios

Criar exercício da unidade:

```http
POST /v1/exercises
{ "name": "...", "category": "legs", "exerciseType": "REPS", "studioId": "<uuid>" }
```

Listar biblioteca do studio:

```http
GET /v1/exercises?scope=studio&studioId=<uuid>
```

`scope` também aceita: `all` | `global` | `mine` | `studio`.

Resposta de exercício passa a incluir `studioId: string | null`.

### 5.2 Modelos de treino (TEMPLATE)

Salvar rotina como modelo da unidade:

```http
POST /v1/routines/:id/copy
{ "asTemplate": true, "studioId": "<uuid>", "name": "Modelo Hipertrofia A" }
```

- `studioId` **exige** `asTemplate: true`.
- `GET /me/routine-templates` lista templates pessoais **e** da(s) unidade(s) em que o usuário é membro.
- Membros do studio podem ler/aplicar templates da unidade.

---

## 6. Impacto nas telas existentes

| Tela / fluxo | O que fazer |
|---|---|
| Perfil do personal | Ligar `PATCH /me` (nome, CREF, timezone) e `POST /auth/password/change` |
| Após troca de senha | Logout forçado + login |
| Home do personal | Opcional: se `GET /studios/me` tiver items, oferecer “modo studio” |
| Lista de alunos (studio) | Preferir `GET /studios/:id/students` (respeita filtro por coach) |
| Ficha do aluno | OWNER/ADMIN acessam alunos de outros coaches via studio; COACH não |
| Biblioteca / modelos | Passar `studioId` ao criar/salvar conteúdo da unidade |
| Agenda / chat | Continuam 1:1 com o coach do vínculo; sem mudança de contrato |

Rotas de painel que ainda dão 404 no **front** (`/studio`, `/planos`, `/configuracoes`, `/exercicios`) precisam ser criadas no Next — o backend já cobre studio e exercícios.

---

## 7. Erros comuns

Envelope padrão:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "...",
    "requestId": "..."
  }
}
```

| Situação | Código típico |
|---|---|
| Studio inexistente / sem membership | `404 NOT_FOUND` |
| COACH tentando ver aluno de outro | `404 NOT_FOUND` |
| Adicionar membro que já está no studio | `409 LINK_ALREADY_EXISTS` |
| Remover último OWNER | `400 VALIDATION_ERROR` |
| Senha atual errada | `400 CURRENT_PASSWORD_INVALID` |
| CREF inválido | `400 VALIDATION_ERROR` |

---

## 8. Ordem sugerida de integração no front

1. **Perfil + senha** (`PATCH /me`, `password/change`) — desbloqueia acabamentos do painel atual  
2. **Criar studio + listar meus studios**  
3. **Membros** (convidar coach por e-mail/userId)  
4. **Convite de aluno no studio + aceite** (reusa `invitations/accept`)  
5. **Lista de alunos + dashboard**  
6. **`migrate-my-students`** para personais que já tinham base  
7. **Exercícios/modelos com `studioId`**

---

## 9. Checklist de aceite (frontend)

- [ ] Personal edita nome, timezone e CREF sem suporte  
- [ ] Troca de senha logado funciona e força re-login  
- [ ] Personal cria studio e vira OWNER  
- [ ] OWNER adiciona COACH existente (PERSONAL)  
- [ ] COACH só vê/edita os próprios alunos no studio  
- [ ] OWNER vê todos e troca `primaryCoachId`  
- [ ] Aceite de convite com `studioId` vincula aluno à unidade  
- [ ] Dashboard mostra adesão / treinou hoje  
- [ ] Modelo/exercício com `studioId` aparece para outros membros  

---

## 10. Referências rápidas

| Recurso | Onde |
|---|---|
| Tipos TypeScript | `docs/contrato-frontend-v1.types.ts` (`StudioSummary`, `StudioDashboardResponse`, `UpdateMeRequest`, `ChangePasswordRequest`, …) |
| Swagger local | `http://localhost:4000/v1/docs` |
| Swagger prod | `https://movy-api.vercel.app/v1/docs` |
| Decisão de produto/auth | `docs/decisions/0004-studio-mode.md` |

Dúvidas de contrato: preferir o OpenAPI/Swagger e os types acima como fonte de verdade de payload.
