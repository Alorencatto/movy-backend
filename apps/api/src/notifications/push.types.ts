export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');

export interface PushMessage {
  token: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushProvider {
  send(message: PushMessage): Promise<{ providerMessageId: string | null }>;
}

export const NotificationType = {
  WORKOUT_SESSION_COMPLETED: 'WORKOUT_SESSION_COMPLETED',
  ROUTINE_ASSIGNED_OR_ACTIVATED: 'ROUTINE_ASSIGNED_OR_ACTIVATED',
  CHAT_MESSAGE_RECEIVED: 'CHAT_MESSAGE_RECEIVED',
} as const;

export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];
