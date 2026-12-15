/**
 * Enums del dominio. Espejo exacto de los CREATE TYPE del DDL PostgreSQL
 * (TemoFlow.md, Bloque 4.1) mas las extensiones V1 declaradas en DESIGN.md §6.3.
 *
 * Identificadores en ingles; las etiquetas visibles en espanol viven en labels.ts.
 */

export const DEPARTMENTS = [
  'PRODUCT',
  'PSYCHOLOGY',
  'LEGAL',
  'DESIGN',
  'TECH',
  'QA',
  'CYBER',
  'HR',
  'FINANCE',
  'MARKETING',
] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const PRIORITY_LEVELS = ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'] as const;
export type PriorityLevel = (typeof PRIORITY_LEVELS)[number];

export const PRIORITY_REASONS = [
  'REGULATORY_RISK',
  'B2B_CLIENT',
  'SECURITY_INCIDENT',
  'ROADMAP',
  'INTERNAL_IMPROVEMENT',
] as const;
export type PriorityReason = (typeof PRIORITY_REASONS)[number];

/**
 * El DDL tolera REVIEW y UNBLOCK por compatibilidad futura, pero V1 solo ofrece
 * los cuatro tipos del documento funcional (DESIGN.md §6.3.4).
 */
export const HELP_TYPES = ['INFORMATION', 'VALIDATION', 'DECISION', 'RESOURCE', 'REVIEW', 'UNBLOCK'] as const;
export type HelpType = (typeof HELP_TYPES)[number];

export const HELP_TYPES_V1 = ['INFORMATION', 'VALIDATION', 'DECISION', 'RESOURCE'] as const satisfies readonly HelpType[];

export const HELP_STATUSES = ['PENDING', 'RESOLVED', 'REJECTED'] as const;
export type HelpStatus = (typeof HELP_STATUSES)[number];

/** Causas raiz de parada. Unico enum del DDL con valores en espanol; se respeta tal cual. */
export const STOP_REASONS = [
  'ESPERANDO_DECISION',
  'ESPERANDO_VALIDACION',
  'ESPERANDO_INFORMACION',
  'FALTA_CAPACIDAD',
  'BLOQUEO_TECNICO',
  'EXTERNO',
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export const USER_ROLES = ['MEMBER', 'LEAD', 'EXECUTIVE'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const STAGE_KEYS = ['IDEATION', 'FEASIBILITY', 'CO_DESIGN', 'READY', 'DEV', 'QA', 'PROD'] as const;
export type StageKey = (typeof STAGE_KEYS)[number];

export const ACTION_TYPES = [
  'INITIATIVE_CREATED',
  'STAGE_TRANSITION',
  'STAGE_SKIPPED',
  'STAGE_RESTORED',
  /** Dirección devuelve la iniciativa a una fase previa (con motivo). */
  'STAGE_RETURNED',
  'EXCEPTION_OVERRIDE',
  'DEPENDENCY_CREATED',
  'DEPENDENCY_RESOLVED',
  'DEPENDENCY_REJECTED',
  'BLOCKED_SET',
  'BLOCKED_CLEARED',
  'OWNER_REASSIGNED',
  'ASSIGNEE_CHANGED',
  'CHECKLIST_UPDATED',
  'INITIATIVE_UPDATED',
  'INITIATIVE_ARCHIVED',
  'INITIATIVE_RESTORED',
  'ATTACHMENT_ADDED',
  'ATTACHMENT_REMOVED',
  'ACCESS_GRANTED',
  'ACCESS_UPDATED',
  'ACCESS_REVOKED',
  'ACCESS_ANONYMIZED',
  'PROFILE_UPDATED',
  'SYSTEM_SETTINGS_UPDATED',
  'FEEDBACK_CREATED',
  'FEEDBACK_STATUS_CHANGED',
  'NOTIFICATION_SETTINGS_CHANGED',
  'DOCUMENT_UPLOADED',
  'DOCUMENT_SHARED',
  'DOCUMENT_UNSHARED',
  'DOCUMENT_REMOVED',
  'LINK_ADDED',
  'LINK_REMOVED',
  'TASK_CREATED',
  'TASK_MOVED',
  'TASK_ASSIGNED',
  'TASK_REMOVED',
  'TASK_PLANNED',
  'SPRINT_CREATED',
  'SPRINT_UPDATED',
  'API_TOKEN_CREATED',
  'API_TOKEN_REVOKED',
  'DEPARTMENT_REQUEST_CREATED',
  'DEPARTMENT_REQUEST_STARTED',
  'DEPARTMENT_REQUEST_RESOLVED',
  'DEPARTMENT_REQUEST_ATTACHMENT_ADDED',
  'DEPARTMENT_REQUEST_ATTACHMENT_REMOVED',
  'DEPARTMENT_REQUEST_REASSIGNED',
  'TASK_READ',
  'TASK_NOTE_ADDED',
  'TASK_NOTE_EDITED',
  'TASK_NOTE_REMOVED',
  'STAGE_SIGNOFF_GRANTED',
  'STAGE_SIGNOFF_REVOKED',
  'CUSTOM_CHECK_ADDED',
  'CUSTOM_CHECK_UPDATED',
  'CUSTOM_CHECK_REMOVED',
  'INITIATIVE_FINALIZED',
  // Ideas / Backlog de producto (feedback del buzón).
  'IDEA_CREATED',
  'IDEA_STATUS_CHANGED',
  'IDEA_COMMENTED',
  'IDEA_SUPPORT_CHANGED',
  'IDEA_PROMOTED',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

/** Talla de esfuerzo que fija Desarrollo (Tech) en Viabilidad (spec 005). */
export const TSHIRT_SIZES = ['XS', 'S', 'M', 'L', 'XL'] as const;
export type TshirtSize = (typeof TSHIRT_SIZES)[number];

/** Estados de una tarea de área: por hacer, en curso, en revisión, hecha. */
export const TASK_STATUSES = ['TODO', 'DOING', 'REVIEW', 'DONE'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Tipo de una nota de seguimiento de tarea (spec 006): novedad, espera o bloqueo. */
export const TASK_NOTE_KINDS = ['UPDATE', 'WAITING', 'BLOCKED'] as const;
export type TaskNoteKind = (typeof TASK_NOTE_KINDS)[number];

/** Estado del último pull request de GitHub enlazado a una tarea. */
export const PULL_REQUEST_STATES = ['DRAFT', 'OPEN', 'MERGED', 'CLOSED'] as const;
export type PullRequestState = (typeof PULL_REQUEST_STATES)[number];

/** A qué se refiere un comentario de feedback: la app, la web o la plataforma en sí. */
export const FEEDBACK_CATEGORIES = ['APP', 'WEB', 'PLATFORM'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

/**
 * A quién alcanza un documento compartido: una persona, un área entera, todos
 * los responsables de área (LEAD) o toda la empresa.
 */
export const DOCUMENT_SHARE_TARGETS = ['USER', 'DEPARTMENT', 'LEADS', 'ALL'] as const;
export type DocumentShareTarget = (typeof DOCUMENT_SHARE_TARGETS)[number];

export const FEEDBACK_STATUSES = ['PENDING', 'IN_PROGRESS', 'DONE'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const LINK_KINDS = ['FIGMA', 'NOTION', 'REPO', 'OTHER'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/**
 * Maduración de una idea de producto antes de entrar en el tablero (feedback
 * del buzón, Sete): nueva o en revisión, en valoración (viabilidad), aprobada
 * para tablero, en el cajón (descartada o aparcada) y promovida a iniciativa.
 * Idéntico al CHECK de `product_ideas.status`.
 */
export const IDEA_STATUSES = ['NEW', 'EVALUATING', 'APPROVED', 'SHELVED', 'PROMOTED'] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];

/** Impacto esperado de una idea. Idéntico al CHECK de `product_ideas.expected_impact`. */
export const IDEA_IMPACTS = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type IdeaImpact = (typeof IDEA_IMPACTS)[number];
