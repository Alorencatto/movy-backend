# ADR-0003: Execução de corrida + integração Strava

Status: Aceita  
Data: 2026-12-09

## Contexto

A prescrição `RUNNING` (ADR-0002) já existe. Falta registrar a execução real (distância, pace, FC, parciais) e importar atividades do Strava. O API Agreement do Strava (vigente 01/06/2026) restringe disclosure de dados do atleta a terceiros — o personal não pode ver métricas brutas do Strava.

## Decisão

1. **Módulo `runs` independente do Strava** — `SessionRun` / `SessionRunSegment` com `source: APP | MANUAL | STRAVA`. O personal vê execuções `APP`/`MANUAL`; métricas `STRAVA` ficam restritas ao atleta até aval escrito do Strava.
2. **Integração em `integrations/strava`** — OAuth, webhook, sync jobs, cifra AES-256-GCM dos tokens. Dependência unidirecional: strava → runs.
3. **Provedor genérico** — `ExternalProvider` (`STRAVA | COROS`) e `ExternalActivity` preparados para Coros (#3) sem redesenhar `runs`.
4. **Worker serverless** — fila `SyncJob` + rota interna + Vercel Cron (não depender de `setInterval` do outbox push).
5. **Matching** — scoring atividade → treino prescrito com auto-match / sugestão / manual; timezone no `User` (default `America/Sao_Paulo`).
6. **Convenções do repo** — FKs de sessão usam `traineeId`; enums incluem `REVOKE_CONNECTION` em `SyncJobType`.

## Consequências

- Spec completa: [`docs/spec-strava-integracao-v1.md`](../spec-strava-integracao-v1.md).
- Fase 0 (registro do app Strava, capacidade, consulta legal) é paralela e não bloqueia Fases 1–4.
- Upload para Strava, streams persistidos e Coros ficam fora deste ADR.
