export interface McpPromptArgument {
  name: string;
  description: string;
  required?: boolean;
}

export interface McpPromptMessage {
  role: 'user' | 'assistant';
  content: {
    type: 'text';
    text: string;
  };
}

export interface McpPromptDefinition {
  name: string;
  description: string;
  arguments: McpPromptArgument[];
  render(args: Record<string, string | undefined>): {
    description: string;
    messages: McpPromptMessage[];
  };
}

function requireArg(args: Record<string, string | undefined>, name: string, promptName: string): string {
  const val = args[name]?.trim();
  if (!val) {
    throw new Error(`Argumento obrigatório "${name}" ausente para o prompt "${promptName}".`);
  }
  return val;
}

export function buildPromptCatalog(): McpPromptDefinition[] {
  return [
    {
      name: 'revisao-carteira',
      description:
        'Revisa a saúde da carteira do personal, identifica alunos com sinais de atenção e sugere prioridades de acompanhamento.',
      arguments: [
        {
          name: 'from',
          description: 'Data inicial opcional (YYYY-MM-DD) para o resumo de progresso.',
          required: false,
        },
        {
          name: 'to',
          description: 'Data final opcional (YYYY-MM-DD) para o resumo de progresso.',
          required: false,
        },
      ],
      render(args) {
        const periodNote =
          args.from || args.to
            ? `Use o período from="${args.from ?? ''}" e to="${args.to ?? ''}" ao consultar resumos.`
            : 'Sem datas informadas: use o padrão da API (últimos 28 dias no fuso de cada aluno).';

        return {
          description: 'Revisão semanal/periódica da carteira do personal.',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: [
                  'Faça uma revisão completa da minha carteira de alunos seguindo estas etapas:',
                  '1. Chame `portfolio_get_health` para obter a visão geral da carteira.',
                  '2. Chame `students_list` (com `status: "ACTIVE"`) para listar os alunos ativos e convites pendentes.',
                  `3. Para os alunos ativos que precisarem de análise detalhada, chame \`student_progress_summary_get\`. ${periodNote}`,
                  '4. Destaque quem apresenta alertas em `attention` (`NO_SESSION_7D`, `ADHERENCE_BELOW_50`, `VOLUME_DROP_20`) e ordene por prioridade.',
                  '5. Para cada aluno prioritário, sugira a próxima ação prática (ex.: mensagem de acompanhamento via `student_chat_thread_open` + `chat_messages_send` ou revisão de plano).',
                  'Regras: não invente métricas que a API não retornou, não envie mensagens nem altere planos sem minha confirmação explícita.',
                ].join('\n'),
              },
            },
          ],
        };
      },
    },
    {
      name: 'planejar-proximo-treino',
      description:
        'Reúne ficha, anamnese, histórico de treinos e plano atual de um aluno para propor e gravar o próximo plano com segurança.',
      arguments: [
        {
          name: 'studentId',
          description: 'UUID do aluno com vínculo ativo.',
          required: true,
        },
        {
          name: 'from',
          description: 'Data inicial opcional (YYYY-MM-DD) para analisar o progresso recente.',
          required: false,
        },
        {
          name: 'to',
          description: 'Data final opcional (YYYY-MM-DD) para analisar o progresso recente.',
          required: false,
        },
        {
          name: 'goalNotes',
          description: 'Observações extras do personal para o próximo ciclo (opcional).',
          required: false,
        },
      ],
      render(args) {
        const studentId = requireArg(args, 'studentId', 'planejar-proximo-treino');
        const periodFilter =
          args.from || args.to
            ? ` (passando from="${args.from ?? ''}" e to="${args.to ?? ''}")`
            : '';
        const notesLine = args.goalNotes?.trim()
          ? `Observações adicionais do personal: ${args.goalNotes.trim()}`
          : '';

        return {
          description: `Planejamento do próximo plano para o aluno ${studentId}.`,
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: [
                  `Prepare o planejamento do próximo treino para o aluno \`${studentId}\`:`,
                  '1. Leia a ficha com `students_get`. Se o aluno estiver inativo (`INACTIVE`), avise que planos exigem vínculo ativo e pare antes de tentar criar/listar planos.',
                  '2. Leia a anamnese atual com `student_anamnesis_get` (atenção a lesões, restrições, medicamentos e respostas PAR-Q).',
                  `3. Analise o que foi treinado chamando \`student_progress_summary_get\`${periodFilter}, \`student_timeline_get\`, \`student_workout_sessions_list\` e, se houver corrida, \`student_run_sessions_get\`.`,
                  '4. Consulte os planos atuais com `student_routines_list` e abra o plano vigente com `routines_get` (anotando a `revision` atual).',
                  '5. Apresente um resumo objetivo do que foi observado e uma proposta clara do próximo plano (força e/ou corrida), aguardando minha aprovação antes de gravar.',
                  '6. Quando eu aprovar: use `exercises_search` para IDs válidos do catálogo, grave via `student_routines_create` + `routines_replace` (sempre informando `baseRevision`, respeitando `runType`/`segments` com `exercises: []` em corridas e no máximo um entre `scheduledDate` e `scheduledWeekday`), e só ative com `routines_activate` se eu confirmar.',
                  notesLine,
                ]
                  .filter(Boolean)
                  .join('\n'),
              },
            },
          ],
        };
      },
    },
    {
      name: 'briefing-do-dia',
      description:
        'Monta o briefing diário do personal com agenda, aulas presenciais do dia e conversas pendentes no chat.',
      arguments: [
        {
          name: 'date',
          description: 'Data do briefing no formato YYYY-MM-DD (se omitida, use a data de hoje).',
          required: false,
        },
      ],
      render(args) {
        const targetDate = args.date?.trim() || 'hoje (formato YYYY-MM-DD)';
        return {
          description: `Briefing diário do personal para ${targetDate}.`,
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: [
                  `Monte meu briefing do dia para ${targetDate}:`,
                  '1. Consulte `calendar_get` e `in_person_classes_list` para essa data (`from` e `to` cobrindo o dia).',
                  '2. Liste minhas conversas com `chat_threads_list` e destaque mensagens não lidas ou pendentes de resposta.',
                  '3. Para cada aluno com aula presencial agendada hoje, consulte `students_get` (e, se útil, `student_progress_summary_get`) para resumir objetivo, último treino e pontos de atenção.',
                  '4. Entregue um resumo enxuto em ordem cronológica, sem cancelar/remarcar aulas ou enviar mensagens sem minha confirmação.',
                ].join('\n'),
              },
            },
          ],
        };
      },
    },
    {
      name: 'onboarding-aluno',
      description:
        'Guia o convite de um novo aluno, lembrete do token único, preenchimento da anamnese e aplicação opcional de modelo de treino.',
      arguments: [
        {
          name: 'email',
          description: 'E-mail de contato do novo aluno.',
          required: true,
        },
        {
          name: 'name',
          description: 'Nome do aluno (opcional).',
          required: false,
        },
        {
          name: 'goal',
          description:
            'Objetivo opcional: HYPERTROPHY, WEIGHT_LOSS, CONDITIONING, RUNNING, HEALTH ou OTHER.',
          required: false,
        },
        {
          name: 'templateId',
          description: 'UUID opcional de um modelo de plano para aplicar após o vínculo ficar ativo.',
          required: false,
        },
      ],
      render(args) {
        const email = requireArg(args, 'email', 'onboarding-aluno');
        const extras = [
          args.name?.trim() ? `nome="${args.name.trim()}"` : null,
          args.goal?.trim() ? `goal="${args.goal.trim()}"` : null,
          args.templateId?.trim() ? `templateId="${args.templateId.trim()}"` : null,
        ]
          .filter(Boolean)
          .join(', ');

        return {
          description: `Fluxo de onboarding para ${email}.`,
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: [
                  `Conduza o onboarding do novo aluno com e-mail \`${email}\`${extras ? ` (${extras})` : ''}:`,
                  '1. Confirme comigo os dados do convite (`email`, `expiresInHours` entre 1 e 720, e opcionais `name`, `whatsapp`, `birthDate`, `goal`, `goalNotes`).',
                  '2. Ao criar com `invitations_create`, exiba o token retornado destacando explicitamente que ele aparece uma única vez e não volta na listagem.',
                  '3. Explique os próximos passos assim que o aluno aceitar o convite e o vínculo ficar `ACTIVE`:',
                  '   - Registrar a anamnese inicial via `student_anamnesis_save` (incluindo PAR-Q quando disponível).',
                  args.templateId?.trim()
                    ? `   - Aplicar o modelo \`${args.templateId.trim()}\` via \`routine_templates_apply\` (gera rascunho) e revisar antes de ativar.`
                    : '   - Opcionalmente listar modelos com `routine_templates_list` e aplicar um via `routine_templates_apply` (gera rascunho).',
                ].join('\n'),
              },
            },
          ],
        };
      },
    },
  ];
}
