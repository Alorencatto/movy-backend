export const UserRole = {
  PERSONAL: 'PERSONAL',
  TRAINEE: 'TRAINEE',
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const StudioStatus = {
  ACTIVE: 'ACTIVE',
  DISABLED: 'DISABLED',
} as const;
export type StudioStatus = (typeof StudioStatus)[keyof typeof StudioStatus];

export const StudioMemberRole = {
  OWNER: 'OWNER',
  ADMIN: 'ADMIN',
  COACH: 'COACH',
} as const;
export type StudioMemberRole = (typeof StudioMemberRole)[keyof typeof StudioMemberRole];

export const StudioStudentStatus = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
  ENDED: 'ENDED',
} as const;
export type StudioStudentStatus =
  (typeof StudioStudentStatus)[keyof typeof StudioStudentStatus];

export const ExerciseType = {
  REPS: 'REPS',
  TIME: 'TIME',
  BODYWEIGHT: 'BODYWEIGHT',
  DISTANCE: 'DISTANCE',
} as const;
export type ExerciseType = (typeof ExerciseType)[keyof typeof ExerciseType];

export const WorkoutModality = {
  STRENGTH: 'STRENGTH',
  RUNNING: 'RUNNING',
} as const;
export type WorkoutModality = (typeof WorkoutModality)[keyof typeof WorkoutModality];

export const RunWorkoutType = {
  EASY: 'EASY',
  TEMPO: 'TEMPO',
  INTERVAL: 'INTERVAL',
  LONG: 'LONG',
  RECOVERY: 'RECOVERY',
  CUSTOM: 'CUSTOM',
} as const;
export type RunWorkoutType = (typeof RunWorkoutType)[keyof typeof RunWorkoutType];

export const WorkoutSegmentRole = {
  WARMUP: 'WARMUP',
  WORK: 'WORK',
  RECOVERY: 'RECOVERY',
  COOLDOWN: 'COOLDOWN',
  REPEAT_GROUP: 'REPEAT_GROUP',
} as const;
export type WorkoutSegmentRole = (typeof WorkoutSegmentRole)[keyof typeof WorkoutSegmentRole];

export const WorkoutWeekday = {
  MONDAY: 'MONDAY',
  TUESDAY: 'TUESDAY',
  WEDNESDAY: 'WEDNESDAY',
  THURSDAY: 'THURSDAY',
  FRIDAY: 'FRIDAY',
  SATURDAY: 'SATURDAY',
  SUNDAY: 'SUNDAY',
} as const;
export type WorkoutWeekday = (typeof WorkoutWeekday)[keyof typeof WorkoutWeekday];

export const PlannedSetType = {
  WORK: 'WORK',
  WARMUP: 'WARMUP',
  DROP: 'DROP',
} as const;
export type PlannedSetType = (typeof PlannedSetType)[keyof typeof PlannedSetType];

export const MuscleRole = {
  PRIMARY: 'PRIMARY',
  SECONDARY: 'SECONDARY',
} as const;
export type MuscleRole = (typeof MuscleRole)[keyof typeof MuscleRole];

export const RoutineStatus = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
} as const;
export type RoutineStatus = (typeof RoutineStatus)[keyof typeof RoutineStatus];

export const RoutineKind = {
  ASSIGNED: 'ASSIGNED',
  TEMPLATE: 'TEMPLATE',
} as const;
export type RoutineKind = (typeof RoutineKind)[keyof typeof RoutineKind];

export const RunExecutionSource = {
  APP: 'APP',
  MANUAL: 'MANUAL',
  STRAVA: 'STRAVA',
} as const;
export type RunExecutionSource = (typeof RunExecutionSource)[keyof typeof RunExecutionSource];

export const InPersonClassStatus = {
  SCHEDULED: 'SCHEDULED',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  NO_SHOW: 'NO_SHOW',
} as const;
export type InPersonClassStatus = (typeof InPersonClassStatus)[keyof typeof InPersonClassStatus];

export const ErrorCode = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  CURRENT_PASSWORD_INVALID: 'CURRENT_PASSWORD_INVALID',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  REFRESH_TOKEN_REUSED: 'REFRESH_TOKEN_REUSED',
  RESET_TOKEN_INVALID: 'RESET_TOKEN_INVALID',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  EMAIL_ALREADY_IN_USE: 'EMAIL_ALREADY_IN_USE',
  INVITATION_INVALID: 'INVITATION_INVALID',
  INVITATION_EXPIRED: 'INVITATION_EXPIRED',
  INVITATION_REVOKED: 'INVITATION_REVOKED',
  INVITATION_ALREADY_USED: 'INVITATION_ALREADY_USED',
  INVITATION_SELF_ACCEPT: 'INVITATION_SELF_ACCEPT',
  LINK_ALREADY_EXISTS: 'LINK_ALREADY_EXISTS',
  LINK_REVOKED: 'LINK_REVOKED',
  ROUTINE_REVISION_CONFLICT: 'ROUTINE_REVISION_CONFLICT',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  WORKOUT_UNAVAILABLE: 'WORKOUT_UNAVAILABLE',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  STRAVA_NOT_CONNECTED: 'STRAVA_NOT_CONNECTED',
  STRAVA_REVOKED: 'STRAVA_REVOKED',
  STRAVA_RATE_LIMITED: 'STRAVA_RATE_LIMITED',
  STRAVA_ACTIVITY_NOT_FOUND: 'STRAVA_ACTIVITY_NOT_FOUND',
  STRAVA_NOT_CONFIGURED: 'STRAVA_NOT_CONFIGURED',
  RUN_SESSION_ALREADY_HAS_ACTIVITY: 'RUN_SESSION_ALREADY_HAS_ACTIVITY',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    requestId: string;
  };
}

export interface PaginatedResponse<T> {
  items: T[];
  nextCursor: string | null;
}
