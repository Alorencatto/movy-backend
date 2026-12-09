# ADR-0001: Decisões Arquiteturais do Backend Movy (MVP)

Status: Aceita  
Data: 2026-12-07

## 1. Persistência e Migrações
- **Decisão**: Utilizar **PostgreSQL 16** com **Prisma ORM** e migrações SQL versionadas (`prisma migrate deploy`), proibindo sincronização automática de esquema em produção.
- **Complementos SQL**: Restrições que não são expressas diretamente na DSL do Prisma são adicionadas manualmente nas migrações SQL:
  - `CHECK (trainer_id <> student_id)` em `trainer_student_links`.
  - Índice único parcial `uq_active_trainer_student_pair ON trainer_student_links (trainer_id, student_id) WHERE status = 'ACTIVE'`, garantindo no máximo um vínculo ativo por par enquanto permite múltiplos personais por aluno e histórico de vínculos encerrados.
  - Restrições `CHECK` não negativas para carga (`numeric(8,2)`), repetições, durações, posições e tamanho de mídia.

## 2. Identidade, Autenticação e Autorização
- **Senhas**: Hash **Argon2id** com parâmetros configuráveis (`ARGON2_MEMORY_COST`, `ARGON2_TIME_COST`, `ARGON2_PARALLELISM`) e verificação com hash dummy no login para mitigar enumeração por tempo de resposta.
- **Sessões**:
  - Access token JWT de curta duração (`JWT_ACCESS_TTL_SECONDS`, padrão 15 minutos).
  - Refresh token opaco de alta entropia armazenado apenas como hash SHA-256 em `refresh_sessions`, com rotação atômica e detecção de reutilização (reutilizar um token já rotacionado revoga todas as sessões ativas do usuário).
- **Autorização**:
  - Guards aplicam autenticação JWT e papéis (`PERSONAL`, `TRAINEE`), mas toda leitura/escrita por ID valida explicitamente posse ou vínculo ativo na camada de aplicação e nas consultas ao banco.
  - Recursos inacessíveis respondem `404 NOT_FOUND` para evitar vazamento de existência, exceto situações recuperáveis específicas (ex.: `403 LINK_REVOKED` na sincronização de sessão offline após encerramento de vínculo).

## 3. Versionamento de Rotinas e Execução Offline
- **Otimistic Locking**: `PUT /v1/routines/:id` exige `baseRevision` e realiza atualização condicional atômica (`WHERE id = ... AND revision = baseRevision`), retornando `409 ROUTINE_REVISION_CONFLICT` com `currentRevision` em caso de divergência.
- **Preservação de Histórico**: Sessões armazenam `workoutNameSnapshot`, `exerciseNameSnapshot`, `routineRevision` e referências opcionais (`ON DELETE SET NULL`), garantindo que edições futuras do plano não alterem sessões registradas.
- **Idempotência**: `POST /v1/me/workout-sessions` recebe UUIDs gerados no cliente e calcula um SHA-256 canônico do payload (`request_hash`). Reenvios idênticos retornam `200`; conflitos de conteúdo para o mesmo ID (inclusive de outro usuário, sem vazar dados) retornam `409 IDEMPOTENCY_CONFLICT`; concorrência simultânea é tratada por restrição única no banco (`P2002`).
- **Modalidades de treino**: um `Workout` pode ser `STRENGTH` (exercícios/séries) ou `RUNNING` (segmentos com distância/tempo/pace). Detalhes em [ADR-0002](./0002-running-workout-segments.md).

## 4. Política de Encerramento de Vínculo (MVP)
- Ao encerrar o vínculo (`DELETE /v1/students/:id/link`), o personal perde acesso imediato ao perfil, rotinas e histórico de sessões do aluno.
- O aluno mantém integralmente suas sessões registradas (`workout_sessions`).
- Rotinas originadas pelo personal (`author_id <> trainee_id`) tornam-se indisponíveis ao aluno no MVP; envios offline pendentes dessas rotinas recebem `403 LINK_REVOKED` para que o aplicativo preserve a cópia local sem descarte silencioso.

## 5. Armazenamento de Mídia
- **Abstração**: Interface `StorageProvider` com implementação `LocalStorageProvider` usando chaves UUID aleatórias, validação de assinatura binária (magic bytes) para JPEG/PNG/WEBP/MP4, validação estrita de caminhos contra path traversal e limpeza de órfãos em falha de banco.
- Mídias privadas exigem autorização do dono ou vínculo ativo com rotina compartilhada contendo o exercício.
