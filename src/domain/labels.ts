import type {
  ActionType,
  Department,
  FeedbackCategory,
  FeedbackStatus,
  HelpStatus,
  HelpType,
  IdeaImpact,
  IdeaStatus,
  LinkKind,
  PriorityLevel,
  PriorityReason,
  StopReason,
  TaskNoteKind,
  TaskStatus,
  TshirtSize,
  PullRequestState,
  UserRole,
} from './enums';
import type { DepartmentRequestStatus } from './department-request';
import type { SignoffRequirementKind } from './signoffs';

/**
 * Unica fuente de los textos visibles (AGENTS.md §4.1: codigo en ingles,
 * interfaz en espanol). Ningun componente escribe literales de enum.
 */

export const DEPARTMENT_LABELS: Record<Department, string> = {
  PRODUCT: 'Producto',
  PSYCHOLOGY: 'Psicología',
  LEGAL: 'Legal / DPO',
  DESIGN: 'Diseño',
  TECH: 'Tech',
  QA: 'QA',
  CYBER: 'Ciberseguridad',
  HR: 'RRHH',
  FINANCE: 'Finanzas',
  MARKETING: 'Marketing',
};

/** Forma corta para chips y tablas densas. */
export const DEPARTMENT_SHORT: Record<Department, string> = {
  PRODUCT: 'Producto',
  PSYCHOLOGY: 'Psico',
  LEGAL: 'Legal',
  DESIGN: 'Diseño',
  TECH: 'Tech',
  QA: 'QA',
  CYBER: 'Ciber',
  HR: 'RRHH',
  FINANCE: 'Finanzas',
  MARKETING: 'Marketing',
};

export const PRIORITY_LABELS: Record<PriorityLevel, string> = {
  LOW: 'Baja',
  NORMAL: 'Normal',
  HIGH: 'Alta',
  CRITICAL: 'Crítica',
};

export const PRIORITY_REASON_LABELS: Record<PriorityReason, string> = {
  REGULATORY_RISK: 'Riesgo regulatorio',
  B2B_CLIENT: 'Cliente B2B',
  SECURITY_INCIDENT: 'Incidencia de seguridad',
  ROADMAP: 'Roadmap',
  INTERNAL_IMPROVEMENT: 'Mejora interna',
};

export const PRIORITY_REASON_HINTS: Record<PriorityReason, string> = {
  REGULATORY_RISK: 'RGPD, requerimientos legales o sanitarios.',
  B2B_CLIENT: 'Compromiso contractual o cierre de cuenta enterprise.',
  SECURITY_INCIDENT: 'Vulnerabilidad o brecha técnica.',
  ROADMAP: 'Evolución planificada de producto.',
  INTERNAL_IMPROVEMENT: 'Eficiencia o refactorización operativa.',
};

export const HELP_TYPE_LABELS: Record<HelpType, string> = {
  INFORMATION: 'Información',
  VALIDATION: 'Validación',
  DECISION: 'Decisión',
  RESOURCE: 'Recurso',
  REVIEW: 'Revisión',
  UNBLOCK: 'Desbloqueo',
};

export const HELP_TYPE_HINTS: Record<HelpType, string> = {
  INFORMATION: 'Necesidad de contexto o datos.',
  VALIDATION: 'Firma o revisión clínica/legal.',
  DECISION: 'Dilema de producto o directivo pendiente de resolución.',
  RESOURCE: 'Acceso, entorno, API o activo de diseño.',
  REVIEW: 'Revisión de trabajo entregado.',
  UNBLOCK: 'Levantar un impedimento técnico.',
};

export const HELP_STATUS_LABELS: Record<HelpStatus, string> = {
  PENDING: 'Pendiente',
  RESOLVED: 'Resuelta',
  REJECTED: 'Rechazada',
};

export const STOP_REASON_LABELS: Record<StopReason, string> = {
  ESPERANDO_DECISION: 'Esperando decisión',
  ESPERANDO_VALIDACION: 'Esperando validación',
  ESPERANDO_INFORMACION: 'Esperando información',
  FALTA_CAPACIDAD: 'Falta de capacidad',
  BLOQUEO_TECNICO: 'Bloqueo técnico',
  EXTERNO: 'Causa externa',
};

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  MEMBER: 'Miembro',
  LEAD: 'Responsable de área',
  EXECUTIVE: 'Dirección',
};

export const ACTION_TYPE_LABELS: Record<ActionType, string> = {
  INITIATIVE_CREATED: 'Iniciativa creada',
  STAGE_TRANSITION: 'Cambio de fase',
  STAGE_RETURNED: 'Devuelta a una fase previa',
  STAGE_SKIPPED: 'Fase marcada como No aplica',
  STAGE_RESTORED: 'Fase incluida de nuevo en la ruta',
  EXCEPTION_OVERRIDE: 'Avance excepcional',
  DEPENDENCY_CREATED: 'Solicitud de ayuda abierta',
  DEPENDENCY_RESOLVED: 'Solicitud de ayuda resuelta',
  DEPENDENCY_REJECTED: 'Solicitud de ayuda rechazada',
  BLOCKED_SET: 'Parada activada',
  BLOCKED_CLEARED: 'Parada levantada',
  OWNER_REASSIGNED: 'Propietario reasignado',
  ASSIGNEE_CHANGED: 'Responsable individual asignado',
  CHECKLIST_UPDATED: 'Compuerta actualizada',
  INITIATIVE_UPDATED: 'Iniciativa editada',
  INITIATIVE_ARCHIVED: 'Iniciativa archivada',
  INITIATIVE_RESTORED: 'Iniciativa restaurada',
  ATTACHMENT_ADDED: 'Documento adjuntado',
  ATTACHMENT_REMOVED: 'Documento retirado',
  ACCESS_GRANTED: 'Acceso concedido',
  ACCESS_UPDATED: 'Perfil de acceso modificado',
  ACCESS_REVOKED: 'Acceso revocado',
  ACCESS_ANONYMIZED: 'Perfil anonimizado',
  PROFILE_UPDATED: 'Perfil actualizado',
  SYSTEM_SETTINGS_UPDATED: 'Parámetros del sistema modificados',
  FEEDBACK_CREATED: 'Feedback enviado',
  FEEDBACK_STATUS_CHANGED: 'Estado de feedback cambiado',
  NOTIFICATION_SETTINGS_CHANGED: 'Preferencias de notificación cambiadas',
  DOCUMENT_UPLOADED: 'Documento subido a la biblioteca',
  DOCUMENT_SHARED: 'Documento compartido',
  DOCUMENT_UNSHARED: 'Acceso a documento retirado',
  DOCUMENT_REMOVED: 'Documento de la biblioteca retirado',
  LINK_ADDED: 'Enlace de documento añadido',
  LINK_REMOVED: 'Enlace de documento retirado',
  TASK_CREATED: 'Tarea de área creada',
  TASK_MOVED: 'Tarea de área movida',
  TASK_ASSIGNED: 'Tarea de área asignada',
  TASK_REMOVED: 'Tarea de área retirada',
  TASK_PLANNED: 'Tarea planificada (sprint, horas o fecha)',
  SPRINT_CREATED: 'Sprint creado',
  SPRINT_UPDATED: 'Sprint modificado',
  API_TOKEN_CREATED: 'Token de acceso para IA creado',
  API_TOKEN_REVOKED: 'Token de acceso para IA revocado',
  DEPARTMENT_REQUEST_CREATED: 'Petición entre áreas creada',
  DEPARTMENT_REQUEST_STARTED: 'Petición entre áreas tomada',
  DEPARTMENT_REQUEST_RESOLVED: 'Petición entre áreas resuelta',
  DEPARTMENT_REQUEST_ATTACHMENT_ADDED: 'Adjunto añadido a una petición entre áreas',
  DEPARTMENT_REQUEST_ATTACHMENT_REMOVED: 'Adjunto retirado de una petición entre áreas',
  DEPARTMENT_REQUEST_REASSIGNED: 'Petición entre áreas reasignada',
  TASK_READ: 'Tarea de área leída',
  TASK_NOTE_ADDED: 'Nota de seguimiento añadida a una tarea',
  TASK_NOTE_EDITED: 'Nota de seguimiento editada',
  TASK_NOTE_REMOVED: 'Nota de seguimiento retirada',
  STAGE_SIGNOFF_GRANTED: 'Aprobación de área registrada',
  STAGE_SIGNOFF_REVOKED: 'Aprobación de área retirada',
  CUSTOM_CHECK_ADDED: 'Casilla adicional añadida',
  CUSTOM_CHECK_UPDATED: 'Casilla adicional actualizada',
  CUSTOM_CHECK_REMOVED: 'Casilla adicional retirada',
  INITIATIVE_FINALIZED: 'Iniciativa finalizada',
  IDEA_CREATED: 'Idea propuesta',
  IDEA_STATUS_CHANGED: 'Estado de idea cambiado',
  IDEA_COMMENTED: 'Comentario en idea',
  IDEA_SUPPORT_CHANGED: 'Apoyo a idea',
  IDEA_PROMOTED: 'Idea promovida a iniciativa',
};

export const TSHIRT_SIZE_LABELS: Record<TshirtSize, string> = {
  XS: 'XS',
  S: 'S',
  M: 'M',
  L: 'L',
  XL: 'XL',
};

/** Texto de ayuda del requisito extra de una aprobación (spec 005 §5.2). */
export const SIGNOFF_REQUIREMENT_HINTS: Record<SignoffRequirementKind, string> = {
  NONE: '',
  NOTE_OR_NO_OBSERVATIONS: 'Deja tus consideraciones o marca «Sin observaciones» antes de aprobar.',
  TSHIRT: 'Elige la talla de esfuerzo (T-shirt) antes de aprobar.',
};

/** Peticiones entre áreas (spec 001 — Dependencias). */
export const DEPARTMENT_REQUEST_STATUS_LABELS: Record<DepartmentRequestStatus, string> = {
  PENDING: 'Pendiente',
  IN_PROGRESS: 'En curso',
  RESOLVED: 'Resuelta',
};

/**
 * Rótulos del indicador de bloqueo de una petición. Es informativo, así que
 * ninguno promete detener el SLE (spec 001, RF-9).
 */
export const REQUEST_BLOCKING_LABEL_STANDALONE = 'Prioridad Alta (No altera SLE)';
export const REQUEST_BLOCKING_LABEL_LINKED = 'Bloquea iniciativa (No altera SLE)';

/** Badge de una dependencia 🆘 de iniciativa mostrada en el buzón: esa sí cuenta para el SLE (RF-16). */
export const INITIATIVE_DEPENDENCY_BADGE = 'Iniciativa (SLE Activo)';

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  TODO: 'Por hacer',
  DOING: 'En curso',
  REVIEW: 'En revisión',
  DONE: 'Hecha',
};

/** Spec 006: tipo de nota de seguimiento. El pictograma va aparte, con `aria-hidden`. */
export const TASK_NOTE_KIND_LABELS: Record<TaskNoteKind, string> = {
  UPDATE: 'Seguimiento',
  WAITING: 'En espera',
  BLOCKED: 'Bloqueada',
};

/** Pictogramas que fija la especificación (⏳ espera, ⛔ bloqueo); el seguimiento no lleva. */
export const TASK_NOTE_KIND_GLYPHS: Record<TaskNoteKind, string | null> = {
  UPDATE: null,
  WAITING: '⏳',
  BLOCKED: '⛔',
};

export const PULL_REQUEST_STATE_LABELS: Record<PullRequestState, string> = {
  DRAFT: 'PR en borrador',
  OPEN: 'PR abierto',
  MERGED: 'PR fusionado',
  CLOSED: 'PR cerrado',
};

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  APP: 'App',
  WEB: 'Web',
  PLATFORM: 'Plataforma',
};

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  PENDING: 'Pendiente',
  IN_PROGRESS: 'En proceso',
  DONE: 'Hecho',
};

export const IDEA_STATUS_LABELS: Record<IdeaStatus, string> = {
  NEW: 'Nueva / En revisión',
  EVALUATING: 'En valoración',
  APPROVED: 'Aprobada para tablero',
  SHELVED: 'En el cajón',
  PROMOTED: 'Promovida a iniciativa',
};

export const IDEA_IMPACT_LABELS: Record<IdeaImpact, string> = {
  LOW: 'Impacto bajo',
  MEDIUM: 'Impacto medio',
  HIGH: 'Impacto alto',
};

export const LINK_KIND_LABELS: Record<LinkKind, string> = {
  FIGMA: 'Figma',
  NOTION: 'Notion',
  REPO: 'Repositorio',
  OTHER: 'Enlace',
};

/** "Legal / DPO" con una sola área; "RRHH · Finanzas" cuando hay varias. */
export function departmentsLabel(departments: Department[]): string {
  const [first] = departments;
  if (!first) return '—';
  if (departments.length === 1) return DEPARTMENT_LABELS[first];
  return departments.map((department) => DEPARTMENT_SHORT[department]).join(' · ');
}

/** Etiqueta compacta de tarjeta: "Alta · Cliente B2B". */
export function priorityBadgeLabel(priority: PriorityLevel, reason: PriorityReason): string {
  return PRIORITY_LABELS[priority] + ' · ' + PRIORITY_REASON_LABELS[reason];
}
