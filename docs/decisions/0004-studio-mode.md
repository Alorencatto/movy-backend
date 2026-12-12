# ADR 0004 — Modo Studio (equipes de personais)

**Data:** 2026-12-12  
**Status:** Aceito

## Contexto

A Movy nasce com vínculo direto `PERSONAL → TRAINEE` (`TrainerStudentLink`). Studios de 2–10 professores precisam compartilhar alunos, modelos e visão consolidada sem virar ERP de academia.

## Decisão

1. Studio é camada **acima** do personal solo. Contas sem studio continuam iguais.
2. Papéis de studio ficam em `StudioMembership` (`OWNER` | `ADMIN` | `COACH`), **não** em `UserRole` global.
3. Aluno da unidade: `StudioStudent` com `primaryCoachId` obrigatório.
4. **COACH** acessa só alunos com `primaryCoachId = ele`. **OWNER/ADMIN** veem todos.
5. Autorização legado (`assertActiveLink` / `assertOpenLink`) também aceita acesso via studio (mesmas regras).
6. Convite com `studioId` cria `TrainerStudentLink` com o coach responsável **e** `StudioStudent`.
7. Templates/exercícios podem ter `studioId` para biblioteca da unidade.
8. Fora do MVP: turmas em grupo, financeiro, catraca, multiunidade.

## Consequências

- Histórico/anamnese/sessões permanecem no aluno; troca de coach não apaga dados.
- Chat/agenda 1:1 continuam baseados em `TrainerStudentLink` com o coach responsável.
- Migrar asserts via helper central evita buracos de permissão ao expandir o domínio.
