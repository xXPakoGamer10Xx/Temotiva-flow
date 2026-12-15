import type { Department, IdeaImpact, IdeaStatus } from './enums';

/**
 * Ideas / Backlog de producto (feedback del buzón, Sete): propuestas que
 * maduran antes de convertirse en iniciativa del tablero. Tablas
 * `product_ideas`, `product_idea_comments` y `product_idea_supports`
 * (db/15-product-ideas.sql).
 */

export interface ProductIdea {
  id: string;
  title: string;
  description: string;
  /** Área que la propone; su LEAD (o Dirección) la madura y la promueve. */
  proposingDepartment: Department;
  expectedImpact: IdeaImpact;
  /** Detalle opcional del impacto esperado (a quién beneficia, cuánto). */
  impactNotes: string;
  status: IdeaStatus;
  /** Motivo opcional del último cambio de estado (p. ej. por qué va al cajón). */
  statusReason: string | null;
  statusChangedBy: string | null;
  statusChangedAt: string | null;
  /** Iniciativa TEMO-XXX en la que se convirtió; trazabilidad idea → tablero. */
  promotedInitiativeId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Comentario en una idea: append-only, nunca se edita ni se borra. */
export interface ProductIdeaComment {
  id: string;
  ideaId: string;
  body: string;
  authorId: string;
  /** Área de quien comenta en ese momento (alternativas técnicas, legales…). */
  authorDepartment: Department | null;
  createdAt: string;
}

/** Apoyo de una persona a una idea: una fila por persona, que se activa o retira. */
export interface ProductIdeaSupport {
  ideaId: string;
  userId: string;
  isActive: boolean;
  updatedAt: string;
}

/** Estados que se eligen a mano; PROMOTED solo se alcanza promoviendo. */
export const MANUAL_IDEA_STATUSES = ['NEW', 'EVALUATING', 'APPROVED', 'SHELVED'] as const satisfies readonly IdeaStatus[];

/**
 * Transición de maduración permitida. Una idea promovida ya es una iniciativa:
 * no vuelve atrás. Entre el resto se puede ir y volver (una idea del cajón se
 * puede rescatar), pero nunca a PROMOTED por esta vía.
 */
export function isAllowedIdeaTransition(from: IdeaStatus, to: IdeaStatus): boolean {
  if (from === 'PROMOTED' || to === 'PROMOTED') return false;
  return from !== to;
}

/** Solo una idea aprobada para tablero se puede convertir en iniciativa. */
export function canBePromoted(idea: Pick<ProductIdea, 'status' | 'promotedInitiativeId'>): boolean {
  return idea.status === 'APPROVED' && idea.promotedInitiativeId === null;
}
