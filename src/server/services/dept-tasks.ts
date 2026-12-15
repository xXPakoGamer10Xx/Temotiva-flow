import { randomUUID } from 'node:crypto';
import { DEPARTMENTS, PRIORITY_LEVELS, TASK_STATUSES } from '@/domain/enums';
import type { Department, PriorityLevel, TaskStatus } from '@/domain/enums';
import { MAX_TASK_DESCRIPTION, MAX_TASK_HOURS, MAX_TASK_TITLE, MIN_TASK_TITLE, TECH_TASK_PREFIX } from '@/domain/rules';
import type { DeptTask, SessionContext, TaskPullRequest } from '@/domain/types';
import { belongsTo } from '@/domain/types';
import type { DataStore } from '@/server/repositories/types';
import { audit } from './audit';
import { forbidden, invalid, notFound } from './errors';
import { canManageDeptTasks, canMoveDeptTask, canWorkInArea } from './rbac';
import type { DeptTaskReadCycle } from '@/domain/task-read';
import type { DeptTaskNote } from '@/domain/task-note';
import { type TaskNotesProjection, projectTaskNotes } from './dept-task-notes';
import {
  readCycleViews,
  trackAssignment,
  trackMove,
  trackRemoval,
  type ReadCycleView,
  type ReadHistoryItem,
} from './dept-task-reads';

/**
 * Tareas de área.
 *
 * El LEAD de un área (o Dirección) crea, asigna y retira tareas para su equipo;
 * cualquier miembro del área las mueve entre Por hacer / En curso / Hecha y puede
 * tomar una que nadie lleve. Son independientes de la compuerta, el SLE y el WIP;
 * se vinculan opcionalmente a una iniciativa. Baja lógica; cada decisión va a la
 * caja negra.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` que además existe en el calendario (rechaza 2026-02-31). */
export function isValidDateKey(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function checkDueDate(value: string | null): string | null {
  if (value !== null && !isValidDateKey(value)) throw invalid('La fecha límite no es válida.');
  return value;
}

/** Horas estimadas: de media en media hora, entre 0 y el máximo. */
function checkHours(value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isFinite(value) || value < 0 || value > MAX_TASK_HOURS || Math.round(value * 2) !== value * 2) {
    throw invalid(`Las horas van de 0 a ${MAX_TASK_HOURS}, en tramos de media hora.`);
  }
  return value;
}

function checkPriority(value: PriorityLevel): PriorityLevel {
  if (!PRIORITY_LEVELS.includes(value)) throw invalid('La prioridad indicada no existe.');
  return value;
}

async function assertSprint(store: DataStore, department: Department, sprintId: string): Promise<void> {
  const sprint = await store.sprintById(sprintId);
  if (!sprint || sprint.isArchived || sprint.department !== department) {
    throw invalid('El sprint indicado no existe en esta área.');
  }
}

/** Siguiente clave TEC-n. El índice único de la base de datos evita duplicados en carrera. */
async function nextTechCode(store: DataStore): Promise<string> {
  const pattern = new RegExp(`^${TECH_TASK_PREFIX}-(\\d+)$`);
  const top = Math.max(0, ...(await store.listDeptTasks()).map((task) => Number(pattern.exec(task.code ?? '')?.[1] ?? 0)));
  return `${TECH_TASK_PREFIX}-${top + 1}`;
}

async function loadTask(store: DataStore, session: SessionContext, taskId: string): Promise<DeptTask> {
  const task = await store.deptTaskById(taskId);
  // Sin acceso se responde "no existe".
  if (!task || task.isArchived || !canWorkInArea(session, task.department)) {
    throw notFound('La tarea no existe o ya se retiró.');
  }
  return task;
}

async function assertAssignee(store: DataStore, department: Department, userId: string): Promise<void> {
  const user = await store.userById(userId);
  if (!user || !user.isActive || user.isAnonymized || !user.departments.includes(department)) {
    throw invalid('La persona asignada debe ser un miembro activo del área.');
  }
}

export interface CreateDeptTaskInput {
  title: string;
  description?: string;
  department?: Department;
  /** Feedback (Anda · Legal): Normal si no se indica. */
  priority?: PriorityLevel;
  assigneeId?: string | null;
  initiativeId?: string | null;
  dueDate?: string | null;
  estimatedHours?: number | null;
  sprintId?: string | null;
  now?: Date;
}

export async function createDeptTask(
  store: DataStore,
  session: SessionContext,
  input: CreateDeptTaskInput,
): Promise<DeptTask> {
  const now = input.now ?? new Date();
  const department = input.department ?? session.departments[0];
  if (!department || !DEPARTMENTS.includes(department)) throw invalid('Elige el área de la tarea.');
  if (!canManageDeptTasks(session, department)) {
    throw forbidden('Solo el responsable del área o Dirección pueden crear tareas.');
  }

  const title = input.title.trim();
  if (title.length < MIN_TASK_TITLE) throw invalid('Ponle un título a la tarea.');
  if (title.length > MAX_TASK_TITLE) throw invalid(`El título no puede superar ${MAX_TASK_TITLE} caracteres.`);
  const description = (input.description ?? '').trim();
  if (description.length > MAX_TASK_DESCRIPTION) {
    throw invalid(`La descripción admite hasta ${MAX_TASK_DESCRIPTION} caracteres.`);
  }
  const priority = checkPriority(input.priority ?? 'NORMAL');
  const dueDate = checkDueDate(input.dueDate ?? null);
  const estimatedHours = checkHours(input.estimatedHours ?? null);
  const sprintId = input.sprintId ?? null;
  if (sprintId) await assertSprint(store, department, sprintId);
  const assigneeId = input.assigneeId ?? null;
  if (assigneeId) await assertAssignee(store, department, assigneeId);
  const initiativeId = input.initiativeId ?? null;
  if (initiativeId && !(await store.initiativeById(initiativeId))) throw invalid('La iniciativa indicada no existe.');

  const task = await store.insertDeptTask({
    id: randomUUID(),
    title,
    description,
    department,
    status: 'TODO',
    priority,
    assigneeId,
    initiativeId,
    dueDate,
    createdBy: session.userId,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    isArchived: false,
    code: department === 'TECH' ? await nextTechCode(store) : null,
    estimatedHours,
    sprintId,
    pullRequest: null,
  });
  await audit(store, {
    initiativeId,
    session,
    actionType: 'TASK_CREATED',
    fieldName: 'dept_tasks',
    newValue: { taskId: task.id, code: task.code, title, department, priority, assigneeId, sprintId, estimatedHours, dueDate },
    at: now,
  });
  // Spec 003 (RF-01): crearla con alguien abre su ciclo de lectura.
  if (assigneeId) await trackAssignment(store, task, assigneeId, now);
  return task;
}

export async function moveDeptTask(
  store: DataStore,
  session: SessionContext,
  input: { taskId: string; status: TaskStatus; now?: Date },
): Promise<DeptTask> {
  const now = input.now ?? new Date();
  if (!TASK_STATUSES.includes(input.status)) throw invalid('El estado indicado no existe.');
  const task = await loadTask(store, session, input.taskId);
  if (!canMoveDeptTask(session, task)) throw forbidden('Solo el equipo del área puede mover sus tareas.');
  if (task.status === input.status) return task;

  const updated = await store.updateDeptTask(task.id, { status: input.status, updatedAt: now.toISOString() });
  await audit(store, {
    initiativeId: task.initiativeId,
    session,
    actionType: 'TASK_MOVED',
    fieldName: 'dept_tasks.status',
    oldValue: { taskId: task.id, status: task.status },
    newValue: { taskId: task.id, status: input.status },
    at: now,
  });
  // Spec 003 (RF-05, RF-07, RF-08): lectura automática y resolución.
  await trackMove(store, session, task, input.status, now);
  return updated;
}

/**
 * Asigna (o desasigna con `null`). El responsable del área asigna a cualquiera
 * del área; un miembro solo puede tomar para sí una tarea que nadie lleve.
 */
export async function assignDeptTask(
  store: DataStore,
  session: SessionContext,
  input: { taskId: string; assigneeId: string | null; now?: Date },
): Promise<DeptTask> {
  const now = input.now ?? new Date();
  const task = await loadTask(store, session, input.taskId);
  const manages = canManageDeptTasks(session, task.department);
  const takesFree = task.assigneeId === null && input.assigneeId === session.userId && belongsTo(session, task.department);
  if (!manages && !takesFree) {
    throw forbidden('Solo el responsable del área puede asignar; tú puedes tomar una tarea libre.');
  }
  if (input.assigneeId) await assertAssignee(store, task.department, input.assigneeId);
  if (task.assigneeId === input.assigneeId) return task;

  const updated = await store.updateDeptTask(task.id, { assigneeId: input.assigneeId, updatedAt: now.toISOString() });
  await audit(store, {
    initiativeId: task.initiativeId,
    session,
    actionType: 'TASK_ASSIGNED',
    fieldName: 'dept_tasks.assignee',
    oldValue: { taskId: task.id, assigneeId: task.assigneeId },
    newValue: { taskId: task.id, assigneeId: input.assigneeId },
    at: now,
  });
  // Spec 003 (RF-01, RF-02): cierra el ciclo anterior y abre el de la nueva persona.
  await trackAssignment(store, task, input.assigneeId, now);
  return updated;
}

export interface PlanDeptTaskInput {
  taskId: string;
  /** `undefined` = no tocar; `null` = quitar. */
  dueDate?: string | null;
  estimatedHours?: number | null;
  sprintId?: string | null;
  /** Feedback (Anda · Legal): la prioridad se planifica como el resto. */
  priority?: PriorityLevel;
  now?: Date;
}

/**
 * Planificación: prioridad, fecha límite, horas estimadas y sprint. Solo el responsable
 * del área o Dirección; el equipo las ve pero no las cambia.
 */
export async function planDeptTask(store: DataStore, session: SessionContext, input: PlanDeptTaskInput): Promise<DeptTask> {
  const now = input.now ?? new Date();
  const task = await loadTask(store, session, input.taskId);
  if (!canManageDeptTasks(session, task.department)) {
    throw forbidden('Solo el responsable del área o Dirección planifican prioridad, horas, fechas y sprint.');
  }

  const patch: { dueDate?: string | null; estimatedHours?: number | null; sprintId?: string | null; priority?: PriorityLevel } = {};
  if (input.priority !== undefined && checkPriority(input.priority) !== task.priority) patch.priority = input.priority;
  if (input.dueDate !== undefined && checkDueDate(input.dueDate) !== task.dueDate) patch.dueDate = input.dueDate;
  if (input.estimatedHours !== undefined && checkHours(input.estimatedHours) !== task.estimatedHours) {
    patch.estimatedHours = input.estimatedHours;
  }
  if (input.sprintId !== undefined && input.sprintId !== task.sprintId) {
    if (input.sprintId) await assertSprint(store, task.department, input.sprintId);
    patch.sprintId = input.sprintId;
  }
  const fields = Object.keys(patch) as (keyof typeof patch)[];
  if (fields.length === 0) return task;

  const updated = await store.updateDeptTask(task.id, { ...patch, updatedAt: now.toISOString() });
  await audit(store, {
    initiativeId: task.initiativeId,
    session,
    actionType: 'TASK_PLANNED',
    fieldName: `dept_tasks.${fields.join(',')}`,
    oldValue: { taskId: task.id, ...Object.fromEntries(fields.map((field) => [field, task[field]])) },
    newValue: { taskId: task.id, ...patch },
    at: now,
  });
  return updated;
}

/** Baja lógica: el responsable del área o Dirección. */
export async function removeDeptTask(
  store: DataStore,
  session: SessionContext,
  input: { taskId: string; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  const task = await loadTask(store, session, input.taskId);
  if (!canManageDeptTasks(session, task.department)) {
    throw forbidden('Solo el responsable del área o Dirección pueden retirar tareas.');
  }
  await store.updateDeptTask(task.id, { isArchived: true, updatedAt: now.toISOString() });
  await audit(store, {
    initiativeId: task.initiativeId,
    session,
    actionType: 'TASK_REMOVED',
    fieldName: 'dept_tasks',
    oldValue: { taskId: task.id, title: task.title },
    at: now,
  });
  // Spec 003 (CA-09): retirarla cierra el ciclo abierto.
  await trackRemoval(store, task, now);
}

// --- Proyecciones de solo lectura para la interfaz ---------------------------

/** Incluye las notas de seguimiento de la spec 006 (`notes`, `noteSignal`, `canAddNote`…). */
export interface DeptTaskView extends TaskNotesProjection {
  id: string;
  title: string;
  description: string;
  department: Department;
  status: TaskStatus;
  priority: PriorityLevel;
  assigneeId: string | null;
  assigneeName: string | null;
  initiativeId: string | null;
  dueDate: string | null;
  code: string | null;
  estimatedHours: number | null;
  sprintId: string | null;
  pullRequest: TaskPullRequest | null;
  createdByName: string;
  isMine: boolean;
  canManage: boolean;
  canMove: boolean;
  canTake: boolean;
  /**
   * Spec 003: lectura de la persona asignada. `null` sin persona o cuando la
   * vista no carga los ciclos (Sprint Tech, de momento).
   */
  readCycle: ReadCycleView | null;
  readHistory: ReadHistoryItem[];
}

export interface TeamMemberOption {
  id: string;
  name: string;
  departments: Department[];
}

export interface TasksPageView {
  tasks: DeptTaskView[];
  /** Áreas donde quien consulta puede crear tareas. */
  manageableDepartments: Department[];
  /** Vacío si no puede asignar (no se envían nombres de más). */
  people: TeamMemberOption[];
  initiatives: { id: string; title: string }[];
}

/** Proyección de una tarea para quien consulta (sin decidir si puede verla). */
export function toDeptTaskView(
  task: DeptTask,
  session: SessionContext,
  userName: Map<string, string>,
  /** Spec 003: ciclos de lectura de esta tarea; sin ellos no se proyecta la lectura. */
  reads?: DeptTaskReadCycle[],
  /** Spec 006: notas de seguimiento (de esta tarea o de todas; se filtran por id). */
  notes: readonly DeptTaskNote[] = [],
  now: Date = new Date(),
): DeptTaskView {
  const reading = reads ? readCycleViews(task, reads, userName) : { readCycle: null, readHistory: [] };
  return {
    ...reading,
    ...projectTaskNotes(task, session, notes, userName, now),
    id: task.id,
    title: task.title,
    description: task.description,
    department: task.department,
    status: task.status,
    priority: task.priority,
    assigneeId: task.assigneeId,
    assigneeName: task.assigneeId ? (userName.get(task.assigneeId) ?? 'Persona retirada') : null,
    initiativeId: task.initiativeId,
    dueDate: task.dueDate,
    code: task.code,
    estimatedHours: task.estimatedHours,
    sprintId: task.sprintId,
    pullRequest: task.pullRequest,
    createdByName: userName.get(task.createdBy) ?? 'Persona retirada',
    isMine: task.assigneeId === session.userId,
    canManage: canManageDeptTasks(session, task.department),
    canMove: canMoveDeptTask(session, task),
    canTake: task.assigneeId === null && belongsTo(session, task.department),
  };
}

export async function getTasksView(store: DataStore, session: SessionContext): Promise<TasksPageView> {
  const [tasks, users, initiatives, reads, allNotes] = await Promise.all([
    store.listDeptTasks(),
    store.listUsers(),
    store.listInitiatives(),
    store.listDeptTaskReads(),
    store.listDeptTaskNotes(),
  ]);
  const now = new Date();
  const notesByTask = new Map<string, DeptTaskNote[]>();
  for (const note of allNotes) notesByTask.set(note.taskId, [...(notesByTask.get(note.taskId) ?? []), note]);
  const userName = new Map(users.map((user) => [user.id, user.name]));
  const readsByTask = new Map<string, DeptTaskReadCycle[]>();
  for (const cycle of reads) readsByTask.set(cycle.taskId, [...(readsByTask.get(cycle.taskId) ?? []), cycle]);

  // Los ciclos y las notas solo se proyectan para tareas que ya pasaron el Need-to-Know.
  const views: DeptTaskView[] = tasks
    .filter((task) => !task.isArchived && canWorkInArea(session, task.department))
    .map((task) =>
      toDeptTaskView(task, session, userName, readsByTask.get(task.id) ?? [], notesByTask.get(task.id) ?? [], now),
    );

  const manageableDepartments =
    session.role === 'EXECUTIVE' ? [...DEPARTMENTS] : session.role === 'LEAD' ? [...session.departments] : [];
  const people =
    manageableDepartments.length > 0
      ? users
          .filter(
            (user) =>
              user.isActive &&
              !user.isAnonymized &&
              user.departments.some((department) => manageableDepartments.includes(department)),
          )
          .map((user) => ({ id: user.id, name: user.name, departments: user.departments }))
      : [];
  return {
    tasks: views,
    manageableDepartments,
    people,
    initiatives:
      manageableDepartments.length > 0
        ? initiatives.filter((i) => !i.isArchived).map((i) => ({ id: i.id, title: i.title }))
        : [],
  };
}
