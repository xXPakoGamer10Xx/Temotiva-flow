import { randomUUID } from 'node:crypto';
import { DEPARTMENTS, IDEA_IMPACTS, IDEA_STATUSES, PRIORITY_LEVELS, PRIORITY_REASONS } from '@/domain/enums';
import type { Department, IdeaImpact, IdeaStatus, PriorityLevel, PriorityReason } from '@/domain/enums';
import { IDEA_STATUS_LABELS } from '@/domain/labels';
import {
  MAX_IDEA_COMMENT,
  MAX_IDEA_DESCRIPTION,
  MAX_IDEA_IMPACT_NOTES,
  MAX_IDEA_STATUS_REASON,
  MAX_IDEA_TITLE,
  MIN_IDEA_COMMENT,
  MIN_IDEA_DESCRIPTION,
  MIN_IDEA_TITLE,
} from '@/domain/rules';
import {
  type ProductIdea,
  type ProductIdeaComment,
  type ProductIdeaSupport,
  canBePromoted,
  isAllowedIdeaTransition,
} from '@/domain/idea';
import type { Initiative, SessionContext } from '@/domain/types';
import type { DataStore } from '@/server/repositories/types';
import { audit } from './audit';
import { forbidden, invalid, invalidState, notFound } from './errors';
import { createInitiative } from './initiatives';
import { canManageIdea, canPromoteIdea, canProposeIdea } from './rbac';

/**
 * Ideas / Backlog de producto (feedback del buzón, Sete).
 *
 * Cualquiera propone ideas para sus áreas, las comenta y las apoya; el LEAD del
 * área proponente, los LEAD de Producto y Psicología o Dirección las maduran.
 * Enviarlas a Ideación (crear la iniciativa en la primera fase del flujo) es
 * exclusivo de los LEAD de Producto y Psicología y de Dirección, dueños de esa
 * fase, conservando el enlace en ambos
 * sentidos (la idea guarda su TEMO-XXX y la caja negra de la iniciativa guarda
 * la idea de origen). Nada se borra. La caja negra guarda ids, estados y
 * longitudes, nunca el texto de los comentarios.
 */

async function loadIdea(store: DataStore, ideaId: string): Promise<ProductIdea> {
  const idea = await store.ideaById(ideaId);
  if (!idea) throw notFound('La idea no existe.');
  return idea;
}

function assertOpen(idea: ProductIdea): void {
  if (idea.status === 'PROMOTED') {
    throw invalid(`Esta idea ya es la iniciativa ${idea.promotedInitiativeId ?? ''}: continúa la conversación allí.`.trim());
  }
}

function checkText(value: string, min: number, max: number, message: string): string {
  const text = value.trim();
  if (text.length < min || text.length > max) throw invalid(message);
  return text;
}

// --- Crear ----------------------------------------------------------------------

export interface CreateIdeaInput {
  title: string;
  description: string;
  proposingDepartment: Department;
  expectedImpact: IdeaImpact;
  impactNotes?: string;
  now?: Date;
}

export async function createIdea(store: DataStore, session: SessionContext, input: CreateIdeaInput): Promise<ProductIdea> {
  const now = input.now ?? new Date();
  if (!DEPARTMENTS.includes(input.proposingDepartment)) throw invalid('Elige el área que propone la idea.');
  if (!canProposeIdea(session, input.proposingDepartment)) {
    throw forbidden('Solo puedes proponer ideas en nombre de tus áreas (Dirección, de cualquiera).');
  }
  if (!IDEA_IMPACTS.includes(input.expectedImpact)) throw invalid('Elige el impacto esperado.');

  const title = checkText(input.title, MIN_IDEA_TITLE, MAX_IDEA_TITLE, `El título va de ${MIN_IDEA_TITLE} a ${MAX_IDEA_TITLE} caracteres.`);
  const description = checkText(
    input.description,
    MIN_IDEA_DESCRIPTION,
    MAX_IDEA_DESCRIPTION,
    `Describe la idea: entre ${MIN_IDEA_DESCRIPTION} y ${MAX_IDEA_DESCRIPTION} caracteres.`,
  );
  const impactNotes = (input.impactNotes ?? '').trim();
  if (impactNotes.length > MAX_IDEA_IMPACT_NOTES) {
    throw invalid(`El detalle del impacto admite hasta ${MAX_IDEA_IMPACT_NOTES} caracteres.`);
  }

  const at = now.toISOString();
  const idea = await store.insertIdea({
    id: randomUUID(),
    title,
    description,
    proposingDepartment: input.proposingDepartment,
    expectedImpact: input.expectedImpact,
    impactNotes,
    status: 'NEW',
    statusReason: null,
    statusChangedBy: null,
    statusChangedAt: null,
    promotedInitiativeId: null,
    createdBy: session.userId,
    createdAt: at,
    updatedAt: at,
  });
  await audit(store, {
    initiativeId: null,
    session,
    actionType: 'IDEA_CREATED',
    fieldName: 'product_ideas',
    newValue: { ideaId: idea.id, department: idea.proposingDepartment, impact: idea.expectedImpact },
    at: now,
  });
  return idea;
}

// --- Madurar --------------------------------------------------------------------

export async function changeIdeaStatus(
  store: DataStore,
  session: SessionContext,
  input: { ideaId: string; status: IdeaStatus; reason?: string | null; now?: Date },
): Promise<ProductIdea> {
  const now = input.now ?? new Date();
  if (!IDEA_STATUSES.includes(input.status)) throw invalid('El estado indicado no existe.');
  const idea = await loadIdea(store, input.ideaId);
  if (!canManageIdea(session, idea)) {
    throw forbidden(
      'Solo el responsable del área que la propone, los responsables de Producto o Psicología o Dirección cambian el estado de una idea.',
    );
  }
  if (input.status === 'PROMOTED') throw invalid('Para llevarla al tablero, usa «Enviar a Ideación (tablero)».');
  assertOpen(idea);
  if (!isAllowedIdeaTransition(idea.status, input.status)) {
    throw invalid(`La idea ya está «${IDEA_STATUS_LABELS[idea.status]}».`);
  }
  const reason = (input.reason ?? '').trim();
  if (reason.length > MAX_IDEA_STATUS_REASON) throw invalid(`El motivo admite hasta ${MAX_IDEA_STATUS_REASON} caracteres.`);

  const at = now.toISOString();
  const updated = await store.transitionIdea(idea.id, idea.status, {
    status: input.status,
    statusReason: reason || null,
    statusChangedBy: session.userId,
    statusChangedAt: at,
    updatedAt: at,
  });
  if (!updated) throw invalidState('Alguien cambió esta idea a la vez. Recarga y vuelve a intentarlo.');
  await audit(store, {
    initiativeId: null,
    session,
    actionType: 'IDEA_STATUS_CHANGED',
    fieldName: 'product_ideas.status',
    oldValue: { ideaId: idea.id, status: idea.status },
    newValue: { ideaId: idea.id, status: input.status, reasonLength: reason.length },
    at: now,
  });
  return updated;
}

// --- Comentar y apoyar ------------------------------------------------------------

export async function commentOnIdea(
  store: DataStore,
  session: SessionContext,
  input: { ideaId: string; body: string; now?: Date },
): Promise<ProductIdeaComment> {
  const now = input.now ?? new Date();
  const idea = await loadIdea(store, input.ideaId);
  assertOpen(idea);
  const body = checkText(input.body, MIN_IDEA_COMMENT, MAX_IDEA_COMMENT, `El comentario va de ${MIN_IDEA_COMMENT} a ${MAX_IDEA_COMMENT} caracteres.`);

  const comment = await store.insertIdeaComment({
    id: randomUUID(),
    ideaId: idea.id,
    body,
    authorId: session.userId,
    // Con varias áreas, la que coincide con la idea; si no, la primera.
    authorDepartment: session.departments.includes(idea.proposingDepartment)
      ? idea.proposingDepartment
      : (session.departments[0] ?? null),
    createdAt: now.toISOString(),
  });
  await audit(store, {
    initiativeId: null,
    session,
    actionType: 'IDEA_COMMENTED',
    fieldName: 'product_idea_comments',
    newValue: { ideaId: idea.id, commentId: comment.id, length: body.length },
    at: now,
  });
  return comment;
}

/** Apoyar o retirar el apoyo. Idempotente: repetir el mismo valor no escribe nada. */
export async function setIdeaSupport(
  store: DataStore,
  session: SessionContext,
  input: { ideaId: string; support: boolean; now?: Date },
): Promise<ProductIdeaSupport | null> {
  const now = input.now ?? new Date();
  const idea = await loadIdea(store, input.ideaId);
  assertOpen(idea);
  const current = (await store.listIdeaSupports(idea.id)).find((support) => support.userId === session.userId);
  if ((current?.isActive ?? false) === input.support) return current ?? null;

  const saved = await store.setIdeaSupport({
    ideaId: idea.id,
    userId: session.userId,
    isActive: input.support,
    updatedAt: now.toISOString(),
  });
  await audit(store, {
    initiativeId: null,
    session,
    actionType: 'IDEA_SUPPORT_CHANGED',
    fieldName: 'product_idea_supports',
    oldValue: { ideaId: idea.id, active: current?.isActive ?? false },
    newValue: { ideaId: idea.id, active: input.support },
    at: now,
  });
  return saved;
}

// --- Promover a iniciativa ----------------------------------------------------------

export interface PromoteIdeaInput {
  ideaId: string;
  priority: PriorityLevel;
  priorityReason: PriorityReason;
  now?: Date;
}

/**
 * Convierte una idea aprobada en una iniciativa en la primera fase. Primero se
 * reserva la idea con una transición condicional (APPROVED → PROMOTED), así dos
 * personas que pulsan a la vez no crean dos iniciativas; si crear la
 * iniciativa falla, la reserva se deshace y la idea vuelve a «Aprobada».
 */
export async function promoteIdea(store: DataStore, session: SessionContext, input: PromoteIdeaInput): Promise<Initiative> {
  const now = input.now ?? new Date();
  if (!PRIORITY_LEVELS.includes(input.priority) || !PRIORITY_REASONS.includes(input.priorityReason)) {
    throw invalid('La prioridad y su motivo son obligatorios.');
  }
  // Ideación es de Producto y Psicología: el área que propuso la idea no basta.
  if (!canPromoteIdea(session)) {
    throw forbidden('Solo los responsables de Producto o Psicología y Dirección envían ideas a Ideación.');
  }
  const idea = await loadIdea(store, input.ideaId);
  assertOpen(idea);
  if (!canBePromoted(idea)) throw invalid('Solo una idea «Aprobada para tablero» se puede promover a iniciativa.');

  const at = now.toISOString();
  const reserved = await store.transitionIdea(idea.id, 'APPROVED', {
    status: 'PROMOTED',
    statusReason: null,
    statusChangedBy: session.userId,
    statusChangedAt: at,
    updatedAt: at,
  });
  if (!reserved) throw invalidState('Alguien cambió o promovió esta idea a la vez. Recarga para ver su estado.');

  let initiative: Initiative;
  try {
    initiative = await createInitiative(store, session, {
      title: idea.title,
      description: idea.description,
      priority: input.priority,
      priorityReason: input.priorityReason,
      now,
    });
  } catch (error) {
    // Deshace la reserva para que la idea no quede promovida sin iniciativa.
    try {
      await store.transitionIdea(idea.id, 'PROMOTED', {
        status: 'APPROVED',
        statusReason: idea.statusReason,
        statusChangedBy: idea.statusChangedBy,
        statusChangedAt: idea.statusChangedAt,
        updatedAt: idea.updatedAt,
      });
    } catch {
      console.error('[temotiva-flow] no se pudo revertir la reserva de idea:', { ideaId: idea.id });
    }
    throw error;
  }

  let linked: ProductIdea | null = null;
  try {
    linked = await store.transitionIdea(idea.id, 'PROMOTED', {
      status: 'PROMOTED',
      statusReason: null,
      statusChangedBy: session.userId,
      statusChangedAt: at,
      updatedAt: at,
      promotedInitiativeId: initiative.id,
    });
  } catch {
    linked = null;
  }
  if (!linked) {
    console.error('[temotiva-flow] iniciativa creada pero falló el enlace con la idea:', {
      ideaId: idea.id,
      initiativeId: initiative.id,
    });
    throw invalidState('No se pudo enlazar la idea con su iniciativa. Avisa a Dirección.');
  }

  // En la caja negra de la iniciativa: de qué idea nace (trazabilidad inversa).
  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'IDEA_PROMOTED',
    fieldName: 'product_ideas.promoted_initiative_id',
    oldValue: { ideaId: idea.id, status: 'APPROVED' },
    newValue: { ideaId: idea.id, status: 'PROMOTED', initiativeId: initiative.id },
    at: now,
  });
  return initiative;
}

// --- Vista ------------------------------------------------------------------------

export interface IdeaCommentView {
  id: string;
  body: string;
  authorName: string;
  authorDepartment: Department | null;
  createdAt: string;
}

export interface IdeaView {
  id: string;
  title: string;
  description: string;
  proposingDepartment: Department;
  expectedImpact: IdeaImpact;
  impactNotes: string;
  status: IdeaStatus;
  statusReason: string | null;
  statusChangedByName: string | null;
  statusChangedAt: string | null;
  promotedInitiativeId: string | null;
  createdByName: string;
  isMine: boolean;
  createdAt: string;
  supportCount: number;
  supportedByMe: boolean;
  comments: IdeaCommentView[];
  canManage: boolean;
  /** Enviar a Ideación: LEAD de Producto o Psicología, o Dirección, y solo si está aprobada. */
  canPromote: boolean;
  /** Comentar y apoyar: mientras no se haya convertido en iniciativa. */
  isOpen: boolean;
}

export interface IdeasPageView {
  ideas: IdeaView[];
  /** Áreas en cuyo nombre puede proponer quien mira. */
  proposableDepartments: Department[];
}

export async function getIdeasView(store: DataStore, session: SessionContext): Promise<IdeasPageView> {
  const [ideas, comments, supports, users] = await Promise.all([
    store.listIdeas(),
    store.listIdeaComments(),
    store.listIdeaSupports(),
    store.listUsers(),
  ]);
  const userName = new Map(users.map((user) => [user.id, user.name]));
  const nameOf = (id: string): string => userName.get(id) ?? 'Persona retirada';

  const views = ideas.map((idea): IdeaView => {
    const active = supports.filter((support) => support.ideaId === idea.id && support.isActive);
    const canManage = canManageIdea(session, idea);
    const canPromote = canPromoteIdea(session) && canBePromoted(idea);
    return {
      id: idea.id,
      title: idea.title,
      description: idea.description,
      proposingDepartment: idea.proposingDepartment,
      expectedImpact: idea.expectedImpact,
      impactNotes: idea.impactNotes,
      status: idea.status,
      statusReason: idea.statusReason,
      statusChangedByName: idea.statusChangedBy ? nameOf(idea.statusChangedBy) : null,
      statusChangedAt: idea.statusChangedAt,
      promotedInitiativeId: idea.promotedInitiativeId,
      createdByName: nameOf(idea.createdBy),
      isMine: idea.createdBy === session.userId,
      createdAt: idea.createdAt,
      supportCount: active.length,
      supportedByMe: active.some((support) => support.userId === session.userId),
      comments: comments
        .filter((comment) => comment.ideaId === idea.id)
        .map((comment) => ({
          id: comment.id,
          body: comment.body,
          authorName: nameOf(comment.authorId),
          authorDepartment: comment.authorDepartment,
          createdAt: comment.createdAt,
        })),
      canManage: canManage && idea.status !== 'PROMOTED',
      canPromote,
      isOpen: idea.status !== 'PROMOTED',
    };
  });

  return {
    ideas: views,
    proposableDepartments: DEPARTMENTS.filter((department) => canProposeIdea(session, department)),
  };
}
