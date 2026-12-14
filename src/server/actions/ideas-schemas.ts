import { z } from 'zod';
import { DEPARTMENTS, IDEA_IMPACTS, IDEA_STATUSES, PRIORITY_LEVELS, PRIORITY_REASONS } from '@/domain/enums';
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

/**
 * Esquemas de entrada de Ideas / Backlog. Viven fuera del archivo
 * `'use server'` para poder probarlos sin sesión ni Next. Los límites son los
 * de `domain/rules.ts`, idénticos a los CHECK de db/15-product-ideas.sql.
 * El autor, su área y la hora nunca viajan en la entrada: los pone el servidor.
 */

const ideaId = z.string({ error: 'Falta la idea.' }).trim().min(1).max(64);

export const createIdeaSchema = z.object({
  title: z
    .string()
    .trim()
    .min(MIN_IDEA_TITLE, `El título necesita al menos ${MIN_IDEA_TITLE} caracteres.`)
    .max(MAX_IDEA_TITLE, `El título admite hasta ${MAX_IDEA_TITLE} caracteres.`),
  description: z
    .string()
    .trim()
    .min(MIN_IDEA_DESCRIPTION, `Describe la idea con al menos ${MIN_IDEA_DESCRIPTION} caracteres.`)
    .max(MAX_IDEA_DESCRIPTION, `La descripción admite hasta ${MAX_IDEA_DESCRIPTION} caracteres.`),
  proposingDepartment: z.enum(DEPARTMENTS, { error: 'Elige el área que propone la idea.' }),
  expectedImpact: z.enum(IDEA_IMPACTS, { error: 'Elige el impacto esperado.' }),
  impactNotes: z.string().trim().max(MAX_IDEA_IMPACT_NOTES).optional(),
});

export const changeIdeaStatusSchema = z.object({
  ideaId,
  status: z.enum(IDEA_STATUSES, { error: 'Elige un estado.' }),
  reason: z.string().trim().max(MAX_IDEA_STATUS_REASON).nullish(),
});

export const commentIdeaSchema = z.object({
  ideaId,
  body: z
    .string()
    .trim()
    .min(MIN_IDEA_COMMENT, 'Escribe el comentario.')
    .max(MAX_IDEA_COMMENT, `El comentario admite hasta ${MAX_IDEA_COMMENT} caracteres.`),
});

export const ideaSupportSchema = z.object({ ideaId, support: z.boolean() });

export const promoteIdeaSchema = z.object({
  ideaId,
  priority: z.enum(PRIORITY_LEVELS, { error: 'Elige la prioridad.' }),
  priorityReason: z.enum(PRIORITY_REASONS, { error: 'Elige el motivo de la prioridad.' }),
});
