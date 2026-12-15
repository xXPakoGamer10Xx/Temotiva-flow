import type { Department, StageKey, UserRole } from '@/domain/enums';
import { signoffsFor } from '@/domain/signoffs';
import type { AreaLink, Attachment, DeptTask, Initiative, LibraryDocument, SessionContext, StageChecklistItem, User } from '@/domain/types';
import type { Dependency } from '@/domain/types';
import type { AttachmentSide, DepartmentRequest, DepartmentRequestAttachment } from '@/domain/department-request';
import { belongsTo } from '@/domain/types';
import { type DeptTaskNote, TASK_NOTE_OPEN_STATUSES } from '@/domain/task-note';
import { forbidden } from './errors';

/**
 * Matriz de permisos (DESIGN.md §8.2 / TemoFlow.md §2.1) como predicados puros.
 *
 * Regla de oro: esta matriz se evalúa SIEMPRE en el servidor. La interfaz solo
 * oculta botones; nunca es la frontera de seguridad (SEGURIDAD.md §1.7).
 *
 * Una persona puede pertenecer a varias áreas, así que "su área" significa
 * "cualquiera de las suyas".
 */

const isExecutive = (session: SessionContext): boolean => session.role === 'EXECUTIVE';

/** LEAD de un área concreta (con multi-área, basta con que la lleve entre las suyas). */
const isLeadOf = (session: SessionContext, department: Department): boolean =>
  session.role === 'LEAD' && belongsTo(session, department);

/**
 * Pertenencia al trabajo: el área propietaria de la fase actual, o Dirección.
 *
 * La matriz de TemoFlow.md §2.1 abre avanzar fase, asignar y declarar parada a
 * los tres roles **a propósito**: no es una capacidad de jerarquía, es de
 * oficio. Lo que no dice la matriz —y sin ello cualquiera podría mover la
 * iniciativa de otro departamento— es que hay que estar en el área que tiene el
 * trabajo. Ese es el ámbito que fija este predicado.
 */
export function worksOnInitiative(session: SessionContext, initiative: Initiative): boolean {
  return isExecutive(session) || belongsTo(session, initiative.ownerDepartment);
}

/** Avanzar de fase: el área propietaria (cualquier rol) o Dirección. */
export function canAdvanceInitiative(session: SessionContext, initiative: Initiative): boolean {
  return worksOnInitiative(session, initiative);
}

/** Asignar la persona responsable dentro de la fase: el área propietaria o Dirección. */
export function canAssignInitiative(session: SessionContext, initiative: Initiative): boolean {
  return worksOnInitiative(session, initiative);
}

/** Declarar o levantar una parada: el área propietaria, que es quien tiene el trabajo. */
export function canBlockInitiative(session: SessionContext, initiative: Initiative): boolean {
  return worksOnInitiative(session, initiative);
}

/**
 * Cambiar la prioridad y su motivo.
 *
 * No es un campo descriptivo: decide el orden de trabajo de otros
 * departamentos, así que lo mueve quien responde del área, no cualquiera.
 */
export function canChangePriority(session: SessionContext, initiative: Initiative): boolean {
  return isExecutive(session) || isLeadOf(session, initiative.ownerDepartment);
}

/**
 * Marcar una fase como "No aplica": la decide el área que la haría (LEAD del
 * dueño por defecto de esa fase) o Dirección. Así ningún área se salta la
 * revisión de otra, que es justo lo que protege la compuerta.
 */
export function canSkipStage(session: SessionContext, stage: { defaultOwnerDepartment: Department }): boolean {
  return isExecutive(session) || isLeadOf(session, stage.defaultOwnerDepartment);
}

/** Compartir un documento de la biblioteca: el LEAD del área dueña o Dirección. */
export function canShareDocument(session: SessionContext, document: LibraryDocument): boolean {
  return isExecutive(session) || isLeadOf(session, document.department);
}

/** Retirar un documento de la biblioteca: quien lo subió, el LEAD del área dueña o Dirección. */
export function canRemoveLibraryDocument(session: SessionContext, document: LibraryDocument): boolean {
  return document.uploadedBy === session.userId || canShareDocument(session, document);
}

/** Ver o añadir enlaces y tareas de un área: sus miembros o Dirección. */
export function canWorkInArea(session: SessionContext, department: Department): boolean {
  return isExecutive(session) || belongsTo(session, department);
}

/** Retirar un enlace: quien lo añadió, el LEAD del área dueña o Dirección. */
export function canRemoveAreaLink(session: SessionContext, link: AreaLink): boolean {
  return link.createdBy === session.userId || isExecutive(session) || isLeadOf(session, link.department);
}

/** Crear, asignar o retirar tareas de un área: su LEAD o Dirección. */
export function canManageDeptTasks(session: SessionContext, department: Department): boolean {
  return isExecutive(session) || isLeadOf(session, department);
}

/** Mover una tarea de estado: cualquier miembro del área de la tarea o Dirección. */
export function canMoveDeptTask(session: SessionContext, task: DeptTask): boolean {
  return canWorkInArea(session, task.department);
}

/**
 * Spec 006: añadir una nota de seguimiento. Quien ve la tarea (su área o
 * Dirección), mientras no esté archivada ni hecha (P-3).
 */
export function canAddTaskNote(session: SessionContext, task: DeptTask): boolean {
  return !task.isArchived && TASK_NOTE_OPEN_STATUSES.includes(task.status) && canWorkInArea(session, task.department);
}

/** Spec 006 (P-1): editar una nota es de su autor o de Dirección; el LEAD no edita notas ajenas. */
export function canEditTaskNote(session: SessionContext, note: DeptTaskNote): boolean {
  return note.authorId === session.userId || isExecutive(session);
}

/** Spec 006 (P-1): retirar sigue la misma regla que editar. */
export function canRemoveTaskNote(session: SessionContext, note: DeptTaskNote): boolean {
  return canEditTaskNote(session, note);
}

/** Retirar un documento: quien lo subió, el LEAD del área propietaria o Dirección. */
export function canRemoveAttachment(session: SessionContext, initiative: Initiative, attachment: Attachment): boolean {
  return (
    attachment.uploadedBy === session.userId || isExecutive(session) || isLeadOf(session, initiative.ownerDepartment)
  );
}

/** Avance excepcional: LEAD sobre sus áreas, EXECUTIVE sobre todo. */
export function canOverrideGate(session: SessionContext, initiative: Initiative): boolean {
  return isExecutive(session) || isLeadOf(session, initiative.ownerDepartment);
}

/** Reasignar propiedad: LEAD del departamento actual o del destino, o EXECUTIVE. */
export function canReassignOwner(
  session: SessionContext,
  initiative: Initiative,
  targetDepartment: Department,
): boolean {
  return (
    isExecutive(session) || isLeadOf(session, initiative.ownerDepartment) || isLeadOf(session, targetDepartment)
  );
}

/** Archivar (soft-delete): LEAD sobre sus áreas, EXECUTIVE sobre todo. */
export function canArchiveInitiative(session: SessionContext, initiative: Initiative): boolean {
  return isExecutive(session) || isLeadOf(session, initiative.ownerDepartment);
}

/**
 * Marcar un item de compuerta: solo el departamento responsable del item
 * (Dirección puede sobre cualquiera, por su rol de cierre).
 */
export function canToggleChecklistItem(session: SessionContext, item: StageChecklistItem): boolean {
  return isExecutive(session) || belongsTo(session, item.responsibleDepartment);
}

/**
 * Aprobar (o retirar) la casilla obligatoria de un área en una fase (spec 005):
 * cualquier persona del área, o Dirección en su nombre.
 */
export function canSignoffStage(session: SessionContext, department: Department): boolean {
  return isExecutive(session) || belongsTo(session, department);
}

/**
 * Casillas adicionales de una fase: el área propietaria, cualquier área que
 * aprueba esa fase, o Dirección.
 */
export function canManageCustomCheck(session: SessionContext, initiative: Initiative, stageKey: StageKey): boolean {
  return (
    worksOnInitiative(session, initiative) ||
    signoffsFor(stageKey).some((entry) => belongsTo(session, entry.department))
  );
}

/** Finalizar desde Producción: quien puede avanzar (área propietaria o Dirección). */
export function canFinalizeInitiative(session: SessionContext, initiative: Initiative): boolean {
  return worksOnInitiative(session, initiative);
}

/** Configurar los items de compuerta de sus áreas: LEAD o EXECUTIVE. */
export function canConfigureChecklistItem(session: SessionContext, responsible: Department): boolean {
  return isExecutive(session) || isLeadOf(session, responsible);
}

/** Cambiar límites de WIP y objetivos de SLE del sistema: solo EXECUTIVE. */
export function canConfigureSystem(session: SessionContext): boolean {
  return isExecutive(session);
}

// ---------------------------------------------------------------------------
// Gestión de personas: jerarquía descendente (DESIGN.md §8.3)
//
//   EXECUTIVE  → cualquier persona, cualquier rol, cualquier área.
//   LEAD       → solo MIEMBROS, y solo dentro de las áreas que lleva.
//   MEMBER     → nadie; únicamente su propia cuenta.
//
// Nadie puede otorgar lo que no tiene: un responsable no crea responsables ni
// se añade áreas a sí mismo.
// ---------------------------------------------------------------------------

/** ¿Puede esta sesión abrir la vista de equipo? */
export function canManagePeople(session: SessionContext): boolean {
  return session.role !== 'MEMBER';
}

/** Alcance de gestión: `'ALL'` para Dirección, o la lista de áreas del responsable. */
export function managementScope(session: SessionContext): 'ALL' | Department[] {
  if (isExecutive(session)) return 'ALL';
  return session.role === 'LEAD' ? session.departments : [];
}

/** Roles que esta sesión puede otorgar. */
export function assignableRoles(session: SessionContext): UserRole[] {
  if (isExecutive(session)) return ['MEMBER', 'LEAD', 'EXECUTIVE'];
  return session.role === 'LEAD' ? ['MEMBER'] : [];
}

function coversAll(session: SessionContext, departments: Department[]): boolean {
  return departments.length > 0 && departments.every((department) => belongsTo(session, department));
}

/** ¿Puede dar de alta a alguien con este rol y estas áreas? */
export function canGrantAccess(
  session: SessionContext,
  input: { role: UserRole; departments: Department[] },
): boolean {
  if (isExecutive(session)) return input.departments.length > 0;
  if (session.role !== 'LEAD') return false;
  // Un responsable solo suma miembros, y solo dentro de lo que ya lleva.
  return input.role === 'MEMBER' && coversAll(session, input.departments);
}

/**
 * ¿Puede tocar el perfil de acceso de esta persona (rol, áreas, alta y baja)?
 *
 * El responsable necesita cubrir **todas** las áreas de quien edita: si alguien
 * pertenece a Tech y a Finanzas, quien solo lleva Tech no decide por esa persona.
 */
export function canManageUser(session: SessionContext, target: Pick<User, 'role' | 'departments'>): boolean {
  if (isExecutive(session)) return true;
  if (session.role !== 'LEAD') return false;
  return target.role === 'MEMBER' && coversAll(session, target.departments);
}

/** Anonimizar un perfil (derecho de supresión) es competencia exclusiva de Dirección. */
export function canAnonymizeUser(session: SessionContext): boolean {
  return isExecutive(session);
}

/** Cambiar el estado del feedback (pendiente / en proceso / hecho): responsables de área y Dirección. */
export function canManageFeedback(session: SessionContext): boolean {
  return session.role !== 'MEMBER';
}

/**
 * Devolver una iniciativa a una fase previa: solo Dirección. Ningún LEAD ni
 * MEMBER, ni siquiera del área propietaria, la mueve hacia atrás.
 */
export function canReturnInitiative(session: SessionContext): boolean {
  return isExecutive(session);
}

/**
 * Ideas / Backlog: proponer una idea en nombre de un área exige pertenecer a
 * ella (Dirección, cualquiera). Comentar y apoyar está abierto a todos.
 */
export function canProposeIdea(session: SessionContext, department: Department): boolean {
  return isExecutive(session) || belongsTo(session, department);
}

/**
 * Madurar una idea dentro de /ideas (Nueva, En valoración, Aprobada, En el
 * cajón): el LEAD del área proponente, los LEAD de Producto y Psicología
 * (dueños de Ideación) o Dirección.
 */
export function canManageIdea(session: SessionContext, idea: { proposingDepartment: Department }): boolean {
  return (
    isExecutive(session) ||
    isLeadOf(session, idea.proposingDepartment) ||
    isLeadOf(session, 'PRODUCT') ||
    isLeadOf(session, 'PSYCHOLOGY')
  );
}

/**
 * Enviar una idea aprobada a Ideación (crearla como iniciativa en el tablero).
 * Ideación es responsabilidad de Producto y Psicología: solo sus LEAD o
 * Dirección, aunque la idea la haya propuesto y aprobado otra área.
 */
export function canPromoteIdea(session: SessionContext): boolean {
  return isExecutive(session) || isLeadOf(session, 'PRODUCT') || isLeadOf(session, 'PSYCHOLOGY');
}

/** Cada responsable (y Dirección) decide si recibe sus propias notificaciones. */
export function canChooseOwnNotifications(session: SessionContext): boolean {
  return session.role !== 'MEMBER';
}

/** Activar o desactivar las notificaciones del equipo de un área: su responsable o Dirección. */
export function canConfigureAreaNotifications(session: SessionContext, department: Department): boolean {
  return isExecutive(session) || isLeadOf(session, department);
}

// --- Buzón de Dependencias (spec 001) ---------------------------------------------

/**
 * Need-to-Know cooperativo: una petición entre áreas solo la ven sus dos áreas
 * implicadas (cualquier rol) y Dirección. Nunca una petición entre áreas ajenas.
 */
export function canViewDepartmentRequest(
  session: SessionContext,
  request: Pick<DepartmentRequest, 'sourceDepartment' | 'targetDepartment'>,
): boolean {
  return (
    isExecutive(session) || belongsTo(session, request.sourceDepartment) || belongsTo(session, request.targetDepartment)
  );
}

/**
 * Tomar o resolver es responder, y responde el área destinataria (o Dirección).
 * El área origen la ve, pero no puede darse por atendida.
 *
 * Spec 004: si va dirigida a una persona (`targetUserId`, ya el destinatario
 * **efectivo**), responden esa persona, el LEAD del área destino o Dirección.
 * Sin persona (`null`, por defecto) se mantiene la regla de la spec 001.
 */
export function canManageDepartmentRequest(
  session: SessionContext,
  request: Pick<DepartmentRequest, 'targetDepartment'>,
  targetUserId: string | null = null,
): boolean {
  if (isExecutive(session)) return true;
  if (!belongsTo(session, request.targetDepartment)) return false;
  return targetUserId === null || targetUserId === session.userId || isLeadOf(session, request.targetDepartment);
}

/**
 * Spec 004: cambiar la persona destinataria es organizar el trabajo del área
 * destino: su LEAD o Dirección, mientras la petición no esté resuelta.
 */
export function canReassignDepartmentRequest(
  session: SessionContext,
  request: Pick<DepartmentRequest, 'targetDepartment' | 'status'>,
): boolean {
  if (request.status === 'RESOLVED') return false;
  return isExecutive(session) || isLeadOf(session, request.targetDepartment);
}

/**
 * Ampliación A: el área origen adjunta a la petición mientras está Pendiente;
 * el área destino (o Dirección) adjunta a la respuesta mientras no esté Resuelta.
 */
export function canAttachToDepartmentRequest(
  session: SessionContext,
  request: Pick<DepartmentRequest, 'sourceDepartment' | 'targetDepartment' | 'status'>,
  side: AttachmentSide,
  /** Spec 004: destinatario efectivo; la respuesta la adjunta quien puede responder. */
  targetUserId: string | null = null,
): boolean {
  return side === 'REQUEST'
    ? belongsTo(session, request.sourceDepartment) && request.status === 'PENDING'
    : canManageDepartmentRequest(session, request, targetUserId) && request.status !== 'RESOLVED';
}

/**
 * Ampliación B: retira un adjunto quien lo añadió, el LEAD del área de ese lado
 * (origen para la petición, destino para la respuesta) o Dirección. Sin
 * condición de estado: retirar es una corrección, también con la petición resuelta.
 */
export function canRemoveDepartmentRequestAttachment(
  session: SessionContext,
  request: Pick<DepartmentRequest, 'sourceDepartment' | 'targetDepartment'>,
  item: Pick<DepartmentRequestAttachment, 'side' | 'addedBy'>,
): boolean {
  const sideDepartment = item.side === 'REQUEST' ? request.sourceDepartment : request.targetDepartment;
  return item.addedBy === session.userId || isExecutive(session) || isLeadOf(session, sideDepartment);
}

/**
 * Una dependencia 🆘 de iniciativa aparece en el buzón (solo lectura, RF-16)
 * para su área destino, para el área dueña actual de la iniciativa y para quien
 * la abrió, que no pierde el rastro si la iniciativa cambia de área dueña.
 */
export function canViewInitiativeDependencyInInbox(
  session: SessionContext,
  dependency: Pick<Dependency, 'targetDepartment' | 'requestedBy'>,
  initiative: Pick<Initiative, 'ownerDepartment'>,
): boolean {
  return (
    isExecutive(session) ||
    belongsTo(session, dependency.targetDepartment) ||
    belongsTo(session, initiative.ownerDepartment) ||
    dependency.requestedBy === session.userId
  );
}

/** Lanza `FORBIDDEN` con el texto que verá la persona si el permiso no se cumple. */
export function assertPermission(allowed: boolean, message: string): void {
  if (!allowed) throw forbidden(message);
}
