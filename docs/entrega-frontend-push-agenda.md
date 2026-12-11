# Entrega backend: notificações push e agenda de aulas

Guia de integração do frontend para a entrega de push nativo e ações de aula por aluno. Todas as rotas abaixo usam o prefixo `/v1` e exigem `Authorization: Bearer <accessToken>`, exceto o worker interno.

## 1. Registro e remoção do token do aparelho

Registre ou atualize o token depois do login e sempre que o SDK do sistema renovar o token:

```http
POST /v1/me/device-tokens
Content-Type: application/json
```

```json
{
  "platform": "IOS",
  "token": "<token nativo do APNs>",
  "appVersion": "1.2.3"
}
```

`platform` aceita `IOS`, `ANDROID` ou `WEB`. Para Android, envie o token FCM; para iOS, o token APNs. A rota responde `201` com `id`, `platform`, `appVersion`, `lastSeenAt` e `createdAt`. O mesmo token pode ser transferido para a conta que acabou de entrar no aparelho. Um usuário pode manter tokens de vários aparelhos.

Ao sair da conta, remova o registro retornado pelo backend:

```http
DELETE /v1/me/device-tokens/{id}
```

Resposta: `{ "revoked": true }`. Não tente remover tokens de outra conta: o backend limita a operação ao dono. Tokens que o Firebase ou APNs identificar como permanentemente inválidos são removidos pelo backend.

## 2. Preferências de notificações

Carregue as preferências ao abrir as configurações:

```http
GET /v1/me/notification-preferences
```

Chaves disponíveis: `chat`, `treino`, `aula`, `sessao`, `parado`, `conta`. Todas começam ligadas, exceto `parado`. Atualize somente as chaves alteradas:

```http
PATCH /v1/me/notification-preferences
Content-Type: application/json
```

```json
{ "chat": false, "aula": true }
```

As preferências se aplicam à conta em todos os aparelhos. O backend não envia eventos cuja preferência esteja desligada.

## 3. Interpretar o push e navegar

O backend envia push para todos os tokens ativos do destinatário. No Android, o FCM usa apenas `message.data`, sem o bloco `notification`; os valores de `data` são strings. O título vem em `title` e o texto em `message`. No iOS, `aps.alert.title` e `aps.alert.body` carregam o texto; os campos de navegação ficam na raiz do payload e `mutable-content` vem ligado. Não dependa de `category` APNs: o app escolhe as ações pelo campo `tipo`.

| `tipo` | Evento e destinatário | Dados para abrir a tela |
| --- | --- | --- |
| `chat` | Mensagem nova, para o outro participante | `threadId`; `alunoId` para o personal ou `personalId` para o aluno; `sender` é o título |
| `sessao` | Aluno concluiu treino/corrida ou marcou treino feito; para o personal | `sessionId` e `alunoId` quando presentes |
| `parado` | Aluno sem treinar por 7 dias; para o personal | `alunoId` |
| `treino` | Rotina atribuída/ativada/alterada ou treino de hoje; para o aluno | `routineId` e/ou `workoutId` quando presentes |
| `aula` | Aula marcada, remarcada, cancelada ou lembrete | `classId`; para o personal também `alunoId` |
| `vinculo` | Vínculo criado ou encerrado | `alunoId` quando o destinatário é o personal |
| `strava` | Atividade importada do Strava; para o aluno | `activityId` quando presente |

Os identificadores são opcionais quando o evento não tem aquele recurso associado. Faça o tratamento com fallback para a tela principal quando faltar o ID. Em chat, use `sender` também como nome de quem enviou; em notificações de outros tipos o backend não inclui `sender`.

No Android, `channelId` identifica o canal de sistema: `mensagens`, `treinos`, `agenda` ou `conta`. `categoryId` só é enviado para os tipos que têm ação Android configurada: `chat` → `movy_mensagem`, `sessao` → `movy_treino`, `parado` → `movy_parado`. O relógio Wear OS recebe pelo telefone; não é necessário registrar ou enviar token separado para o relógio.

Para notificações de chat, mantenha o botão **Responder** ligado ao `threadId` e ao interlocutor indicado (`alunoId` ou `personalId`). O `sender` é apenas o nome exibido. A foto opcional pode ser entregue pelo backend se configurada no evento; o app deve continuar funcionando sem imagem.

### Mensagem de conclusão de treino

Quando houver nota de esforço, o corpo da notificação começa com `Esforço N.` (N de 1 a 10), seguido do recado do aluno. Preserve esse prefixo ao apresentar o texto: o app/Apple Watch o usa para identificar a nota. Sem nota, o corpo contém apenas o recado.

## 4. Notificações de aula

O personal cria, lista e consulta aulas pelas rotas existentes:

- `POST /v1/me/in-person-classes` — somente `PERSONAL`; cria aula e avisa o aluno.
- `GET /v1/me/in-person-classes?from=YYYY-MM-DD&to=YYYY-MM-DD` — lista do personal; aceita filtros `studentId`, `status`, `limit` e `cursor`.
- `GET /v1/me/in-person-classes/{id}` — consulta do personal.
- `GET /v1/me/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` — calendário agregado para personal e aluno; itens de aula incluem `scope` (`PERSONAL` ou `TRAINEE`).

O aluno vinculado pode remarcar uma aula ou mudar o local:

```http
PATCH /v1/me/in-person-classes/{id}
Content-Type: application/json
```

```json
{
  "startsAt": "2026-12-18T21:00:00.000Z",
  "endsAt": "2026-12-18T22:00:00.000Z",
  "location": "Studio A"
}
```

O aluno só pode alterar `startsAt`, `endsAt`, `location` ou cancelar. Tentativas de editar `studentId`, `title`, `notes` ou status diferente de `CANCELLED` respondem `403`. O personal pode editar os campos e status permitidos. As datas devem ser ISO 8601; a duração máxima é 8 horas.

Qualquer participante pode cancelar, idempotentemente, usando `DELETE /v1/me/in-person-classes/{id}`. Alternativamente, aluno pode enviar `PATCH` com `{ "status": "CANCELLED" }`. A API responde com o recurso atualizado. A outra pessoa recebe aviso de remarcação ou cancelamento; o autor da ação não recebe o próprio push.

O lembrete de aula do servidor é enviado somente ao aluno, uma hora antes. O lembrete do personal deve ser local no app; não agende um segundo lembrete remoto para ele.

## 5. Agendador externo do worker

O backend já expõe a rota do worker; a chamada periódica fica a cargo da ferramenta externa:

```http
GET https://movy-api.vercel.app/v1/internal/notifications/tick
Authorization: Bearer <CRON_SECRET>
```

Configure a ferramenta para chamar a URL **uma vez por minuto**, sem corpo, com timeout de até 65 segundos. Cadastre o mesmo segredo aleatório como `CRON_SECRET` nas variáveis de ambiente de produção da API e como segredo/cabeçalho na ferramenta. Depois de adicionar ou alterar a variável na Vercel, faça um novo deploy para que a função carregue o valor.

Resposta `200`: `{ "processed": 0 }` ou outro número. Zero é normal quando a fila está vazia. `401` significa que o segredo está ausente ou diferente. Não coloque o segredo no app, no repositório, em URLs ou em documentação compartilhada.

Se a aplicação rodar em servidor persistente e o agendador externo for o único responsável pelo worker, configure `OUTBOX_POLL_INTERVAL_MS=0` para desativar o polling interno. Em Vercel, use a ferramenta externa descrita acima.

## 6. Dependências de ambiente e validação ponta a ponta

O backend já implementa o roteamento FCM para Android, APNs de produção para iOS, envio isolado por token, remoção de tokens inválidos e fila de notificações. O envio real exige as credenciais configuradas no ambiente de produção; elas não fazem parte deste documento nem do app. O iOS usa `APNS_TOPIC=app.movy.aluno` e endpoint de produção, portanto valide em aparelho/TestFlight. Um app instalado diretamente pelo Xcode usa APNs de desenvolvimento e não recebe por esta configuração de produção.

Checklist para integração com aparelhos reais:

1. Entrar no app e confirmar `POST /me/device-tokens` com plataforma e token atuais.
2. Mandar mensagem com o app em segundo plano; conferir navegação para a conversa e resposta pelo botão da notificação.
3. Concluir um treino com esforço e recado; conferir `tipo=sessao`, destinatário personal e prefixo `Esforço N.`.
4. Desligar uma preferência e confirmar que o evento daquela categoria não chega.
5. Sair da conta, entrar com outra conta no mesmo aparelho e confirmar que o token fica associado à conta atual.
6. Criar/remarcar/cancelar aula e conferir que somente o outro participante recebe o push apropriado.
7. Confirmar que o aluno recebe o lembrete remoto de uma hora e o personal recebe apenas o lembrete local de 15 minutos.

