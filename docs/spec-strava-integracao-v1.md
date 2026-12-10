# Especificação técnica — Integração Strava (importação de corridas)

Versão 1.0 · 09/12/2026 · alvo: monorepo `grouper` (`apps/api`, NestJS 11 + Prisma 6 + Postgres/Neon, deploy Vercel)  
Issue: [#4 Conectar com o Strava](https://github.com/Alorencatto/movy-backend/issues/4)  
ADR: [0003-strava-run-execution.md](./decisions/0003-strava-run-execution.md)

## 1. Objetivo e escopo

Importar atividades de corrida do Strava para o atleta Movy, associá-las ao treino prescrito e registrar a execução real. O personal vê status de execução / adesão; métricas Strava ficam restritas ao atleta (padrão seguro §2.1).

**Dentro do escopo:** OAuth 2.0 + refresh/revogação; webhook create/update/delete + desautorização; backfill + re-sync; `SessionRun`; matching; purga LGPD; camada genérica para Coros.

**Fora:** upload para Strava; segmentos/leaderboards; GPS/streams persistidos; análise além de plano vs. realizado.

## 2. Bloqueios

1. **Disclosure (§2.1):** Strava Data só pode ser exibido ao usuário que autorizou. Implementar padrão 1: personal vê “executado” sem métricas Strava. Fase 5 de visão personal só em produção após definição legal.
2. **Capacidade:** app novo = 1 atleta; upgrade 10; acima exige review. Iniciar review cedo.
3. **Registro:** app em strava.com/settings/api; callback HTTPS no domínio da API; webhook porta 443.

## 3. Adaptações ao repo

| Spec genérica | Repo atual |
|---|---|
| `src/runs`, `src/integrations/strava` | `apps/api/src/runs`, `apps/api/src/integrations/strava` |
| `WorkoutSession.userId` | `traineeId` + relação `TraineeSessions` |
| `SyncJobType` | inclui `REVOKE_CONNECTION` |
| timezone do atleta | `User.timezone` default `America/Sao_Paulo` |
| `runDataRemovedAt` | coluna em `WorkoutSession` |

## 4. Modelo de dados (resumo)

Enums: `ExternalProvider`, `ExternalActivityStatus`, `ActivityMatchStatus`, `RunExecutionSource`, `SyncJobType` (+ `REVOKE_CONNECTION`), `SyncJobStatus`, `WebhookEventStatus`.

Tabelas: `strava_connections`, `oauth_states`, `external_activities`, `session_runs`, `session_run_segments`, `strava_webhook_events`, `sync_jobs`, `strava_api_quota`.

`athleteId` (BigInt) serializado sempre como string nas respostas.

## 5. Arquitetura

```
apps/api/src/runs/                 → execução (sem dependência Strava)
apps/api/src/integrations/strava/  → OAuth, API client, webhook, sync, crypto
```

Worker: `POST /v1/internal/strava/worker` + Vercel Cron minuto a minuto.

## 6. Contratos HTTP (prefixo `/v1`)

**Públicas:** callback OAuth, webhook GET/POST.  
**Atleta:** `/me/integrations/strava*`, `/me/external-activities*`, `/me/run-sessions*`.  
**Personal:** `GET /students/:id/run-sessions` filtra `source != STRAVA`.  
**Interno:** worker com segredo.

Códigos: `STRAVA_NOT_CONNECTED`, `STRAVA_REVOKED`, `STRAVA_RATE_LIMITED`, `STRAVA_ACTIVITY_NOT_FOUND`, `STRAVA_NOT_CONFIGURED`, `RUN_SESSION_ALREADY_HAS_ACTIVITY`.

### 6.1 OAuth e estado da conexão

1. Faça `POST /me/integrations/strava/connect` com `{ "returnTo": "app" }` no app ou `{ "returnTo": "web" }` no painel. Corpo omitido equivale a `app`. O `201` retorna `{ authorizationUrl, expiresAt }`. Abra a URL no navegador antes de `expiresAt` (10 minutos).
2. O Strava volta ao endpoint público `GET /integrations/strava/callback`. A API consome o estado de uso único e responde `302` para `movy://integracoes/strava` no app ou `https://painel.movy.app/integracoes/strava` na web. A query contém `status=ok` na conexão concluída, ou `status=erro&motivo=...` com `acesso_negado`, `estado_invalido` ou `falha_conexao`. Sem estado válido, a API usa o destino do app.
3. A tela de destino consulta `GET /me/integrations/strava` após o retorno para ler o estado persistido:

   ```ts
   interface StravaStatus {
     connected: boolean;
     athleteId: string | null;
     scope: string | null;
     connectedAt: string | null; // ISO 8601
     lastSyncAt: string | null;  // ISO 8601
     status: 'CONNECTED' | 'DISCONNECTED' | 'EXPIRED' | 'REVOKED' | 'ERROR';
   }
   ```

O campo `connected` indica uma conexão que não foi revogada. `status` também indica expiração do token e erros de sincronização.

`POST /me/integrations/strava/sync` retorna `202 { "enqueued": true }`. Uma solicitação durante a janela de uma hora desde o último backfill recebe `429` com `error.code = "RATE_LIMIT_EXCEEDED"` e `error.details.retryAfterSeconds`. O limite geral da API também pode responder `429` com o mesmo código, sem esse campo.

### 6.2 Atividades importadas

- `GET /me/external-activities` retorna `{ items: ExternalActivity[], page: number, perPage: number, total: number }`.
- `GET /me/external-activities/{id}` retorna `200 ExternalActivity`.
- `POST /me/external-activities/{id}/match` recebe `{ sessionId: string }` e retorna `201 ExternalActivity` com `matchStatus: 'MATCHED'` e `matchedSessionId` preenchido.
- `GET /me/external-activities/{id}/streams` retorna um objeto com as séries disponíveis: `time`, `distance`, `heartrate`, `velocity_smooth`, `altitude` e `latlng`. Cada série tem `data` com até 500 pontos e pode ter os metadados originais `original_size`, `resolution` e `series_type`. Os pontos são números, com exceção de `latlng`, que contém pares `[latitude, longitude]`. Uma série indisponível fica ausente.

```ts
interface ExternalActivity {
  id: string;
  provider: 'strava';
  providerActivityId: string;
  sportType: string;
  name: string;
  startedAt: string; // ISO 8601
  elapsedSeconds: number;
  movingSeconds: number;
  distanceMeters: number;
  elevationGainM: number | null;
  avgSpeedMps: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  calories: number | null;
  isManual: boolean;
  splits: Array<{
    distance: number; // metros
    elapsedTime: number; // segundos
    movingTime: number; // segundos
    paceSecPerKm: number | null;
    avgHr: number | null;
    elevationDiff: number | null;
  }>;
  matchStatus: 'UNMATCHED' | 'SUGGESTED' | 'MATCHED' | 'IGNORED';
  matchConfidence: number | null;
  matchedSessionId: string | null;
  fetchedAt: string; // ISO 8601
  attribution: 'Powered by Strava';
}
```

## 7. Matching (0–100)

Data exata +40; weekday +25; ±1 dia +10; distância ±10/25/40% → +30/+20/+10; pace na faixa +20 / ±15s +10; sem outra execução no workout +10.

- ≥70 + margem ≥15 → `MATCHED`
- 45–69 ou empate → `SUGGESTED`
- &lt;45 → `UNMATCHED`

Esportes: `Run`, `TrailRun`, `VirtualRun`. Ignorar `manual=true`.

## 8. LGPD

Consentimento + versão; disconnect chama deauthorize + purga física de `ExternalActivity` e `SessionRun` source=STRAVA; mantém `WorkoutSession` com `runDataRemovedAt`; webhook `authorized=false` igual.

## 9. Fases

0 decisões/paralelo · 1 runs sem Strava · 2 OAuth · 3 webhook/import · 4 backfill/cota · 5 matching · 6 robustez.

## 10. Env

`STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_REDIRECT_URI`, `STRAVA_WEBHOOK_VERIFY_TOKEN`, `STRAVA_WEBHOOK_SUBSCRIPTION_ID`, `STRAVA_TOKEN_ENCRYPTION_KEY`, `STRAVA_TOKEN_KEY_VERSION`, `STRAVA_API_BASE_URL`, `STRAVA_BACKFILL_DAYS`, `STRAVA_BACKFILL_REQUESTS_PER_TICK`, `STRAVA_WORKER_SECRET`, `STRAVA_SYNC_POLL_INTERVAL_MS`, `MOVY_APP_STRAVA_REDIRECT`, `MOVY_WEB_STRAVA_REDIRECT`, `CRON_SECRET`.

Sem chaves (dev ou prod): rotas Strava retornam `503 STRAVA_NOT_CONFIGURED`. Se qualquer variável core Strava for definida, o conjunto completo é obrigatório.
