import { describe, expect, it } from 'vitest';
import { isUnassignedOpenTask, isUrgentOpenTask } from './work-filters';

describe('isUnassignedOpenTask', () => {
  it('cuenta las tareas sin persona que siguen abiertas', () => {
    expect(isUnassignedOpenTask({ assigneeId: null, status: 'TODO' })).toBe(true);
    expect(isUnassignedOpenTask({ assigneeId: null, status: 'DOING' })).toBe(true);
    expect(isUnassignedOpenTask({ assigneeId: null, status: 'REVIEW' })).toBe(true);
  });

  it('descarta las asignadas y las ya hechas', () => {
    expect(isUnassignedOpenTask({ assigneeId: 'u-1', status: 'TODO' })).toBe(false);
    expect(isUnassignedOpenTask({ assigneeId: null, status: 'DONE' })).toBe(false);
  });
});

describe('isUrgentOpenTask', () => {
  it('incluye Alta y Crítica mientras no estén hechas', () => {
    expect(isUrgentOpenTask({ priority: 'CRITICAL', status: 'TODO' })).toBe(true);
    expect(isUrgentOpenTask({ priority: 'HIGH', status: 'DOING' })).toBe(true);
    expect(isUrgentOpenTask({ priority: 'HIGH', status: 'REVIEW' })).toBe(true);
  });

  it('excluye Normal, Baja y tareas ya hechas', () => {
    expect(isUrgentOpenTask({ priority: 'NORMAL', status: 'TODO' })).toBe(false);
    expect(isUrgentOpenTask({ priority: 'LOW', status: 'DOING' })).toBe(false);
    expect(isUrgentOpenTask({ priority: 'CRITICAL', status: 'DONE' })).toBe(false);
    expect(isUrgentOpenTask({ priority: 'HIGH', status: 'DONE' })).toBe(false);
  });
});
