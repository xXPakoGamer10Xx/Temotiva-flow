import { describe, expect, it } from 'vitest';
import type { PriorityLevel } from '@/domain/enums';
import { isUrgentPriority } from '@/domain/work-filters';
import { InMemoryDataStore } from '@/server/repositories/in-memory';
import { createDeptTask, getTasksView, planDeptTask } from './dept-tasks';
import { TEST_NOW, makeInitiative, makeTestStore, makeUser, sessionOf } from './test-utils';

/** Prioridad de las tareas de área (feedback del buzón, Anda · Legal/DPO). */
function setup() {
  const legalLead = makeUser({ departments: ['LEGAL'], role: 'LEAD' });
  const legalMember = makeUser({ departments: ['LEGAL'], role: 'MEMBER' });
  const ctx = makeTestStore([makeInitiative()], [legalLead, legalMember]);
  return { ...ctx, legalLead, legalMember };
}

describe('prioridad de tareas de área', () => {
  it('nace en Normal salvo que el responsable indique otra, y queda en la caja negra', async () => {
    const s = setup();
    const plain = await createDeptTask(s.store, sessionOf(s.legalLead), { title: 'Revisar contrato', now: TEST_NOW });
    const urgent = await createDeptTask(s.store, sessionOf(s.legalLead), {
      title: 'Responder a la AEPD',
      priority: 'CRITICAL',
      now: TEST_NOW,
    });

    expect(plain.priority).toBe('NORMAL');
    expect(urgent.priority).toBe('CRITICAL');
    const created = (await s.store.listActivityLog()).filter((entry) => entry.actionType === 'TASK_CREATED');
    expect(created.at(-1)?.newValue).toMatchObject({ priority: 'CRITICAL' });
  });

  it('rechaza una prioridad que no existe', async () => {
    const s = setup();
    await expect(
      createDeptTask(s.store, sessionOf(s.legalLead), {
        title: 'Revisar contrato',
        priority: 'URGENT' as PriorityLevel,
        now: TEST_NOW,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('solo el responsable del área o Dirección la cambian; el cambio se audita', async () => {
    const s = setup();
    const task = await createDeptTask(s.store, sessionOf(s.legalLead), { title: 'Revisar contrato', now: TEST_NOW });

    await expect(
      planDeptTask(s.store, sessionOf(s.legalMember), { taskId: task.id, priority: 'HIGH', now: TEST_NOW }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const updated = await planDeptTask(s.store, sessionOf(s.legalLead), { taskId: task.id, priority: 'HIGH', now: TEST_NOW });
    expect(updated.priority).toBe('HIGH');
    const planned = (await s.store.listActivityLog()).find((entry) => entry.actionType === 'TASK_PLANNED');
    expect(planned).toMatchObject({ oldValue: { priority: 'NORMAL' }, newValue: { priority: 'HIGH' } });

    const view = await getTasksView(s.store, sessionOf(s.legalMember));
    expect(view.tasks.map((item) => item.priority)).toEqual(['HIGH']);
  });

  it('los snapshots anteriores sin prioridad se leen como Normal', () => {
    const legacy = new InMemoryDataStore({
      ...new InMemoryDataStore().snapshot(),
      deptTasks: [
        {
          id: 't-legacy',
          title: 'Tarea antigua',
          description: '',
          department: 'LEGAL',
          status: 'TODO',
          assigneeId: null,
          initiativeId: null,
          dueDate: null,
          createdBy: 'u-1',
          createdAt: TEST_NOW.toISOString(),
          updatedAt: TEST_NOW.toISOString(),
          isArchived: false,
          code: null,
          estimatedHours: null,
          sprintId: null,
          pullRequest: null,
        } as never,
      ],
    });
    expect(legacy.snapshot().deptTasks?.[0]?.priority).toBe('NORMAL');
  });

  it('Alta y Crítica son las que se destacan y filtra «Prioritarias»', () => {
    expect(isUrgentPriority('CRITICAL')).toBe(true);
    expect(isUrgentPriority('HIGH')).toBe(true);
    expect(isUrgentPriority('NORMAL')).toBe(false);
    expect(isUrgentPriority('LOW')).toBe(false);
  });
});
