import { NotificationType } from './push.types';

export const defaultPreferences = {
  chat: true, treino: true, aula: true, sessao: true, parado: false, conta: true,
};

const routes: Record<string, { topic: keyof typeof defaultPreferences; tipo: string; channel: string; title: string }> = {
  CHAT_MESSAGE_RECEIVED: { topic: 'chat', tipo: 'chat', channel: 'mensagens', title: 'Nova mensagem' },
  ROUTINE_ASSIGNED_OR_ACTIVATED: { topic: 'treino', tipo: 'treino', channel: 'treinos', title: 'Treino novo' },
  ROUTINE_UPDATED: { topic: 'treino', tipo: 'treino', channel: 'treinos', title: 'Treino atualizado' },
  WORKOUT_TODAY: { topic: 'treino', tipo: 'treino', channel: 'treinos', title: 'Treino de hoje' },
  CLASS_CREATED: { topic: 'aula', tipo: 'aula', channel: 'agenda', title: 'Aula marcada' },
  CLASS_UPDATED: { topic: 'aula', tipo: 'aula', channel: 'agenda', title: 'Aula remarcada' },
  CLASS_CANCELLED: { topic: 'aula', tipo: 'aula', channel: 'agenda', title: 'Aula cancelada' },
  CLASS_REMINDER: { topic: 'aula', tipo: 'aula', channel: 'agenda', title: 'Aula em 1 hora' },
  WORKOUT_SESSION_COMPLETED: { topic: 'sessao', tipo: 'sessao', channel: 'treinos', title: 'Treino concluído' },
  RUN_SESSION_COMPLETED: { topic: 'sessao', tipo: 'sessao', channel: 'treinos', title: 'Corrida concluída' },
  WORKOUT_MARKED_DONE: { topic: 'sessao', tipo: 'sessao', channel: 'treinos', title: 'Treino marcado como feito' },
  LINK_CREATED: { topic: 'conta', tipo: 'vinculo', channel: 'conta', title: 'Aluno entrou' },
  LINK_ENDED: { topic: 'conta', tipo: 'vinculo', channel: 'conta', title: 'Vínculo encerrado' },
  INACTIVE_STUDENT: { topic: 'parado', tipo: 'parado', channel: 'treinos', title: 'Aluno parado' },
  STRAVA_REVIEW: { topic: 'conta', tipo: 'strava', channel: 'conta', title: 'Corrida importada do Strava' },
};

export function presentNotification(type: string, payload: Record<string, unknown>) {
  const route = routes[type];
  if (!route) return null;
  const data: Record<string, string> = { tipo: route.tipo };
  for (const key of ['threadId', 'personalId', 'routineId', 'classId', 'startsAt', 'workoutId', 'activityId', 'sessionId']) {
    if (typeof payload[key] === 'string') data[key] = payload[key];
  }
  const studentId = typeof payload.traineeId === 'string' ? payload.traineeId : '';
  let url = studentId ? `/alunos/${studentId}` : '/';
  if (type === NotificationType.CHAT_MESSAGE_RECEIVED) url = `/mensagens?aluno=${studentId}`;
  if (route.topic === 'aula') url = '/agenda';
  if (type === NotificationType.LINK_CREATED) url = `/montar/${studentId}`;
  if (type === NotificationType.LINK_ENDED) url = '/alunos';

  let tag = route.tipo;
  if (data.threadId) tag = `chat-${data.threadId}`;
  if (data.classId) tag = `aula-${data.classId}`;
  if (data.sessionId) tag = `sessao-${data.sessionId}`;

  const chat = route.tipo === 'chat';
  const title = typeof payload.title === 'string' ? payload.title : route.title;
  if (chat) {
    data.sender = title;
    if (payload.senderId === studentId) delete data.personalId;
  }
  if (studentId && (!chat || payload.senderId === studentId)) data.alunoId = studentId;
  const androidCategories: Record<string, string> = {
    chat: 'movy_mensagem', sessao: 'movy_treino', parado: 'movy_parado',
  };

  return {
    ...route,
    categoryId: androidCategories[route.tipo],
    data,
    url,
    tag,
    title,
    body: typeof payload.message === 'string' ? payload.message : 'Você tem uma atualização no Movy.',
  };
}
