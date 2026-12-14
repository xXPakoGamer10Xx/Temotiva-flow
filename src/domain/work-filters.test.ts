import { describe, expect, it } from 'vitest';
import { isUnassignedOpenTask } from './work-filters';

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
