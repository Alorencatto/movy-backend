# Revisão de Funcionalidades — Backend Movy (MVP)

**Data:** 2026-12-08 (atualizado: prescrição de corrida)  
**Escopo:** API NestJS + Prisma em `apps/api`, contratos compartilhados em `packages/domain` e cliente em `packages/api-client`  
**Tipo:** revisão estática de código + execução de build, lint, testes unitários e testes e2e  
**Documento de contrato para o frontend:** [`docs/contrato-frontend-v1.md`](./contrato-frontend-v1.md)  
**ADR correlata:** [`docs/decisions/0002-running-workout-segments.md`](./decisions/0002-running-workout-segments.md)

---

## 1. Resumo executivo

O backend entrega um MVP funcional e bem estruturado para o fluxo principal:

- personal trainer com alunos vinculados por convite;
- aluno solo com rotinas próprias;
- biblioteca de exercícios global/privada com mídia (inclui `DISTANCE`: Corrida/Trote no seed);
- rotinas versionadas com lock otimista;
- **prescrição de treinos de corrida** (`modality: RUNNING` + segmentos com pace/distância/intervalos);
- execução offline com envio idempotente (força + corrida via `/me/run-sessions`; Strava OAuth/webhook/sync);
- histórico por exercício e “última carga”;
- compartilhamento público somente leitura.

**35 operações** estão expostas em `/v1`, distribuídas em 10 domínios funcionais. A base tem boas decisões de segurança e integridade: Argon2id, refresh token rotativo com detecção de reuso, tokens opacos armazenados como hash, autorização por posse/vínculo, 404 para não vazar existência, validação estrita, rate limiting, idempotência por hash canônico e lock otimista por revisão.

**Resultado da validação executada:**

| Verificação | Resultado |
|---|---|
| `pnpm build` | ✅ passou |
| `pnpm lint` | ✅ passou |
| `pnpm test` (unitários) | ✅ 4 suítes, 10 testes |
| `pnpm test:e2e` (Postgres real) | ✅ 1 suíte, 9 testes |

Os testes e2e foram executados em um banco temporário (`opengym_e2e_review`) criado e removido durante a revisão, sem poluir o banco de desenvolvimento.

**Conclusão:** pronto para integração inicial do frontend e para um piloto controlado. **Não está pronto para produção sem resolver** os itens P1 abaixo, principalmente entrega de mídia, listagem de músculos, exposição de rotinas `DRAFT` ao aluno e dados do personal para o aluno.

---

## 2. Inventário de funcionalidades

| Domínio | Operações | Status | Observação curta |
|---|---|---|---|
| Health | 2 | ✅ Pronto | Liveness e readiness com banco |
| Auth | 4 | ✅ Pronto (MVP) | Falta ciclo de vida de conta (reset, verificação, perfil) |
| Users | 1 | ⚠️ Parcial | Apenas `GET /me`; sem edição de perfil |
| Relationships | 6 | ⚠️ Parcial | Fluxo principal pronto; faltam dados do personal para o aluno |
| Exercises | 3 | ⚠️ Parcial | Sem detalhe, sem listagem de músculos/categorias, sem arquivamento |
| Media | 2 | ⚠️ Parcial | Upload/leitura funcionam; entrega para `<img>` e vídeo precisa de decisão |
| Routines | 7+ | ✅ Pronto (MVP+) | CRUD, copy/templates, upsert; **STRENGTH + RUNNING** (segmentos); sem arquivar/excluir |
| Workout Sessions | 6 | ✅ Pronto (MVP) | Offline + idempotência (força); listagens/offline leem corrida; **sem submit de splits/pace** |
| History | 1 | ⚠️ Parcial | Histórico por exercício pronto; sem filtros e agregações |
| Sharing | 3 | ⚠️ Parcial | Criação/revogação/leitura pública prontas; sem listagem de links |
| Cross-cutting | — | ✅ Pronto (MVP) | Erros, paginação, CORS, request id, rate limit, validação |

---

## 3. Avaliação por funcionalidade

### 3.1 Health

**Funciona:**

- `GET /health` para liveness.
- `GET /health/ready` verifica `SELECT 1` no PostgreSQL e responde 503 em falha.
- `X-Request-Id` é gerado/aceito e devolvido.

**Observações:**

- O 503 usa `INTERNAL_ERROR`; um código `SERVICE_UNAVAILABLE` seria mais semântico (P3).
- Não há métricas, tracing ou checks de dependências externas (hoje só banco).

### 3.2 Auth

> **Modo de desenvolvimento atual:** `AUTH_DISABLED=true` remove a exigência de Bearer token. A identidade vem do header `X-Dev-User-Id` ou do usuário dev padrão (`dev@opengym.local`, `PERSONAL` + `TRAINEE`). O `RolesGuard` não bloqueia rotas nesse modo. A flag é rejeitada com `NODE_ENV=production`; para reativar, use `AUTH_DISABLED=false`.

**Funciona:**

- Registro com papéis iniciais (padrão `TRAINEE`).
- Login com Argon2id e hash dummy para mitigar enumeração por tempo.
- Access token JWT de curta duração.
- Refresh token opaco, rotativo, armazenado como SHA-256.
- Detecção de reuso: revoga todas as sessões ativas.
- Logout de um token específico ou de todas as sessões.
- JWT strategy recarrega usuário/papéis do banco, então desativação/role mudam imediatamente.

**Lacunas e riscos:**

- Não há reset de senha, alteração de senha, verificação de email, atualização de perfil nem exclusão de conta.
- Auto-cadastro como `PERSONAL` é livre, sem verificação de credencial. É uma decisão de produto/segurança.
- Logout exige access token válido; se o access expirou, o cliente não consegue revogar o refresh pelo endpoint.
- Refresh não retorna `user`; o frontend precisa chamar `/me` se quiser atualizar dados.
- Não há listagem/gerenciamento de dispositivos/sessões.

### 3.3 Relationships

**Funciona:**

- Convite single-use com token de alta entropia, expiração e revogação.
- Aceite atômico com proteção contra corrida; cria no máximo um vínculo ativo.
- Listagem de alunos ativos + convites pendentes.
- Resumo mínimo do aluno.
- Encerramento de vínculo por personal ou aluno.
- Isolamento entre personais testado em e2e.
- Após encerrar, personal perde acesso; aluno mantém sessões.

**Lacunas e riscos:**

- **O aluno não consegue ver o nome do personal.** `InvitationAccepted` só devolve `trainerId`; não existe `GET /me/trainers`; rotinas/treinos têm `authorId` mas não nome.
- Não há preview do convite antes de aceitar (“Personal X te convidou”).
- Convites pendentes não são paginados.
- Token de convite aparece uma única vez; não há reenvio/listagem de convites recebidos.
- Não há entrega de convite por email/push; o token precisa ser compartilhado por fora.
- `accept` não verifica se o personal está ativo (hoje não há endpoint para desativar, então impacto baixo).
- Encerrar vínculo não é idempotente: segunda chamada retorna 404.

### 3.4 Exercises

**Funciona:**

- Busca global + privada com `q`, `category`, `exerciseType`, `muscle`, `scope`.
- Paginação por cursor estável (`name`, `id`).
- Criação de exercício privado com músculos e mídia ordenada.
- Edição de exercício próprio com substituição de listas.
- Exercícios globais são somente leitura (403 ao tentar editar).
- Validação de músculos e mídia visível.

**Lacunas e riscos:**

- **Não existe `GET /muscles`.** O formulário de exercício não consegue obter os IDs de todos os músculos. O seed cria músculos com UUIDs aleatórios e nem todos aparecem em exercícios semeados (ex.: panturrilha). Isso é bloqueante para a tela de criação/edição de exercício com músculos.
- **Não existe `GET /exercises/:id`.**
- Não existe listagem de categorias; categoria é string livre.
- `ExerciseStatus.ARCHIVED` não é usado; não há arquivar/excluir.
- Não há cópia/duplicação de exercício.
- O aluno vinculado não vê exercícios privados do personal na biblioteca (por design), mas os recebe via rotina/offline package.
- `PATCH` não permite alterar status nem owner.
- A busca não tem ordenação configurável nem filtro por múltiplos músculos.

### 3.5 Media

**Funciona:**

- Upload multipart com validação de magic bytes para JPEG/PNG/WEBP/MP4.
- Validação de extensão e de path traversal.
- Persistência local com chave UUID.
- Leitura autenticada com autorização por dono/global/vínculo + rotina.
- Limpeza de arquivo órfão se o banco falhar.
- Testes e2e cobrem conteúdo falso, extensão inválida, tamanho, traversal e autorização.

**Lacunas e riscos:**

- **Entrega para o frontend:** `GET /media/:id` exige Bearer, então não serve direto em `<img src>`/`<video src>`. É necessário `fetch` + blob ou URLs assinadas.
- **Sem HTTP Range:** seek de vídeo e downloads parciais não funcionam.
- **Memória:** o multer está configurado com `fileSize` e `files: 1` (bom), mas usa `memoryStorage()`. Cada upload pode ocupar até 10 MB de memória por requisição; com concorrência alta, isso pressiona o processo. Para produção, prefira stream para disco/storage externo.
- Sem listagem, exclusão, substituição ou thumbnail de mídia.
- Sem re-encode de imagem, verificação de malware ou storage externo (S3) — o provider local é adequado ao MVP, não à produção.
- Sem `ETag`/`Last-Modified`.
- `MediaStatus.DELETED` não é usado.

### 3.6 Routines

**Funciona:**

- Criação de rotina própria (`/me/routines`) e para aluno vinculado (`/students/:id/routines`).
- Rotina nasce `DRAFT` com `revision: 1`; aluno (não autor) só lê `ACTIVE`.
- Substituição com **upsert** (`baseRevision`, preservação de IDs de workout/exercise/set/segment).
- Copy / templates / apply (`RoutineKind.TEMPLATE`).
- Ativação pelo autor; snapshots de sessão preservam histórico.
- **Modalidade de treino:**
  - `STRENGTH` (default): `exercises` + `plannedSets`.
  - `RUNNING`: `runType` + `segments` (warmup/work/recovery/cooldown + `REPEAT_GROUP` com filhos).
- Alvos de corrida: distância (m), duração (s), faixa de pace (seg/km), notes.
- Share público e offline-package incluem `modality` / `runType` / `segments`.
- Seed: exercícios globais `Corrida` e `Trote` (`ExerciseType.DISTANCE`).
- E2E cobre concorrência, upsert, templates e create/upsert/copy de corrida intervalada.

**Lacunas e riscos:**

- **Não há arquivar, desarquivar ou excluir** (`ARCHIVED` inalcançável pela API).
- **Ativar rotina vazia é permitido.**
- `GET /me/routines` de um personal não lista as rotinas que ele criou para alunos; é preciso consultar aluno por aluno.
- Sem filtros por status, nome ou aluno.
- Sem validação de coerência entre `exerciseType` e campos alvo (REPS/TIME/BODYWEIGHT/DISTANCE).
- `activate` não incrementa revisão; aceitável, mas o frontend deve saber.
- **Execução de corrida** via `SessionRun` / `POST /me/run-sessions`; Strava em `integrations/strava` (ver `docs/spec-strava-integracao-v1.md`).

### 3.7 Workout Sessions / execução offline

**Funciona:**

- Lista de treinos disponíveis apenas de rotinas `ACTIVE` (inclui `modality`, `runType`, `exerciseCount`, `segmentCount`).
- Pacote offline com plano completo (força **ou** segmentos de corrida), revisão, mídia (IDs) e última carga.
- Envio idempotente de sessões de **força** com UUID gerado no cliente.
- Hash canônico do payload; replay idêntico retorna 200; conflito retorna 409.
- Snapshot de nome de treino/exercício e revisão; PATCH de sessão dentro da janela configurável.
- `planUpdateAvailable`/`currentRoutineRevision` avisam mudança de plano.
- `403 LINK_REVOKED` recuperável após fim de vínculo.
- Testes e2e cobrem replay, conflito, concorrência, cross-user e isolamento.

**Lacunas e riscos:**

- Execução RUNNING: `SessionRun` + `SessionRunSegment`; Strava importa atividades e faz matching.
- **Se o workout foi removido por edição da rotina, o envio retorna 404 `WORKOUT_UNAVAILABLE`/`NOT_FOUND`** — o app deve preservar dados locais.
- **Não há sessão em andamento no servidor**; todo progresso é local até o envio.
- **`plannedSetId` só é validado por existência global**, não por pertencer ao workout/exercício da sessão.
- **A listagem retorna detalhe completo** de todas as sessões (exercícios + séries); com limite 100 o payload pesa.
- Sem filtros por data, treino, rotina ou período.

### 3.8 History

**Funciona:**

- Histórico por exercício com todas as séries de cada execução.
- `lastLoad` (última carga registrada) para exibição rápida.
- Acesso a exercício global, próprio ou já executado.
- Paginação por sessão.

**Lacunas e riscos:**

- **`getLastLoadsForExercises` busca no máximo 50 linhas de `session_exercise`** ordenadas por sessão e para no primeiro registro por exercício. Com muitos exercícios/sessões, a última carga de alguns exercícios pode não ser encontrada.
- `lastLoad` pega a série `WORK` de maior posição na sessão mais recente, não o recorde pessoal. A UI deve rotular como “última carga”, não “PR”.
- Sem filtros de período, treino ou rotina.
- Sem agregações (volume, frequência, evolução, PR, 1RM estimado).
- Sem endpoint de histórico por treino ou por sessão além do detalhe da sessão.
- Sem unidade configurável (kg fixo).

### 3.9 Sharing

**Funciona:**

- Criação de link público por autor, com expiração opcional.
- Revogação idempotente.
- Leitura pública sem autenticação.
- Projeção mínima: sem IDs, autor, aluno, email ou mídia.
- Headers `Referrer-Policy: no-referrer` e `Cache-Control: no-store`.
- Token redigido dos logs.
- Testes e2e cobrem projeção, revogação, expiração e token inválido.

**Lacunas e riscos:**

- **Não há listagem de links de uma rotina**; o token só aparece na criação.
- **Link público de rotina `DRAFT`/`ARCHIVED` é permitido**, pois a leitura não verifica `routine.status`.
- Link sem `expiresInHours` nunca expira.
- Sem mídia, autor ou nome de aluno na projeção (decisão de privacidade; pode ser limitação de produto).
- Sem contador de acessos, senha ou domínio restrito.

### 3.10 Cross-cutting

**Funciona:**

- Validação global com whitelist e rejeição de campos extras.
- Envelope de erro único com `requestId`.
- Paginação por cursor opaco.
- CORS configurável, com headers permitidos/expostos.
- Rate limiting global e por rota.
- Logs HTTP estruturados com path sanitizado para token público.
- `X-Request-Id` validado por regex.
- Prisma com constraints SQL complementares (checks, unique parcial de vínculo ativo).
- Build, lint e tipagem passam.

**Lacunas e riscos:**

- **OpenAPI não documenta respostas de sucesso.** Os controllers usam `@ApiResponse({ status, description })` sem `type`; o `openapi.json` só tem schemas de request. Isso impede geração automática de tipos pelo frontend e torna o Swagger pouco útil para resposta.
- **Erros de validação não têm chave de campo** (`details.issues` é `string[]`), dificultando mapear erro para input.
- Variáveis `AUTH_THROTTLE_LIMIT` e `PUBLIC_THROTTLE_LIMIT` existem no env schema, mas não são usadas; os limites estão hardcoded nos decorators.
- Rate limit em memória (não distribuído entre réplicas).
- Sem `trust proxy` configurado; atrás de proxy, o IP do rate limit pode ser o do proxy.
- Sem Helmet/headers de segurança no app (HSTS, CSP, X-Frame-Options etc.); pode ser resolvido no reverse proxy.
- Limite padrão de JSON do Express (100 KB) pode ser baixo para rotinas muito grandes; não há configuração explícita.
- Sem métricas, tracing, auditoria de eventos de domínio ou alertas.
- `RefreshSession.replacedById` é um scalar sem FK/relação.
- `@IsUUID()` aceita qualquer versão de UUID, embora a documentação diga v4.

---

## 4. Problemas priorizados

### P1 — Resolver antes de considerar pronto para produção / integração completa

| ID | Área | Problema | Impacto | Recomendação |
|---|---|---|---|---|
| P1-01 | Exercises | Não existe `GET /muscles`; IDs de músculo só aparecem embutidos em exercícios | Formulário de exercício não consegue listar todos os músculos (ex.: panturrilha) | Criar `GET /v1/muscles` com `{id,name,slug}` ordenado por nome |
| P1-02 | Relationships | Aluno não consegue obter nome/perfil do personal | Tela “meu personal” impossível; só há `trainerId` | Criar `GET /me/trainers` e/ou incluir `trainer: {id,name}` no aceite e nas listagens |
| P1-03 | Routines | Rotinas `DRAFT` são legíveis pelo aluno vinculado | Aluno vê plano inacabado; risco de confusão e vazamento de rascunho | Filtrar `ACTIVE` para leitura do aluno; permitir `DRAFT` apenas ao autor |
| P1-04 | Media | `GET /media/:id` exige Bearer e não há URL assinada; sem HTTP Range | `<img>/<video>` não funcionam direto; vídeo não faz seek; blob consome memória | Definir URL assinada de curta duração ou proxy autenticado; suportar Range |
| P1-05 | Cross-cutting | OpenAPI sem schemas de resposta | Frontend não gera tipos; contrato só existe em documentação manual | Adicionar DTOs de resposta + `@ApiOkResponse`/`@ApiCreatedResponse`; considerar geração de contrato |

### P2 — Importante para o produto, mas contornável no início

| ID | Área | Problema | Impacto | Recomendação |
|---|---|---|---|---|
| P2-01 | Exercises | Sem `GET /exercises/:id` | Tela de detalhe depende de listagem/embutido | Criar endpoint de detalhe |
| P2-02 | Sharing | Sem listagem de share links | Token perdido não é recuperável; gestão limitada | Criar `GET /routines/:id/share-links` (sem expor token) |
| P2-03 | Routines | Sem arquivar/desarquivar/excluir/clonar; `ARCHIVED` inalcançável | Ciclo de vida incompleto na UI | Definir e implementar transições e exclusão segura |
| P2-04 | Exercises/Media | Sem arquivar/excluir exercício ou mídia; `ARCHIVED`/`DELETED` inalcançáveis | Lixo de dados, sem curadoria | Implementar arquivamento/exclusão com regras de referência |
| P2-05 | Workout Sessions | `plannedSetId` validado só por existência global | Integridade: série pode apontar para plano de outro treino | Validar pertencimento ao workout/exercício ou anular |
| P2-06 | History | `lastLoad` limitado a 50 linhas pode não achar todos os exercícios | “Última carga” ausente/errada em contas grandes | Consulta por exercício (lateral/window) ou cache |
| P2-07 | Workout Sessions | Listagem retorna detalhe completo | Payload pesado em mobile | Criar resumo na listagem e detalhe sob demanda |
| P2-08 | History/Sessions | Sem filtros por data/treino/rotina | Telas de histórico e evolução limitadas | Adicionar `from`, `to`, `workoutId`, `routineId` |
| P2-09 | Routines | Substituição apaga/recria workouts; sessões perdem `workoutId` | Histórico perde vínculo estrutural | Diff/upsert em vez de delete-all, ou soft-delete versionado |
| P2-10 | Workout Sessions | Workout removido no envio offline retorna 404 genérico | App não distingue plano removido de sem permissão | Criar código recuperável (`WORKOUT_UNAVAILABLE`/`PLAN_REMOVED`) |
| P2-11 | Cross-cutting | Erros de validação sem chave de campo | Formulários não mapeiam erro por input | Retornar `details.fields` estruturado |
| P2-12 | Sharing | Link público de rotina `DRAFT`/`ARCHIVED` | Rascunho pode ser compartilhado | Exigir `ACTIVE` ou modo preview explícito |
| P2-13 | Auth/Users | Sem reset/alteração de senha, verificação de email, edição de perfil | Ciclo de conta incompleto | Implementar ou declarar fora do MVP |
| P2-14 | Auth | Auto-cadastro como `PERSONAL` sem verificação | Qualquer pessoa pode se declarar personal | Decidir verificação/aprovação ou limitar papel |
| P2-15 | Relationships | Sem preview de convite nem lista de personais do aluno | UX de convite limitada | Endpoint de preview e/ou dados do personal no aceite |
| P2-16 | Routines | Ativar rotina vazia é permitido | Aluno pode receber plano sem treinos | Validar ao menos 1 workout antes de ativar |
| P2-17 | Workout Sessions | Backend não garante que exercício pertence ao workout | Integridade/anti-fraude fraca | Validar `exerciseId` contra o workout ou aceitar explicitamente sessão avulsa |
| P2-18 | Workout Sessions | `completedAt` omitido vs explícito muda o hash | Retry pode gerar 409 indevido | Canonicalizar `null`/omitido e documentar payload exato |

### P3 — Melhorias e higiene

| ID | Área | Problema | Recomendação |
|---|---|---|---|
| P3-01 | Config | `AUTH_THROTTLE_LIMIT`/`PUBLIC_THROTTLE_LIMIT` não usados | Usar config ou remover variáveis |
| P3-02 | Auth | Refresh sem `user` e sem timestamp absoluto de expiração | Documentar ou retornar `expiresAt` |
| P3-03 | Errors | 409 genérico vira `IDEMPOTENCY_CONFLICT` | Criar código `CONFLICT` genérico |
| P3-04 | DB | `RefreshSession.replacedById` sem FK | Adicionar relação/FK ou remover |
| P3-05 | Validation | `@IsUUID()` aceita qualquer versão | Padronizar v4 se for requisito |
| P3-06 | Health | 503 usa `INTERNAL_ERROR` | Criar `SERVICE_UNAVAILABLE` |
| P3-07 | Infra | Docker Compose não passa variáveis de throttle/Argon2 | Documentar defaults ou completar env |
| P3-08 | Pagination | Sem `total` | Documentar ou adicionar contagem opcional |
| P3-09 | Auth | Logout exige access token válido | Considerar logout público com refresh token |
| P3-10 | Observability | Sem auditoria/métricas/tracing | Adicionar logs de eventos, métricas e alertas |
| P3-11 | Relationships | Convites pendentes sem paginação | Limitar/paginar |
| P3-12 | Idempotência | Criação de rotina/convite/share/mídia sem chave de idempotência | Aceitar `Idempotency-Key` ou desabilitar botão no frontend |
| P3-13 | Security | Sem Helmet/headers de segurança no app | Configurar no app ou no proxy |
| P3-14 | Infra | Sem `trust proxy` | Configurar atrás de proxy/LB |
| P3-15 | Infra | Rate limit em memória | Usar storage distribuído em múltiplas réplicas |
| P3-16 | Media | Sem scan de malware/re-encode | Adicionar em produção |
| P3-17 | JSON | Limite padrão do body JSON (100 KB) não documentado | Ajustar/documentar para rotinas grandes |
| P3-18 | Media | `memoryStorage()` mantém até 10 MB por upload em memória | Stream para disco/storage externo em produção |

---

## 5. Segurança

### Pontos fortes

- Argon2id com parâmetros configuráveis e hash dummy no login.
- Refresh token opaco, hash SHA-256, rotação atômica e detecção de reuso.
- Access token curto; papéis recarregados do banco.
- Convites e share links com tokens de alta entropia, armazenados como hash.
- Autorização explícita por posse/vínculo em todas as consultas relevantes.
- 404 para recursos inacessíveis, evitando enumeração.
- Validação estrita de payload, whitelist e rejeição de campos extras.
- Upload com validação de magic bytes, extensão e path traversal.
- Mídia servida com `nosniff`; SVG não é aceito.
- Projeção pública mínima, sem dados pessoais.
- Token público redigido dos logs.
- Erros internos não vazam stack/DB.
- Constraints SQL complementares (checks, unique parcial de vínculo ativo).

### Riscos e recomendações

1. **Auto-cadastro como PERSONAL sem verificação (P2-14).** Decidir se é aceitável no piloto.
2. **Upload em memória com limite de 10 MB (P3-18).** O limite existe, mas concorrência alta ainda pressiona memória; prefira stream em produção.
3. **Entrega de mídia (P1-04).** URL assinada reduz atrito e evita padronizar blob no frontend.
4. **Sem verificação de email/reset de senha (P2-13).** Necessário para produção.
5. **Sem auditoria de eventos de domínio.** Login, convite, vínculo, share e sessão são eventos relevantes.
6. **Rate limit em memória e sem `trust proxy`.** Pode ser contornado ou mal aplicado atrás de proxy.
7. **Sem headers de segurança no app.** Configurar no reverse proxy (HSTS, CSP, X-Frame-Options, etc.).
8. **Sem scan/re-encode de mídia.** Magic bytes ajudam, mas não substituem antivírus/re-encode em produção.
9. **`plannedSetId` e vínculo exercício↔workout (P2-05/P2-17).** Melhorar integridade antes de analytics.

---

## 6. Cobertura de testes

### Unitários — 10 testes

- Canonicalização/hash de payload e tokens.
- Encode/decode de cursor.
- Validação de env.
- Path safety do storage local.

### E2E — 9 testes (Postgres real)

1. Health/readiness + `X-Request-Id`.
2. Auth: login inválido, rotação, detecção de reuso, logout.
3. Aluno solo + isolamento de personal sem vínculo.
4. Convites: revogado, expirado, corrida de aceite, reutilização.
5. Isolamento entre personais, encerramento de vínculo, revisão offline e `LINK_REVOKED`.
6. Concorrência de edição de rotina (`baseRevision`).
7. Concorrência de envio de sessão, replay 200, conflito 409, cross-user.
8. Share link público: projeção mínima, revogação, expiração, inválido.
9. Mídia: conteúdo falso, extensão inválida, traversal, tamanho, autorização.

### Lacunas de teste

- Filtros e paginação de exercícios (incluindo cursor inválido).
- Semântica de `PATCH /exercises/:id` (substituir vs omitir).
- `GET /me/routines` com DRAFT de personal.
- Ativação de rotina vazia.
- `lastLoad` com muitos exercícios.
- `plannedSetId` de outro treino.
- Rate limiting (429) e CORS.
- Formato de erro de validação com múltiplos campos.
- Share link de rotina DRAFT.
- Pressão de memória com uploads concorrentes (limite já é testado; concorrência não).
- Range de mídia (quando implementado).
- Contrato de resposta (schema validation) e OpenAPI.

---

## 7. Recomendações antes de produção

1. Resolver os P1, começando por entrega de mídia (P1-04) e listagem de músculos (P1-01).
2. Criar `GET /muscles` e decidir categorias (P1-01).
3. Ocultar `DRAFT` do aluno (P1-03).
4. Adicionar schemas de resposta no OpenAPI (P1-05).
5. Implementar ciclo de conta: reset/alteração de senha, verificação de email, edição de perfil.
6. Definir política de arquivamento/exclusão de rotina, exercício e mídia.
7. Adicionar filtros de histórico e um resumo de sessão para mobile.
8. Corrigir validação de `plannedSetId` e vínculo exercício↔workout.
9. Adicionar observabilidade: métricas, tracing, auditoria e alertas.
10. Configurar headers de segurança, `trust proxy` e rate limit distribuído.
11. Criar testes de contrato para evitar regressão entre backend e frontend.
12. Revisar a política de auto-cadastro de `PERSONAL`.

---

## 8. Conclusão

O MVP tem uma base sólida e testada para o fluxo principal. A arquitetura de autenticação, vínculo, versionamento de rotina e execução offline está acima da média para um MVP, com testes e2e cobrindo os cenários de concorrência e isolamento mais delicados.

As principais lacunas não são de “funcionamento”, mas de **ciclo de vida e experiência de integração**: biblioteca de músculos, dados do personal para o aluno, entrega de mídia, transparência de rascunhos e schemas de resposta. Com os P1 resolvidos e as decisões de produto dos P2 tomadas, o backend fica confortável para um piloto com frontend real.
