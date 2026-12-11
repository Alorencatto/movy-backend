import type { PushPlatform } from '@prisma/client';

export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');

export interface PushMessage {
  token: string;
  platform?: PushPlatform;
  title: string;
  body: string;
  data?: Record<string, string>;
  url?: string;
  tag?: string;
  channel?: string;
  categoryId?: string;
  badge?: number;
}

export interface PushProvider {
  send(message: PushMessage): Promise<{ providerMessageId: string | null }>;
}

export class PushDeliveryError extends Error {
  constructor(readonly status: number, readonly invalidToken = false) {
    super(`Push provider returned ${status}`);
  }
}

export const NotificationType = {
  WORKOUT_SESSION_COMPLETED: 'WORKOUT_SESSION_COMPLETED',
  RUN_SESSION_COMPLETED: 'RUN_SESSION_COMPLETED',
  WORKOUT_MARKED_DONE: 'WORKOUT_MARKED_DONE',
  ROUTINE_ASSIGNED_OR_ACTIVATED: 'ROUTINE_ASSIGNED_OR_ACTIVATED',
  ROUTINE_UPDATED: 'ROUTINE_UPDATED',
  WORKOUT_TODAY: 'WORKOUT_TODAY',
  CHAT_MESSAGE_RECEIVED: 'CHAT_MESSAGE_RECEIVED',
  CLASS_CREATED: 'CLASS_CREATED',
  CLASS_UPDATED: 'CLASS_UPDATED',
  CLASS_CANCELLED: 'CLASS_CANCELLED',
  CLASS_REMINDER: 'CLASS_REMINDER',
  LINK_CREATED: 'LINK_CREATED',
  LINK_ENDED: 'LINK_ENDED',
  INACTIVE_STUDENT: 'INACTIVE_STUDENT',
  STRAVA_REVIEW: 'STRAVA_REVIEW',
} as const;

export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];
