'use server';

import { z } from 'zod';
import { DEPARTMENTS, HELP_TYPES_V1, LINK_KINDS, PRIORITY_LEVELS, PRIORITY_REASONS } from '@/domain/enums';
import {
  MAX_INITIATIVE_DESCRIPTION,
  MIN_ARCHIVE_REASON,
  MIN_OVERRIDE_REASON,
  MIN_OVERRIDE_RISK,
  MIN_REASSIGN_REASON,
  MIN_STAGE_SKIP_REASON,
} from '@/domain/rules';
import {
  advanceStage,
  archiveInitiative,
  archiveInitiatives,
  assignInitiative,
  createInitiative,
  finalizeInitiative,
  reassignOwner,
  restoreInitiative,
  returnInitiativeToPreviousStage,
  updateInitiative,
} from '@/server/services/initiatives';
import { removeAttachment } from '@/server/services/attachments';
import { restoreStage, skipStage } from '@/server/services/stage-route';
import { type ActionResult, initiativeIdSchema, runAction } from './shared';
import { advanceNoteSchema, initiativeDescriptionSchema } from './signoff-schemas';
import { returnInitiativeSchema } from './initiative-return-schemas';

const linkSchema = z.object({
  kind: z.enum(LINK_KINDS),
  label: z.string().trim().min(2, 'La etiqueta del enlace es demasiado corta.').max(60),
  url: z.string().trim().url('El enlace debe ser una URL válida.'),
});

// Optional estimate in whole days; the form sends nothing (or null) when left empty.
const durationSchema = z
  .number()
  .int('El tiempo estimado debe ser un número entero de días.')
  .min(1, 'El tiempo estimado debe ser de al menos 1 día.')
  .max(365, 'El tiempo estimado no puede superar 365 días.');

const createSchema = z.object({
  title: z.string().trim().min(8, 'El título debe tener al menos 8 caracteres.').max(255),
  description: initiativeDescriptionSchema,
  priority: z.enum(PRIORITY_LEVELS),
  // Motivo de prioridad obligatorio (TemoFlow.md §1.1.A).
  priorityReason: z.enum(PRIORITY_REASONS),
  currentTask: z.string().trim().max(255).optional(),
  links: z.array(linkSchema).max(10).optional(),
  estimatedDurationDays: durationSchema.optional(),
  ownerDepartment: z.enum(DEPARTMENTS).optional(),
  helpDepartments: z.array(z.enum(DEPARTMENTS)).max(DEPARTMENTS.length).optional(),
  helpType: z.enum(HELP_TYPES_V1).optional(),
  skippedStageIds: z.array(z.number().int().positive()).max(7).optional(),
  routeReason: z.string().trim().max(1000).optional(),
});

export async function createInitiativeAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  return runAction({
    schema: createSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      const initiative = await createInitiative(store, session, data);
      return { id: initiative.id };
    },
  });
}

const updateSchema = z.object({
  initiativeId: initiativeIdSchema,
  title: z.string().trim().min(8).max(255).optional(),
  // Se valida en el servicio solo si cambia: una iniciativa antigua sin
  // descripción puede editar el resto de campos (spec 005, RF-2).
  description: z.string().trim().max(MAX_INITIATIVE_DESCRIPTION).optional(),
  currentTask: z.string().trim().max(255).nullable().optional(),
  links: z.array(linkSchema).max(10).optional(),
  estimatedDurationDays: durationSchema.nullable().optional(),
  priority: z.enum(PRIORITY_LEVELS).optional(),
  priorityReason: z.enum(PRIORITY_REASONS).optional(),
});

export async function updateInitiativeAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: updateSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      await updateInitiative(store, session, data);
      return undefined;
    },
  });
}

const assignSchema = z.object({
  initiativeId: initiativeIdSchema,
  assigneeId: z.string().uuid().nullable(),
});

export async function assignInitiativeAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: assignSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      await assignInitiative(store, session, data);
      return undefined;
    },
  });
}

const reassignSchema = z.object({
  initiativeId: initiativeIdSchema,
  targetDepartment: z.enum(DEPARTMENTS),
  reason: z
    .string()
    .trim()
    .min(MIN_REASSIGN_REASON, `El motivo debe tener al menos ${MIN_REASSIGN_REASON} caracteres.`)
    .max(1000),
});

export async function reassignOwnerAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: reassignSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      await reassignOwner(store, session, data);
      return undefined;
    },
  });
}

const advanceSchema = z.object({
  initiativeId: initiativeIdSchema,
  note: advanceNoteSchema,
  override: z
    .object({
      reason: z
        .string()
        .trim()
        .min(MIN_OVERRIDE_REASON, `El motivo debe tener al menos ${MIN_OVERRIDE_REASON} caracteres.`)
        .max(2000),
      riskAccepted: z
        .string()
        .trim()
        .min(MIN_OVERRIDE_RISK, `El riesgo asumido debe tener al menos ${MIN_OVERRIDE_RISK} caracteres.`)
        .max(2000),
      signature: z.string().trim(),
      acknowledgedPendingIds: z.array(z.string()).min(1),
    })
    .optional(),
});

export interface AdvanceActionResult {
  status: 'ADVANCED' | 'GATE_BLOCKED';
  overridden?: boolean;
  toStageName?: string;
  pending?: { id: string; label: string; responsibleDepartment: string }[];
}

/**
 * Avanzar de fase. Con la compuerta incompleta devuelve `GATE_BLOCKED` con los
 * pendientes para que la interfaz abra el panel de acciones: nunca un error
 * pasivo (TemoFlow.md §1.3).
 */
export async function advanceStageAction(input: unknown): Promise<ActionResult<AdvanceActionResult>> {
  return runAction({
    schema: advanceSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      const result = await advanceStage(store, session, {
        initiativeId: data.initiativeId,
        note: data.note,
        override: data.override,
      });

      if (result.status === 'GATE_BLOCKED') {
        return {
          status: 'GATE_BLOCKED' as const,
          pending: result.gate.pending.map((item) => ({
            id: item.id,
            label: item.label,
            responsibleDepartment: item.responsibleDepartment,
          })),
        };
      }

      return {
        status: 'ADVANCED' as const,
        overridden: result.overridden,
        toStageName: result.toStage.name,
      };
    },
  });
}

export interface FinalizeActionResult {
  status: 'FINALIZED' | 'GATE_BLOCKED';
  pending?: { id: string; label: string; responsibleDepartment: string }[];
}

/**
 * Finalizar desde Producción (spec 005 §5.8): exige la aprobación de Tech y la
 * nota de cierre, sin avance excepcional.
 */
export async function finalizeInitiativeAction(input: unknown): Promise<ActionResult<FinalizeActionResult>> {
  return runAction({
    schema: z.object({ initiativeId: initiativeIdSchema, note: advanceNoteSchema }),
    input,
    handler: async ({ store, session, input: data }) => {
      const result = await finalizeInitiative(store, session, data);
      if (result.status === 'GATE_BLOCKED') {
        return {
          status: 'GATE_BLOCKED' as const,
          pending: result.gate.pending.map((item) => ({
            id: item.id,
            label: item.label,
            responsibleDepartment: item.responsibleDepartment,
          })),
        };
      }
      return { status: 'FINALIZED' as const };
    },
  });
}

const archiveSchema = z.object({
  initiativeId: initiativeIdSchema,
  reason: z
    .string()
    .trim()
    .min(MIN_ARCHIVE_REASON, `Indica el motivo del archivado (mínimo ${MIN_ARCHIVE_REASON} caracteres).`)
    .max(1000),
});

export async function archiveInitiativeAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: archiveSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      await archiveInitiative(store, session, data);
      return undefined;
    },
  });
}

const bulkArchiveSchema = z.object({
  initiativeIds: z.array(initiativeIdSchema).min(1, 'Selecciona al menos una iniciativa.').max(200),
  reason: archiveSchema.shape.reason,
});

export async function archiveInitiativesAction(
  input: unknown,
): Promise<ActionResult<{ archived: string[]; skipped: { id: string; reason: string }[] }>> {
  return runAction({
    schema: bulkArchiveSchema,
    input,
    handler: async ({ store, session, input: data }) => archiveInitiatives(store, session, data),
  });
}

export async function restoreInitiativeAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: z.object({ initiativeId: initiativeIdSchema }),
    input,
    handler: async ({ store, session, input: data }) => {
      await restoreInitiative(store, session, data);
      return undefined;
    },
  });
}

const routeChangeSchema = z.object({
  initiativeId: initiativeIdSchema,
  stageId: z.number().int().positive(),
  reason: z
    .string()
    .trim()
    .min(MIN_STAGE_SKIP_REASON, `Explica por qué (mínimo ${MIN_STAGE_SKIP_REASON} caracteres).`)
    .max(1000),
});

/** Marca una fase futura como "No aplica" (LEAD del área de esa fase o Dirección). */
export async function skipStageAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: routeChangeSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      await skipStage(store, session, data);
      return undefined;
    },
  });
}

export async function restoreStageAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: routeChangeSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      await restoreStage(store, session, data);
      return undefined;
    },
  });
}

export async function removeAttachmentAction(input: unknown): Promise<ActionResult<undefined>> {
  return runAction({
    schema: z.object({ attachmentId: z.string().uuid() }),
    input,
    handler: async ({ store, session, input: data }) => {
      await removeAttachment(store, session, data);
      return undefined;
    },
  });
}

/** Devolver a una fase previa: solo Dirección; el servicio valida rol, fase destino y motivo. */
export async function returnInitiativeAction(input: unknown): Promise<ActionResult<{ toStageName: string }>> {
  return runAction({
    schema: returnInitiativeSchema,
    input,
    handler: async ({ store, session, input: data }) => {
      const result = await returnInitiativeToPreviousStage(store, session, data);
      return { toStageName: result.toStage.name };
    },
  });
}
