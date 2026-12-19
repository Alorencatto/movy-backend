/**
 * Movy API v1 — contrato de dados (rascunho 1.0)
 *
 * Tipos derivados do código atual de apps/api. Não há dependência de runtime.
 * Datas são strings ISO-8601 em UTC (ex.: "2026-12-07T10:00:00.000Z").
 * Cargas são números em kg (até 2 casas decimais).
 *
 * DESENVOLVIMENTO: o backend roda com AUTH_DISABLED=true e não exige Bearer token.
 * A identidade usada é o header X-Dev-User-Id ou o usuário dev padrão (PERSONAL + TRAINEE).
 * Quando a autenticação for reativada, use as rotas /auth e envie Authorization: Bearer.
 */

export type UUID = string;
export type ISODateString = string;

/* -------------------------------------------------------------------------- */
/* Enums                                                                      */
/* -------------------------------------------------------------------------- */

export type UserRole = 'PERSONAL' | 'TRAINEE';

/** DISABLED é produzido por `DELETE /me` (soft-delete). */
export type UserStatus = 'ACTIVE' | 'DISABLED';

export type EmailDeliveryStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

export type ExerciseType = 'REPS' | 'TIME' | 'BODYWEIGHT' | 'DISTANCE';

export type WorkoutModality = 'STRENGTH' | 'RUNNING';

export type RunWorkoutType = 'EASY' | 'TEMPO' | 'INTERVAL' | 'LONG' | 'RECOVERY' | 'CUSTOM';

export type WorkoutSegmentRole = 'WARMUP' | 'WORK' | 'RECOVERY' | 'COOLDOWN' | 'REPEAT_GROUP';

/** ARCHIVED existe no banco, mas ainda não é produzido pela API. */
export type ExerciseStatus = 'ACTIVE' | 'ARCHIVED';

export type MuscleRole = 'PRIMARY' | 'SECONDARY';

/** ARCHIVED existe no banco, mas ainda não há endpoint de arquivamento. */
export type RoutineStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';

export type RoutineKind = 'ASSIGNED' | 'TEMPLATE';

export type PlannedSetType = 'WORK' | 'WARMUP' | 'DROP';

/** Único status existente hoje. */
export type WorkoutSessionStatus = 'COMPLETED';

export type InPersonClassStatus = 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

export type WorkoutWeekday =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

/** Existe no banco, mas não é exposto nas respostas atuais. */
export type LinkStatus = 'ACTIVE' | 'INACTIVE' | 'ENDED';

/** Existe no banco, mas não é exposto nas respostas atuais. */
export type MediaStatus = 'ACTIVE' | 'DELETED';

/* -------------------------------------------------------------------------- */
/* Erros e paginação                                                          */
/* -------------------------------------------------------------------------- */

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'INVALID_CREDENTIALS'
  | 'CURRENT_PASSWORD_INVALID'
  | 'TOKEN_EXPIRED'
  | 'REFRESH_TOKEN_REUSED'
  | 'RESET_TOKEN_INVALID'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'EMAIL_ALREADY_IN_USE'
  | 'INVITATION_INVALID'
  | 'INVITATION_EXPIRED'
  | 'INVITATION_REVOKED'
  | 'INVITATION_ALREADY_USED'
  | 'INVITATION_SELF_ACCEPT'
  | 'LINK_ALREADY_EXISTS'
  | 'LINK_REVOKED'
  | 'ROUTINE_REVISION_CONFLICT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'WORKOUT_UNAVAILABLE'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMIT_EXCEEDED'
  | 'INTERNAL_ERROR'
  | 'STRAVA_NOT_CONNECTED'
  | 'STRAVA_REVOKED'
  | 'STRAVA_RATE_LIMITED'
  | 'STRAVA_ACTIVITY_NOT_FOUND'
  | 'STRAVA_NOT_CONFIGURED'
  | 'RUN_SESSION_ALREADY_HAS_ACTIVITY';

export interface ApiErrorResponse {
  error: {
    code: ErrorCode | string;
    message: string;
    details?: Record<string, unknown>;
    requestId: string;
  };
}

export interface PaginatedResponse<T> {
  items: T[];
  /** Cursor opaco. Envie de volta em `cursor`, nunca monte manualmente. */
  nextCursor: string | null;
}

export interface CursorQuery {
  /** Inteiro de 1 a 100. Padrão 20. */
  limit?: number;
  /** Cursor opaco recebido em `nextCursor`. */
  cursor?: string;
}

/* -------------------------------------------------------------------------- */
/* Autenticação e usuário                                                     */
/* -------------------------------------------------------------------------- */

export interface ProfileAvatarView {
  mediaId: UUID;
  mimeType: string;
  /** Relative path including query for <img src>, e.g. /v1/public/media/{id}?exp=...&sig=... */
  path: string;
  /** Absolute when PUBLIC_API_BASE_URL is set; otherwise equals path. */
  url: string;
  expiresAt: ISODateString;
}

export interface AuthUserSummary {
  id: UUID;
  name: string;
  email: string;
  status: UserStatus;
  roles: UserRole[];
  createdAt: ISODateString;
  /** Present on GET/PATCH /me. */
  timezone?: string;
  /** Present on GET/PATCH /me; null when unset. */
  cref?: string | null;
  /** Present on GET /me; null when unset. Auth login/register may omit until refreshed via GET /me. */
  avatar?: ProfileAvatarView | null;
}

export interface UpdateMeRequest {
  /** 2–120 caracteres. */
  name?: string;
  /** IANA timezone, ex. America/Sao_Paulo. */
  timezone?: string;
  /** Envie null para limpar. */
  cref?: string | null;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  /** 8–128 caracteres. */
  newPassword: string;
}

export interface ChangePasswordResponse {
  changed: true;
}

export type StudioMemberRole = 'OWNER' | 'ADMIN' | 'COACH';
export type StudioStatus = 'ACTIVE' | 'DISABLED';
export type StudioStudentStatus = 'ACTIVE' | 'INACTIVE' | 'ENDED';

export interface StudioSummary {
  id: UUID;
  name: string;
  status: StudioStatus;
  role: StudioMemberRole;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

export interface StudioDashboardResponse {
  studioId: UUID;
  totals: {
    active: number;
    inactive: number;
    trainedToday: number;
    stalled: number;
  };
  byCoach: Array<{
    coachId: UUID;
    coachName: string;
    active: number;
    inactive: number;
    trainedToday: number;
  }>;
}

export interface AuthSessionResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  /** Duração em segundos. */
  expiresIn: number;
  user: AuthUserSummary;
}

export interface RefreshSessionResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export type UserProfile = AuthUserSummary;

export interface RegisterRequest {
  /** 2–120 caracteres. */
  name: string;
  email: string;
  /** 8–128 caracteres. */
  password: string;
  /** Padrão ["TRAINEE"]. */
  roles?: UserRole[];
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RefreshRequest {
  refreshToken: string;
}

export interface LogoutRequest {
  /** Se omitido, revoga todas as sessões ativas. */
  refreshToken?: string;
}

export interface LogoutResponse {
  success: true;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ForgotPasswordResponse {
  sent: true;
}

export interface ResetPasswordRequest {
  token: string;
  /** 8–128 caracteres. */
  password: string;
}

export interface ResetPasswordResponse {
  reset: true;
}

/* -------------------------------------------------------------------------- */
/* Alunos, convites e vínculos                                                */
/* -------------------------------------------------------------------------- */

export type StudentStatus = 'ACTIVE' | 'INACTIVE';
export type StudentGoal = 'HYPERTROPHY' | 'WEIGHT_LOSS' | 'CONDITIONING' | 'RUNNING' | 'HEALTH' | 'OTHER';
export type StudentStatusFilter = StudentStatus | 'ALL';

export interface StudentProfileFields {
  status: StudentStatus;
  email: string | null;
  whatsapp: string | null;
  birthDate: string | null;
  goal: StudentGoal | null;
  goalNotes: string | null;
}

export interface UpdateStudentRequest {
  name?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  birthDate?: string | null;
  goal?: StudentGoal | null;
  goalNotes?: string | null;
}

export interface StudentStatusResponse {
  status: StudentStatus;
}

export interface StudentListItem extends StudentProfileFields {
  linkId: UUID;
  studentId: UUID;
  name: string;
  acceptedAt: ISODateString;
  /** Maior finishedAt das sessões do aluno, ou null. */
  lastWorkoutAt: ISODateString | null;
  /** Dias civis UTC desde lastWorkoutAt; null se nunca treinou. */
  daysSinceLastWorkout: number | null;
  avatar: ProfileAvatarView | null;
}

export interface PendingInvitation {
  id: UUID;
  expiresAt: ISODateString;
  createdAt: ISODateString;
  /** Nome informado na criação do convite. */
  name: string | null;
  goal: StudentGoal | null;
  /** Sempre `PENDING` nesta listagem. */
  status: 'PENDING';
  inviteeEmail: string | null;
  emailDeliveryStatus: EmailDeliveryStatus;
  lastEmailSentAt: ISODateString | null;
}

export interface StudentListResponse extends PaginatedResponse<StudentListItem> {
  /** Não paginado. Ordenado por createdAt desc. */
  pendingInvitations: PendingInvitation[];
}

export interface CreateInvitationRequest extends UpdateStudentRequest {
  /** Inteiro 1–720. Padrão 168 (7 dias). */
  expiresInHours?: number;
}

export interface InvitationCreated {
  id: UUID;
  /** Aparece na criação e no resend (token é rotacionado no resend). */
  token: string;
  expiresAt: ISODateString;
  createdAt: ISODateString;
  inviteeEmail: string | null;
  emailDeliveryStatus: EmailDeliveryStatus;
  lastEmailSentAt: ISODateString | null;
}

export interface ResendInvitationRequest {
  /** Obrigatório se o convite ainda não tem inviteeEmail. */
  email?: string;
}

export interface DeleteAccountRequest {
  /** Deve coincidir com o e-mail da conta (case-insensitive). */
  confirmEmail: string;
}

export interface DeleteAccountResponse {
  deleted: true;
}

export interface AcceptInvitationRequest {
  token: string;
}

export interface InvitationAccepted {
  linkId: UUID;
  trainerId: UUID;
  studentId: UUID;
  status: 'ACTIVE';
  acceptedAt: ISODateString;
  trainer: {
    id: UUID;
    name: string;
    avatar: ProfileAvatarView | null;
  };
}

export interface TrainerListItem {
  linkId: UUID;
  trainerId: UUID;
  name: string;
  acceptedAt: ISODateString;
  avatar: ProfileAvatarView | null;
}

export interface TrainerListResponse {
  items: TrainerListItem[];
}

export interface MuscleListItem {
  id: UUID;
  name: string;
  slug: string;
}

export interface MuscleListResponse {
  items: MuscleListItem[];
}

export interface MediaSignedUrlResponse {
  /** Relative path including query, e.g. /v1/public/media/{id}?exp=...&sig=... */
  path: string;
  /** Absolute when PUBLIC_API_BASE_URL is set; otherwise equals path. */
  url: string;
  expiresAt: ISODateString;
}

export interface StudentSummary extends StudentProfileFields {
  id: UUID;
  name: string;
  linkId: UUID;
  linkedAt: ISODateString;
  lastWorkoutAt: ISODateString | null;
  daysSinceLastWorkout: number | null;
  avatar: ProfileAvatarView | null;
}

/** PUT /me/avatar — multipart `file` XOR JSON `{ mediaId }`. */
export interface SetAvatarFromMediaRequest {
  mediaId: UUID;
}

export interface EndLinkResponse {
  ended: true;
  endedAt: ISODateString;
}

/* -------------------------------------------------------------------------- */
/* Exercícios                                                                 */
/* -------------------------------------------------------------------------- */

export interface MuscleReference {
  id: UUID;
  name: string;
  slug: string;
  role: MuscleRole;
}

export interface ExerciseMediaView {
  id: UUID;
  mimeType: string;
  byteSize: number;
  position: number;
  source: string;
  license: string;
  attribution: string | null;
}

export type ExerciseOrigin = 'SYSTEM' | 'PERSONAL' | 'STUDIO';

export interface ExerciseView {
  id: UUID;
  ownerId: UUID | null;
  studioId?: UUID | null;
  isGlobal: boolean;
  /** Catalog origin: SYSTEM (Movy), PERSONAL (owned), STUDIO (unit library). */
  origin: ExerciseOrigin;
  name: string;
  instructions: string | null;
  category: string;
  exerciseType: ExerciseType;
  /** External https video URL; null when absent. */
  videoUrl: string | null;
  status: ExerciseStatus;
  muscles: MuscleReference[];
  media: ExerciseMediaView[];
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

export interface ExerciseMuscleInput {
  muscleId: UUID;
  role: MuscleRole;
}

export interface CreateExerciseRequest {
  /** 2–150 caracteres. */
  name: string;
  /** Máximo 4000 caracteres. */
  instructions?: string;
  /** 2–80 caracteres; salvo em minúsculo. */
  category: string;
  exerciseType: ExerciseType;
  /** https only. */
  videoUrl?: string;
  muscles?: ExerciseMuscleInput[];
  /** A ordem define a position da mídia. */
  mediaIds?: UUID[];
}

export interface UpdateExerciseRequest {
  name?: string;
  instructions?: string;
  category?: string;
  exerciseType?: ExerciseType;
  /** https only; null clears. */
  videoUrl?: string | null;
  /** Se enviado, substitui a lista inteira. */
  muscles?: ExerciseMuscleInput[];
  /** Se enviado, substitui a lista inteira. */
  mediaIds?: UUID[];
}

export type ExerciseScope = 'all' | 'global' | 'mine';

export interface ListExercisesQuery extends CursorQuery {
  /** Busca em nome e instruções. Máx. 100. */
  q?: string;
  category?: string;
  exerciseType?: ExerciseType;
  /** Slug do músculo. */
  muscle?: string;
  /** Padrão 'all'. */
  scope?: ExerciseScope;
}

/* -------------------------------------------------------------------------- */
/* Mídia                                                                      */
/* -------------------------------------------------------------------------- */

export interface MediaUploadResponse {
  id: UUID;
  mimeType: string;
  byteSize: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  source: string;
  license: string;
  attribution: string | null;
  createdAt: ISODateString;
}

export type UploadMediaContentType =
  | 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic'
  | 'video/mp4' | 'video/quicktime'
  | 'audio/mp4' | 'audio/aac' | 'audio/mpeg';

export interface CreateBlobUploadSessionRequest {
  purpose?: MediaPurpose;
  contentType: UploadMediaContentType;
  source?: string;
  license?: string;
  attribution?: string;
}

export interface BlobUploadSessionResponse {
  /** ID determinístico do MediaAsset criado ao concluir o upload no Vercel Blob. */
  mediaId: UUID;
  pathname: string;
  contentType: UploadMediaContentType;
  maximumSizeInBytes: number;
  /** Passar em `upload(pathname, file, { handleUploadUrl, access: 'private', clientPayload })`. */
  handleUploadUrl: '/v1/media/blob-upload';
  access: 'private';
  clientPayload: string;
}

export interface MediaSignedUrlResponse {
  path: string;
  url: string;
  expiresAt: ISODateString;
}

/* -------------------------------------------------------------------------- */
/* Rotinas                                                                    */
/* -------------------------------------------------------------------------- */

export interface RoutineSummary {
  id: UUID;
  authorId: UUID;
  traineeId: UUID;
  studioId?: UUID | null;
  name: string;
  status: RoutineStatus;
  kind: RoutineKind;
  /** Movy curated catalog; read-only (apply/copy only). */
  isSystem: boolean;
  revision: number;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  /** Quantidade de treinos no plano/modelo. */
  workoutCount: number;
  /** Soma das estimatedDurationMinutes de cada treino (servidor). */
  estimatedDurationMinutes: number;
}

export type PortfolioAlertKind = 'INACTIVE' | 'NO_ACTIVE_PLAN';

export interface PortfolioAlert {
  studentId: UUID;
  name: string;
  whatsapp: string | null;
  kind: PortfolioAlertKind;
  lastWorkoutAt: ISODateString | null;
  daysSinceLastWorkout: number | null;
}

export interface PortfolioResponse {
  inactivityDaysThreshold: number;
  totals: {
    active: number;
    stalled: number;
    withoutActivePlan: number;
    adherence7dPercent: number | null;
    adherence30dPercent: number | null;
  };
  alerts: PortfolioAlert[];
}

export type StudentTimelineItemType = 'WORKOUT_SESSION' | 'PLAN_ACTIVATED';

export type StudentTimelineItem =
  | {
      type: 'WORKOUT_SESSION';
      id: UUID;
      occurredAt: ISODateString;
      modality: string;
      workoutName: string;
      feedback: string | null;
      effortRating: number | null;
      startedAt: ISODateString;
      finishedAt: ISODateString;
    }
  | {
      type: 'PLAN_ACTIVATED';
      id: UUID;
      occurredAt: ISODateString;
      routineId: UUID;
      routineName: string;
      revision: number;
    };

export interface StudentTimelineResponse extends PaginatedResponse<StudentTimelineItem> {
  periodDays: 30 | 90 | 180;
}

export interface PlannedSetView {
  id: UUID;
  position: number;
  type: PlannedSetType;
  targetReps: number | null;
  targetSeconds: number | null;
  targetLoadKg: number | null;
  /** Rest after this set (0–3600). Prefer over exercise-level restSeconds. */
  restSeconds: number | null;
}

export interface RoutineExerciseView {
  id: UUID;
  exerciseId: UUID;
  position: number;
  /** Legacy default; prefer plannedSets[].restSeconds. */
  restSeconds: number | null;
  groupKey: string | null;
  notes: string | null;
  exercise: {
    id: UUID;
    name: string;
    category: string;
    exerciseType: ExerciseType;
    instructions: string | null;
  };
  plannedSets: PlannedSetView[];
}

export interface WorkoutSegmentView {
  id: UUID;
  position: number;
  role: WorkoutSegmentRole;
  repeatCount: number | null;
  targetDistanceMeters: number | null;
  targetDurationSeconds: number | null;
  targetPaceSecPerKmMin: number | null;
  targetPaceSecPerKmMax: number | null;
  notes: string | null;
  children: WorkoutSegmentView[];
}

export interface RoutineWorkoutView {
  id: UUID;
  name: string;
  position: number;
  modality: WorkoutModality;
  runType: RunWorkoutType | null;
  /** YYYY-MM-DD quando agendado em data fixa; mutuamente exclusivo com scheduledWeekday. */
  scheduledDate: string | null;
  scheduledWeekday: WorkoutWeekday | null;
  /** Duração estimada em minutos (BUG-03, calculada no servidor). */
  estimatedDurationMinutes: number;
  exercises: RoutineExerciseView[];
  segments: WorkoutSegmentView[];
}

export interface RoutineDetail {
  id: UUID;
  authorId: UUID;
  traineeId: UUID;
  studioId?: UUID | null;
  name: string;
  status: RoutineStatus;
  kind: RoutineKind;
  /** Movy curated catalog; read-only (apply/copy only). */
  isSystem: boolean;
  revision: number;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  /** Soma das estimatedDurationMinutes dos treinos. */
  estimatedDurationMinutes: number;
  workouts: RoutineWorkoutView[];
}

export interface PlannedSetInput {
  /** Preserve across PUT when present and belonging to the routine. */
  id?: UUID;
  /** 1–100. */
  position: number;
  type: PlannedSetType;
  /** 1–1000. */
  targetReps?: number | null;
  /** 1–86400. */
  targetSeconds?: number | null;
  /** 0–5000, até 2 casas. */
  targetLoadKg?: number | null;
  /** 0–3600. Rest after this set. Prefer over exercise-level restSeconds. */
  restSeconds?: number | null;
}

export interface WorkoutExerciseInput {
  /** Preserve across PUT when present and belonging to the workout. */
  id?: UUID;
  exerciseId: UUID;
  /** 1–200. */
  position: number;
  /** 0–3600. Legacy default; prefer plannedSets[].restSeconds. */
  restSeconds?: number | null;
  /** Máx. 1000. */
  groupKey?: string | null;
  notes?: string | null;
  /** Obrigatório; pode ser []. */
  plannedSets: PlannedSetInput[];
}

export interface WorkoutSegmentInput {
  /** Preserve across PUT when present and belonging to the workout. */
  id?: UUID;
  /** 1–100. */
  position: number;
  role: WorkoutSegmentRole;
  /** Obrigatório e ≥2 quando role = REPEAT_GROUP. */
  repeatCount?: number | null;
  targetDistanceMeters?: number | null;
  targetDurationSeconds?: number | null;
  targetPaceSecPerKmMin?: number | null;
  targetPaceSecPerKmMax?: number | null;
  notes?: string | null;
  /** Só permitido em REPEAT_GROUP (folhas; sem aninhamento de grupo). */
  children?: WorkoutSegmentInput[];
}

export interface WorkoutInput {
  /** Envie o ID existente ao editar para preservar o vínculo. */
  id?: UUID;
  /** 1–150. */
  name: string;
  /** 1–100. */
  position: number;
  /** Default STRENGTH. */
  modality?: WorkoutModality;
  /** Obrigatório quando modality = RUNNING. */
  runType?: RunWorkoutType | null;
  /** YYYY-MM-DD. Mutuamente exclusivo com scheduledWeekday. */
  scheduledDate?: string | null;
  /** Dia da semana recorrente. Mutuamente exclusivo com scheduledDate. */
  scheduledWeekday?: WorkoutWeekday | null;
  /** STRENGTH: lista de exercícios (pode ser []). RUNNING: deve ser []. */
  exercises?: WorkoutExerciseInput[];
  /** RUNNING: segmentos não vazios. STRENGTH: deve ser []. */
  segments?: WorkoutSegmentInput[];
}

export interface CreateRoutineRequest {
  /** 2–150. */
  name: string;
  /** Opcional na criação. */
  workouts?: WorkoutInput[];
}

export interface ReplaceRoutineRequest {
  /** Revisão atual conhecida pelo cliente. */
  baseRevision: number;
  /** 2–150. */
  name: string;
  /** Obrigatório; [] remove todos os treinos. */
  workouts: WorkoutInput[];
}

export interface CopyRoutineRequest {
  targetTraineeId?: UUID;
  asTemplate?: boolean;
  name?: string;
}

export interface ApplyRoutineTemplateRequest {
  traineeId: UUID;
  name?: string;
}

export interface RoutineStatusResponse {
  id: UUID;
  status: RoutineStatus;
  kind: RoutineKind;
  revision: number;
  updatedAt: ISODateString;
}

export type ActivateRoutineResponse = RoutineStatusResponse & { status: 'ACTIVE' };

/* -------------------------------------------------------------------------- */
/* Execução e sessões                                                         */
/* -------------------------------------------------------------------------- */

export interface AvailableWorkoutItem {
  id: UUID;
  name: string;
  position: number;
  modality: WorkoutModality;
  runType: RunWorkoutType | null;
  scheduledDate: string | null;
  scheduledWeekday: WorkoutWeekday | null;
  routineId: UUID;
  routineName: string;
  routineRevision: number;
  authorId: UUID;
  exerciseCount: number;
  exercises: Array<{ id: UUID; position: number; groupKey: string | null }>;
  /** Segmentos raiz (parentId null). */
  segmentCount: number;
  /** Duração estimada em minutos (BUG-03). */
  estimatedDurationMinutes: number;
}
export interface ExerciseLastLoad {
  loadKg: number | null;
  reps: number | null;
  durationSeconds: number | null;
  recordedAt: ISODateString;
}

export interface OfflinePackageExerciseMedia {
  id: UUID;
  mimeType: string;
  byteSize: number;
  position: number;
}

export interface OfflinePackageExercise {
  /** ID do item workout_exercise. */
  id: UUID;
  exerciseId: UUID;
  position: number;
  restSeconds: number | null;
  groupKey: string | null;
  notes: string | null;
  exercise: {
    id: UUID;
    name: string;
    instructions: string | null;
    category: string;
    exerciseType: ExerciseType;
    videoUrl: string | null;
    muscles: MuscleReference[];
    media: OfflinePackageExerciseMedia[];
  };
  lastLoad: ExerciseLastLoad | null;
  plannedSets: PlannedSetView[];
}

export interface OfflinePackage {
  fetchedAt: ISODateString;
  routineId: UUID;
  routineName: string;
  routineRevision: number;
  workout: {
    id: UUID;
    name: string;
    position: number;
    modality: WorkoutModality;
    runType: RunWorkoutType | null;
    scheduledDate: string | null;
    scheduledWeekday: WorkoutWeekday | null;
    estimatedDurationMinutes: number;
    exercises: OfflinePackageExercise[];
    segments: WorkoutSegmentView[];
  };
}

export interface SubmitSessionSetRequest {
  /** UUID v4 gerado no cliente. */
  id: UUID;
  plannedSetId?: UUID | null;
  /** 1–100. */
  position: number;
  type: PlannedSetType;
  /** 0–10000. */
  reps?: number | null;
  /** 0–5000, até 2 casas. */
  loadKg?: number | null;
  /** 0–86400. */
  durationSeconds?: number | null;
  /** Máx. 500. */
  notes?: string | null;
  /** Se omitido, o servidor grava finishedAt. */
  completedAt?: ISODateString | null;
}

export interface PatchWorkoutSessionRequest {
  startedAt?: ISODateString;
  finishedAt?: ISODateString;
  feedback?: string | null;
  effortRating?: number | null;
  /** Inteiro 30–250, ou null. */
  avgHeartRate?: number | null;
  /** Inteiro 30–250, ou null. */
  maxHeartRate?: number | null;
  /** Inteiro 0–5000, ou null. */
  calories?: number | null;
}

export interface SubmitSessionExerciseRequest {
  /** UUID v4 gerado no cliente. */
  id: UUID;
  exerciseId: UUID;
  /** 1–150. */
  nameSnapshot: string;
  /** 1–200. */
  position: number;
  /** Ao menos 1. */
  sets: SubmitSessionSetRequest[];
}

export type WorkoutSessionSource = 'PHONE' | 'APPLE_WATCH' | 'WEAR_OS' | 'LIVE_CLASS';

export interface WorkoutSessionPersonalReply {
  body: string;
  senderId: UUID;
  createdAt: ISODateString;
}

export interface SubmitWorkoutSessionRequest {
  /** UUID v4 gerado no cliente; chave de idempotência. */
  id: UUID;
  workoutId: UUID;
  routineRevision: number;
  /** 1–150. */
  workoutNameSnapshot: string;
  startedAt: ISODateString;
  finishedAt: ISODateString;
  /** Máx. 2000. */
  feedback?: string | null;
  effortRating?: number | null;
  /** Inteiro 30–250, ou null. */
  avgHeartRate?: number | null;
  /** Inteiro 30–250, ou null. */
  maxHeartRate?: number | null;
  /** Inteiro 0–5000, ou null. */
  calories?: number | null;
  /** Onde a sessão foi registrada. Omitido → PHONE. */
  source?: WorkoutSessionSource;
  /** Ao menos 1. */
  exercises: SubmitSessionExerciseRequest[];
}

export interface SessionSetTargetView {
  reps: number | null;
  loadKg: number | null;
}

export interface SessionSetView {
  id: UUID;
  plannedSetId: UUID | null;
  position: number;
  type: PlannedSetType;
  reps: number | null;
  loadKg: number | null;
  durationSeconds: number | null;
  notes: string | null;
  completedAt: ISODateString | null;
  /**
   * Alvo prescrito no momento do submit. `null` em sessões antigas (sem snapshot)
   * ou quando a série não tinha `plannedSetId` pertencente ao treino.
   */
  target: SessionSetTargetView | null;
}

export interface SessionExerciseView {
  id: UUID;
  /** Pode ser null se o exercício for removido no futuro. */
  exerciseId: UUID | null;
  nameSnapshot: string;
  position: number;
  sets: SessionSetView[];
}

export interface WorkoutSessionView {
  id: UUID;
  traineeId: UUID;
  routineId: UUID | null;
  workoutId: UUID | null;
  routineRevision: number | null;
  workoutNameSnapshot: string;
  startedAt: ISODateString;
  finishedAt: ISODateString;
  status: WorkoutSessionStatus;
  feedback: string | null;
  effortRating: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  calories: number | null;
  /** Sessões antigas sem o campo gravado voltam PHONE. */
  source: WorkoutSessionSource;
  /** Resposta mais recente do personal ligada à sessão; null se não houver. */
  personalReply: WorkoutSessionPersonalReply | null;
  editedAt: ISODateString | null;
  createdAt: ISODateString;
  exercises: SessionExerciseView[];
}

export interface WorkoutSessionsSummary {
  strength: number;
  running: number;
  /** Data do primeiro treino (finishedAt); null se o aluno ainda não tem sessões. */
  since: ISODateString | null;
}

/** Presente apenas na resposta do POST /me/workout-sessions. */
export interface SubmitWorkoutSessionResponse extends WorkoutSessionView {
  planUpdateAvailable: boolean;
  currentRoutineRevision: number | null;
}

export type ProgressAttentionCode = 'NO_SESSION_7D' | 'ADHERENCE_BELOW_50' | 'VOLUME_DROP_20';

export interface ProgressAttentionItem {
  code: ProgressAttentionCode;
  /** Presente apenas em `NO_SESSION_7D`. */
  daysSinceLastSession?: number;
}

export interface StudentProgressSummary {
  studentId: UUID;
  from: ISODateString;
  to: ISODateString;
  timezone: string;
  strength: {
    sessions: number;
    sets: number;
    volumeKg: number;
    sessionsWithTarget: number;
    previous: { sessions: number; volumeKg: number };
    volumeDeltaPct: number | null;
  };
  running: {
    sessions: number;
    distanceMeters: number;
    movingSeconds: number;
    avgPaceSecPerKm: number | null;
    previous: { sessions: number; distanceMeters: number };
    distanceDeltaPct: number | null;
  };
  adherence: {
    planned: number;
    completed: number;
    pct: number | null;
    extraSessions: number;
  };
  attention: ProgressAttentionItem[];
  lastSessionAt: ISODateString | null;
}

/* -------------------------------------------------------------------------- */
/* Histórico                                                                  */
/* -------------------------------------------------------------------------- */

export interface ExerciseHistorySet {
  id: UUID;
  position: number;
  type: PlannedSetType;
  reps: number | null;
  loadKg: number | null;
  durationSeconds: number | null;
  notes: string | null;
  completedAt: ISODateString | null;
}

export interface ExerciseHistoryEntry {
  sessionExerciseId: UUID;
  sessionId: UUID;
  workoutNameSnapshot: string;
  exerciseNameSnapshot: string;
  startedAt: ISODateString;
  finishedAt: ISODateString;
  sets: ExerciseHistorySet[];
}

export interface ExerciseHistoryResponse {
  exercise: {
    id: UUID;
    name: string;
    exerciseType: ExerciseType;
  };
  lastLoad: ExerciseLastLoad | null;
  items: ExerciseHistoryEntry[];
  nextCursor: string | null;
}

/* -------------------------------------------------------------------------- */
/* Compartilhamento público                                                   */
/* -------------------------------------------------------------------------- */

export interface CreateShareLinkRequest {
  /** Inteiro 1–8760. Se omitido, o link não expira. */
  expiresInHours?: number;
}

export interface ShareLinkCreated {
  id: UUID;
  /** Aparece somente na criação. */
  token: string;
  expiresAt: ISODateString | null;
  createdAt: ISODateString;
}

export interface RevokeShareLinkResponse {
  revoked: true;
}

export interface PublicPlannedSet {
  position: number;
  type: PlannedSetType;
  targetReps: number | null;
  targetSeconds: number | null;
  targetLoadKg: number | null;
  restSeconds: number | null;
}

export interface PublicExerciseMedia {
  kind: 'IMAGE' | 'VIDEO';
  url: string;
  thumbnailUrl: string | null;
  expiresAt: ISODateString;
}

export interface PublicExercise {
  name: string;
  category: string;
  exerciseType: ExerciseType;
  position: number;
  restSeconds: number | null;
  groupKey: string | null;
  notes: string | null;
  plannedSets: PublicPlannedSet[];
  media: PublicExerciseMedia[];
}

export interface PublicWorkoutSegment {
  position: number;
  role: WorkoutSegmentRole;
  repeatCount: number | null;
  targetDistanceMeters: number | null;
  targetDurationSeconds: number | null;
  targetPaceSecPerKmMin: number | null;
  targetPaceSecPerKmMax: number | null;
  notes: string | null;
  children: PublicWorkoutSegment[];
}

export interface PublicWorkout {
  name: string;
  position: number;
  modality: WorkoutModality;
  runType: RunWorkoutType | null;
  exercises: PublicExercise[];
  segments: PublicWorkoutSegment[];
}

export interface PublicRoutine {
  routineName: string;
  revision: number;
  workouts: PublicWorkout[];
}

/* -------------------------------------------------------------------------- */
/* Health                                                                     */
/* -------------------------------------------------------------------------- */

export interface HealthLivenessResponse {
  status: 'ok';
  timestamp: ISODateString;
}

export interface HealthReadinessResponse {
  status: 'ready';
  database: 'ok';
  timestamp: ISODateString;
}

/* -------------------------------------------------------------------------- */
/* Fase 4 — load evolution, push, chat, health metrics                        */
/* -------------------------------------------------------------------------- */

export type LoadEvolutionBucket = 'session' | 'day' | 'week';
export type PushPlatform = 'IOS' | 'ANDROID' | 'WEB';
export type HealthMetricType = 'HEART_RATE' | 'ACTIVE_ENERGY' | 'STEPS' | 'WORKOUT_HEART_RATE';
export type HealthMetricSource = 'APPLE_HEALTH' | 'APPLE_WATCH' | 'GOOGLE_FIT' | 'MANUAL';

export interface LoadEvolutionPoint {
  at: ISODateString;
  sessionId: UUID;
  bestLoadKg: number;
  bestReps: number | null;
  volumeKg: number;
  setsCount: number;
}

export interface LoadEvolutionResponse {
  exerciseId: UUID;
  unit: 'kg';
  bucket: LoadEvolutionBucket;
  from: ISODateString;
  to: ISODateString;
  points: LoadEvolutionPoint[];
}

export interface UpsertDeviceTokenRequest {
  platform: PushPlatform;
  token: string;
  appVersion?: string;
}

export interface DeviceTokenView {
  id: UUID;
  platform: PushPlatform;
  appVersion: string | null;
  lastSeenAt: ISODateString;
  createdAt: ISODateString;
}

export type MediaPurpose = 'EXERCISE' | 'CHAT';
export type ChatAttachmentKind = 'IMAGE' | 'VIDEO' | 'AUDIO';

export interface ChatAttachment {
  mediaId: UUID;
  kind: ChatAttachmentKind;
  mimeType: string;
  byteSize: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  url: string;
  thumbnailUrl: string | null;
  expiresAt: ISODateString;
}

export interface SendChatMessageRequest {
  body?: string;
  attachments?: Array<{ mediaId: UUID }>;
  /** Ligação opcional a uma sessão do aluno da conversa. Inválido → 400. */
  workoutSessionId?: UUID | null;
}

export interface DeleteChatMessageResponse {
  deleted: true;
}

export interface NotificationPreferences {
  chat: boolean;
  treino: boolean;
  aula: boolean;
  sessao: boolean;
  parado: boolean;
  conta: boolean;
}

export type UpdateNotificationPreferencesRequest = Partial<NotificationPreferences>;

export interface ChatThreadSummary {
  id: UUID;
  trainerId: UUID;
  studentId: UUID;
  trainer?: { id: UUID; name: string };
  student?: { id: UUID; name: string };
  createdAt: ISODateString;
  updatedAt: ISODateString;
  unreadCount: number;
  lastMessage: {
    id: UUID;
    body: string;
    senderId: UUID;
    createdAt: ISODateString;
    deletedAt: ISODateString | null;
    attachmentKind: ChatAttachmentKind | null;
  } | null;
}

export interface ChatMessageView {
  id: UUID;
  threadId: UUID;
  senderId: UUID;
  body: string;
  workoutSessionId: UUID | null;
  createdAt: ISODateString;
  readAt: ISODateString | null;
  deletedAt: ISODateString | null;
  attachments: ChatAttachment[];
}

export interface MarkChatThreadReadResponse {
  threadId: UUID;
  marked: number;
  readAt: ISODateString;
}

export interface ReportChatMessageRequest {
  /** 1–500 caracteres. */
  reason: string;
}

export interface ReportChatMessageResponse {
  reported: true;
}

export interface HealthMetricSampleRequest {
  id: UUID;
  type: HealthMetricType;
  recordedAt: ISODateString;
  value: number;
  unit: string;
  source: HealthMetricSource;
  sessionId?: UUID | null;
  rawRef?: string | null;
}

export interface BatchHealthMetricsRequest {
  samples: HealthMetricSampleRequest[];
}

export interface BatchHealthMetricsResponse {
  created: number;
  reused: number;
  total: number;
}

export interface HealthMetricSampleView {
  id: UUID;
  type: HealthMetricType;
  recordedAt: ISODateString;
  value: number;
  unit: string;
  source: HealthMetricSource;
  sessionId: UUID | null;
  rawRef: string | null;
  createdAt: ISODateString;
}

export interface HealthMetricsWindowResponse {
  from: ISODateString;
  to: ISODateString;
  items: HealthMetricSampleView[];
}

export interface HealthMetricTypeSummary {
  type: HealthMetricType | string;
  unit: string;
  count: number;
  min: number;
  max: number;
  avg: number;
  sum: number;
}

export interface HealthMetricsSessionSummaryResponse {
  sessionId: UUID;
  byType: HealthMetricTypeSummary[];
}

/* -------------------------------------------------------------------------- */
/* Calendário (PERSONAL e/ou TRAINEE: aulas presenciais + treinos propostos)  */
/* -------------------------------------------------------------------------- */

export type CalendarItemScope = 'PERSONAL' | 'TRAINEE';

export interface InPersonClassParticipantSummary {
  id: UUID;
  name: string;
  avatar: ProfileAvatarView | null;
}

/** @deprecated Use InPersonClassParticipantSummary */
export type InPersonClassStudentSummary = InPersonClassParticipantSummary;

export interface InPersonClassView {
  id: UUID;
  trainerId: UUID;
  studentId: UUID;
  startsAt: ISODateString;
  endsAt: ISODateString;
  status: InPersonClassStatus;
  title: string | null;
  location: string | null;
  notes: string | null;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  trainer: InPersonClassParticipantSummary;
  student: InPersonClassParticipantSummary;
}

export interface CalendarInPersonClassView extends InPersonClassView {
  /** Distingue se o item vem da atuação como PERSONAL ou como TRAINEE. */
  scope: CalendarItemScope;
}

export interface CreateInPersonClassRequest {
  studentId: UUID;
  startsAt: ISODateString;
  endsAt: ISODateString;
  title?: string | null;
  location?: string | null;
  notes?: string | null;
}

export interface PatchInPersonClassRequest {
  studentId?: UUID;
  startsAt?: ISODateString;
  endsAt?: ISODateString;
  status?: InPersonClassStatus;
  title?: string | null;
  location?: string | null;
  notes?: string | null;
}

export interface CalendarProposedWorkout {
  /** Distingue se o item vem da atuação como PERSONAL ou como TRAINEE. */
  scope: CalendarItemScope;
  studentId: UUID;
  studentName: string;
  studentAvatar: ProfileAvatarView | null;
  routineId: UUID;
  routineName: string;
  workoutId: UUID;
  workoutName: string;
  modality: WorkoutModality;
  runType: RunWorkoutType | null;
  scheduleSource: 'DATE' | 'WEEKDAY';
  scheduledDate: string | null;
  scheduledWeekday: WorkoutWeekday | null;
  /** Quick-check or detailed session for that day. */
  isCompleted: boolean;
  /** Detailed WorkoutSession exists for that day. */
  hasDetailedSession: boolean;
  /** Quick-check id when present (use for DELETE). */
  completionId: UUID | null;
  /** @deprecated Prefer isCompleted. */
  hasCompletedStrengthSession: boolean;
}

export interface MarkWorkoutCompletionRequest {
  workoutId: UUID;
  /** YYYY-MM-DD */
  completedOn: string;
  notes?: string | null;
}

export interface WorkoutCompletionView {
  id: UUID;
  traineeId: UUID;
  workoutId: UUID;
  workoutName: string;
  modality: WorkoutModality;
  completedOn: string;
  markedById: UUID;
  notes: string | null;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

export interface CalendarDayView {
  /** YYYY-MM-DD no timezone resolvido na resposta. */
  date: string;
  inPersonClasses: CalendarInPersonClassView[];
  proposedWorkouts: CalendarProposedWorkout[];
}

export interface TrainerCalendarResponse {
  timezone: string;
  from: string;
  to: string;
  days: CalendarDayView[];
}

/* -------------------------------------------------------------------------- */
/* Corrida (execução, detalhe para personal e percurso GPS)                   */
/* -------------------------------------------------------------------------- */

export interface SubmitRunRouteRequest {
  /** Google encoded polyline (precisão 5). */
  polyline: string;
  /** Metros removidos no início/fim pelo app por privacidade. */
  trimmedMeters?: number | null;
}

export interface SubmitRunSegmentRequest {
  id: UUID;
  position: number;
  kind: string;
  targetSegmentId?: UUID | null;
  distanceMeters?: number | null;
  durationSeconds?: number | null;
  avgPaceSecPerKm?: number | null;
  avgHeartRate?: number | null;
  maxHeartRate?: number | null;
  elevationGainM?: number | null;
}

export interface SubmitRunSessionRequest {
  id: UUID;
  source: 'APP' | 'MANUAL';
  workoutId?: UUID | null;
  routineRevision?: number | null;
  workoutNameSnapshot: string;
  startedAt: ISODateString;
  finishedAt: ISODateString;
  feedback?: string | null;
  effortRating?: number | null;
  distanceMeters: number;
  movingSeconds: number;
  elapsedSeconds: number;
  avgPaceSecPerKm?: number | null;
  bestPaceSecPerKm?: number | null;
  avgHeartRate?: number | null;
  maxHeartRate?: number | null;
  elevationGainM?: number | null;
  calories?: number | null;
  route?: SubmitRunRouteRequest | null;
  segments?: SubmitRunSegmentRequest[];
}

export interface RunRouteView {
  polyline: string;
}

export interface RunSegmentView {
  id: UUID;
  position: number;
  kind: string;
  targetSegmentId: UUID | null;
  distanceMeters: number | null;
  durationSeconds: number | null;
  avgPaceSecPerKm: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  elevationGainM: number | null;
}

export interface RunSessionDataView {
  id: UUID;
  source: 'APP' | 'MANUAL' | 'STRAVA';
  externalActivityId: UUID | null;
  distanceMeters: number;
  movingSeconds: number;
  elapsedSeconds: number;
  avgPaceSecPerKm: number | null;
  bestPaceSecPerKm: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  elevationGainM: number | null;
  calories: number | null;
  route: RunRouteView | null;
  segments: RunSegmentView[];
}

export interface RunSessionView {
  id: UUID;
  traineeId: UUID;
  routineId: UUID | null;
  workoutId: UUID | null;
  routineRevision: number | null;
  workoutNameSnapshot: string;
  modality: 'RUNNING';
  startedAt: ISODateString;
  finishedAt: ISODateString;
  status: WorkoutSessionStatus;
  feedback: string | null;
  effortRating: number | null;
  runDataRemovedAt: ISODateString | null;
  createdAt: ISODateString;
  /** null quando runDataRemovedAt está preenchido ou para personal em fonte STRAVA. */
  run: RunSessionDataView | null;
}

/* -------------------------------------------------------------------------- */
/* Strava & Atividades externas                                               */
/* -------------------------------------------------------------------------- */

export type StravaConnectionStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'EXPIRED'
  | 'REVOKED'
  | 'ERROR';

export type ExternalActivityMatchStatus =
  | 'UNMATCHED'
  | 'SUGGESTED'
  | 'MATCHED'
  | 'IGNORED';

export interface StravaStatusView {
  connected: boolean;
  athleteId: string | null;
  scope: string | null;
  connectedAt: ISODateString | null;
  lastSyncAt: ISODateString | null;
  status: StravaConnectionStatus;
}

export interface StravaConnectResponse {
  authorizationUrl: string;
  expiresAt: ISODateString;
}

export interface StravaDisconnectRequest {
  confirm: true;
}

export interface StravaDisconnectResponse {
  disconnected: true;
}

export interface StravaSyncResponse {
  enqueued: true;
}

export interface ExternalActivityView {
  id: UUID;
  provider: 'strava' | string;
  providerActivityId: string;
  sportType: string;
  name: string;
  startedAt: ISODateString;
  elapsedSeconds: number;
  movingSeconds: number;
  distanceMeters: number;
  elevationGainM: number | null;
  avgSpeedMps: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  calories: number | null;
  isManual: boolean;
  splits: unknown[];
  matchStatus: ExternalActivityMatchStatus;
  matchConfidence: number | null;
  matchedSessionId: UUID | null;
  fetchedAt: ISODateString;
  attribution: string;
}

export interface ExternalActivitiesListResponse {
  items: ExternalActivityView[];
  page: number;
  perPage: number;
  total: number;
}


export type AnamnesisActivityLevel = 'SEDENTARY' | 'LIGHT' | 'MODERATE' | 'ACTIVE' | 'VERY_ACTIVE';

export interface ParqAnswers {
  chestPain: boolean;
  dizziness: boolean;
  boneOrJoint: boolean;
  bloodPressureMeds: boolean;
  otherReason: boolean;
}

export interface AnamnesisView {
  heightCm: number | null;
  weightKg: number | null;
  injuries: string | null;
  conditions: string[];
  medications: string | null;
  surgeries: string | null;
  activityLevel: AnamnesisActivityLevel | null;
  parqAnswers: ParqAnswers | null;
  notes: string | null;
  updatedAt: ISODateString;
  updatedBy: UUID;
}

export type SaveAnamnesisRequest = Partial<Omit<AnamnesisView, 'updatedAt' | 'updatedBy'>>;

export interface ConnectStravaRequest {
  returnTo?: 'app' | 'web';
}

export interface StudentRunSessionItem {
  id: UUID;
  traineeId: UUID;
  workoutId: UUID | null;
  workoutNameSnapshot: string;
  modality: 'RUNNING';
  startedAt: ISODateString;
  finishedAt: ISODateString;
  status: WorkoutSessionStatus;
  effortRating: number | null;
  executed: true;
  source: RunSessionDataView['source'] | null;
  distanceMeters: number | null;
  movingSeconds: number | null;
  avgPaceSecPerKm: number | null;
}

/** Alias: item de GET /me/run-sessions e GET /students/{id}/run-sessions. */
export type RunSessionListItem = StudentRunSessionItem;
