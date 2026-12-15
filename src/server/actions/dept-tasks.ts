'use server';

import { z } from 'zod';
import { DEPARTMENTS, PRIORITY_LEVELS, TASK_STATUSES } from '@/domain/enums';
import { MAX_TASK_DESCRIPTION, MAX_TASK_HOURS, MAX_TASK_TITLE, MIN_TASK_TITLE } from '@/domain/rules';
import { assignDeptTask, createDeptTask, moveDeptTask, planDeptTask, removeDeptTask } from '@/server/services/dept-tasks';
import { markDeptTaskRead } from '@/server/services/dept-task-reads';
import { type ActionResult, runAction } from './shared';

/** Spec 003: la persona asignada confirma que leyó su tarea. El servidor decide quién puede. */
export async function markDeptTaskReadAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: z.object({ taskId: z.string().min(1) }),
    input,
    handler: async ({ store, session, input: data }) => {
      await markDeptTaskRead(store, session, data);
      return undefined;
    },
  });
}

const createSchema = z.object({
  title: z.string().trim().min(MIN_TASK_TITLE, 'Ponle un título a la tarea.').max(MAX_TASK_TITLE),
  description: z
    .string()
    .trim()
    .max(MAX_TASK_DESCRIPTION, `La descripción admite hasta ${MAX_TASK_DESCRIPTION} caracteres.`)
    .optional(),
  department: z.enum(DEPARTMENTS).optional(),
  priority: z.enum(PRIORITY_LEVELS).optional(),
  assigneeId: z.string().min(1).nullish(),
  initiativeId: z.string().min(1).nullish(),
  dueDate: z.string().min(1).nullish(),
  estimatedHours: z.number().min(0).max(MAX_TASK_HOURS).nullish(),
  sprintId: z.string().min(1).nullish(),
});

export async function createDeptTaskAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  return runAction({
    schema: createSchema,
    input,
    handler: async ({ store, session, input: data }) => ({ id: (await createDeptTask(store, session, data)).id }),
  });
}

export async function moveDeptTaskAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: z.object({ taskId: z.string().min(1), status: z.enum(TASK_STATUSES) }),
    input,
    handler: async ({ store, session, input: data }) => {
      await moveDeptTask(store, session, data);
      return undefined;
    },
  });
}

export async function assignDeptTaskAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: z.object({ taskId: z.string().min(1), assigneeId: z.string().min(1).nullable() }),
    input,
    handler: async ({ store, session, input: data }) => {
      await assignDeptTask(store, session, data);
      return undefined;
    },
  });
}

export async function planDeptTaskAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: z.object({
      taskId: z.string().min(1),
      dueDate: z.string().min(1).nullable().optional(),
      estimatedHours: z.number().min(0).max(MAX_TASK_HOURS).nullable().optional(),
      sprintId: z.string().min(1).nullable().optional(),
      priority: z.enum(PRIORITY_LEVELS).optional(),
    }),
    input,
    handler: async ({ store, session, input: data }) => {
      await planDeptTask(store, session, data);
      return undefined;
    },
  });
}

export async function removeDeptTaskAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: z.object({ taskId: z.string().min(1) }),
    input,
    handler: async ({ store, session, input: data }) => {
      await removeDeptTask(store, session, data);
      return undefined;
    },
  });
}
