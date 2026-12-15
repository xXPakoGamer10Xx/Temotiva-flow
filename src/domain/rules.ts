/**
 * Umbrales de las reglas de negocio, en un módulo sin dependencias de servidor
 * para que los puedan leer tanto los servicios de dominio como los formularios
 * del cliente (y así el texto de ayuda y la validación nunca se desincronizan).
 */

/** Texto exacto que hay que teclear para firmar un avance excepcional. */
export const OVERRIDE_SIGNATURE = 'CONFIRMAR EXCEPCION';

/** Longitudes mínimas exigidas por TemoFlow.md §2.2 y DESIGN.md §7.3. */
export const MIN_OVERRIDE_REASON = 30;
export const MIN_OVERRIDE_RISK = 30;

export const MIN_REASSIGN_REASON = 15;
export const MIN_ARCHIVE_REASON = 10;
/** Marcar una fase como "No aplica" pesa como un avance excepcional: mismo mínimo. */
export const MIN_STAGE_SKIP_REASON = 30;
export const MIN_DEPENDENCY_DESCRIPTION = 15;
export const MIN_RESOLUTION_NOTES = 5;
export const MIN_INITIATIVE_TITLE = 8;

/** Spec 005: descripción obligatoria al crear, nota de avance, aprobaciones y casillas propias. */
export const MIN_INITIATIVE_DESCRIPTION = 20;
export const MAX_INITIATIVE_DESCRIPTION = 4000;
/** Idénticos al CHECK de `initiative_stage_notes.note`. */
export const MIN_STAGE_ADVANCE_NOTE = 20;
export const MAX_STAGE_ADVANCE_NOTE = 2000;
/** Idénticos al CHECK de `initiative_stage_signoffs.note`. */
export const MIN_SIGNOFF_NOTE = 10;
export const MAX_SIGNOFF_NOTE = 1000;
/** Idénticos a `initiative_custom_checks.label` / `.note`. */
export const MIN_CUSTOM_CHECK_LABEL = 3;
export const MAX_CUSTOM_CHECK_LABEL = 120;
export const MAX_CUSTOM_CHECK_NOTE = 300;
export const MAX_CUSTOM_CHECKS_PER_STAGE = 20;
/** Rótulo literal de una aprobación de área. */
export const SIGNOFF_APPROVED_PREFIX = 'APROBADO AL 100% POR:';
export const MIN_BLOCK_DESCRIPTION = 10;

/** Umbral de riesgo del reloj de SLE: 75 % del objetivo consumido. */
export const AT_RISK_RATIO = 0.75;

/** Biblioteca de documentos. */
export const MAX_DOCUMENT_DESCRIPTION = 300;

/** Enlaces a documentos externos (Google Docs, Drive...). */
export const MIN_LINK_TITLE = 3;
export const MAX_LINK_TITLE = 120;
export const MAX_LINK_URL = 500;
/** Solo se aceptan enlaces https a estos hosts. */
export const ALLOWED_LINK_HOSTS = ['docs.google.com', 'drive.google.com', 'sheets.google.com', 'slides.google.com'] as const;

/** Tareas de área. */
export const MIN_TASK_TITLE = 3;
export const MAX_TASK_TITLE = 120;
/** Spec 006: descripciones largas (contexto técnico, legal o funcional). La columna es TEXT. */
export const MAX_TASK_DESCRIPTION = 5000;
/** Notas de seguimiento de una tarea (spec 006). Idénticos a los CHECK de `db/13-dept-task-notes.sql`. */
export const MIN_TASK_NOTE = 3;
export const MAX_TASK_NOTE = 1000;
/** Tope de notas vigentes por tarea, contra abusos. */
export const MAX_TASK_NOTES_PER_TASK = 200;
/** Una nota ajena de las últimas N horas se marca como «Nueva» en la tarjeta. */
export const TASK_NOTE_RECENT_HOURS = 48;
/** Horas estimadas de una tarea: de media en media hora, hasta una semana larga. */
export const MAX_TASK_HOURS = 80;
export const MAX_SPRINT_NAME = 60;
export const MAX_SPRINT_GOAL = 300;
/** Un sprint no se alarga más de cuatro semanas. */
export const MAX_SPRINT_DAYS = 28;
/** Cadencia por defecto del sprint de Tech: de miércoles a miércoles. */
export const SPRINT_START_WEEKDAY = 3;
export const SPRINT_DEFAULT_DAYS = 7;
/** Horas por persona y sprint que se proponen por defecto; el PM las ajusta. */
export const SPRINT_DEFAULT_CAPACITY = 30;
export const MAX_SPRINT_CAPACITY = 120;
/** Prefijo de las claves de tarea de Tech que se citan en ramas y PR (TEC-12). */
export const TECH_TASK_PREFIX = 'TEC';

/** Peticiones entre áreas (spec 001 — Dependencias). */
export const MIN_DEPARTMENT_REQUEST_TITLE = 8;
export const MAX_DEPARTMENT_REQUEST_TITLE = 120;
export const MIN_DEPARTMENT_REQUEST_DESCRIPTION = 15;
/** Spec 006 (P-6): tope para las peticiones nuevas; las ya guardadas no se tocan. */
export const MAX_DEPARTMENT_REQUEST_DESCRIPTION = 5000;
export const MIN_DEPARTMENT_REQUEST_RESOLUTION_NOTES = 5;
/** El buzón devuelve todas las abiertas, pero solo las N cerradas más recientes de cada fuente (spec §10). */
export const MAX_CLOSED_INBOX_ITEMS = 100;
/** Adjuntos y enlaces de una petición, por lado (petición / respuesta). Ampliación A. */
export const MAX_REQUEST_FILES_PER_SIDE = 5;
export const MAX_REQUEST_LINKS_PER_SIDE = 5;
export const MAX_REQUEST_FILE_BYTES = 4 * 1024 * 1024;
export const MIN_REQUEST_LINK_LABEL = 2;
export const MAX_REQUEST_LINK_LABEL = 60;
export const MAX_REQUEST_LINK_URL = 500;
/** Spec 004: el motivo de reasignar una petición va a la caja negra; se acota. El mínimo es MIN_REASSIGN_REASON. */
export const MAX_DEPARTMENT_REQUEST_REASSIGN_REASON = 500;

/** Pasos propios (privados) de una persona en una iniciativa. */
export const MIN_PERSONAL_STEP_TITLE = 2;
export const MAX_PERSONAL_STEP_TITLE = 80;
export const MAX_PERSONAL_STEPS_PER_INITIATIVE = 20;

/** Imágenes de apoyo en un feedback (capturas, fotos). */
export const MAX_FEEDBACK_IMAGES = 3;
export const MAX_FEEDBACK_IMAGE_BYTES = 4 * 1024 * 1024;

/** Longitud del texto de feedback del equipo. */
export const MIN_FEEDBACK_MESSAGE = 10;
export const MAX_FEEDBACK_MESSAGE = 2000;

/**
 * Ideas / Backlog de producto. Idénticos a los CHECK de `db/15-product-ideas.sql`.
 * Título y descripción usan los mismos límites que una iniciativa para que
 * promover una idea aprobada nunca choque con la validación de la iniciativa.
 */
export const MIN_IDEA_TITLE = MIN_INITIATIVE_TITLE;
export const MAX_IDEA_TITLE = 120;
export const MIN_IDEA_DESCRIPTION = MIN_INITIATIVE_DESCRIPTION;
export const MAX_IDEA_DESCRIPTION = MAX_INITIATIVE_DESCRIPTION;
export const MAX_IDEA_IMPACT_NOTES = 1000;
export const MAX_IDEA_STATUS_REASON = 500;
export const MIN_IDEA_COMMENT = 2;
export const MAX_IDEA_COMMENT = 2000;

/**
 * Devolver una iniciativa a una fase previa (solo Dirección): el motivo pesa
 * como una nota de avance, porque anula aprobaciones y reabre trabajo.
 */
export const MIN_RETURN_REASON = 20;
export const MAX_RETURN_REASON = 1000;
