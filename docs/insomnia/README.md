# Collection do Insomnia

Importe `opengym-insomnia.json` no Insomnia usando **Import > File** e selecione o ambiente da collection. A collection contém todas as 35 operações do OpenAPI da API. O endereço padrão é `http://localhost:4000/v1`; altere `base_url` se necessário. Para iniciar a API e o banco, siga o README na raiz do projeto.

## Autenticação

1. Ajuste `email` e `password` no ambiente e execute **Create account and select initial roles** ou **Authenticate with email/password and issue session**. O cadastro de exemplo cria um aluno (`TRAINEE`); para criar um personal, use outro email e altere `roles` para `["PERSONAL"]` no corpo da requisição.
2. Copie `accessToken` e `refreshToken` da resposta para `access_token` e `refresh_token` no ambiente. As requisições protegidas usam `access_token` como Bearer token. Ao trocar de usuário, atualize os dois tokens.
3. Para renovar a sessão, execute **Rotate refresh session and issue fresh access token** e substitua os dois tokens pelos retornados: o refresh token anterior deixa de valer. O logout do exemplo revoga o token informado; envie `{}` para revogar todas as sessões.

## Fluxos de teste

- **Vínculo:** autenticado como personal, crie um convite e copie o ID e o token retornados para `invitation_id` e `invitation_token`. Autentique-se como aluno e aceite o convite. Use o ID do aluno em `student_id` e volte ao token do personal para consultar ou criar rotinas para ele. O token do convite é exibido apenas na criação.
- **Exercícios e mídia:** liste os exercícios ou crie um exercício privado e copie seu ID para `exercise_id`. Para enviar mídia, selecione um arquivo no campo `file` da requisição multipart e copie o ID retornado para `media_id`.
- **Rotinas e treinos:** crie uma rotina usando um `exercise_id` acessível, copie o ID para `routine_id` e ative-a. Liste os treinos disponíveis como aluno e copie o ID do treino para `workout_id`. Ao substituir uma rotina, ajuste `baseRevision` no corpo para a revisão atual; ao enviar uma sessão, ajuste `routineRevision` para a revisão do pacote offline. Confira os demais dados do corpo conforme o plano retornado.
- **Corrida (prescrição):** no body da rotina use `"modality": "RUNNING"`, `"runType": "INTERVAL"` (ou `EASY`/`TEMPO`/`LONG`/…) e `segments` em vez de `exercises`. Intervalados usam `role: "REPEAT_GROUP"` com `repeatCount` e `children`. Pace é em segundos/km. O seed inclui os exercícios globais `Corrida` e `Trote` (`DISTANCE`); a prescrição RUNNING não precisa referenciá-los.
- **Sessão offline:** os UUIDs de sessão, exercício e série estão no ambiente. Reenvie o mesmo corpo para testar idempotência; para uma nova sessão, gere novos UUIDs. Alterar o corpo mantendo o mesmo ID provoca conflito.
- **Compartilhamento:** crie um link e copie seu ID e token para `share_link_id` e `share_token`. O token é retornado somente na criação. A consulta pública não exige autenticação.

Os filtros e cursores das listagens estão desativados por padrão; habilite os parâmetros desejados na requisição. Algumas operações exigem um usuário com papel `PERSONAL`, vínculo ativo ou propriedade do recurso. Os IDs e tokens devem ser copiados das respostas para o ambiente manualmente.

## Dados de exemplo pela API

Com o banco e a API locais em execução, rode `pnpm prisma:seed` e depois `pnpm seed:api`. Se a API estiver em outra porta, use `SEED_API_URL=http://localhost:4000/v1 pnpm seed:api`. O script cria ou reutiliza as contas `personal.seed@opengym.local` e `aluno.seed@opengym.local`, ambas com senha `OpenGymSeed123!`, vincula o aluno e cria uma rotina ativa. Ele imprime os IDs para consulta; use o login da collection para obter os tokens. Essas credenciais são apenas para desenvolvimento local. O script não altera contas existentes com outros emails e aceita somente URLs locais.
