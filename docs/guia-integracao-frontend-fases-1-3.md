# Guia de integração do frontend — Movy API v1

Este guia resume as entregas de backend das fases 1 a 3. A referência normativa é o OpenAPI em `apps/api/openapi.json`; os tipos do cliente estão em `docs/contrato-frontend-v1.types.ts`. Base local `http://localhost:4000/v1`. Em produção use a URL configurada para a API e Bearer token.

## Alunos, convites e vínculos (#15)

`POST /invitations` aceita `email?`, `name?`, `whatsapp?`, `birthDate?` (YYYY-MM-DD), `goal?` e `goalNotes?`. `whatsapp` usa E.164. Objetivos: `HYPERTROPHY | WEIGHT_LOSS | CONDITIONING | RUNNING | HEALTH | OTHER`. Os dados são armazenados no vínculo e propagados ao aceitar.

`GET /students?status=ACTIVE|INACTIVE|ALL&limit=&cursor=` lista vínculos, com padrão ACTIVE. `GET /students/{id}` mostra o cadastro. `PATCH /students/{id}` edita campos do perfil, incluindo e-mail de contato. Campos omitidos permanecem; envie null para limpar.

`POST /students/{id}/deactivate` e `/activate` pausam e retomam o aluno. Inativo mantém histórico, sessões, rotinas existentes e chat, mas não recebe novas prescrições. `DELETE /students/{id}/link` encerra definitivamente o vínculo.

## Anamnese (#16)

Rotas do aluno: `GET|PUT /me/anamnesis`. Rotas do personal com vínculo ativo: `GET|PUT /students/{id}/anamnesis`. GET devolve a versão mais recente ou JSON null. PUT salva uma nova versão e devolve o registro com `updatedAt` e `updatedBy`.

Campos opcionais: `heightCm`, `weightKg`, `injuries`, `conditions: string[]`, `medications`, `surgeries`, `activityLevel` (`SEDENTARY | LIGHT | MODERATE | ACTIVE | VERY_ACTIVE`), `parqAnswers` e `notes`. PAR-Q, quando enviado, requer booleanos `chestPain`, `dizziness`, `boneOrJoint`, `bloodPressureMeds`, `otherReason`. Dados são versionados e apagados ao excluir a conta.

## Rotinas e sessões (#17)

Sessões aceitam `effortRating` de 1 a 10 ou null em `POST /me/workout-sessions`, `PATCH /me/workout-sessions/{id}` e `POST /me/run-sessions`. Leituras devolvem o campo, inclusive as listas do personal.

Envie `groupKey?` (até 16 caracteres) em cada exercício da rotina para agrupar exercícios consecutivos como bi-set ou tri-set. O campo volta em rotina, pacote offline, resumo de `GET /me/workouts` e rotina pública. O descanso do exercício é após o último do grupo.

`GET /routines?status=DRAFT|ACTIVE|ARCHIVED` lista rotinas do usuário. `POST /routines/{id}/archive` arquiva; `/unarchive` retorna a DRAFT. Ativar uma rotina arquiva a rotina ASSIGNED anteriormente ativa do aluno. Histórico de sessões permanece associado.

## Strava (#13)

`POST /me/integrations/strava/connect` aceita `{ "returnTo": "app" | "web" }` e devolve `authorizationUrl` e `expiresAt`. O padrão é app. O callback retorna por deep link Movy ou URL web com `status=ok` ou `status=erro&motivo=...`. Motivos documentados: `acesso_negado`, `estado_invalido`, `falha_conexao`. Após voltar, recarregue `GET /me/integrations/strava`.

O sync limitado a uma execução por hora retorna 429 `RATE_LIMIT_EXCEEDED`, com `error.details.retryAfterSeconds`. Schemas de atividades, streams e match estão no OpenAPI e em `docs/spec-strava-integracao-v1.md`.

## Anexos de chat (#10)

Primeiro crie a mídia com `purpose: "CHAT"` em `POST /media` ou `POST /media/upload-session`. Tipos aceitos:
- Imagem: JPEG, PNG, WebP, HEIC até 10 MB.
- Vídeo: MP4 ou QuickTime até 50 MB e 60 segundos.
- Áudio: MP4/AAC ou MPEG até 10 MB e 3 minutos.

Envie mensagem em `POST /chat/threads/{id}/messages` com `{ body?, attachments?: [{ mediaId }] }`. Exige texto ou anexo, aceita até quatro mídias. Áudio deve ser único. Mídia precisa pertencer ao remetente, ser CHAT e não pode ser reutilizada. A resposta contém `attachments[]` com URL assinada, `expiresAt`, tipo e metadados. Renove acesso via `POST /media/{id}/signed-url`. Apenas participantes acessam.

`DELETE /chat/threads/{threadId}/messages/{messageId}` é permitido ao remetente durante 24 horas. Retorna `{ deleted: true }`; a mensagem permanece como tombstone com body vazio, attachments vazios e `deletedAt`. Threads incluem `lastMessage.attachmentKind` e `deletedAt`.

## Notificações (#11)

Registre tokens em `POST /me/device-tokens`: platform IOS, ANDROID ou WEB. Para WEB, `token` é a PushSubscription serializada como JSON. Remova dispositivo em `DELETE /me/device-tokens/{id}`.

`GET /me/notification-preferences` consulta preferências `chat`, `treino`, `aula`, `sessao`, `parado`, `conta`. Atualize parcialmente com PATCH na mesma rota. Padrões: todas ligadas exceto `parado`.

Eventos chegam na raiz APNs, em `data` no FCM (sem bloco `notification`) e como payload Web Push, com `tipo` e IDs de navegação. O backend não notifica o autor da ação. O frontend deve navegar conforme `tipo`, `threadId`, `routineId`, `classId`, `sessionId`, `activityId` e `url` quando presentes.

## Biblioteca de exercícios (#18)

`GET /exercises?scope=all&q=&muscle=` busca catálogo global e exercícios próprios. A busca ignora acentos; muscle usa slug. O seed inclui 173 exercícios em português com músculos e mídia sob Unlicense. Rotinas públicas incluem `media[]` por exercício com `kind`, `url`, `thumbnailUrl` e `expiresAt`. As URLs são assinadas, válidas por até quatro horas ou até expirar o share link.

## Recuperação de senha, conta, rate limit e contratos (#8, #9, #12, #14, #19)

- Esqueci senha: `POST /auth/password/forgot { email }`, resposta 202 uniforme. Reset: `POST /auth/password/reset { token, password }`.
- Denúncia: `POST /chat/threads/{threadId}/messages/{messageId}/report { reason }`.
- Exclusão: `DELETE /me { confirmEmail }` executa a política de remoção descrita na issue #8 e no contrato.
- Rate limit autenticado é por user ID; público é por IP.
- Para formatos completos, erros e paginação, consulte `docs/contrato-frontend-v1.md` e OpenAPI.

## Integração de serviços

Mídia e push real dependem da configuração do ambiente. Push usa `PUSH_PROVIDER=fcm` ou `multi`, credenciais APNs/FCM/VAPID e worker `GET /internal/notifications/tick` autenticado com CRON_SECRET em agendador externo. O catálogo é carregado com `pnpm --filter @open-gym/api exec tsx prisma/seed-exercise-catalog.ts` depois das migrations, usando as credenciais de storage do ambiente.

O deep link `movy://integracoes/strava` precisa estar registrado no app. Para a lista completa de respostas, use os tipos TypeScript e OpenAPI gerados.
