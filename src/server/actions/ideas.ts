'use server';

import {
  changeIdeaStatus,
  commentOnIdea,
  createIdea,
  promoteIdea,
  setIdeaSupport,
} from '@/server/services/ideas';
import {
  changeIdeaStatusSchema,
  commentIdeaSchema,
  createIdeaSchema,
  ideaSupportSchema,
  promoteIdeaSchema,
} from './ideas-schemas';
import { type ActionResult, runAction } from './shared';

/** Ideas / Backlog de producto. Los permisos los decide el servicio con la sesión validada. */

export async function createIdeaAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  return runAction({
    schema: createIdeaSchema,
    input,
    handler: async ({ store, session, input: data }) => ({ id: (await createIdea(store, session, data)).id }),
  });
}

export async function changeIdeaStatusAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: changeIdeaStatusSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      await changeIdeaStatus(store, session, data);
      return undefined;
    },
  });
}

export async function commentIdeaAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: commentIdeaSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      await commentOnIdea(store, session, data);
      return undefined;
    },
  });
}

export async function setIdeaSupportAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: ideaSupportSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      await setIdeaSupport(store, session, data);
      return undefined;
    },
  });
}

export async function promoteIdeaAction(input: unknown): Promise<ActionResult<{ initiativeId: string }>> {
  return runAction({
    schema: promoteIdeaSchema,
    input,
    handler: async ({ store, session, input: data }) => ({
      initiativeId: (await promoteIdea(store, session, data)).id,
    }),
  });
}
