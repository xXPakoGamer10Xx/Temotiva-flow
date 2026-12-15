import type {
  ActivityLogEntry,
  ApiToken,
  AreaLink,
  Attachment,
  DeptTask,
  Sprint,
  ChecklistValue,
  Dependency,
  DepartmentNotificationSetting,
  DocumentShare,
  FeedbackImage,
  FeedbackItem,
  Initiative,
  LibraryDocument,
  NotificationPref,
  PersonalStep,
  StageChecklistItem,
  StageNote,
  StageSignoff,
  CustomCheck,
  User,
  WorkflowStage,
} from '@/domain/types';
import type { FeedbackStatus, StageKey } from '@/domain/enums';
import type { DepartmentRequest, DepartmentRequestAttachment, DepartmentRequestStatus } from '@/domain/department-request';
import type { PushSubscriptionRecord, SleRiskNotice } from '@/domain/push';
import type { DeptTaskReadCycle } from '@/domain/task-read';
import type { DeptTaskNote, DeptTaskNoteRevision } from '@/domain/task-note';
import type { IdeaStatus } from '@/domain/enums';
import type { ProductIdea, ProductIdeaComment, ProductIdeaSupport } from '@/domain/idea';

/**
 * Cambio de estado de una idea. `promotedInitiativeId` solo se envía al
 * enlazar la iniciativa recién creada; entonces exige que aún no tuviera una.
 */
export type IdeaTransitionPatch = Pick<
  ProductIdea,
  'status' | 'statusReason' | 'statusChangedBy' | 'statusChangedAt' | 'updatedAt'
> & { promotedInitiativeId?: string };

/** Campos de una tarea de área que se pueden cambiar tras crearla. */
export type DeptTaskPatch = Partial<
  Pick<
    DeptTask,
    | 'status'
    | 'priority'
    | 'assigneeId'
    | 'isArchived'
    | 'updatedAt'
    | 'dueDate'
    | 'estimatedHours'
    | 'sprintId'
    | 'pullRequest'
  >
>;

export type SprintPatch = Partial<Pick<Sprint, 'name' | 'goal' | 'startDate' | 'endDate' | 'capacityHours' | 'isArchived' | 'updatedAt'>>;

/**
 * Frontera entre el dominio y la persistencia (DESIGN.md §10.1).
 *
 * Los servicios de dominio solo conocen esta interfaz: cambiar el mock en
 * memoria por PostgreSQL/Supabase no toca ni servicios ni Server Actions.
 *
 * Invariante de auditoría: el log solo expone `appendActivityLog`. No existe
 * ninguna operación de actualización ni de borrado sobre `activity_log`
 * (SEGURIDAD.md §6).
 */
export interface DataStore {
  // --- Usuarios / allowlist de acceso ---------------------------------------
  listUsers(): Promise<User[]>;
  userById(id: string): Promise<User | null>;
  userByEmail(email: string): Promise<User | null>;
  insertUser(user: User): Promise<User>;
  updateUser(id: string, patch: Partial<Omit<User, 'id' | 'createdAt'>>): Promise<User>;

  // --- Fases del workflow ----------------------------------------------------
  listStages(): Promise<WorkflowStage[]>;
  stageById(id: number): Promise<WorkflowStage | null>;
  stageByKey(key: StageKey): Promise<WorkflowStage | null>;
  updateStage(id: number, patch: Partial<Pick<WorkflowStage, 'sleHours' | 'wipLimit' | 'isActive'>>): Promise<WorkflowStage>;

  // --- Items de compuerta configurables --------------------------------------
  listChecklistItems(stageId?: number): Promise<StageChecklistItem[]>;
  checklistItemById(id: string): Promise<StageChecklistItem | null>;
  insertChecklistItem(item: StageChecklistItem): Promise<StageChecklistItem>;
  updateChecklistItem(
    id: string,
    patch: Partial<Pick<StageChecklistItem, 'label' | 'description' | 'isMandatory' | 'responsibleDepartment'>>,
  ): Promise<StageChecklistItem>;
  deleteChecklistItem(id: string): Promise<void>;

  // --- Iniciativas -----------------------------------------------------------
  listInitiatives(options?: { includeArchived?: boolean }): Promise<Initiative[]>;
  initiativeById(id: string): Promise<Initiative | null>;
  insertInitiative(initiative: Initiative): Promise<Initiative>;
  updateInitiative(id: string, patch: Partial<Omit<Initiative, 'id' | 'createdAt' | 'createdBy'>>): Promise<Initiative>;
  nextInitiativeId(): Promise<string>;

  // --- Valores de compuerta por iniciativa -----------------------------------
  listChecklistValues(initiativeId?: string): Promise<ChecklistValue[]>;
  upsertChecklistValue(value: ChecklistValue): Promise<ChecklistValue>;

  // --- Aprobaciones por área, notas de avance y casillas propias (spec 005) ---
  /** De una iniciativa (todas sus fases). */
  listStageSignoffs(initiativeId: string): Promise<StageSignoff[]>;
  /**
   * Inserta o reemplaza la aprobación de (iniciativa, fase, área) solo si la
   * iniciativa sigue en `expectedStageId`, sin archivar ni finalizar. Devuelve
   * `null` si la guarda falla (nada se escribe).
   */
  upsertStageSignoff(value: StageSignoff, guard: { expectedStageId: number }): Promise<StageSignoff | null>;
  /** Append-only: no hay actualización ni borrado. En orden de alta. */
  listStageNotes(initiativeId?: string): Promise<StageNote[]>;
  /**
   * Avance (o finalización) atómico: aplica el patch a la iniciativa e inserta
   * la nota de cierre a la vez, solo si sigue en `expectedStageId` y abierta.
   * Devuelve `null` si otra petición se adelantó (nada se escribe).
   */
  advanceInitiativeWithNote(input: {
    initiativeId: string;
    expectedStageId: number;
    patch: Partial<Omit<Initiative, 'id' | 'createdAt' | 'createdBy'>>;
    note: StageNote;
  }): Promise<Initiative | null>;
  /**
   * Devolución a una fase previa (solo Dirección), atómica: aplica el patch a la
   * iniciativa, anula las aprobaciones vivas de `resetSignoffStageIds` (vuelven
   * a exigirse al avanzar de nuevo) y limpia `sle_risk_notices` de esas fases
   * para que el cron vuelva a vigilar su SLE, solo si sigue en
   * `expectedStageId` y abierta. Devuelve `null` si otra petición se adelantó
   * (nada se escribe). El historial de las aprobaciones anuladas vive en la
   * caja negra.
   */
  returnInitiativeToStage(input: {
    initiativeId: string;
    expectedStageId: number;
    patch: Partial<Omit<Initiative, 'id' | 'createdAt' | 'createdBy'>>;
    resetSignoffStageIds: number[];
    resetAt: string;
  }): Promise<Initiative | null>;
  /** Incluye las retiradas: quien pinta decide si las muestra. */
  listCustomChecks(initiativeId: string): Promise<CustomCheck[]>;
  customCheckById(id: string): Promise<CustomCheck | null>;
  insertCustomCheck(check: CustomCheck): Promise<CustomCheck>;
  updateCustomCheck(
    id: string,
    patch: Partial<Pick<CustomCheck, 'isCompleted' | 'completedBy' | 'completedAt' | 'isRemoved' | 'removedBy' | 'removedAt'>>,
  ): Promise<CustomCheck>;

  // --- Dependencias (🆘) ------------------------------------------------------
  listDependencies(initiativeId?: string): Promise<Dependency[]>;
  dependencyById(id: string): Promise<Dependency | null>;
  insertDependency(dependency: Dependency): Promise<Dependency>;
  updateDependency(
    id: string,
    patch: Partial<Pick<Dependency, 'status' | 'resolutionNotes' | 'resolvedBy' | 'resolvedAt'>>,
  ): Promise<Dependency>;

  // --- Documentos adjuntos (PDF/DOCX) ----------------------------------------
  /** Incluye los retirados: quien pinta decide si los muestra. */
  listAttachments(initiativeId?: string): Promise<Attachment[]>;
  attachmentById(id: string): Promise<Attachment | null>;
  insertAttachment(attachment: Attachment): Promise<Attachment>;
  /** Solo la baja lógica: el resto de la fila es inmutable. */
  markAttachmentRemoved(id: string, removedBy: string, removedAt: string): Promise<Attachment>;

  // --- Biblioteca de documentos -------------------------------------------------
  listDocuments(): Promise<LibraryDocument[]>;
  documentById(id: string): Promise<LibraryDocument | null>;
  insertDocument(document: LibraryDocument): Promise<LibraryDocument>;
  markDocumentRemoved(id: string, removedBy: string, removedAt: string): Promise<LibraryDocument>;
  listDocumentShares(documentId?: string): Promise<DocumentShare[]>;
  insertDocumentShare(share: DocumentShare): Promise<DocumentShare>;
  deleteDocumentShare(id: string): Promise<void>;

  // --- Enlaces de documentos por área ---------------------------------------------
  /** Incluye los retirados: quien pinta decide si los muestra. */
  listAreaLinks(): Promise<AreaLink[]>;
  areaLinkById(id: string): Promise<AreaLink | null>;
  insertAreaLink(link: AreaLink): Promise<AreaLink>;
  markAreaLinkRemoved(id: string, removedBy: string, removedAt: string): Promise<AreaLink>;

  // --- Tareas de área ---------------------------------------------------------------
  /** Incluye las archivadas: quien pinta decide si las muestra. */
  listDeptTasks(): Promise<DeptTask[]>;
  deptTaskById(id: string): Promise<DeptTask | null>;
  insertDeptTask(task: DeptTask): Promise<DeptTask>;
  updateDeptTask(id: string, patch: DeptTaskPatch): Promise<DeptTask>;

  // --- Confirmación de lectura de tareas (spec 003) ----------------------------
  /** De una tarea (o de todas), en orden de alta. Sin filtrar: el Need-to-Know va en el servicio. */
  listDeptTaskReads(taskId?: string): Promise<DeptTaskReadCycle[]>;
  /** Abre un ciclo. Lanza si la tarea ya tiene uno abierto (índice único del DDL). */
  openDeptTaskRead(cycle: DeptTaskReadCycle): Promise<DeptTaskReadCycle>;
  /**
   * Actualiza un ciclo. Con `guard.unread`, solo si aún no estaba leído: devuelve
   * `null` si otra petición lo marcó antes (nada se escribe). Lanza si no existe.
   */
  updateDeptTaskRead(
    id: string,
    patch: Partial<Pick<DeptTaskReadCycle, 'readAt' | 'readSource' | 'resolvedAt' | 'closedAt'>>,
    guard?: { unread: true },
  ): Promise<DeptTaskReadCycle | null>;

  // --- Notas de seguimiento de tareas (spec 006) -------------------------------
  /** De una tarea (o de todas), en orden de alta, incluidas las retiradas. El Need-to-Know va en el servicio. */
  listDeptTaskNotes(taskId?: string): Promise<DeptTaskNote[]>;
  deptTaskNoteById(id: string): Promise<DeptTaskNote | null>;
  /** Versiones reemplazadas de una nota, de la más antigua a la más reciente. */
  listDeptTaskNoteRevisions(noteId: string): Promise<DeptTaskNoteRevision[]>;
  insertDeptTaskNote(note: DeptTaskNote): Promise<DeptTaskNote>;
  /**
   * Edición atómica: guarda `revision` (la versión anterior) y aplica `patch`
   * subiendo la versión, solo si la nota sigue vigente y en `expectedVersion`.
   * Devuelve `null` si otra petición la cambió o retiró antes (nada se escribe).
   */
  editDeptTaskNote(
    id: string,
    expectedVersion: number,
    patch: Pick<DeptTaskNote, 'kind' | 'body' | 'editedAt' | 'editedBy'>,
    revision: DeptTaskNoteRevision,
  ): Promise<DeptTaskNote | null>;
  /** Baja lógica, solo si seguía vigente. Devuelve `null` si ya estaba retirada o no existe. */
  removeDeptTaskNote(id: string, removedBy: string, removedAt: string): Promise<DeptTaskNote | null>;

  // --- Sprints (V1: área Tech) ----------------------------------------------------
  /** Incluye los archivados: quien pinta decide si los muestra. */
  listSprints(): Promise<Sprint[]>;
  sprintById(id: string): Promise<Sprint | null>;
  insertSprint(sprint: Sprint): Promise<Sprint>;
  updateSprint(id: string, patch: SprintPatch): Promise<Sprint>;

  // --- Tokens de acceso para IA (MCP) -------------------------------------------
  /** Incluye revocados y caducados: quien pinta decide qué muestra. */
  listApiTokens(userId: string): Promise<ApiToken[]>;
  apiTokenById(id: string): Promise<ApiToken | null>;
  apiTokenByHash(tokenHash: string): Promise<ApiToken | null>;
  insertApiToken(token: ApiToken): Promise<ApiToken>;
  /** Solo la baja lógica: la fila no se borra. */
  revokeApiToken(id: string, revokedAt: string): Promise<ApiToken>;
  touchApiToken(id: string, usedAt: string): Promise<void>;

  // --- Feedback del equipo ----------------------------------------------------
  listFeedback(): Promise<FeedbackItem[]>;
  feedbackById(id: string): Promise<FeedbackItem | null>;
  insertFeedback(item: FeedbackItem): Promise<FeedbackItem>;
  /** Añade una imagen a un feedback ya creado. */
  appendFeedbackImage(id: string, image: FeedbackImage): Promise<FeedbackItem>;
  updateFeedbackStatus(id: string, status: FeedbackStatus, updatedBy: string, updatedAt: string): Promise<FeedbackItem>;

  // --- Ideas / Backlog de producto (feedback del buzón) -------------------------
  /** Todas, de la más reciente a la más antigua. */
  listIdeas(): Promise<ProductIdea[]>;
  ideaById(id: string): Promise<ProductIdea | null>;
  insertIdea(idea: ProductIdea): Promise<ProductIdea>;
  /**
   * Transición condicional y atómica: solo si la idea sigue en `from` (y, al
   * enlazar, sin iniciativa). Devuelve `null` si otra petición se adelantó;
   * nada se escribe. Lanza si la idea no existe.
   */
  transitionIdea(id: string, from: IdeaStatus, patch: IdeaTransitionPatch): Promise<ProductIdea | null>;
  /** De una idea (o de todas), en orden cronológico. Append-only. */
  listIdeaComments(ideaId?: string): Promise<ProductIdeaComment[]>;
  insertIdeaComment(comment: ProductIdeaComment): Promise<ProductIdeaComment>;
  /** De una idea (o de todas), activos y retirados. */
  listIdeaSupports(ideaId?: string): Promise<ProductIdeaSupport[]>;
  /** Alta o cambio del apoyo de una persona (una fila por idea y persona). */
  setIdeaSupport(support: ProductIdeaSupport): Promise<ProductIdeaSupport>;

  // --- Pasos propios (privados) -------------------------------------------------
  /** Siempre acotado a una persona: nadie lista los pasos de otra. */
  listPersonalSteps(initiativeId: string, userId: string): Promise<PersonalStep[]>;
  personalStepById(id: string): Promise<PersonalStep | null>;
  insertPersonalStep(step: PersonalStep): Promise<PersonalStep>;
  setPersonalStepDone(id: string, isDone: boolean): Promise<PersonalStep>;
  /** Son notas privadas, no entidades del flujo: aquí sí se borran de verdad. */
  deletePersonalStep(id: string): Promise<void>;

  // --- Preferencias de notificación -------------------------------------------
  notificationPrefByUser(userId: string): Promise<NotificationPref | null>;
  /** Inserta o reemplaza la preferencia de esa persona. */
  setNotificationPref(pref: NotificationPref): Promise<NotificationPref>;
  listDepartmentNotificationSettings(): Promise<DepartmentNotificationSetting[]>;
  /** Inserta o reemplaza el ajuste de esa área. */
  setDepartmentNotificationSetting(setting: DepartmentNotificationSetting): Promise<DepartmentNotificationSetting>;

  // --- Peticiones entre áreas (spec 001 — Dependencias) ------------------------
  /** Sin filtrar: el Need-to-Know se aplica en el servicio, nunca aquí. Más reciente primero. */
  listDepartmentRequests(): Promise<DepartmentRequest[]>;
  departmentRequestById(id: string): Promise<DepartmentRequest | null>;
  insertDepartmentRequest(request: DepartmentRequest): Promise<DepartmentRequest>;
  updateDepartmentRequest(
    id: string,
    patch: Partial<
      Pick<DepartmentRequest, 'status' | 'assigneeId' | 'resolutionNotes' | 'resolvedBy' | 'resolvedAt' | 'updatedAt'>
    >,
  ): Promise<DepartmentRequest>;
  /**
   * Cambio de estado atómico: solo se aplica si la petición sigue en `from`.
   * Devuelve `null` si otra persona la movió antes (nada se escribe), para que
   * dos respuestas simultáneas no se pisen. Lanza si la petición no existe.
   */
  transitionDepartmentRequest(
    id: string,
    from: DepartmentRequestStatus,
    patch: Partial<
      Pick<DepartmentRequest, 'status' | 'assigneeId' | 'resolutionNotes' | 'resolvedBy' | 'resolvedAt' | 'updatedAt'>
    >,
    /** Spec 004: además, solo si la persona destinataria sigue siendo esta (`null` = ninguna). */
    guard?: { targetUserId: string | null },
  ): Promise<DepartmentRequest | null>;
  /**
   * Spec 004: cambia la persona destinataria solo si la petición sigue en el
   * estado y con la persona esperados. `null` si otra persona se adelantó.
   */
  reassignDepartmentRequest(
    id: string,
    expected: { status: DepartmentRequestStatus; targetUserId: string | null },
    patch: { targetUserId: string; assigneeId?: string; updatedAt: string },
  ): Promise<DepartmentRequest | null>;

  // --- Adjuntos y enlaces de peticiones (spec 001, ampliación A) --------------
  /** De una petición (o de todas), en orden de llegada. Sin filtrar: el Need-to-Know va en el servicio. */
  listDepartmentRequestAttachments(requestId?: string): Promise<DepartmentRequestAttachment[]>;
  departmentRequestAttachmentById(id: string): Promise<DepartmentRequestAttachment | null>;
  insertDepartmentRequestAttachment(item: DepartmentRequestAttachment): Promise<DepartmentRequestAttachment>;
  /** Solo la baja lógica (ampliación B): la fila y el archivo se conservan. */
  markDepartmentRequestAttachmentRemoved(id: string, removedBy: string, removedAt: string): Promise<DepartmentRequestAttachment>;

  // --- Notificaciones push (spec 002) -----------------------------------------
  /** Dispositivos activos (sin `revokedAt`) de esas personas. Lista vacía → vacío, sin consultar. */
  listActivePushSubscriptions(userIds: string[]): Promise<PushSubscriptionRecord[]>;
  /** Activa o dada de baja: el servicio comprueba a quién pertenece. */
  pushSubscriptionByEndpoint(endpoint: string): Promise<PushSubscriptionRecord | null>;
  /**
   * Alta por `endpoint`. Si el dispositivo ya existía conserva `id` y `createdAt`,
   * pasa a `userId` (cambio de cuenta), renueva las claves y se reactiva.
   */
  upsertPushSubscription(sub: PushSubscriptionRecord): Promise<PushSubscriptionRecord>;
  /** Baja lógica; solo marca si seguía activa. Un endpoint desconocido no es un error. */
  revokePushSubscription(endpoint: string, at: string): Promise<void>;
  /**
   * Baja de todos los dispositivos de una persona (perfil revocado). Con
   * `scrub` (anonimización) además se vacían endpoint, claves y user-agent:
   * la fila se conserva, pero ya no identifica ningún dispositivo. Devuelve cuántos tocó.
   */
  revokePushSubscriptionsForUser(userId: string, at: string, scrub: boolean): Promise<number>;
  touchPushSubscription(endpoint: string, at: string): Promise<void>;
  /** `true` si la marca es nueva; `false` si esa iniciativa y fase ya se avisaron. */
  insertSleRiskNotice(notice: SleRiskNotice): Promise<boolean>;

  // --- Caja negra (append-only) ----------------------------------------------
  listActivityLog(initiativeId?: string): Promise<ActivityLogEntry[]>;
  appendActivityLog(entry: Omit<ActivityLogEntry, 'id'>): Promise<ActivityLogEntry>;
}
