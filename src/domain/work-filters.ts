import type { PriorityLevel, TaskStatus } from './enums';

/**
 * Filtros rápidos compartidos por las vistas de trabajo (feedback del buzón).
 * Viven en el dominio para que la vista, el contador y los tests usen la misma
 * definición.
 */

/**
 * Tarea que alguien puede tomar: sin persona asignada y sin terminar. Las
 * hechas no cuentan, porque ya no hay trabajo que coger (Juan · Tech).
 */
export function isUnassignedOpenTask(task: { assigneeId: string | null; status: TaskStatus }): boolean {
  return task.assigneeId === null && task.status !== 'DONE';
}

/**
 * Prioridades que se destacan y que deja el filtro «Prioritarias» (Anda · Legal):
 * Crítica y Alta. Normal y Baja se pintan como siempre.
 */
export const URGENT_PRIORITIES = ['CRITICAL', 'HIGH'] as const satisfies readonly PriorityLevel[];

export function isUrgentPriority(priority: PriorityLevel): boolean {
  return (URGENT_PRIORITIES as readonly PriorityLevel[]).includes(priority);
}

/**
 * Tareas prioritarias abiertas: Alta o Crítica y aún sin terminar. Una tarea
 * hecha deja de destacarse y de entrar en el filtro «Prioritarias».
 */
export function isUrgentOpenTask(task: { priority: PriorityLevel; status: TaskStatus }): boolean {
  return task.status !== 'DONE' && isUrgentPriority(task.priority);
}
