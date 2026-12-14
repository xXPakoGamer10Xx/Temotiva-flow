import type { TaskStatus } from './enums';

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
