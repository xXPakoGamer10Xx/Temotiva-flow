import { TSHIRT_SIZES } from '@/domain/enums';
import type { Department, HelpStatus, HelpType, PriorityLevel, PriorityReason, StopReason, TshirtSize, UserRole } from '@/domain/enums';
import { isUrgentPriority } from '@/domain/work-filters';
import type {
  ActivityLogEntry,
  CustomCheck,
  Dependency,
  StageNote,
  StageSignoff,
  Initiative,
  InitiativeLink,
  OverrideMetadata,
  SessionContext,
  StageChecklistItem,
  User,
  WorkflowStage,
} from '@/domain/types';
import type { DataStore } from '@/server/repositories/types';
import { evaluateGate, type GatePendingItem } from './gate';
import { computeSle, type SleReading } from './sle';
import { notFound } from './errors';
import { nextApplicableStage, previousApplicableStages } from './stage-route';
import { canAdvanceInitiative } from './rbac';
import { DEPARTMENT_SHORT, HELP_TYPE_LABELS } from '@/domain/labels';
import { isSignoffSatisfied, signoffId, signoffsFor, type SignoffRequirementKind } from '@/domain/signoffs';

/**
 * Proyecciones de solo lectura que consumen las vistas.
 *
 * El navegador solo recibe estos objetos: nunca entidades mutables del store ni
 * el store mismo (AGENTS.md §4.2). Todo se calcula en el servidor.
 */

export interface PersonView {
  id: string;
  name: string;
  departments: Department[];
}

export interface DependencyChip {
  id: string;
  department: Department;
  status: HelpStatus;
  helpType: HelpType;
  isBlocking: boolean;
}

export interface OverrideMark {
  reason: string;
  riskAccepted: string;
  authorizedBy: string;
  authorizedByRole: string;
  fromStageName: string;
  toStageName: string;
  pendingLabels: string[];
  createdAt: string;
}

export interface InitiativeCardView {
  id: string;
  title: string;
  description: string;
  priority: PriorityLevel;
  priorityReason: PriorityReason;
  stageId: number;
  stageName: string;
  ownerDepartment: Department;
  assignee: PersonView | null;
  currentTask: string | null;
  links: InitiativeLink[];
  estimatedDurationDays: number | null;
  /**
   * Fase a la que esta persona puede arrastrar la tarjeta en el tablero, o `null`
   * si no puede moverla (otra área propietaria, archivada, sin fase siguiente).
   * Solo la rellena `getBoardView` con sesión; el servidor vuelve a comprobarlo.
   */
  dragTargetStageId?: number | null;
  isBlocked: boolean;
  stopReason: StopReason | null;
  blockedDescription: string | null;
  /** Inicio de la parada actual aunque haya cambiado de fase desde entonces. */
  blockedStartedAt: string | null;
  sle: SleReading;
  gate: { completed: number; total: number };
  dependencies: DependencyChip[];
  pendingBlockingCount: number;
  pendingCount: number;
  lastOverride: OverrideMark | null;
  isArchived: boolean;
  /** Spec 005: cerró Producción; sale del tablero y es de solo lectura. */
  isFinalized: boolean;
  finalizedAt: string | null;
  /** Fases marcadas "No aplica" en la ruta de esta iniciativa. */
  skippedStageCount: number;
  attachmentCount: number;
  updatedAt: string;
}

export interface BoardColumnView {
  stage: WorkflowStage;
  /** Tarjetas que pasan el filtro activo. */
  cards: InitiativeCardView[];
  /** Tarjetas que hay en la fase, filtro aparte. */
  totalInStage: number;
  wipCount: number;
  wipLimit: number;
  isSaturated: boolean;
  overBy: number;
  /** Permanencia neta media real de las iniciativas presentes en la columna. */
  averageNetMs: number;
}

function personOf(user: User | undefined): PersonView | null {
  return user ? { id: user.id, name: user.name, departments: user.departments } : null;
}

function overrideMarkOf(
  entries: ActivityLogEntry[],
  stagesById: Map<number, WorkflowStage>,
): OverrideMark | null {
  const overrides = entries.filter((entry) => entry.actionType === 'EXCEPTION_OVERRIDE');
  const last = overrides.at(-1);
  if (!last?.overrideMetadata) return null;
  const metadata: OverrideMetadata = last.overrideMetadata;
  return {
    reason: metadata.reason,
    riskAccepted: metadata.riskAccepted,
    authorizedBy: metadata.authorizedBy,
    authorizedByRole: metadata.authorizedByRole,
    fromStageName: (last.fromStageId && stagesById.get(last.fromStageId)?.name) || '—',
    toStageName: (last.toStageId && stagesById.get(last.toStageId)?.name) || '—',
    pendingLabels: metadata.pendingItems.map((item) => item.label),
    createdAt: last.createdAt,
  };
}

interface CardContext {
  stagesById: Map<number, WorkflowStage>;
  usersById: Map<string, User>;
  dependenciesByInitiative: Map<string, Dependency[]>;
  logByInitiative: Map<string, ActivityLogEntry[]>;
  gateByInitiative: Map<string, { completed: number; total: number }>;
  /** Items obligatorios pendientes de la fase actual, para "Esperando de mí". */
  gatePendingByInitiative: Map<string, GatePendingItem[]>;
  attachmentCountByInitiative: Map<string, number>;
  now: Date;
}

function buildCard(initiative: Initiative, context: CardContext): InitiativeCardView {
  const stage = context.stagesById.get(initiative.currentStageId);
  const dependencies = context.dependenciesByInitiative.get(initiative.id) ?? [];
  const pending = dependencies.filter((dependency) => dependency.status === 'PENDING');

  return {
    id: initiative.id,
    title: initiative.title,
    description: initiative.description,
    priority: initiative.priority,
    priorityReason: initiative.priorityReason,
    stageId: initiative.currentStageId,
    stageName: stage?.name ?? '—',
    ownerDepartment: initiative.ownerDepartment,
    assignee: personOf(initiative.currentAssigneeId ? context.usersById.get(initiative.currentAssigneeId) : undefined),
    currentTask: initiative.currentTask,
    links: initiative.links,
    estimatedDurationDays: initiative.estimatedDurationDays ?? null,
    isBlocked: initiative.isBlocked,
    stopReason: initiative.stopReason,
    blockedDescription: initiative.blockedDescription,
    blockedStartedAt: initiative.blockedStartedAt,
    sle: computeSle(initiative, stage ?? fallbackStage(initiative.currentStageId), context.now),
    gate: context.gateByInitiative.get(initiative.id) ?? { completed: 0, total: 0 },
    dependencies: dependencies
      .slice()
      .sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING'))
      .map((dependency) => ({
        id: dependency.id,
        department: dependency.targetDepartment,
        status: dependency.status,
        helpType: dependency.helpType,
        isBlocking: dependency.isBlocking,
      })),
    pendingBlockingCount: pending.filter((dependency) => dependency.isBlocking).length,
    pendingCount: pending.length,
    lastOverride: overrideMarkOf(context.logByInitiative.get(initiative.id) ?? [], context.stagesById),
    isArchived: initiative.isArchived,
    isFinalized: Boolean(initiative.finalizedAt),
    finalizedAt: initiative.finalizedAt ?? null,
    skippedStageCount: initiative.skippedStageIds.length,
    attachmentCount: context.attachmentCountByInitiative.get(initiative.id) ?? 0,
    updatedAt: initiative.updatedAt,
  };
}

function fallbackStage(id: number): WorkflowStage {
  return {
    id,
    key: 'IDEATION',
    name: '—',
    orderIndex: 0,
    defaultOwnerDepartment: 'PRODUCT',
    sleHours: 1,
    wipLimit: 0,
    isActive: false,
    purpose: '',
  };
}

async function buildContext(
  store: DataStore,
  initiatives: Initiative[],
  now: Date,
): Promise<CardContext> {
  const [stages, users, dependencies, log, attachments] = await Promise.all([
    store.listStages(),
    store.listUsers(),
    store.listDependencies(),
    store.listActivityLog(),
    store.listAttachments(),
  ]);

  const attachmentCountByInitiative = new Map<string, number>();
  for (const attachment of attachments) {
    if (attachment.isRemoved) continue;
    attachmentCountByInitiative.set(
      attachment.initiativeId,
      (attachmentCountByInitiative.get(attachment.initiativeId) ?? 0) + 1,
    );
  }

  const dependenciesByInitiative = new Map<string, Dependency[]>();
  for (const dependency of dependencies) {
    const list = dependenciesByInitiative.get(dependency.initiativeId) ?? [];
    list.push(dependency);
    dependenciesByInitiative.set(dependency.initiativeId, list);
  }

  const logByInitiative = new Map<string, ActivityLogEntry[]>();
  for (const entry of log) {
    if (!entry.initiativeId) continue;
    const list = logByInitiative.get(entry.initiativeId) ?? [];
    list.push(entry);
    logByInitiative.set(entry.initiativeId, list);
  }

  const gateByInitiative = new Map<string, { completed: number; total: number }>();
  const gatePendingByInitiative = new Map<string, GatePendingItem[]>();
  await Promise.all(
    initiatives.map(async (initiative) => {
      const gate = await evaluateGate(store, initiative);
      gateByInitiative.set(initiative.id, { completed: gate.completedCount, total: gate.mandatoryCount });
      gatePendingByInitiative.set(initiative.id, gate.pending);
    }),
  );

  return {
    stagesById: new Map(stages.map((stage) => [stage.id, stage])),
    usersById: new Map(users.map((user) => [user.id, user])),
    dependenciesByInitiative,
    logByInitiative,
    gateByInitiative,
    gatePendingByInitiative,
    attachmentCountByInitiative,
    now,
  };
}

/**
 * "Lo que me toca": relación de una iniciativa con quien mira. Una sola
 * definición para la vista Mi trabajo y para los filtros del tablero, así que
 * los contadores de ambos coinciden siempre. Toda comprobación de área es
 * `departments.includes` (AGENTS.md §5.12).
 */
export const MY_WORK_VIEWS = ['mias', 'esperando', 'bloqueadas'] as const;
export type MyWorkViewKey = (typeof MY_WORK_VIEWS)[number];

export interface MyWorkRelation {
  /** Asignada a mí. */
  isMine: boolean;
  /** De un área mía y sin persona asignada: alguien del equipo tiene que tomarla. */
  isUnassignedInMyArea: boolean;
  /**
   * Por qué alguien espera de mí: solicitudes 🆘 abiertas a mis áreas y
   * requisitos de compuerta que solo mis áreas pueden marcar en iniciativas que
   * lleva otra área.
   */
  waitingReasons: string[];
  /** Parada y me afecta: es mía, de mi área o espera una solicitud que hice. */
  isBlockedForMe: boolean;
}

function relationOf(initiative: Initiative, context: CardContext, session: SessionContext): MyWorkRelation {
  const mine = initiative.currentAssigneeId === session.userId;
  const inMyArea = session.departments.includes(initiative.ownerDepartment);
  const pendingDependencies = (context.dependenciesByInitiative.get(initiative.id) ?? []).filter(
    (dependency) => dependency.status === 'PENDING',
  );

  const waitingReasons = pendingDependencies
    .filter((dependency) => session.departments.includes(dependency.targetDepartment))
    .map(
      (dependency) =>
        `🆘 ${HELP_TYPE_LABELS[dependency.helpType]} para ${DEPARTMENT_SHORT[dependency.targetDepartment]}: ${dependency.description}`,
    );

  if (!inMyArea) {
    for (const item of context.gatePendingByInitiative.get(initiative.id) ?? []) {
      if (session.departments.includes(item.responsibleDepartment)) {
        waitingReasons.push(`Requisito de compuerta: ${item.label}`);
      }
    }
  }

  const askedByMe = pendingDependencies.some((dependency) => dependency.requestedBy === session.userId);

  return {
    isMine: mine,
    isUnassignedInMyArea: inMyArea && initiative.currentAssigneeId === null,
    waitingReasons,
    isBlockedForMe: initiative.isBlocked && (mine || inMyArea || askedByMe),
  };
}

function matchesMyWork(relation: MyWorkRelation, view: MyWorkViewKey): boolean {
  if (view === 'mias') return relation.isMine;
  if (view === 'esperando') return relation.waitingReasons.length > 0;
  return relation.isBlockedForMe;
}

export interface MyWorkItem {
  card: InitiativeCardView;
  waitingReasons: string[];
}

export interface MyWorkView {
  waiting: MyWorkItem[];
  mine: MyWorkItem[];
  blocked: MyWorkItem[];
  unassignedInMyArea: MyWorkItem[];
}

/**
 * Vista "Mi trabajo": lo primero que ve cada persona al entrar. Las archivadas
 * no cuentan. Orden: prioridad y, a igualdad, la que más SLE ha consumido.
 */
export async function getMyWork(
  store: DataStore,
  session: SessionContext,
  options: { now?: Date } = {},
): Promise<MyWorkView> {
  const now = options.now ?? new Date();
  // Las finalizadas ya no esperan nada de nadie (spec 005, RF-19).
  const initiatives = (await store.listInitiatives()).filter((initiative) => !initiative.finalizedAt);
  const context = await buildContext(store, initiatives, now);

  const view: MyWorkView = { waiting: [], mine: [], blocked: [], unassignedInMyArea: [] };
  for (const initiative of initiatives) {
    const relation = relationOf(initiative, context, session);
    const item: MyWorkItem = { card: buildCard(initiative, context), waitingReasons: relation.waitingReasons };
    if (relation.waitingReasons.length > 0) view.waiting.push(item);
    if (relation.isMine) view.mine.push(item);
    if (relation.isBlockedForMe) view.blocked.push(item);
    if (relation.isUnassignedInMyArea) view.unassignedInMyArea.push(item);
  }

  const byUrgency = (a: MyWorkItem, b: MyWorkItem): number =>
    priorityWeight(b.card.priority) - priorityWeight(a.card.priority) || b.card.sle.ratio - a.card.sle.ratio;
  view.waiting.sort(byUrgency);
  view.mine.sort(byUrgency);
  view.blocked.sort(byUrgency);
  view.unassignedInMyArea.sort(byUrgency);
  return view;
}

export interface BoardFilter {
  /** Lo que me toca: requiere la sesión de quien mira. */
  view?: MyWorkViewKey;
  /** Departamento propietario o destinatario de una solicitud abierta. */
  department?: Department;
  /** `parada` deja solo las detenidas; `riesgo`, las que rozan o superan su SLE. */
  flow?: 'parada' | 'riesgo';
  /** Texto libre contra el identificador, el título y la tarea en curso. */
  query?: string;
  /** Feedback (Juan · Tech): solo las que no tiene nadie asignado, para tomarlas. */
  unassigned?: boolean;
  /** Feedback (Anda · Legal): solo Alta y Crítica. */
  urgent?: boolean;
}

/** Quita acentos y mayúsculas para que el filtro de texto no sea quisquilloso. */
function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

function matchesFilter(card: InitiativeCardView, filter: BoardFilter, relation: MyWorkRelation | null): boolean {
  if (filter.view && (!relation || !matchesMyWork(relation, filter.view))) return false;

  if (filter.department) {
    const isOwner = card.ownerDepartment === filter.department;
    const isAsked = card.dependencies.some(
      (dependency) => dependency.status === 'PENDING' && dependency.department === filter.department,
    );
    if (!isOwner && !isAsked) return false;
  }

  if (filter.unassigned && card.assignee) return false;
  if (filter.urgent && !isUrgentPriority(card.priority)) return false;

  if (filter.flow === 'parada' && !card.isBlocked) return false;
  if (filter.flow === 'riesgo' && card.sle.state === 'ON_TIME') return false;

  if (filter.query) {
    const needle = normalizeText(filter.query.trim());
    if (needle) {
      const haystack = normalizeText(`${card.id} ${card.title} ${card.currentTask ?? ''}`);
      if (!haystack.includes(needle)) return false;
    }
  }

  return true;
}

/**
 * Vista 1 — Tablero de flujo. Una columna por fase, con WIP y SLE medio real.
 *
 * El filtro solo afecta a las tarjetas visibles: el contador de WIP y la
 * permanencia media siguen describiendo la fase entera, porque son propiedades
 * del proceso y no de lo que uno esté mirando ahora.
 */
export async function getBoardView(
  store: DataStore,
  options: { now?: Date; includeArchived?: boolean; filter?: BoardFilter; session?: SessionContext } = {},
): Promise<BoardColumnView[]> {
  const now = options.now ?? new Date();
  const filter = options.filter ?? {};
  const [stages, listed] = await Promise.all([
    store.listStages(),
    store.listInitiatives({ includeArchived: options.includeArchived }),
  ]);
  // Las finalizadas salen del tablero operativo: viven en /finalizadas (spec 005, RF-19).
  const initiatives = listed.filter((initiative) => !initiative.finalizedAt);
  const context = await buildContext(store, initiatives, now);
  const cards = initiatives.map((initiative) => {
    const card = buildCard(initiative, context);
    const current = stages.find((stage) => stage.id === initiative.currentStageId);
    const next = current ? nextApplicableStage(stages, current, initiative.skippedStageIds) : null;
    card.dragTargetStageId =
      options.session && !initiative.isArchived && canAdvanceInitiative(options.session, initiative) ? (next?.id ?? null) : null;
    return card;
  });
  const relations = new Map<string, MyWorkRelation>();
  if (options.session && filter.view) {
    for (const initiative of initiatives) {
      relations.set(initiative.id, relationOf(initiative, context, options.session));
    }
  }

  return stages.map((stage) => {
    const stageCards = cards
      .filter((card) => card.stageId === stage.id)
      .sort((a, b) => priorityWeight(b.priority) - priorityWeight(a.priority) || b.sle.ratio - a.sle.ratio);
    const wipCount = stageCards.filter((card) => !card.isArchived).length;
    const averageNetMs =
      stageCards.length === 0
        ? 0
        : stageCards.reduce((total, card) => total + card.sle.netMs, 0) / stageCards.length;

    return {
      stage,
      cards: stageCards.filter((card) => matchesFilter(card, filter, relations.get(card.id) ?? null)),
      totalInStage: stageCards.length,
      wipCount,
      wipLimit: stage.wipLimit,
      // El WIP es informativo: advierte, nunca impide mover una iniciativa (D5).
      isSaturated: wipCount > stage.wipLimit,
      overBy: Math.max(0, wipCount - stage.wipLimit),
      averageNetMs,
    };
  });
}

function priorityWeight(priority: PriorityLevel): number {
  return { CRITICAL: 4, HIGH: 3, NORMAL: 2, LOW: 1 }[priority];
}

export type FlowState = 'BLOCKED' | 'PARALLEL' | 'MOVING';

export interface RadarRow {
  initiativeId: string;
  title: string;
  stageName: string;
  ownerDepartment: Department;
  assignee: PersonView | null;
  currentTask: string | null;
  priority: PriorityLevel;
  priorityReason: PriorityReason;
  dependencies: {
    id: string;
    department: Department;
    helpType: HelpType;
    isBlocking: boolean;
    description: string;
    createdAt: string;
  }[];
  flowState: FlowState;
  stopReason: StopReason | null;
  blockedDescription: string | null;
  sle: SleReading;
}

/** Vista 2 — Radar de Esperas: qué está esperando cada iniciativa, hoy. */
export async function getRadarRows(store: DataStore, options: { now?: Date } = {}): Promise<RadarRow[]> {
  const now = options.now ?? new Date();
  const [stages, initiatives, dependencies, users] = await Promise.all([
    store.listStages(),
    store.listInitiatives(),
    store.listDependencies(),
    store.listUsers(),
  ]);

  const stagesById = new Map(stages.map((stage) => [stage.id, stage]));
  const usersById = new Map(users.map((user) => [user.id, user]));

  return initiatives
    .filter((initiative) => !initiative.finalizedAt)
    .map((initiative) => {
      const stage = stagesById.get(initiative.currentStageId);
      const pending = dependencies.filter(
        (dependency) => dependency.initiativeId === initiative.id && dependency.status === 'PENDING',
      );

      const flowState: FlowState = initiative.isBlocked ? 'BLOCKED' : pending.length > 0 ? 'PARALLEL' : 'MOVING';

      return {
        initiativeId: initiative.id,
        title: initiative.title,
        stageName: stage?.name ?? '—',
        ownerDepartment: initiative.ownerDepartment,
        assignee: personOf(initiative.currentAssigneeId ? usersById.get(initiative.currentAssigneeId) : undefined),
        currentTask: initiative.currentTask,
        priority: initiative.priority,
        priorityReason: initiative.priorityReason,
        dependencies: pending.map((dependency) => ({
          id: dependency.id,
          department: dependency.targetDepartment,
          helpType: dependency.helpType,
          isBlocking: dependency.isBlocking,
          description: dependency.description,
          createdAt: dependency.createdAt,
        })),
        flowState,
        stopReason: initiative.stopReason,
        blockedDescription: initiative.blockedDescription,
        sle: computeSle(initiative, stage ?? fallbackStage(initiative.currentStageId), now),
      };
    })
    .sort((a, b) => {
      const weight = { BLOCKED: 3, PARALLEL: 2, MOVING: 1 } as const;
      return weight[b.flowState] - weight[a.flowState] || b.sle.ratio - a.sle.ratio;
    });
}

export interface GateItemView {
  id: string;
  label: string;
  description: string | null;
  responsibleDepartment: Department;
  isMandatory: boolean;
  isCompleted: boolean;
  completedBy: PersonView | null;
  completedAt: string | null;
  /** Solicitud de ayuda abierta que ya cubre este requisito, si la hay. */
  linkedDependencyId: string | null;
}

export interface DependencyView {
  id: string;
  targetDepartment: Department;
  helpType: HelpType;
  isBlocking: boolean;
  description: string;
  status: HelpStatus;
  requestedBy: PersonView | null;
  resolvedBy: PersonView | null;
  resolutionNotes: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AuditOverrideView {
  reason: string;
  riskAccepted: string;
  authorizedBy: string;
  authorizedByRole: UserRole;
  pendingItems: { id: string; label: string; responsibleDepartment: Department }[];
}

export interface AuditEntryView {
  id: string;
  actionType: ActivityLogEntry['actionType'];
  actor: PersonView | null;
  fromStageName: string | null;
  toStageName: string | null;
  createdAt: string;
  detail: string;
  overrideMetadata: AuditOverrideView | null;
}

export interface AttachmentView {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedBy: PersonView | null;
  uploadedAt: string;
  /** Para ocultar "Retirar" a quien no puede; el servicio lo revalida. */
  uploadedById: string;
}

export interface RouteStepView {
  stageId: number;
  name: string;
  defaultOwnerDepartment: Department;
  status: 'DONE' | 'CURRENT' | 'FUTURE' | 'SKIPPED';
  /** Inicio y hito final no se omiten nunca. */
  isSkippable: boolean;
  /** Motivo, autoría y fecha de la omisión, del último `STAGE_SKIPPED`. */
  skip: { reason: string; by: string; at: string } | null;
}

/** Aprobación obligatoria de un área en una fase (spec 005 §5.4). */
export interface SignoffView {
  /** `SIGNOFF:<STAGE_KEY>:<DEPARTMENT>`. */
  id: string;
  stageId: number;
  department: Department;
  requirement: SignoffRequirementKind;
  isApproved: boolean;
  /** Aprobada y con su requisito extra cumplido. */
  isSatisfied: boolean;
  approvedBy: PersonView | null;
  /** Aprobó alguien de fuera del área (Dirección en su nombre). */
  onBehalf: boolean;
  approvedAt: string | null;
  note: string | null;
  /** En cierres previos a una devolución: la aprobación tuvo nota (sin copiar texto al log). */
  hadNote?: boolean;
  noObservations: boolean;
  tshirtSize: TshirtSize | null;
  /** Solicitud de ayuda abierta a esa área, si la hay (evita pedirla dos veces). */
  linkedDependencyId: string | null;
}

export interface CustomCheckView {
  id: string;
  label: string;
  note: string | null;
  isCompleted: boolean;
  completedBy: PersonView | null;
  completedAt: string | null;
  createdBy: PersonView | null;
  createdAt: string;
}

/** Un bloque del historial: una fase ya cerrada (spec 005 §5.7). */
export interface StageHistoryView {
  /** Clave estable para la lista: el id del evento de cierre. */
  key: string;
  stageId: number;
  stageName: string;
  /** RETURNED: Dirección la devolvió desde esta fase a `toStageName` (la nota es el motivo). */
  kind: 'ADVANCED' | 'FINALIZED' | 'RETURNED';
  toStageName: string | null;
  closedAt: string;
  closedBy: PersonView | null;
  isOverride: boolean;
  /** `null` en avances anteriores a la nota obligatoria. */
  note: string | null;
  isLegacy: boolean;
  netDurationMs: number | null;
  skippedStageNames: string[];
  signoffs: SignoffView[];
  customChecks: CustomCheckView[];
  tshirtSize: TshirtSize | null;
  /** Solo en RETURNED: aprobaciones que se anularon y hubo que repetir. */
  resetApprovals: { stageName: string; department: Department }[];
}

export interface InitiativeDetailView {
  card: InitiativeCardView;
  stage: WorkflowStage;
  nextStage: WorkflowStage | null;
  /** Fases previas a las que Dirección puede devolverla (la más cercana primero). */
  returnTargets: { id: number; name: string }[];
  /** Ruta completa: cada fase con su estado respecto a esta iniciativa. */
  route: RouteStepView[];
  attachments: AttachmentView[];
  gate: { items: GateItemView[]; completed: number; total: number; isComplete: boolean };
  /** Aprobaciones de la fase actual. */
  signoffs: SignoffView[];
  /** Casillas adicionales vivas de la fase actual. */
  customChecks: CustomCheckView[];
  /** Fases cerradas, en orden cronológico. */
  history: StageHistoryView[];
  finalized: { at: string; by: PersonView | null } | null;
  /** Talla T-shirt que fijó Tech en Viabilidad, si la hay. */
  tshirtSize: TshirtSize | null;
  dependencies: DependencyView[];
  audit: AuditEntryView[];
  creator: PersonView | null;
  departmentMembers: PersonView[];
  createdAt: string;
  stageEnteredAt: string;
}

/** Vista 3 — Ficha 360° de la iniciativa (4 pestañas). */
export async function getInitiativeDetail(
  store: DataStore,
  initiativeId: string,
  options: { now?: Date } = {},
): Promise<InitiativeDetailView> {
  const now = options.now ?? new Date();
  const initiative = await store.initiativeById(initiativeId);
  if (!initiative) throw notFound(`No existe la iniciativa ${initiativeId}.`);

  const [stages, users, dependencies, log, gate, attachmentRows, signoffRows, stageNotes, customCheckRows] =
    await Promise.all([
      store.listStages(),
      store.listUsers(),
      store.listDependencies(initiativeId),
      store.listActivityLog(initiativeId),
      evaluateGate(store, initiative),
      store.listAttachments(initiativeId),
      store.listStageSignoffs(initiativeId),
      store.listStageNotes(initiativeId),
      store.listCustomChecks(initiativeId),
    ]);
  const liveAttachments = attachmentRows.filter((attachment) => !attachment.isRemoved);

  const stagesById = new Map(stages.map((stage) => [stage.id, stage]));
  const usersById = new Map(users.map((user) => [user.id, user]));
  const stage = stagesById.get(initiative.currentStageId) ?? fallbackStage(initiative.currentStageId);
  const nextStage = nextApplicableStage(stages, stage, initiative.skippedStageIds);
  const orderedStages = [...stages].sort((a, b) => a.orderIndex - b.orderIndex);
  const route: RouteStepView[] = orderedStages.map((candidate, index) => {
    const skipped = initiative.skippedStageIds.includes(candidate.id);
    const lastSkip = log
      .filter(
        (entry) =>
          entry.actionType === 'STAGE_SKIPPED' &&
          (entry.newValue as { stageKey?: string } | null)?.stageKey === candidate.key,
      )
      .at(-1);
    const detail = lastSkip?.newValue as { reason?: string } | null | undefined;
    return {
      stageId: candidate.id,
      name: candidate.name,
      defaultOwnerDepartment: candidate.defaultOwnerDepartment,
      status: skipped
        ? 'SKIPPED'
        : candidate.id === stage.id
          ? 'CURRENT'
          : candidate.orderIndex < stage.orderIndex
            ? 'DONE'
            : 'FUTURE',
      isSkippable: index !== 0 && index !== orderedStages.length - 1 && candidate.orderIndex > stage.orderIndex,
      skip: skipped && lastSkip
        ? {
            reason: detail?.reason ?? '',
            by: usersById.get(lastSkip.userId)?.name ?? '—',
            at: lastSkip.createdAt,
          }
        : null,
    };
  });

  // Se arma el contexto con lo que ya está cargado para esta iniciativa: antes
  // se llamaba a `buildContext`, que volvía a traer todos los usuarios, todas
  // las dependencias y el log completo para pintar una sola ficha.
  const card = buildCard(initiative, {
    stagesById,
    usersById,
    dependenciesByInitiative: new Map([[initiative.id, dependencies]]),
    logByInitiative: new Map([[initiative.id, log]]),
    gateByInitiative: new Map([[initiative.id, { completed: gate.completedCount, total: gate.mandatoryCount }]]),
    gatePendingByInitiative: new Map([[initiative.id, gate.pending]]),
    attachmentCountByInitiative: new Map([[initiative.id, liveAttachments.length]]),
    now,
  });

  const pendingDependencies = dependencies.filter((dependency) => dependency.status === 'PENDING');

  const gateItems: GateItemView[] = gate.items.map((state) => ({
    id: state.item.id,
    label: state.item.label,
    description: state.item.description,
    responsibleDepartment: state.item.responsibleDepartment,
    isMandatory: state.item.isMandatory,
    isCompleted: state.isCompleted,
    completedBy: personOf(state.completedBy ? usersById.get(state.completedBy) : undefined),
    completedAt: state.completedAt,
    // Se casa con el requisito concreto: dar por cubierto todo el departamento
    // escondía el botón "Solicitar a…" de pendientes que nadie había pedido.
    linkedDependencyId:
      pendingDependencies.find((dependency) => dependency.checklistItemId === state.item.id)?.id ?? null,
  }));

  // Solo cuentan como «ya solicitada» las peticiones abiertas en esta fase.
  const currentSignoffs = signoffViewsFor(
    stage,
    signoffRows,
    usersById,
    pendingDependencies.filter((dependency) => dependency.createdAt >= initiative.stageEnteredAt),
  );
  const history = buildHistory(log, stagesById, usersById, stageNotes, signoffRows, customCheckRows);

  return {
    card,
    stage,
    nextStage,
    returnTargets:
      initiative.finalizedAt || initiative.isArchived
        ? []
        : previousApplicableStages(stages, stage, initiative.skippedStageIds).map((item) => ({ id: item.id, name: item.name })),
    route,
    signoffs: currentSignoffs,
    customChecks: customCheckRows
      .filter((check) => check.stageId === stage.id && !check.isRemoved)
      .map((check) => customCheckViewOf(check, usersById)),
    history,
    finalized: initiative.finalizedAt
      ? {
          at: initiative.finalizedAt,
          by: personOf(initiative.finalizedBy ? usersById.get(initiative.finalizedBy) : undefined),
        }
      : null,
    tshirtSize: tshirtOf(signoffRows, stagesById),
    attachments: liveAttachments.map((attachment) => ({
      id: attachment.id,
      fileName: attachment.fileName,
      contentType: attachment.contentType,
      sizeBytes: attachment.sizeBytes,
      uploadedBy: personOf(usersById.get(attachment.uploadedBy)),
      uploadedAt: attachment.uploadedAt,
      uploadedById: attachment.uploadedBy,
    })),
    gate: {
      items: gateItems,
      completed: gate.completedCount,
      total: gate.mandatoryCount,
      isComplete: gate.isComplete,
    },
    dependencies: dependencies.map((dependency) => ({
      id: dependency.id,
      targetDepartment: dependency.targetDepartment,
      helpType: dependency.helpType,
      isBlocking: dependency.isBlocking,
      description: dependency.description,
      status: dependency.status,
      requestedBy: personOf(usersById.get(dependency.requestedBy)),
      resolvedBy: personOf(dependency.resolvedBy ? usersById.get(dependency.resolvedBy) : undefined),
      resolutionNotes: dependency.resolutionNotes,
      createdAt: dependency.createdAt,
      resolvedAt: dependency.resolvedAt,
    })),
    // Caja negra en orden cronológico inverso (TemoFlow.md §3.3).
    audit: log
      .slice()
      .reverse()
      .map((entry) => ({
        id: entry.id,
        actionType: entry.actionType,
        actor: personOf(usersById.get(entry.userId)),
        fromStageName: entry.fromStageId ? (stagesById.get(entry.fromStageId)?.name ?? null) : null,
        toStageName: entry.toStageId ? (stagesById.get(entry.toStageId)?.name ?? null) : null,
        createdAt: entry.createdAt,
        detail: describeEntry(entry),
        overrideMetadata: sanitizeOverrideMetadata(entry.overrideMetadata),
      })),
    creator: personOf(usersById.get(initiative.createdBy)),
    departmentMembers: users
      .filter((user) => user.isActive && user.departments.includes(initiative.ownerDepartment))
      .map((user) => ({ id: user.id, name: user.name, departments: user.departments })),
    createdAt: initiative.createdAt,
    stageEnteredAt: initiative.stageEnteredAt,
  };
}

function signoffViewsFor(
  stage: WorkflowStage,
  rows: StageSignoff[],
  usersById: Map<string, User>,
  pendingDependencies: Dependency[],
): SignoffView[] {
  return signoffsFor(stage.key).map(({ department, requirement }) => {
    const row = rows.find((candidate) => candidate.stageId === stage.id && candidate.department === department);
    const approver = row?.approvedBy ? usersById.get(row.approvedBy) : undefined;
    return {
      id: signoffId(stage.key, department),
      stageId: stage.id,
      department,
      requirement,
      isApproved: row?.isApproved ?? false,
      isSatisfied: isSignoffSatisfied(requirement, row),
      approvedBy: personOf(approver),
      onBehalf: Boolean(row?.isApproved && approver && !approver.departments.includes(department)),
      approvedAt: row?.approvedAt ?? null,
      note: row?.note ?? null,
      noObservations: row?.noObservations ?? false,
      tshirtSize: row?.tshirtSize ?? null,
      // Una aprobación por área y fase: basta con casar el departamento.
      linkedDependencyId:
        pendingDependencies.find(
          (dependency) => dependency.targetDepartment === department && dependency.checklistItemId === null,
        )?.id ?? null,
    };
  });
}

function signoffViewsFromSnapshot(
  stage: WorkflowStage,
  resetItems: unknown[],
  usersById: Map<string, User>,
): SignoffView[] {
  const byDepartment = new Map<Department, Record<string, unknown>>();
  for (const raw of resetItems) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    if (item.stageKey === stage.key && typeof item.department === 'string') {
      byDepartment.set(item.department as Department, item);
    }
  }

  return signoffsFor(stage.key).map(({ department, requirement }) => {
    const item = byDepartment.get(department);
    const id = signoffId(stage.key, department);
    if (!item) {
      return {
        id,
        stageId: stage.id,
        department,
        requirement,
        isApproved: false,
        isSatisfied: false,
        approvedBy: null,
        onBehalf: false,
        approvedAt: null,
        note: null,
        noObservations: false,
        tshirtSize: null,
        linkedDependencyId: null,
      };
    }

    const approvedById = typeof item.approvedBy === 'string' ? item.approvedBy : null;
    const approver = approvedById ? usersById.get(approvedById) : undefined;
    const tshirtSize =
      typeof item.tshirtSize === 'string' && TSHIRT_SIZES.includes(item.tshirtSize as TshirtSize)
        ? (item.tshirtSize as TshirtSize)
        : null;
    const noObservations = item.noObservations === true;
    const hasNote = item.hasNote === true;
    const isSatisfied =
      requirement === 'NOTE_OR_NO_OBSERVATIONS'
        ? noObservations || hasNote
        : requirement === 'TSHIRT'
          ? tshirtSize !== null
          : true;

    return {
      id,
      stageId: stage.id,
      department,
      requirement,
      isApproved: true,
      isSatisfied,
      approvedBy: personOf(approver),
      onBehalf: Boolean(approver && !approver.departments.includes(department)),
      approvedAt: typeof item.approvedAt === 'string' ? item.approvedAt : null,
      note: null,
      hadNote: hasNote,
      noObservations,
      tshirtSize,
      linkedDependencyId: null,
    };
  });
}

function customCheckViewOf(check: CustomCheck, usersById: Map<string, User>): CustomCheckView {
  return {
    id: check.id,
    label: check.label,
    note: check.note,
    isCompleted: check.isCompleted,
    completedBy: personOf(check.completedBy ? usersById.get(check.completedBy) : undefined),
    completedAt: check.completedAt,
    createdBy: personOf(usersById.get(check.createdBy)),
    createdAt: check.createdAt,
  };
}

/** Talla T-shirt vigente: la que aprobó Tech en Viabilidad. */
function tshirtOf(rows: StageSignoff[], stagesById: Map<number, WorkflowStage>): TshirtSize | null {
  const row = rows.find(
    (candidate) =>
      candidate.isApproved && candidate.tshirtSize !== null && stagesById.get(candidate.stageId)?.key === 'FEASIBILITY',
  );
  return row?.tshirtSize ?? null;
}

function objectValue(entry: ActivityLogEntry): Record<string, unknown> {
  const value = entry.newValue;
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Historial por fase (spec 005 §5.7): un bloque por cada cierre de fase, sea
 * avance o finalización. Los avances anteriores a la nota obligatoria se
 * muestran con lo que dejó la caja negra y se rotulan como tales.
 */
function buildHistory(
  log: ActivityLogEntry[],
  stagesById: Map<number, WorkflowStage>,
  usersById: Map<string, User>,
  notes: StageNote[],
  signoffRows: StageSignoff[],
  customChecks: CustomCheck[],
): StageHistoryView[] {
  const stagesByKey = new Map([...stagesById.values()].map((stage) => [stage.key as string, stage]));
  const notesById = new Map(notes.map((note) => [note.id, note]));

  const events = log
    .filter(
      (entry) =>
        entry.actionType === 'STAGE_TRANSITION' ||
        entry.actionType === 'INITIATIVE_FINALIZED' ||
        entry.actionType === 'STAGE_RETURNED',
    )
    .filter((entry) => entry.fromStageId !== null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return events.map((entry, index): StageHistoryView => {
      const value = objectValue(entry);
      const stage = stagesById.get(entry.fromStageId as number) ?? fallbackStage(entry.fromStageId as number);
      if (entry.actionType === 'STAGE_RETURNED') {
        const reset = Array.isArray(value.resetSignoffs) ? (value.resetSignoffs as unknown[]) : [];
        return {
          key: entry.id,
          stageId: stage.id,
          stageName: stage.name,
          kind: 'RETURNED',
          toStageName: entry.toStageId ? (stagesById.get(entry.toStageId)?.name ?? null) : null,
          closedAt: entry.createdAt,
          closedBy: personOf(usersById.get(entry.userId)),
          isOverride: false,
          note: typeof value.reason === 'string' ? value.reason : null,
          isLegacy: false,
          netDurationMs: typeof value.netDurationMs === 'number' ? value.netDurationMs : null,
          skippedStageNames: [],
          signoffs: [],
          customChecks: [],
          tshirtSize: null,
          resetApprovals: reset
            .filter((item): item is { stageKey: string; department: Department } =>
              typeof item === 'object' && item !== null && 'department' in item && 'stageKey' in item,
            )
            .map((item) => ({ stageName: stagesByKey.get(item.stageKey)?.name ?? item.stageKey, department: item.department })),
        };
      }
      const noteId = typeof value.noteId === 'string' ? value.noteId : null;
      const note =
        (noteId ? notesById.get(noteId) : undefined) ??
        // Respaldo por si el evento no guardó el id: misma fase de origen y mismo instante.
        notes.find((candidate) => candidate.fromStageId === stage.id && candidate.createdAt === entry.createdAt);
      const skippedKeys = Array.isArray(value.skippedStageKeys) ? (value.skippedStageKeys as unknown[]) : [];
      const laterReturn = events.find((later, j) => {
        if (j <= index || later.actionType !== 'STAGE_RETURNED') return false;
        const reopened = objectValue(later).reopenedStageKeys;
        return Array.isArray(reopened) && reopened.includes(stage.key);
      });
      const signoffs = laterReturn
        ? signoffViewsFromSnapshot(
            stage,
            Array.isArray(objectValue(laterReturn).resetSignoffs)
              ? (objectValue(laterReturn).resetSignoffs as unknown[])
              : [],
            usersById,
          )
        : signoffViewsFor(stage, signoffRows, usersById, []);
      return {
        key: entry.id,
        stageId: stage.id,
        stageName: stage.name,
        kind: entry.actionType === 'INITIATIVE_FINALIZED' ? ('FINALIZED' as const) : ('ADVANCED' as const),
        toStageName: entry.toStageId ? (stagesById.get(entry.toStageId)?.name ?? null) : null,
        closedAt: entry.createdAt,
        closedBy: personOf(usersById.get(entry.userId)),
        isOverride: value.overridden === true,
        note: note?.note ?? null,
        isLegacy: !note,
        netDurationMs: typeof value.netDurationMs === 'number' ? value.netDurationMs : null,
        skippedStageNames: skippedKeys
          .filter((key): key is string => typeof key === 'string')
          .map((key) => stagesByKey.get(key)?.name ?? key),
        signoffs,
        customChecks: customChecks
          .filter((check) => check.stageId === stage.id && !check.isRemoved)
          .map((check) => customCheckViewOf(check, usersById)),
        tshirtSize: signoffs.find((signoff) => signoff.tshirtSize !== null)?.tshirtSize ?? null,
        resetApprovals: [],
      };
    });
}

export interface FinalizedRow {
  id: string;
  title: string;
  ownerDepartment: Department;
  priority: PriorityLevel;
  priorityReason: PriorityReason;
  finalizedAt: string;
  finalizedBy: PersonView | null;
  tshirtSize: TshirtSize | null;
  /** Del alta a la finalización. */
  totalMs: number;
  overrideCount: number;
}

/**
 * Iniciativas finalizadas (spec 005, RF-18): histórico consultable fuera del
 * tablero operativo. Las archivadas no entran: archivar es descartar.
 */
export async function getFinalizedView(
  store: DataStore,
  options: { query?: string } = {},
): Promise<FinalizedRow[]> {
  const [initiatives, users, stages, log] = await Promise.all([
    store.listInitiatives(),
    store.listUsers(),
    store.listStages(),
    store.listActivityLog(),
  ]);
  const usersById = new Map(users.map((user) => [user.id, user]));
  const stagesById = new Map(stages.map((stage) => [stage.id, stage]));
  const needle = options.query ? normalizeText(options.query.trim()) : '';

  const finalized = initiatives.filter(
    (initiative) =>
      initiative.finalizedAt &&
      (!needle || normalizeText(`${initiative.id} ${initiative.title}`).includes(needle)),
  );

  const rows = await Promise.all(
    finalized.map(async (initiative) => {
      const finalizedAt = initiative.finalizedAt as string;
      return {
        id: initiative.id,
        title: initiative.title,
        ownerDepartment: initiative.ownerDepartment,
        priority: initiative.priority,
        priorityReason: initiative.priorityReason,
        finalizedAt,
        finalizedBy: personOf(initiative.finalizedBy ? usersById.get(initiative.finalizedBy) : undefined),
        tshirtSize: tshirtOf(await store.listStageSignoffs(initiative.id), stagesById),
        totalMs: Math.max(0, new Date(finalizedAt).getTime() - new Date(initiative.createdAt).getTime()),
        overrideCount: log.filter(
          (entry) => entry.initiativeId === initiative.id && entry.actionType === 'EXCEPTION_OVERRIDE',
        ).length,
      };
    }),
  );
  return rows.sort((a, b) => b.finalizedAt.localeCompare(a.finalizedAt));
}

/**
 * Proyección mínima del avance excepcional para Trazabilidad y MCP: descarta
 * explícitamente campos heredados (IP, cadena de proxies, User-Agent o correo)
 * que pudieran existir en filas históricas inmutables de `activity_log`.
 */
function sanitizeOverrideMetadata(metadata: OverrideMetadata | null | undefined): AuditOverrideView | null {
  if (!metadata) return null;
  return {
    reason: metadata.reason,
    riskAccepted: metadata.riskAccepted,
    authorizedBy: metadata.authorizedBy,
    authorizedByRole: metadata.authorizedByRole,
    pendingItems: metadata.pendingItems.map((item) => ({
      id: item.id,
      label: item.label,
      responsibleDepartment: item.responsibleDepartment,
    })),
  };
}

function describeEntry(entry: ActivityLogEntry): string {
  const value = entry.newValue;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const record = value as Record<string, unknown>;
  if (typeof record.label === 'string') return record.label;
  if (typeof record.reason === 'string') return record.reason;
  if (typeof record.note === 'string') return record.note;
  if (typeof record.description === 'string') return record.description;
  if (typeof record.resolutionNotes === 'string') return record.resolutionNotes;
  if (typeof record.title === 'string') return record.title;
  return '';
}

export interface NotificationView {
  dependency: DependencyView;
  initiativeId: string;
  initiativeTitle: string;
  stageName: string;
}

/**
 * Centro de notificaciones (D9): no es una tabla, es estado derivado —
 * las solicitudes pendientes dirigidas al departamento de quien mira.
 */
export async function getNotifications(
  store: DataStore,
  session: SessionContext,
): Promise<{ received: NotificationView[]; sent: NotificationView[] }> {
  const [initiatives, dependencies, users, stages, ownPref, areaSettings] = await Promise.all([
    store.listInitiatives({ includeArchived: true }),
    store.listDependencies(),
    store.listUsers(),
    store.listStages(),
    store.notificationPrefByUser(session.userId),
    store.listDepartmentNotificationSettings(),
  ]);

  // Sin preferencia guardada se recibe todo (comportamiento previo).
  const receivesOwn = ownPref?.enabled ?? true;
  const teamDisabled = new Set(areaSettings.filter((setting) => !setting.teamEnabled).map((setting) => setting.department));
  /** Responsables y Dirección siguen su preferencia; el equipo, el ajuste de su área. */
  const receivesFor = (department: Department): boolean => {
    if (!session.departments.includes(department)) return false;
    return session.role === 'MEMBER' ? !teamDisabled.has(department) : receivesOwn;
  };

  const initiativesById = new Map(initiatives.map((initiative) => [initiative.id, initiative]));
  const usersById = new Map(users.map((user) => [user.id, user]));
  const stagesById = new Map(stages.map((stage) => [stage.id, stage]));

  const toView = (dependency: Dependency): NotificationView | null => {
    const initiative = initiativesById.get(dependency.initiativeId);
    if (!initiative) return null;
    return {
      dependency: {
        id: dependency.id,
        targetDepartment: dependency.targetDepartment,
        helpType: dependency.helpType,
        isBlocking: dependency.isBlocking,
        description: dependency.description,
        status: dependency.status,
        requestedBy: personOf(usersById.get(dependency.requestedBy)),
        resolvedBy: personOf(dependency.resolvedBy ? usersById.get(dependency.resolvedBy) : undefined),
        resolutionNotes: dependency.resolutionNotes,
        createdAt: dependency.createdAt,
        resolvedAt: dependency.resolvedAt,
      },
      initiativeId: initiative.id,
      initiativeTitle: initiative.title,
      stageName: stagesById.get(initiative.currentStageId)?.name ?? '—',
    };
  };

  // Con varias áreas, llega lo dirigido a cualquiera de ellas.
  const received = dependencies
    .filter(
      (dependency) => dependency.status === 'PENDING' && receivesFor(dependency.targetDepartment),
    )
    .map(toView)
    .filter((view): view is NotificationView => view !== null);

  // "Enviadas" incluye a propósito las ya cerradas: es el seguimiento de lo que
  // pediste. "Recibidas" es una bandeja de trabajo pendiente, así que solo
  // muestra lo que sigue abierto. La interfaz nombra esa diferencia.
  const sent = dependencies
    .filter((dependency) => dependency.requestedBy === session.userId)
    .sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING'))
    .map(toView)
    .filter((view): view is NotificationView => view !== null);

  return { received, sent };
}

export type { StageChecklistItem };
