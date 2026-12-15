import type { Department, HelpType, PriorityLevel, PriorityReason } from '@/domain/enums';
import { DEPARTMENTS } from '@/domain/enums';
import type { JsonValue } from '@/domain/types';
import type {
  Initiative,
  InitiativeLink,
  OverrideMetadata,
  SessionContext,
  WorkflowStage,
} from '@/domain/types';
import type { DataStore } from '@/server/repositories/types';
import { randomUUID } from 'node:crypto';
import type { StageNote } from '@/domain/types';
import { audit } from './audit';
import { createDependency } from './dependencies';
import { assertInitiativeOpen, consolidateBlockedTime, isFinalized, loadInitiative } from './blocking';
import { DomainError, forbidden, invalid, invalidState, notFound } from './errors';
import { evaluateGate, type GateEvaluation } from './gate';
import {
  assertCanSkip,
  assertSkipReason,
  nextApplicableStage,
  previousApplicableStages,
  stagesSkippedBetween,
} from './stage-route';
import {
  assertPermission,
  canAdvanceInitiative,
  canArchiveInitiative,
  canAssignInitiative,
  canChangePriority,
  canFinalizeInitiative,
  canOverrideGate,
  canReassignOwner,
  canReturnInitiative,
} from './rbac';
import { DEPARTMENT_LABELS } from '@/domain/labels';

/**
 * Ciclo de vida de la iniciativa: alta, edición, avance de fase, avance
 * excepcional, reasignación de propiedad y archivado.
 *
 * Todas las mutaciones registran su evento en la caja negra: no existen
 * mutaciones mudas (SEGURIDAD.md §8.6).
 */

import {
  MAX_INITIATIVE_DESCRIPTION,
  MAX_RETURN_REASON,
  MAX_STAGE_ADVANCE_NOTE,
  MIN_ARCHIVE_REASON,
  MIN_RETURN_REASON,
  MIN_INITIATIVE_DESCRIPTION,
  MIN_INITIATIVE_TITLE,
  MIN_STAGE_ADVANCE_NOTE,
  MIN_OVERRIDE_REASON,
  MIN_OVERRIDE_RISK,
  MIN_REASSIGN_REASON,
  OVERRIDE_SIGNATURE,
} from '@/domain/rules';

export interface CreateInitiativeInput {
  title: string;
  description: string;
  priority: PriorityLevel;
  priorityReason: PriorityReason;
  currentTask?: string | null;
  links?: InitiativeLink[];
  estimatedDurationDays?: number | null;
  /**
   * Área propietaria elegida al crear. Sin ella, la de la fase inicial. Solo se
   * puede elegir una de las áreas propias (Dirección, cualquiera).
   */
  ownerDepartment?: Department;
  /** Departamentos a los que se pide ayuda desde el primer momento (dependencias no bloqueantes). */
  helpDepartments?: Department[];
  helpType?: HelpType;
  /** Fases que no aplican a esta iniciativa (ruta de fases). Exige `routeReason`. */
  skippedStageIds?: number[];
  routeReason?: string;
  now?: Date;
}

export async function createInitiative(
  store: DataStore,
  session: SessionContext,
  input: CreateInitiativeInput,
): Promise<Initiative> {
  const now = input.now ?? new Date();
  const title = input.title.trim();
  if (title.length < MIN_INITIATIVE_TITLE) throw invalid(`El título debe tener al menos ${MIN_INITIATIVE_TITLE} caracteres.`);

  const description = assertDescription(input.description);

  // Prioridad y motivo son obligatorios por contrato de tipos; se revalida aquí
  // porque el dominio no confía en que la capa de entrada lo haya hecho.
  if (!input.priority || !input.priorityReason) {
    throw invalid('La prioridad y su motivo son obligatorios.');
  }

  const stages = await store.listStages();
  const firstStage = stages.find((stage) => stage.orderIndex === 1);
  if (!firstStage) throw notFound('No hay fase inicial configurada.');

  const ownerDepartment = input.ownerDepartment ?? firstStage.defaultOwnerDepartment;
  if (!DEPARTMENTS.includes(ownerDepartment)) throw invalid('El área responsable no es válida.');
  // Mismo criterio de ámbito que el resto del trabajo: solo se crea para un área propia.
  if (input.ownerDepartment && session.role !== 'EXECUTIVE' && !session.departments.includes(ownerDepartment)) {
    throw forbidden('Solo puedes crear iniciativas para tus propias áreas (Dirección, para cualquiera).');
  }

  const helpDepartments = [...new Set(input.helpDepartments ?? [])];
  for (const department of helpDepartments) {
    if (!DEPARTMENTS.includes(department)) throw invalid('Uno de los departamentos de ayuda no es válido.');
    if (department === ownerDepartment) {
      throw invalid(
        `${DEPARTMENT_LABELS[department]} ya es el área responsable: la ayuda se pide a otros departamentos.`,
      );
    }
  }

  // Ruta de fases: cada fase omitida se valida como si se omitiera después,
  // desde la fase inicial y con el mismo ámbito por área.
  const skippedStages = [...new Set(input.skippedStageIds ?? [])].map((stageId) => {
    const stage = stages.find((candidate) => candidate.id === stageId);
    if (!stage) throw invalid('Una de las fases marcadas como No aplica no existe.');
    assertCanSkip(session, stages, stage, firstStage);
    return stage;
  });
  const routeReason = skippedStages.length > 0 ? assertSkipReason(input.routeReason ?? '') : null;

  const initiative: Initiative = {
    id: await store.nextInitiativeId(),
    title,
    description,
    priority: input.priority,
    priorityReason: input.priorityReason,
    currentStageId: firstStage.id,
    ownerDepartment,
    currentAssigneeId: null,
    createdBy: session.userId,
    isBlocked: false,
    stopReason: null,
    blockedDescription: null,
    manualStopReason: null,
    manualStopDescription: null,
    blockedSince: null,
    blockedStartedAt: null,
    blockedMsInStage: 0,
    currentTask: input.currentTask?.trim() || null,
    links: input.links ?? [],
    estimatedDurationDays: input.estimatedDurationDays ?? null,
    isArchived: false,
    skippedStageIds: skippedStages.map((stage) => stage.id).sort((a, b) => a - b),
    stageEnteredAt: now.toISOString(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  await store.insertInitiative(initiative);
  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'INITIATIVE_CREATED',
    toStageId: firstStage.id,
    newValue: {
      title: initiative.title,
      priority: initiative.priority,
      priorityReason: initiative.priorityReason,
      ownerDepartment: initiative.ownerDepartment,
      // Distingue «nació en el área por defecto» de «se eligió otra al crearla».
      ownerChosen: input.ownerDepartment !== undefined && ownerDepartment !== firstStage.defaultOwnerDepartment,
    },
    at: now,
  });

  for (const stage of skippedStages) {
    await audit(store, {
      initiativeId: initiative.id,
      session,
      actionType: 'STAGE_SKIPPED',
      fieldName: 'skipped_stage_ids',
      newValue: { stageKey: stage.key, reason: routeReason },
      at: now,
    });
  }

  for (const department of helpDepartments) {
    await createDependency(store, session, {
      initiativeId: initiative.id,
      targetDepartment: department,
      helpType: input.helpType ?? 'INFORMATION',
      description: `Petición inicial al crear la iniciativa «${initiative.title}».`,
      isBlocking: false,
      now,
    });
  }

  return initiative;
}

export interface UpdateInitiativeInput {
  initiativeId: string;
  title?: string;
  description?: string;
  currentTask?: string | null;
  links?: InitiativeLink[];
  estimatedDurationDays?: number | null;
  priority?: PriorityLevel;
  priorityReason?: PriorityReason;
  now?: Date;
}

/**
 * Principio de operación continua: los campos descriptivos y los enlaces se
 * pueden editar en cualquier momento, sin compuerta (TemoFlow.md §1.3).
 */
export async function updateInitiative(
  store: DataStore,
  session: SessionContext,
  input: UpdateInitiativeInput,
): Promise<Initiative> {
  const now = input.now ?? new Date();
  const initiative = await loadInitiative(store, input.initiativeId);
  assertInitiativeOpen(initiative);

  if (input.title !== undefined && input.title.trim().length < MIN_INITIATIVE_TITLE) {
    throw invalid(`El título debe tener al menos ${MIN_INITIATIVE_TITLE} caracteres.`);
  }

  // La prioridad ordena el trabajo de otros departamentos: no viaja con el
  // resto de campos descriptivos, que sí son de edición continua (§1.3).
  const touchesPriority =
    (input.priority !== undefined && input.priority !== initiative.priority) ||
    (input.priorityReason !== undefined && input.priorityReason !== initiative.priorityReason);
  if (touchesPriority) {
    assertPermission(
      canChangePriority(session, initiative),
      `La prioridad la decide el responsable de ${DEPARTMENT_LABELS[initiative.ownerDepartment]} o Dirección.`,
    );
  }

  const patch: Partial<Initiative> = { updatedAt: now.toISOString() };
  const changes: Record<string, { from: JsonValue; to: JsonValue }> = {};

  if (input.title !== undefined && input.title.trim() !== initiative.title) {
    patch.title = input.title.trim();
    changes.title = { from: initiative.title, to: patch.title };
  }
  if (input.description !== undefined && input.description.trim() !== initiative.description) {
    // Una iniciativa antigua sin descripción puede editar el resto sin tocarla;
    // si se cambia, el valor nuevo cumple el mínimo (spec 005, RF-2).
    patch.description = assertDescription(input.description);
    changes.description = { from: initiative.description, to: patch.description };
  }
  if (input.currentTask !== undefined) {
    const next = input.currentTask?.trim() || null;
    if (next !== initiative.currentTask) {
      patch.currentTask = next;
      changes.currentTask = { from: initiative.currentTask, to: next };
    }
  }
  if (input.estimatedDurationDays !== undefined) {
    const next = input.estimatedDurationDays ?? null;
    const previous = initiative.estimatedDurationDays ?? null;
    if (next !== previous) {
      patch.estimatedDurationDays = next;
      changes.estimatedDurationDays = { from: previous, to: next };
    }
  }
  if (input.links !== undefined) {
    // Se compara por contenido, no por longitud: el log tiene que poder decir
    // qué enlace entró y cuál salió.
    const before = initiative.links.map((link) => link.url);
    const after = input.links.map((link) => link.url);
    const added = after.filter((url) => !before.includes(url));
    const removed = before.filter((url) => !after.includes(url));
    if (added.length > 0 || removed.length > 0) {
      patch.links = input.links;
      changes.links = { from: removed, to: added };
    }
  }
  if (input.priority !== undefined && input.priority !== initiative.priority) {
    patch.priority = input.priority;
    changes.priority = { from: initiative.priority, to: input.priority };
  }
  if (input.priorityReason !== undefined && input.priorityReason !== initiative.priorityReason) {
    patch.priorityReason = input.priorityReason;
    changes.priorityReason = { from: initiative.priorityReason, to: input.priorityReason };
  }

  if (Object.keys(changes).length === 0) return initiative;

  const updated = await store.updateInitiative(initiative.id, patch);
  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'INITIATIVE_UPDATED',
    fieldName: Object.keys(changes).join(','),
    // Los valores viajan con su tipo original (el log es JSONB): convertirlos a
    // texto dejaba la auditoría sin forma de reconstruir el cambio real.
    oldValue: Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, value.from])),
    newValue: Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, value.to])),
    at: now,
  });

  return updated;
}

/** Asigna la persona responsable dentro del departamento propietario. */
export async function assignInitiative(
  store: DataStore,
  session: SessionContext,
  input: { initiativeId: string; assigneeId: string | null; now?: Date },
): Promise<Initiative> {
  const now = input.now ?? new Date();
  const initiative = await loadInitiative(store, input.initiativeId);
  assertInitiativeOpen(initiative);

  assertPermission(
    canAssignInitiative(session, initiative),
    `Solo ${DEPARTMENT_LABELS[initiative.ownerDepartment]}, que tiene el trabajo, o Dirección pueden asignarla.`,
  );

  if (input.assigneeId) {
    const assignee = await store.userById(input.assigneeId);
    if (!assignee || !assignee.isActive) throw notFound('La persona seleccionada no tiene acceso activo.');
    if (!assignee.departments.includes(initiative.ownerDepartment)) {
      throw invalid('Solo se puede asignar a alguien del departamento propietario de la fase actual.');
    }
  }

  const updated = await store.updateInitiative(initiative.id, {
    currentAssigneeId: input.assigneeId,
    updatedAt: now.toISOString(),
  });

  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'ASSIGNEE_CHANGED',
    fieldName: 'current_assignee_id',
    oldValue: { assigneeId: initiative.currentAssigneeId },
    newValue: { assigneeId: input.assigneeId },
    at: now,
  });

  return updated;
}

/** Reasignación excepcional de propiedad dentro de la misma fase. */
export async function reassignOwner(
  store: DataStore,
  session: SessionContext,
  input: { initiativeId: string; targetDepartment: Department; reason: string; now?: Date },
): Promise<Initiative> {
  const now = input.now ?? new Date();
  const initiative = await loadInitiative(store, input.initiativeId);
  assertInitiativeOpen(initiative);

  assertPermission(
    canReassignOwner(session, initiative, input.targetDepartment),
    'Solo un responsable de área implicada o Dirección puede reasignar la propiedad.',
  );

  const reason = input.reason.trim();
  if (reason.length < MIN_REASSIGN_REASON) {
    throw invalid(`El motivo de la reasignación debe tener al menos ${MIN_REASSIGN_REASON} caracteres.`);
  }
  if (input.targetDepartment === initiative.ownerDepartment) {
    throw invalid('La iniciativa ya pertenece a ese departamento.');
  }

  const updated = await store.updateInitiative(initiative.id, {
    ownerDepartment: input.targetDepartment,
    currentAssigneeId: null,
    updatedAt: now.toISOString(),
  });

  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'OWNER_REASSIGNED',
    fieldName: 'owner_department',
    oldValue: { ownerDepartment: initiative.ownerDepartment },
    newValue: { ownerDepartment: input.targetDepartment, reason },
    at: now,
  });

  return updated;
}

export interface OverrideInput {
  reason: string;
  riskAccepted: string;
  signature: string;
  /** Items pendientes que se reconocen explícitamente como incumplidos. */
  acknowledgedPendingIds: string[];
}

export type AdvanceResult =
  | { status: 'ADVANCED'; initiative: Initiative; fromStage: WorkflowStage; toStage: WorkflowStage; overridden: boolean }
  | { status: 'GATE_BLOCKED'; gate: GateEvaluation; nextStage: WorkflowStage };

export interface AdvanceStageInput {
  initiativeId: string;
  /** Qué se hizo o cerró en la fase (spec 005 §5.5). Obligatoria al avanzar. */
  note: string;
  override?: OverrideInput;
  now?: Date;
}

/**
 * Avanzar de fase (DESIGN.md §7.2 y §7.3).
 *
 * Con la compuerta incompleta y sin override NO lanza error: devuelve
 * `GATE_BLOCKED` con los pendientes para que la interfaz despliegue el panel de
 * acciones. Con override, exige rol, motivo, riesgo y firma literal, y deja el
 * evento `EXCEPTION_OVERRIDE` en la caja negra sin recoger IP, User-Agent ni correo.
 */
export async function advanceStage(
  store: DataStore,
  session: SessionContext,
  input: AdvanceStageInput,
): Promise<AdvanceResult> {
  const now = input.now ?? new Date();
  const initiative = await loadInitiative(store, input.initiativeId);
  assertInitiativeOpen(initiative);

  // La matriz abre el avance a los tres roles, pero siempre dentro del área que
  // tiene el trabajo: sin esto, cualquiera movería la iniciativa de otro
  // departamento (SEGURIDAD.md §4.2.1).
  assertPermission(
    canAdvanceInitiative(session, initiative),
    `Esta iniciativa la avanza ${DEPARTMENT_LABELS[initiative.ownerDepartment]}, propietaria de la fase, o Dirección.`,
  );

  const stages = await store.listStages();
  const fromStage = stages.find((stage) => stage.id === initiative.currentStageId);
  if (!fromStage) throw notFound('La fase actual de la iniciativa no existe.');

  // Las fases marcadas "No aplica" se saltan; la compuerta de la actual sigue
  // exigiéndose igual (AGENTS.md §5.9).
  const toStage = nextApplicableStage(stages, fromStage, initiative.skippedStageIds);
  if (!toStage) {
    throw invalidState('La iniciativa ya está en la última fase del ciclo: usa «Finalizar iniciativa».');
  }
  const skippedStageKeys = stagesSkippedBetween(stages, fromStage, toStage).map((stage) => stage.key);

  const gate = await evaluateGate(store, initiative);

  let overrideMetadata: OverrideMetadata | null = null;

  if (!gate.isComplete) {
    if (!input.override) {
      return { status: 'GATE_BLOCKED', gate, nextStage: toStage };
    }
    // LEAD solo sobre su área, EXECUTIVE sobre todo; se comprueba contra la
    // sesión validada antes de tocar nada.
    assertCanOverride(session, initiative);
    overrideMetadata = buildOverrideMetadata(session, gate, input.override);
  }

  // Sin nota no hay avance, tampoco por override. Se valida tras la compuerta:
  // con pendientes, la respuesta es el panel de acciones, no un error de nota.
  const note = assertAdvanceNote(input.note);

  const elapsedMs = Math.max(0, now.getTime() - new Date(initiative.stageEnteredAt).getTime());
  const blockedMs = Math.min(elapsedMs, consolidateBlockedTime(initiative, now));

  const stageNote = buildStageNote(session, initiative.id, fromStage.id, toStage.id, note, overrideMetadata !== null, now);

  // Transición condicional y atómica con la nota: dos avances simultáneos no
  // producen dos saltos ni dos notas (spec 005, RF-4).
  const updated = await store.advanceInitiativeWithNote({
    initiativeId: initiative.id,
    expectedStageId: fromStage.id,
    note: stageNote,
    patch: {
      currentStageId: toStage.id,
      // La propiedad viaja con la fase y la asignación individual se limpia
      // para que el equipo receptor decida quién la toma (DESIGN.md §7.6).
      ownerDepartment: toStage.defaultOwnerDepartment,
      currentAssigneeId: null,
      stageEnteredAt: now.toISOString(),
      blockedMsInStage: 0,
      // Una parada vigente sobrevive al cambio de fase. El ancla de contabilidad
      // sí se reinicia (cada fase descuenta solo su propio tiempo parado), pero
      // `blockedStartedAt` se conserva para no truncar la duración real de la
      // parada en el radar ni en las métricas.
      blockedSince: initiative.isBlocked ? now.toISOString() : null,
      updatedAt: now.toISOString(),
    },
  });
  if (!updated) throw invalidState('La iniciativa ya ha cambiado de fase. Recarga la ficha.');

  // Se audita justo tras el cambio: si la guarda falla, no queda ninguna
  // excepción registrada de un avance que no ocurrió.
  if (overrideMetadata) {
    await audit(store, {
      initiativeId: initiative.id,
      session,
      actionType: 'EXCEPTION_OVERRIDE',
      fromStageId: fromStage.id,
      toStageId: toStage.id,
      fieldName: 'current_stage_id',
      oldValue: { stageKey: fromStage.key },
      newValue: { stageKey: toStage.key },
      overrideMetadata,
      at: now,
    });
  }

  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'STAGE_TRANSITION',
    fromStageId: fromStage.id,
    toStageId: toStage.id,
    fieldName: 'current_stage_id',
    oldValue: { stageKey: fromStage.key },
    newValue: {
      stageKey: toStage.key,
      durationMs: elapsedMs,
      blockedMs,
      netDurationMs: elapsedMs - blockedMs,
      overridden: overrideMetadata !== null,
      ownerDepartment: toStage.defaultOwnerDepartment,
      skippedStageKeys,
      noteId: stageNote.id,
    },
    at: now,
  });

  return {
    status: 'ADVANCED',
    initiative: updated,
    fromStage,
    toStage,
    overridden: overrideMetadata !== null,
  };
}

export interface ReturnInitiativeInput {
  initiativeId: string;
  /** Fase destino: activa, aplicable y estrictamente anterior a la actual. */
  toStageId: number;
  reason: string;
  now?: Date;
}

/**
 * Devolver una iniciativa a una fase previa (solo Dirección), p. ej. cuando en
 * Desarrollo o QA aparece un error que obliga a revisar Viabilidad o Diseño.
 *
 * Para que al volver a avanzar se pasen los controles de forma limpia:
 * - se anulan las aprobaciones vivas de la fase destino y de las que había
 *   entre ella y la actual (incluida), que vuelven a exigirse en cada compuerta;
 *   la caja negra guarda la instantánea de lo anulado y los avances previos
 *   siguen en el historial;
 * - la propiedad pasa al área de la fase destino y se limpia la asignación,
 *   igual que al avanzar (AGENTS.md §5.6);
 * - el SLE de la fase destino empieza de cero; una parada vigente y las
 *   dependencias abiertas se conservan (no-ping-pong, §5.3).
 * No escribe nota de avance: el motivo vive en el evento `STAGE_RETURNED`.
 */
export async function returnInitiativeToPreviousStage(
  store: DataStore,
  session: SessionContext,
  input: ReturnInitiativeInput,
): Promise<{ initiative: Initiative; fromStage: WorkflowStage; toStage: WorkflowStage }> {
  const now = input.now ?? new Date();
  assertPermission(canReturnInitiative(session), 'Solo Dirección puede devolver una iniciativa a una fase previa.');

  const initiative = await loadInitiative(store, input.initiativeId);
  assertInitiativeOpen(initiative);

  const stages = await store.listStages();
  const fromStage = stages.find((stage) => stage.id === initiative.currentStageId);
  if (!fromStage) throw notFound('La fase actual de la iniciativa no existe.');
  const toStage = stages.find((stage) => stage.id === input.toStageId);
  if (!toStage) throw invalid('La fase destino no existe.');
  if (toStage.orderIndex >= fromStage.orderIndex) {
    throw invalid('Solo se devuelve a una fase anterior a la actual; para avanzar usa «Avanzar fase».');
  }
  if (!previousApplicableStages(stages, fromStage, initiative.skippedStageIds).some((stage) => stage.id === toStage.id)) {
    throw invalid(`${toStage.name} no forma parte de la ruta de esta iniciativa (está marcada como No aplica).`);
  }

  const reason = input.reason.trim();
  if (reason.length < MIN_RETURN_REASON || reason.length > MAX_RETURN_REASON) {
    throw invalid(
      `Explica qué error o bloqueo obliga a volver (entre ${MIN_RETURN_REASON} y ${MAX_RETURN_REASON} caracteres).`,
    );
  }

  // Fases cuyo trabajo se reabre: de la destino a la actual, ambas incluidas.
  const reopened = stages.filter(
    (stage) => stage.orderIndex >= toStage.orderIndex && stage.orderIndex <= fromStage.orderIndex,
  );
  const reopenedIds = reopened.map((stage) => stage.id);
  const stageKeyById = new Map(stages.map((stage) => [stage.id, stage.key]));
  const resetSignoffs = (await store.listStageSignoffs(initiative.id))
    .filter((signoff) => signoff.isApproved && reopenedIds.includes(signoff.stageId))
    .map((signoff) => ({
      stageKey: stageKeyById.get(signoff.stageId) ?? null,
      department: signoff.department,
      approvedBy: signoff.approvedBy,
      approvedAt: signoff.approvedAt,
      tshirtSize: signoff.tshirtSize,
      hasNote: signoff.note !== null,
      noObservations: signoff.noObservations,
    }));

  const elapsedMs = Math.max(0, now.getTime() - new Date(initiative.stageEnteredAt).getTime());
  const blockedMs = Math.min(elapsedMs, consolidateBlockedTime(initiative, now));

  const updated = await store.returnInitiativeToStage({
    initiativeId: initiative.id,
    expectedStageId: fromStage.id,
    resetSignoffStageIds: reopenedIds,
    resetAt: now.toISOString(),
    patch: {
      currentStageId: toStage.id,
      ownerDepartment: toStage.defaultOwnerDepartment,
      currentAssigneeId: null,
      stageEnteredAt: now.toISOString(),
      blockedMsInStage: 0,
      blockedSince: initiative.isBlocked ? now.toISOString() : null,
      updatedAt: now.toISOString(),
    },
  });
  if (!updated) throw invalidState('La iniciativa ya ha cambiado de fase. Recarga la ficha.');

  // Auditado justo tras el cambio: origen, destino, quién (la sesión), motivo y
  // la instantánea de las aprobaciones anuladas.
  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'STAGE_RETURNED',
    fromStageId: fromStage.id,
    toStageId: toStage.id,
    fieldName: 'current_stage_id',
    oldValue: { stageKey: fromStage.key, ownerDepartment: initiative.ownerDepartment },
    newValue: {
      stageKey: toStage.key,
      reason,
      ownerDepartment: toStage.defaultOwnerDepartment,
      durationMs: elapsedMs,
      blockedMs,
      netDurationMs: elapsedMs - blockedMs,
      reopenedStageKeys: reopened.map((stage) => stage.key),
      resetSignoffs,
    },
    at: now,
  });

  return { initiative: updated, fromStage, toStage };
}

export type FinalizeResult =
  | { status: 'FINALIZED'; initiative: Initiative }
  | { status: 'GATE_BLOCKED'; gate: GateEvaluation };

/**
 * Finalizar desde Producción (spec 005 §5.8).
 *
 * Exige la aprobación de Producción al 100 % y la nota de cierre; no admite
 * avance excepcional (RF-17). La iniciativa sigue en PROD, sale del tablero
 * operativo y queda de solo lectura en «Iniciativas finalizadas».
 */
export async function finalizeInitiative(
  store: DataStore,
  session: SessionContext,
  input: { initiativeId: string; note: string; now?: Date },
): Promise<FinalizeResult> {
  const now = input.now ?? new Date();
  const initiative = await loadInitiative(store, input.initiativeId);
  assertInitiativeOpen(initiative);

  assertPermission(
    canFinalizeInitiative(session, initiative),
    `Esta iniciativa la finaliza ${DEPARTMENT_LABELS[initiative.ownerDepartment]}, propietaria de la fase, o Dirección.`,
  );

  const stage = await store.stageById(initiative.currentStageId);
  if (!stage) throw notFound('La fase actual de la iniciativa no existe.');
  if (stage.key !== 'PROD') throw invalidState('Solo se finaliza una iniciativa desde Producción.');
  if (initiative.isBlocked) throw invalidState('Levanta la parada antes de finalizar la iniciativa.');

  const gate = await evaluateGate(store, initiative);
  if (!gate.isComplete) return { status: 'GATE_BLOCKED', gate };

  const note = assertAdvanceNote(input.note);
  const stageNote = buildStageNote(session, initiative.id, stage.id, null, note, false, now);

  const updated = await store.advanceInitiativeWithNote({
    initiativeId: initiative.id,
    expectedStageId: stage.id,
    note: stageNote,
    patch: { finalizedAt: now.toISOString(), finalizedBy: session.userId, updatedAt: now.toISOString() },
  });
  if (!updated) throw invalidState('La iniciativa ya no está abierta en Producción. Recarga la ficha.');

  const elapsedMs = Math.max(0, now.getTime() - new Date(initiative.stageEnteredAt).getTime());
  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'INITIATIVE_FINALIZED',
    fromStageId: stage.id,
    fieldName: 'finalized_at',
    oldValue: { finalizedAt: null },
    newValue: {
      stageKey: stage.key,
      finalizedAt: now.toISOString(),
      durationMs: elapsedMs,
      blockedMs: initiative.blockedMsInStage,
      netDurationMs: elapsedMs - initiative.blockedMsInStage,
      noteId: stageNote.id,
    },
    at: now,
  });

  return { status: 'FINALIZED', initiative: updated };
}

function assertDescription(value: string): string {
  const description = value.trim();
  if (description.length < MIN_INITIATIVE_DESCRIPTION || description.length > MAX_INITIATIVE_DESCRIPTION) {
    throw invalid(
      `La descripción es obligatoria: entre ${MIN_INITIATIVE_DESCRIPTION} y ${MAX_INITIATIVE_DESCRIPTION} caracteres.`,
    );
  }
  return description;
}

function assertAdvanceNote(value: string | undefined): string {
  const note = (value ?? '').trim();
  if (note.length < MIN_STAGE_ADVANCE_NOTE || note.length > MAX_STAGE_ADVANCE_NOTE) {
    throw invalid(
      `Explica qué se hizo o cerró en esta fase (entre ${MIN_STAGE_ADVANCE_NOTE} y ${MAX_STAGE_ADVANCE_NOTE} caracteres).`,
    );
  }
  return note;
}

function buildStageNote(
  session: SessionContext,
  initiativeId: string,
  fromStageId: number,
  toStageId: number | null,
  note: string,
  isOverride: boolean,
  now: Date,
): StageNote {
  return {
    id: randomUUID(),
    initiativeId,
    fromStageId,
    toStageId,
    note,
    authorId: session.userId,
    authorDepartments: [...session.departments],
    isOverride,
    createdAt: now.toISOString(),
  };
}

function buildOverrideMetadata(
  session: SessionContext,
  gate: GateEvaluation,
  override: OverrideInput,
): OverrideMetadata {
  // El rol se comprueba contra la sesión validada, nunca contra el formulario.
  if (session.role === 'MEMBER') {
    throw forbidden('El avance excepcional está reservado a responsables de área y Dirección.');
  }

  const reason = override.reason.trim();
  const riskAccepted = override.riskAccepted.trim();

  if (reason.length < MIN_OVERRIDE_REASON) {
    throw invalid(`El motivo de la excepción debe tener al menos ${MIN_OVERRIDE_REASON} caracteres.`);
  }
  if (riskAccepted.length < MIN_OVERRIDE_RISK) {
    throw invalid(`El riesgo asumido debe describirse con al menos ${MIN_OVERRIDE_RISK} caracteres.`);
  }
  if (override.signature.trim().toUpperCase() !== OVERRIDE_SIGNATURE) {
    throw invalid(`Escribe ${OVERRIDE_SIGNATURE} para firmar el avance excepcional.`);
  }

  const pendingIds = gate.pending.map((item) => item.id).sort();
  const acknowledged = [...new Set(override.acknowledgedPendingIds)].sort();
  const sameSet =
    pendingIds.length === acknowledged.length && pendingIds.every((id, index) => id === acknowledged[index]);
  if (!sameSet) {
    throw invalid('Debes reconocer exactamente los requisitos que quedan incumplidos.');
  }

  // Minimización RGPD (SEGURIDAD.md §5.2 y §6): el no repudio descansa en
  // `user_id` de la sesión validada, motivo, riesgo y firma; nunca IP,
  // User-Agent ni correo personal en la caja negra.
  return {
    reason,
    riskAccepted,
    authorizedBy: session.name,
    authorizedByRole: session.role,
    pendingItems: gate.pending.map((item) => ({
      id: item.id,
      label: item.label,
      responsibleDepartment: item.responsibleDepartment,
    })),
    signature: OVERRIDE_SIGNATURE,
  };
}

/** Comprobación de rol para pintar (o no) el botón de avance excepcional. */
export function assertCanOverride(session: SessionContext, initiative: Initiative): void {
  assertPermission(
    canOverrideGate(session, initiative),
    'El avance excepcional está reservado al responsable del área propietaria y a Dirección.',
  );
}

/** Archivado = soft-delete: nada se borra y la caja negra permanece intacta. */
export async function archiveInitiative(
  store: DataStore,
  session: SessionContext,
  input: { initiativeId: string; reason: string; now?: Date },
): Promise<Initiative> {
  const now = input.now ?? new Date();
  const initiative = await loadInitiative(store, input.initiativeId);
  assertPermission(
    canArchiveInitiative(session, initiative),
    'Solo el responsable del área propietaria o Dirección pueden archivar una iniciativa.',
  );
  if (initiative.isArchived) throw invalidState('La iniciativa ya estaba archivada.');
  if (isFinalized(initiative)) throw invalidState('La iniciativa está finalizada: se consulta en Iniciativas finalizadas.');

  const reason = input.reason.trim();
  if (reason.length < MIN_ARCHIVE_REASON) {
    throw invalid(`Indica el motivo del archivado (mínimo ${MIN_ARCHIVE_REASON} caracteres).`);
  }

  const updated = await store.updateInitiative(initiative.id, {
    isArchived: true,
    updatedAt: now.toISOString(),
  });

  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'INITIATIVE_ARCHIVED',
    fieldName: 'is_archived',
    oldValue: { isArchived: false },
    newValue: { isArchived: true, reason },
    at: now,
  });

  return updated;
}

export interface BulkArchiveResult {
  archived: string[];
  skipped: { id: string; reason: string }[];
}

/**
 * Archivado en bloque (limpieza de iniciativas de prueba). Reservado a
 * Dirección. Cada iniciativa pasa por `archiveInitiative`, así que cada una deja
 * su propio `INITIATIVE_ARCHIVED` en la caja negra; una que no se pueda archivar
 * se informa en `skipped` sin abortar el resto.
 */
export async function archiveInitiatives(
  store: DataStore,
  session: SessionContext,
  input: { initiativeIds: string[]; reason: string; now?: Date },
): Promise<BulkArchiveResult> {
  if (session.role !== 'EXECUTIVE') {
    throw forbidden('El archivado en bloque está reservado a Dirección.');
  }
  const reason = input.reason.trim();
  if (reason.length < MIN_ARCHIVE_REASON) {
    throw invalid(`Indica el motivo del archivado (mínimo ${MIN_ARCHIVE_REASON} caracteres).`);
  }

  const result: BulkArchiveResult = { archived: [], skipped: [] };
  for (const initiativeId of new Set(input.initiativeIds)) {
    try {
      await archiveInitiative(store, session, { initiativeId, reason, now: input.now });
      result.archived.push(initiativeId);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      result.skipped.push({ id: initiativeId, reason: error.message });
    }
  }
  return result;
}

export async function restoreInitiative(
  store: DataStore,
  session: SessionContext,
  input: { initiativeId: string; now?: Date },
): Promise<Initiative> {
  const now = input.now ?? new Date();
  const initiative = await loadInitiative(store, input.initiativeId);
  assertPermission(
    canArchiveInitiative(session, initiative),
    'Solo el responsable del área propietaria o Dirección pueden restaurar una iniciativa.',
  );
  if (!initiative.isArchived) return initiative;

  const updated = await store.updateInitiative(initiative.id, {
    isArchived: false,
    updatedAt: now.toISOString(),
  });

  await audit(store, {
    initiativeId: initiative.id,
    session,
    actionType: 'INITIATIVE_RESTORED',
    fieldName: 'is_archived',
    oldValue: { isArchived: true },
    newValue: { isArchived: false },
    at: now,
  });

  return updated;
}
