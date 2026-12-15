import { randomUUID } from 'node:crypto';
import type {
  ActivityLogEntry,
  AreaLink,
  ApiToken,
  Attachment,
  DeptTask,
  Sprint,
  DepartmentNotificationSetting,
  DocumentShare,
  FeedbackImage,
  FeedbackItem,
  NotificationPref,
  PersonalStep,
  ChecklistValue,
  Dependency,
  Initiative,
  LibraryDocument,
  StageChecklistItem,
  StageNote,
  StageSignoff,
  CustomCheck,
  User,
  WorkflowStage,
} from '@/domain/types';
import type { FeedbackStatus, StageKey } from '@/domain/enums';
import { buildSeedData, type SeedData } from '@/domain/seed';
import type { DepartmentRequest, DepartmentRequestAttachment, DepartmentRequestStatus } from '@/domain/department-request';
import type { PushSubscriptionRecord, SleRiskNotice } from '@/domain/push';
import type { DeptTaskReadCycle } from '@/domain/task-read';
import type { DeptTaskNote, DeptTaskNoteRevision } from '@/domain/task-note';
import type { DataStore, DeptTaskPatch, IdeaTransitionPatch, SprintPatch } from './types';
import type { IdeaStatus } from '@/domain/enums';
import type { ProductIdea, ProductIdeaComment, ProductIdeaSupport } from '@/domain/idea';

/** Copia defensiva: nadie fuera del store puede mutar una fila por referencia. */
function clone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * Implementación V1 de `DataStore` (DESIGN.md §10.2).
 *
 * Vive únicamente en el proceso del servidor: el navegador jamás la toca, solo
 * recibe proyecciones de solo lectura (AGENTS.md §4.2). La persistencia
 * opcional en disco se inyecta como `onChange` para no acoplar el store al
 * sistema de archivos.
 */
export class InMemoryDataStore implements DataStore {
  private users = new Map<string, User>();
  private stages = new Map<number, WorkflowStage>();
  private checklistItems = new Map<string, StageChecklistItem>();
  private initiatives = new Map<string, Initiative>();
  private checklistValues = new Map<string, ChecklistValue>();
  private dependencies = new Map<string, Dependency>();
  private attachments = new Map<string, Attachment>();
  private documents = new Map<string, LibraryDocument>();
  private documentShares = new Map<string, DocumentShare>();
  private feedback = new Map<string, FeedbackItem>();
  private personalSteps = new Map<string, PersonalStep>();
  private areaLinks = new Map<string, AreaLink>();
  private apiTokens = new Map<string, ApiToken>();
  private deptTasks = new Map<string, DeptTask>();
  private sprints = new Map<string, Sprint>();
  private departmentRequests = new Map<string, DepartmentRequest>();
  private departmentRequestAttachments = new Map<string, DepartmentRequestAttachment>();
  private notificationPrefs = new Map<string, NotificationPref>();
  private departmentNotificationSettings = new Map<string, DepartmentNotificationSetting>();
  /** Por `endpoint`, que es la clave única del DDL. */
  private pushSubscriptions = new Map<string, PushSubscriptionRecord>();
  /** Por `${initiativeId}::${stageId}`, la PK compuesta del DDL. */
  private sleRiskNotices = new Map<string, SleRiskNotice>();
  /** Spec 003: ciclos de lectura, en orden de alta. */
  private deptTaskReads: DeptTaskReadCycle[] = [];
  private deptTaskNotes = new Map<string, DeptTaskNote>();
  private deptTaskNoteRevisions: DeptTaskNoteRevision[] = [];
  /** Spec 005: por `${initiativeId}::${stageId}::${department}`, la PK del DDL. */
  private stageSignoffs = new Map<string, StageSignoff>();
  /** Spec 005: append-only, en orden de alta. */
  private stageNotes: StageNote[] = [];
  private customChecks = new Map<string, CustomCheck>();
  private ideas = new Map<string, ProductIdea>();
  /** Append-only, en orden de alta. */
  private ideaComments: ProductIdeaComment[] = [];
  /** Por `${ideaId}::${userId}`, la PK del DDL. */
  private ideaSupports = new Map<string, ProductIdeaSupport>();
  private activityLog: ActivityLogEntry[] = [];
  private onChange: (() => void) | null = null;

  constructor(data: SeedData = buildSeedData()) {
    this.hydrate(data);
  }

  /** Reemplaza el contenido completo (arranque desde seed o desde snapshot). */
  hydrate(data: SeedData): void {
    this.users = new Map(data.users.map((user) => [user.id, clone(user)]));
    // Spec 005: los snapshots anteriores conservan el nombre de fábrica «Co-Diseño».
    this.stages = new Map(
      data.stages.map((stage) => [
        stage.id,
        clone(stage.key === 'CO_DESIGN' && stage.name === 'Co-Diseño' ? { ...stage, name: 'Diseño' } : stage),
      ]),
    );
    this.checklistItems = new Map(data.checklistItems.map((item) => [item.id, clone(item)]));
    // Snapshots anteriores a la ruta de fases no traen `skippedStageIds`.
    this.initiatives = new Map(
      data.initiatives.map((initiative) => [initiative.id, clone({ ...initiative, skippedStageIds: initiative.skippedStageIds ?? [] })]),
    );
    this.checklistValues = new Map(
      data.checklistValues.map((value) => [checklistValueKey(value.initiativeId, value.checklistId), clone(value)]),
    );
    this.dependencies = new Map(data.dependencies.map((dependency) => [dependency.id, clone(dependency)]));
    this.attachments = new Map((data.attachments ?? []).map((attachment) => [attachment.id, clone(attachment)]));
    this.documents = new Map((data.documents ?? []).map((document) => [document.id, clone(document)]));
    this.documentShares = new Map((data.documentShares ?? []).map((share) => [share.id, clone(share)]));
    this.areaLinks = new Map((data.areaLinks ?? []).map((link) => [link.id, clone(link)]));
    this.apiTokens = new Map((data.apiTokens ?? []).map((token) => [token.id, clone(token)]));
    // Snapshots anteriores al sprint de Tech no traen los campos de planificación.
    this.deptTasks = new Map(
      (data.deptTasks ?? []).map((task) => [
        task.id,
        clone({
          ...task,
          code: task.code ?? null,
          // Snapshots anteriores a la prioridad de tareas (feedback): Normal.
          priority: task.priority ?? 'NORMAL',
          estimatedHours: task.estimatedHours ?? null,
          sprintId: task.sprintId ?? null,
          pullRequest: task.pullRequest ?? null,
        }),
      ]),
    );
    this.sprints = new Map(
      (data.sprints ?? []).map((sprint) => [sprint.id, clone({ ...sprint, capacityHours: sprint.capacityHours ?? 30 })]),
    );
    backfillTechCodes(this.deptTasks);
    // `targetUserId ?? null`: los snapshots anteriores a la spec 004 no traen el campo.
    this.departmentRequests = new Map(
      (data.departmentRequests ?? []).map((request) => [request.id, { ...clone(request), targetUserId: request.targetUserId ?? null }]),
    );
    // Los snapshots de la ampliación A no traen los campos de baja: se rellenan como activos.
    this.departmentRequestAttachments = new Map(
      (data.departmentRequestAttachments ?? []).map((item) => [
        item.id,
        clone({ ...item, isRemoved: item.isRemoved ?? false, removedBy: item.removedBy ?? null, removedAt: item.removedAt ?? null }),
      ]),
    );
    this.feedback = new Map((data.feedback ?? []).map((item) => [item.id, clone({ ...item, images: item.images ?? [] })]));
    this.personalSteps = new Map((data.personalSteps ?? []).map((step) => [step.id, clone(step)]));
    this.notificationPrefs = new Map((data.notificationPrefs ?? []).map((pref) => [pref.userId, clone(pref)]));
    this.departmentNotificationSettings = new Map(
      (data.departmentNotificationSettings ?? []).map((setting) => [setting.department, clone(setting)]),
    );
    this.pushSubscriptions = new Map((data.pushSubscriptions ?? []).map((sub) => [sub.endpoint, clone(sub)]));
    this.deptTaskReads = (data.deptTaskReads ?? []).map(clone);
    this.deptTaskNotes = new Map((data.deptTaskNotes ?? []).map((note) => [note.id, clone(note)]));
    this.deptTaskNoteRevisions = (data.deptTaskNoteRevisions ?? []).map(clone);
    this.sleRiskNotices = new Map(
      (data.sleRiskNotices ?? []).map((notice) => [sleRiskNoticeKey(notice.initiativeId, notice.stageId), clone(notice)]),
    );
    this.stageSignoffs = new Map(
      (data.stageSignoffs ?? []).map((signoff) => [
        stageSignoffKey(signoff.initiativeId, signoff.stageId, signoff.department),
        clone(signoff),
      ]),
    );
    this.stageNotes = (data.stageNotes ?? []).map(clone);
    this.customChecks = new Map((data.customChecks ?? []).map((check) => [check.id, clone(check)]));
    this.ideas = new Map((data.productIdeas ?? []).map((idea) => [idea.id, clone(idea)]));
    this.ideaComments = (data.productIdeaComments ?? []).map(clone);
    this.ideaSupports = new Map(
      (data.productIdeaSupports ?? []).map((support) => [ideaSupportKey(support.ideaId, support.userId), clone(support)]),
    );
    this.activityLog = data.activityLog.map((entry) => clone(entry));
  }

  /** Vuelca el estado completo (lo usa la capa de snapshot). */
  snapshot(): SeedData {
    return {
      users: [...this.users.values()].map(clone),
      stages: [...this.stages.values()].map(clone),
      checklistItems: [...this.checklistItems.values()].map(clone),
      initiatives: [...this.initiatives.values()].map(clone),
      checklistValues: [...this.checklistValues.values()].map(clone),
      dependencies: [...this.dependencies.values()].map(clone),
      attachments: [...this.attachments.values()].map(clone),
      documents: [...this.documents.values()].map(clone),
      documentShares: [...this.documentShares.values()].map(clone),
      areaLinks: [...this.areaLinks.values()].map(clone),
      apiTokens: [...this.apiTokens.values()].map(clone),
      deptTasks: [...this.deptTasks.values()].map(clone),
      sprints: [...this.sprints.values()].map(clone),
      departmentRequests: [...this.departmentRequests.values()].map(clone),
      departmentRequestAttachments: [...this.departmentRequestAttachments.values()].map(clone),
      feedback: [...this.feedback.values()].map(clone),
      personalSteps: [...this.personalSteps.values()].map(clone),
      notificationPrefs: [...this.notificationPrefs.values()].map(clone),
      departmentNotificationSettings: [...this.departmentNotificationSettings.values()].map(clone),
      pushSubscriptions: [...this.pushSubscriptions.values()].map(clone),
      sleRiskNotices: [...this.sleRiskNotices.values()].map(clone),
      deptTaskReads: this.deptTaskReads.map(clone),
      deptTaskNotes: [...this.deptTaskNotes.values()].map(clone),
      deptTaskNoteRevisions: this.deptTaskNoteRevisions.map(clone),
      stageSignoffs: [...this.stageSignoffs.values()].map(clone),
      stageNotes: this.stageNotes.map(clone),
      customChecks: [...this.customChecks.values()].map(clone),
      productIdeas: [...this.ideas.values()].map(clone),
      productIdeaComments: this.ideaComments.map(clone),
      productIdeaSupports: [...this.ideaSupports.values()].map(clone),
      activityLog: this.activityLog.map(clone),
    };
  }

  setChangeListener(listener: (() => void) | null): void {
    this.onChange = listener;
  }

  private touched(): void {
    this.onChange?.();
  }

  // --- Usuarios ---------------------------------------------------------------

  async listUsers(): Promise<User[]> {
    return [...this.users.values()].map(clone).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  async userById(id: string): Promise<User | null> {
    const user = this.users.get(id);
    return user ? clone(user) : null;
  }

  async userByEmail(email: string): Promise<User | null> {
    const normalized = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === normalized) return clone(user);
    }
    return null;
  }

  async insertUser(user: User): Promise<User> {
    this.users.set(user.id, clone(user));
    this.touched();
    return clone(user);
  }

  async updateUser(id: string, patch: Partial<Omit<User, 'id' | 'createdAt'>>): Promise<User> {
    const current = this.users.get(id);
    if (!current) throw new Error(`Usuario no encontrado: ${id}`);
    const updated: User = { ...current, ...patch };
    this.users.set(id, updated);
    this.touched();
    return clone(updated);
  }

  // --- Fases ------------------------------------------------------------------

  async listStages(): Promise<WorkflowStage[]> {
    return [...this.stages.values()].map(clone).sort((a, b) => a.orderIndex - b.orderIndex);
  }

  async stageById(id: number): Promise<WorkflowStage | null> {
    const stage = this.stages.get(id);
    return stage ? clone(stage) : null;
  }

  async stageByKey(key: StageKey): Promise<WorkflowStage | null> {
    for (const stage of this.stages.values()) {
      if (stage.key === key) return clone(stage);
    }
    return null;
  }

  async updateStage(
    id: number,
    patch: Partial<Pick<WorkflowStage, 'sleHours' | 'wipLimit' | 'isActive'>>,
  ): Promise<WorkflowStage> {
    const current = this.stages.get(id);
    if (!current) throw new Error(`Fase no encontrada: ${id}`);
    const updated: WorkflowStage = { ...current, ...patch };
    this.stages.set(id, updated);
    this.touched();
    return clone(updated);
  }

  // --- Items de compuerta ------------------------------------------------------

  async listChecklistItems(stageId?: number): Promise<StageChecklistItem[]> {
    return [...this.checklistItems.values()]
      .filter((item) => stageId === undefined || item.stageId === stageId)
      .map(clone)
      .sort((a, b) => a.stageId - b.stageId || a.orderIndex - b.orderIndex);
  }

  async checklistItemById(id: string): Promise<StageChecklistItem | null> {
    const item = this.checklistItems.get(id);
    return item ? clone(item) : null;
  }

  async insertChecklistItem(item: StageChecklistItem): Promise<StageChecklistItem> {
    this.checklistItems.set(item.id, clone(item));
    this.touched();
    return clone(item);
  }

  async updateChecklistItem(
    id: string,
    patch: Partial<Pick<StageChecklistItem, 'label' | 'description' | 'isMandatory' | 'responsibleDepartment'>>,
  ): Promise<StageChecklistItem> {
    const current = this.checklistItems.get(id);
    if (!current) throw new Error(`Item de compuerta no encontrado: ${id}`);
    const updated: StageChecklistItem = { ...current, ...patch };
    this.checklistItems.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async deleteChecklistItem(id: string): Promise<void> {
    this.checklistItems.delete(id);
    for (const [key, value] of this.checklistValues) {
      if (value.checklistId === id) this.checklistValues.delete(key);
    }
    this.touched();
  }

  // --- Iniciativas --------------------------------------------------------------

  async listInitiatives(options?: { includeArchived?: boolean }): Promise<Initiative[]> {
    const includeArchived = options?.includeArchived ?? false;
    return [...this.initiatives.values()]
      .filter((initiative) => includeArchived || !initiative.isArchived)
      .map(clone)
      .sort((a, b) => a.id.localeCompare(b.id, 'es', { numeric: true }));
  }

  async initiativeById(id: string): Promise<Initiative | null> {
    const initiative = this.initiatives.get(id);
    return initiative ? clone(initiative) : null;
  }

  async insertInitiative(initiative: Initiative): Promise<Initiative> {
    this.initiatives.set(initiative.id, clone(initiative));
    this.touched();
    return clone(initiative);
  }

  async updateInitiative(
    id: string,
    patch: Partial<Omit<Initiative, 'id' | 'createdAt' | 'createdBy'>>,
  ): Promise<Initiative> {
    const current = this.initiatives.get(id);
    if (!current) throw new Error(`Iniciativa no encontrada: ${id}`);
    const updated: Initiative = { ...current, ...patch };
    this.initiatives.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async nextInitiativeId(): Promise<string> {
    let max = 100;
    for (const id of this.initiatives.keys()) {
      const parsed = Number.parseInt(id.replace('TEMO-', ''), 10);
      if (Number.isFinite(parsed) && parsed > max) max = parsed;
    }
    return `TEMO-${max + 1}`;
  }

  // --- Valores de compuerta -------------------------------------------------------

  async listChecklistValues(initiativeId?: string): Promise<ChecklistValue[]> {
    return [...this.checklistValues.values()]
      .filter((value) => initiativeId === undefined || value.initiativeId === initiativeId)
      .map(clone);
  }

  async upsertChecklistValue(value: ChecklistValue): Promise<ChecklistValue> {
    this.checklistValues.set(checklistValueKey(value.initiativeId, value.checklistId), clone(value));
    this.touched();
    return clone(value);
  }

  // --- Aprobaciones, notas de avance y casillas propias (spec 005) -----------------

  async listStageSignoffs(initiativeId: string): Promise<StageSignoff[]> {
    return [...this.stageSignoffs.values()].filter((signoff) => signoff.initiativeId === initiativeId).map(clone);
  }

  async upsertStageSignoff(value: StageSignoff, guard: { expectedStageId: number }): Promise<StageSignoff | null> {
    const initiative = this.initiatives.get(value.initiativeId);
    if (!initiative || !isOpenInStage(initiative, guard.expectedStageId) || value.stageId !== guard.expectedStageId) {
      return null;
    }
    this.stageSignoffs.set(stageSignoffKey(value.initiativeId, value.stageId, value.department), clone(value));
    this.touched();
    return clone(value);
  }

  async listStageNotes(initiativeId?: string): Promise<StageNote[]> {
    return this.stageNotes.filter((note) => initiativeId === undefined || note.initiativeId === initiativeId).map(clone);
  }

  async advanceInitiativeWithNote(input: {
    initiativeId: string;
    expectedStageId: number;
    patch: Partial<Omit<Initiative, 'id' | 'createdAt' | 'createdBy'>>;
    note: StageNote;
  }): Promise<Initiative | null> {
    const current = this.initiatives.get(input.initiativeId);
    if (!current || !isOpenInStage(current, input.expectedStageId)) return null;
    const updated: Initiative = { ...current, ...input.patch };
    this.initiatives.set(current.id, updated);
    this.stageNotes.push(clone(input.note));
    this.touched();
    return clone(updated);
  }

  async returnInitiativeToStage(input: {
    initiativeId: string;
    expectedStageId: number;
    patch: Partial<Omit<Initiative, 'id' | 'createdAt' | 'createdBy'>>;
    resetSignoffStageIds: number[];
    resetAt: string;
  }): Promise<Initiative | null> {
    const current = this.initiatives.get(input.initiativeId);
    if (!current || !isOpenInStage(current, input.expectedStageId)) return null;
    const updated: Initiative = { ...current, ...clone(input.patch) };
    this.initiatives.set(current.id, updated);
    for (const [key, signoff] of this.stageSignoffs) {
      if (signoff.initiativeId !== current.id || !input.resetSignoffStageIds.includes(signoff.stageId)) continue;
      this.stageSignoffs.set(key, {
        ...signoff,
        isApproved: false,
        approvedBy: null,
        approvedAt: null,
        note: null,
        noObservations: false,
        tshirtSize: null,
        updatedAt: input.resetAt,
      });
    }
    for (const stageId of input.resetSignoffStageIds) {
      this.sleRiskNotices.delete(sleRiskNoticeKey(current.id, stageId));
    }
    this.touched();
    return clone(updated);
  }

  async listCustomChecks(initiativeId: string): Promise<CustomCheck[]> {
    return [...this.customChecks.values()]
      .filter((check) => check.initiativeId === initiativeId)
      .map(clone)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async customCheckById(id: string): Promise<CustomCheck | null> {
    const check = this.customChecks.get(id);
    return check ? clone(check) : null;
  }

  async insertCustomCheck(check: CustomCheck): Promise<CustomCheck> {
    this.customChecks.set(check.id, clone(check));
    this.touched();
    return clone(check);
  }

  async updateCustomCheck(
    id: string,
    patch: Partial<Pick<CustomCheck, 'isCompleted' | 'completedBy' | 'completedAt' | 'isRemoved' | 'removedBy' | 'removedAt'>>,
  ): Promise<CustomCheck> {
    const current = this.customChecks.get(id);
    if (!current) throw new Error(`Casilla no encontrada: ${id}`);
    const updated: CustomCheck = { ...current, ...patch };
    this.customChecks.set(id, updated);
    this.touched();
    return clone(updated);
  }

  // --- Dependencias ----------------------------------------------------------------

  async listDependencies(initiativeId?: string): Promise<Dependency[]> {
    return [...this.dependencies.values()]
      .filter((dependency) => initiativeId === undefined || dependency.initiativeId === initiativeId)
      .map(clone)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async dependencyById(id: string): Promise<Dependency | null> {
    const dependency = this.dependencies.get(id);
    return dependency ? clone(dependency) : null;
  }

  async listAttachments(initiativeId?: string): Promise<Attachment[]> {
    return [...this.attachments.values()]
      .filter((attachment) => !initiativeId || attachment.initiativeId === initiativeId)
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      .map(clone);
  }

  async attachmentById(id: string): Promise<Attachment | null> {
    const attachment = this.attachments.get(id);
    return attachment ? clone(attachment) : null;
  }

  async insertAttachment(attachment: Attachment): Promise<Attachment> {
    this.attachments.set(attachment.id, clone(attachment));
    this.touched();
    return clone(attachment);
  }

  async markAttachmentRemoved(id: string, removedBy: string, removedAt: string): Promise<Attachment> {
    const current = this.attachments.get(id);
    if (!current) throw new Error(`Documento no encontrado: ${id}`);
    const updated: Attachment = { ...current, isRemoved: true, removedBy, removedAt };
    this.attachments.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async listDocuments(): Promise<LibraryDocument[]> {
    return [...this.documents.values()].sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt)).map(clone);
  }

  async documentById(id: string): Promise<LibraryDocument | null> {
    const document = this.documents.get(id);
    return document ? clone(document) : null;
  }

  async insertDocument(document: LibraryDocument): Promise<LibraryDocument> {
    this.documents.set(document.id, clone(document));
    this.touched();
    return clone(document);
  }

  async markDocumentRemoved(id: string, removedBy: string, removedAt: string): Promise<LibraryDocument> {
    const current = this.documents.get(id);
    if (!current) throw new Error(`Documento no encontrado: ${id}`);
    const updated: LibraryDocument = { ...current, isRemoved: true, removedBy, removedAt };
    this.documents.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async listApiTokens(userId: string): Promise<ApiToken[]> {
    return [...this.apiTokens.values()]
      .filter((token) => token.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(clone);
  }

  async apiTokenById(id: string): Promise<ApiToken | null> {
    const token = this.apiTokens.get(id);
    return token ? clone(token) : null;
  }

  async apiTokenByHash(tokenHash: string): Promise<ApiToken | null> {
    const token = [...this.apiTokens.values()].find((candidate) => candidate.tokenHash === tokenHash);
    return token ? clone(token) : null;
  }

  async insertApiToken(token: ApiToken): Promise<ApiToken> {
    this.apiTokens.set(token.id, clone(token));
    this.touched();
    return clone(token);
  }

  async revokeApiToken(id: string, revokedAt: string): Promise<ApiToken> {
    const current = this.apiTokens.get(id);
    if (!current) throw new Error(`Token no encontrado: ${id}`);
    const updated: ApiToken = { ...current, revokedAt: current.revokedAt ?? revokedAt };
    this.apiTokens.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async touchApiToken(id: string, usedAt: string): Promise<void> {
    const current = this.apiTokens.get(id);
    if (!current) return;
    this.apiTokens.set(id, { ...current, lastUsedAt: usedAt });
    this.touched();
  }

  async listAreaLinks(): Promise<AreaLink[]> {
    return [...this.areaLinks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(clone);
  }

  async areaLinkById(id: string): Promise<AreaLink | null> {
    const link = this.areaLinks.get(id);
    return link ? clone(link) : null;
  }

  async insertAreaLink(link: AreaLink): Promise<AreaLink> {
    this.areaLinks.set(link.id, clone(link));
    this.touched();
    return clone(link);
  }

  async markAreaLinkRemoved(id: string, removedBy: string, removedAt: string): Promise<AreaLink> {
    const current = this.areaLinks.get(id);
    if (!current) throw new Error(`Enlace no encontrado: ${id}`);
    const updated: AreaLink = { ...current, isRemoved: true, removedBy, removedAt };
    this.areaLinks.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async listDeptTasks(): Promise<DeptTask[]> {
    return [...this.deptTasks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(clone);
  }

  async deptTaskById(id: string): Promise<DeptTask | null> {
    const task = this.deptTasks.get(id);
    return task ? clone(task) : null;
  }

  async insertDeptTask(task: DeptTask): Promise<DeptTask> {
    this.deptTasks.set(task.id, clone(task));
    this.touched();
    return clone(task);
  }

  async updateDeptTask(id: string, patch: DeptTaskPatch): Promise<DeptTask> {
    const current = this.deptTasks.get(id);
    if (!current) throw new Error(`Tarea no encontrada: ${id}`);
    const updated: DeptTask = { ...current, ...clone(patch) };
    this.deptTasks.set(id, updated);
    this.touched();
    return clone(updated);
  }

  // --- Confirmación de lectura de tareas (spec 003) ----------------------------------

  async listDeptTaskReads(taskId?: string): Promise<DeptTaskReadCycle[]> {
    return this.deptTaskReads.filter((cycle) => taskId === undefined || cycle.taskId === taskId).map(clone);
  }

  async openDeptTaskRead(cycle: DeptTaskReadCycle): Promise<DeptTaskReadCycle> {
    // Igual que `dept_task_reads_open_idx`: como mucho un ciclo abierto por tarea.
    if (this.deptTaskReads.some((item) => item.taskId === cycle.taskId && item.closedAt === null)) {
      throw new Error(`La tarea ${cycle.taskId} ya tiene un ciclo de lectura abierto`);
    }
    this.deptTaskReads.push(clone(cycle));
    this.touched();
    return clone(cycle);
  }

  async updateDeptTaskRead(
    id: string,
    patch: Partial<Pick<DeptTaskReadCycle, 'readAt' | 'readSource' | 'resolvedAt' | 'closedAt'>>,
    guard?: { unread: true },
  ): Promise<DeptTaskReadCycle | null> {
    const index = this.deptTaskReads.findIndex((cycle) => cycle.id === id);
    const current = this.deptTaskReads[index];
    if (!current) throw new Error(`Ciclo de lectura no encontrado: ${id}`);
    if (guard?.unread && current.readAt !== null) return null;
    const updated: DeptTaskReadCycle = { ...current, ...patch };
    this.deptTaskReads[index] = updated;
    this.touched();
    return clone(updated);
  }

  // --- Notas de seguimiento de tareas (spec 006) -------------------------------------

  async listDeptTaskNotes(taskId?: string): Promise<DeptTaskNote[]> {
    return [...this.deptTaskNotes.values()]
      .filter((note) => taskId === undefined || note.taskId === taskId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(clone);
  }

  async deptTaskNoteById(id: string): Promise<DeptTaskNote | null> {
    const note = this.deptTaskNotes.get(id);
    return note ? clone(note) : null;
  }

  async listDeptTaskNoteRevisions(noteId: string): Promise<DeptTaskNoteRevision[]> {
    return this.deptTaskNoteRevisions
      .filter((revision) => revision.noteId === noteId)
      .sort((a, b) => a.version - b.version)
      .map(clone);
  }

  async insertDeptTaskNote(note: DeptTaskNote): Promise<DeptTaskNote> {
    if (this.deptTaskNotes.has(note.id)) throw new Error(`La nota ${note.id} ya existe`);
    this.deptTaskNotes.set(note.id, clone(note));
    this.touched();
    return clone(note);
  }

  async editDeptTaskNote(
    id: string,
    expectedVersion: number,
    patch: Pick<DeptTaskNote, 'kind' | 'body' | 'editedAt' | 'editedBy'>,
    revision: DeptTaskNoteRevision,
  ): Promise<DeptTaskNote | null> {
    // Comprobación y escritura sin `await` intermedio: equivale al UPDATE condicional.
    const current = this.deptTaskNotes.get(id);
    if (!current || current.isRemoved || current.version !== expectedVersion) return null;
    if (this.deptTaskNoteRevisions.some((item) => item.noteId === id && item.version === revision.version)) return null;
    const updated: DeptTaskNote = { ...current, ...patch, version: current.version + 1 };
    this.deptTaskNoteRevisions.push(clone(revision));
    this.deptTaskNotes.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async removeDeptTaskNote(id: string, removedBy: string, removedAt: string): Promise<DeptTaskNote | null> {
    const current = this.deptTaskNotes.get(id);
    if (!current || current.isRemoved) return null;
    const updated: DeptTaskNote = { ...current, isRemoved: true, removedBy, removedAt };
    this.deptTaskNotes.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async listSprints(): Promise<Sprint[]> {
    return [...this.sprints.values()].sort((a, b) => b.startDate.localeCompare(a.startDate)).map(clone);
  }

  async sprintById(id: string): Promise<Sprint | null> {
    const sprint = this.sprints.get(id);
    return sprint ? clone(sprint) : null;
  }

  async insertSprint(sprint: Sprint): Promise<Sprint> {
    this.sprints.set(sprint.id, clone(sprint));
    this.touched();
    return clone(sprint);
  }

  async updateSprint(id: string, patch: SprintPatch): Promise<Sprint> {
    const current = this.sprints.get(id);
    if (!current) throw new Error(`Sprint no encontrado: ${id}`);
    const updated: Sprint = { ...current, ...patch };
    this.sprints.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async listDocumentShares(documentId?: string): Promise<DocumentShare[]> {
    return [...this.documentShares.values()]
      .filter((share) => !documentId || share.documentId === documentId)
      .sort((a, b) => a.sharedAt.localeCompare(b.sharedAt))
      .map(clone);
  }

  async insertDocumentShare(share: DocumentShare): Promise<DocumentShare> {
    this.documentShares.set(share.id, clone(share));
    this.touched();
    return clone(share);
  }

  async deleteDocumentShare(id: string): Promise<void> {
    this.documentShares.delete(id);
    this.touched();
  }

  // --- Ideas / Backlog de producto ----------------------------------------------

  async listIdeas(): Promise<ProductIdea[]> {
    return [...this.ideas.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(clone);
  }

  async ideaById(id: string): Promise<ProductIdea | null> {
    const idea = this.ideas.get(id);
    return idea ? clone(idea) : null;
  }

  async insertIdea(idea: ProductIdea): Promise<ProductIdea> {
    if (this.ideas.has(idea.id)) throw new Error(`Idea duplicada: ${idea.id}`);
    this.ideas.set(idea.id, clone(idea));
    this.touched();
    return clone(idea);
  }

  async transitionIdea(id: string, from: IdeaStatus, patch: IdeaTransitionPatch): Promise<ProductIdea | null> {
    const current = this.ideas.get(id);
    if (!current) throw new Error(`Idea no encontrada: ${id}`);
    if (current.status !== from) return null;
    if (patch.promotedInitiativeId !== undefined && current.promotedInitiativeId !== null) return null;
    const updated: ProductIdea = { ...current, ...clone(patch) };
    this.ideas.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async listIdeaComments(ideaId?: string): Promise<ProductIdeaComment[]> {
    return this.ideaComments.filter((comment) => !ideaId || comment.ideaId === ideaId).map(clone);
  }

  async insertIdeaComment(comment: ProductIdeaComment): Promise<ProductIdeaComment> {
    this.ideaComments.push(clone(comment));
    this.touched();
    return clone(comment);
  }

  async listIdeaSupports(ideaId?: string): Promise<ProductIdeaSupport[]> {
    return [...this.ideaSupports.values()].filter((support) => !ideaId || support.ideaId === ideaId).map(clone);
  }

  async setIdeaSupport(support: ProductIdeaSupport): Promise<ProductIdeaSupport> {
    this.ideaSupports.set(ideaSupportKey(support.ideaId, support.userId), clone(support));
    this.touched();
    return clone(support);
  }

  async listFeedback(): Promise<FeedbackItem[]> {
    return [...this.feedback.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(clone);
  }

  async feedbackById(id: string): Promise<FeedbackItem | null> {
    const item = this.feedback.get(id);
    return item ? clone(item) : null;
  }

  async insertFeedback(item: FeedbackItem): Promise<FeedbackItem> {
    this.feedback.set(item.id, clone(item));
    this.touched();
    return clone(item);
  }

  async appendFeedbackImage(id: string, image: FeedbackImage): Promise<FeedbackItem> {
    const current = this.feedback.get(id);
    if (!current) throw new Error(`Feedback no encontrado: ${id}`);
    const updated: FeedbackItem = { ...current, images: [...(current.images ?? []), clone(image)] };
    this.feedback.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async updateFeedbackStatus(
    id: string,
    status: FeedbackStatus,
    updatedBy: string,
    updatedAt: string,
  ): Promise<FeedbackItem> {
    const current = this.feedback.get(id);
    if (!current) throw new Error(`Feedback no encontrado: ${id}`);
    const updated: FeedbackItem = { ...current, status, updatedBy, updatedAt };
    this.feedback.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async listPersonalSteps(initiativeId: string, userId: string): Promise<PersonalStep[]> {
    return [...this.personalSteps.values()]
      .filter((step) => step.initiativeId === initiativeId && step.userId === userId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(clone);
  }

  async personalStepById(id: string): Promise<PersonalStep | null> {
    const step = this.personalSteps.get(id);
    return step ? clone(step) : null;
  }

  async insertPersonalStep(step: PersonalStep): Promise<PersonalStep> {
    this.personalSteps.set(step.id, clone(step));
    this.touched();
    return clone(step);
  }

  async setPersonalStepDone(id: string, isDone: boolean): Promise<PersonalStep> {
    const current = this.personalSteps.get(id);
    if (!current) throw new Error(`Paso no encontrado: ${id}`);
    const updated: PersonalStep = { ...current, isDone };
    this.personalSteps.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async deletePersonalStep(id: string): Promise<void> {
    this.personalSteps.delete(id);
    this.touched();
  }

  async notificationPrefByUser(userId: string): Promise<NotificationPref | null> {
    const pref = this.notificationPrefs.get(userId);
    return pref ? clone(pref) : null;
  }

  async setNotificationPref(pref: NotificationPref): Promise<NotificationPref> {
    this.notificationPrefs.set(pref.userId, clone(pref));
    this.touched();
    return clone(pref);
  }

  async listDepartmentNotificationSettings(): Promise<DepartmentNotificationSetting[]> {
    return [...this.departmentNotificationSettings.values()].map(clone);
  }

  async setDepartmentNotificationSetting(setting: DepartmentNotificationSetting): Promise<DepartmentNotificationSetting> {
    this.departmentNotificationSettings.set(setting.department, clone(setting));
    this.touched();
    return clone(setting);
  }

  async insertDependency(dependency: Dependency): Promise<Dependency> {
    this.dependencies.set(dependency.id, clone(dependency));
    this.touched();
    return clone(dependency);
  }

  async updateDependency(
    id: string,
    patch: Partial<Pick<Dependency, 'status' | 'resolutionNotes' | 'resolvedBy' | 'resolvedAt'>>,
  ): Promise<Dependency> {
    const current = this.dependencies.get(id);
    if (!current) throw new Error(`Dependencia no encontrada: ${id}`);
    const updated: Dependency = { ...current, ...patch };
    this.dependencies.set(id, updated);
    this.touched();
    return clone(updated);
  }

  // --- Peticiones entre áreas (spec 001 — Dependencias) ------------------------------

  async listDepartmentRequests(): Promise<DepartmentRequest[]> {
    return [...this.departmentRequests.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(clone);
  }

  async departmentRequestById(id: string): Promise<DepartmentRequest | null> {
    const request = this.departmentRequests.get(id);
    return request ? clone(request) : null;
  }

  async insertDepartmentRequest(request: DepartmentRequest): Promise<DepartmentRequest> {
    this.departmentRequests.set(request.id, clone(request));
    this.touched();
    return clone(request);
  }

  async updateDepartmentRequest(
    id: string,
    patch: Partial<
      Pick<DepartmentRequest, 'status' | 'assigneeId' | 'resolutionNotes' | 'resolvedBy' | 'resolvedAt' | 'updatedAt'>
    >,
  ): Promise<DepartmentRequest> {
    const current = this.departmentRequests.get(id);
    if (!current) throw new Error(`Petición no encontrada: ${id}`);
    const updated: DepartmentRequest = { ...current, ...patch };
    this.departmentRequests.set(id, updated);
    this.touched();
    return clone(updated);
  }

  async transitionDepartmentRequest(
    id: string,
    from: DepartmentRequestStatus,
    patch: Partial<
      Pick<DepartmentRequest, 'status' | 'assigneeId' | 'resolutionNotes' | 'resolvedBy' | 'resolvedAt' | 'updatedAt'>
    >,
    guard?: { targetUserId: string | null },
  ): Promise<DepartmentRequest | null> {
    const current = this.departmentRequests.get(id);
    if (!current) throw new Error(`Petición no encontrada: ${id}`);
    if (current.status !== from) return null;
    if (guard && current.targetUserId !== guard.targetUserId) return null;
    return this.updateDepartmentRequest(id, patch);
  }

  async reassignDepartmentRequest(
    id: string,
    expected: { status: DepartmentRequestStatus; targetUserId: string | null },
    patch: { targetUserId: string; assigneeId?: string; updatedAt: string },
  ): Promise<DepartmentRequest | null> {
    const current = this.departmentRequests.get(id);
    if (!current) throw new Error(`Petición no encontrada: ${id}`);
    if (current.status !== expected.status || current.targetUserId !== expected.targetUserId) return null;
    const updated: DepartmentRequest = { ...current, ...patch };
    this.departmentRequests.set(id, updated);
    this.touched();
    return clone(updated);
  }

  // --- Adjuntos y enlaces de peticiones (ampliación A) -------------------------------

  async listDepartmentRequestAttachments(requestId?: string): Promise<DepartmentRequestAttachment[]> {
    return [...this.departmentRequestAttachments.values()]
      .filter((item) => requestId === undefined || item.requestId === requestId)
      .sort((a, b) => a.addedAt.localeCompare(b.addedAt))
      .map(clone);
  }

  async departmentRequestAttachmentById(id: string): Promise<DepartmentRequestAttachment | null> {
    const item = this.departmentRequestAttachments.get(id);
    return item ? clone(item) : null;
  }

  async insertDepartmentRequestAttachment(item: DepartmentRequestAttachment): Promise<DepartmentRequestAttachment> {
    this.departmentRequestAttachments.set(item.id, clone(item));
    this.touched();
    return clone(item);
  }

  async markDepartmentRequestAttachmentRemoved(
    id: string,
    removedBy: string,
    removedAt: string,
  ): Promise<DepartmentRequestAttachment> {
    const current = this.departmentRequestAttachments.get(id);
    if (!current) throw new Error(`Adjunto no encontrado: ${id}`);
    const updated: DepartmentRequestAttachment = { ...current, isRemoved: true, removedBy, removedAt };
    this.departmentRequestAttachments.set(id, updated);
    this.touched();
    return clone(updated);
  }

  // --- Notificaciones push (spec 002) ------------------------------------------------

  async listActivePushSubscriptions(userIds: string[]): Promise<PushSubscriptionRecord[]> {
    if (userIds.length === 0) return [];
    const wanted = new Set(userIds);
    return [...this.pushSubscriptions.values()]
      .filter((sub) => sub.revokedAt === null && wanted.has(sub.userId))
      .map(clone);
  }

  async pushSubscriptionByEndpoint(endpoint: string): Promise<PushSubscriptionRecord | null> {
    const sub = this.pushSubscriptions.get(endpoint);
    return sub ? clone(sub) : null;
  }

  async upsertPushSubscription(sub: PushSubscriptionRecord): Promise<PushSubscriptionRecord> {
    const current = this.pushSubscriptions.get(sub.endpoint);
    const stored: PushSubscriptionRecord = current
      ? { ...current, userId: sub.userId, p256dh: sub.p256dh, auth: sub.auth, userAgent: sub.userAgent, revokedAt: null }
      : clone(sub);
    this.pushSubscriptions.set(sub.endpoint, stored);
    this.touched();
    return clone(stored);
  }

  async revokePushSubscription(endpoint: string, at: string): Promise<void> {
    const current = this.pushSubscriptions.get(endpoint);
    if (!current || current.revokedAt !== null) return;
    this.pushSubscriptions.set(endpoint, { ...current, revokedAt: at });
    this.touched();
  }

  async revokePushSubscriptionsForUser(userId: string, at: string, scrub: boolean): Promise<number> {
    let touched = 0;
    for (const [endpoint, sub] of [...this.pushSubscriptions.entries()]) {
      if (sub.userId !== userId) continue;
      const alreadyScrubbed = sub.endpoint.startsWith('anonymized:');
      if (sub.revokedAt !== null && (!scrub || alreadyScrubbed)) continue;
      const next: PushSubscriptionRecord = {
        ...sub,
        revokedAt: sub.revokedAt ?? at,
        ...(scrub ? { endpoint: `anonymized:${sub.id}`, p256dh: '', auth: '', userAgent: null } : {}),
      };
      this.pushSubscriptions.delete(endpoint);
      this.pushSubscriptions.set(next.endpoint, next);
      touched += 1;
    }
    if (touched > 0) this.touched();
    return touched;
  }

  async touchPushSubscription(endpoint: string, at: string): Promise<void> {
    const current = this.pushSubscriptions.get(endpoint);
    if (!current) return;
    this.pushSubscriptions.set(endpoint, { ...current, lastUsedAt: at });
    this.touched();
  }

  async insertSleRiskNotice(notice: SleRiskNotice): Promise<boolean> {
    const key = sleRiskNoticeKey(notice.initiativeId, notice.stageId);
    if (this.sleRiskNotices.has(key)) return false;
    this.sleRiskNotices.set(key, clone(notice));
    this.touched();
    return true;
  }

  // --- Caja negra --------------------------------------------------------------------

  async listActivityLog(initiativeId?: string): Promise<ActivityLogEntry[]> {
    return this.activityLog
      .filter((entry) => initiativeId === undefined || entry.initiativeId === initiativeId)
      .map(clone)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * Única vía de escritura del log. No hay update ni delete: la caja negra es
   * append-only por diseño (SEGURIDAD.md §6).
   */
  async appendActivityLog(entry: Omit<ActivityLogEntry, 'id'>): Promise<ActivityLogEntry> {
    const stored: ActivityLogEntry = Object.freeze({ ...clone(entry), id: randomUUID() });
    this.activityLog.push(stored);
    this.touched();
    return stored;
  }
}

function checklistValueKey(initiativeId: string, checklistId: string): string {
  return `${initiativeId}::${checklistId}`;
}

function stageSignoffKey(initiativeId: string, stageId: number, department: string): string {
  return `${initiativeId}::${stageId}::${department}`;
}

/** Guarda de las escrituras de la spec 005: sigue en esa fase y abierta. */
function isOpenInStage(initiative: Initiative, stageId: number): boolean {
  return initiative.currentStageId === stageId && !initiative.isArchived && !initiative.finalizedAt;
}

function ideaSupportKey(ideaId: string, userId: string): string {
  return `${ideaId}::${userId}`;
}

function sleRiskNoticeKey(initiativeId: string, stageId: number): string {
  return `${initiativeId}::${stageId}`;
}

/** Igual que la migración 09: las tareas de Tech sin clave reciben TEC-n por orden de creación. */
function backfillTechCodes(tasks: Map<string, DeptTask>): void {
  const pending = [...tasks.values()]
    .filter((task) => task.department === 'TECH' && !task.code)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  if (pending.length === 0) return;
  let top = Math.max(0, ...[...tasks.values()].map((task) => Number(/^TEC-(\d+)$/.exec(task.code ?? '')?.[1] ?? 0)));
  for (const task of pending) {
    top += 1;
    tasks.set(task.id, { ...task, code: `TEC-${top}` });
  }
}
