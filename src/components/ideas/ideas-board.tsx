'use client';

import * as React from 'react';
import type { Route } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, Lightbulb, MessageSquare, Plus, Rocket, Send, ThumbsUp } from 'lucide-react';
import { IDEA_IMPACTS, PRIORITY_LEVELS, PRIORITY_REASONS } from '@/domain/enums';
import type { Department, IdeaImpact, IdeaStatus, PriorityLevel, PriorityReason } from '@/domain/enums';
import { MANUAL_IDEA_STATUSES } from '@/domain/idea';
import {
  DEPARTMENT_LABELS,
  IDEA_IMPACT_LABELS,
  IDEA_STATUS_LABELS,
  PRIORITY_LABELS,
  PRIORITY_REASON_LABELS,
} from '@/domain/labels';
import {
  MAX_IDEA_COMMENT,
  MAX_IDEA_DESCRIPTION,
  MAX_IDEA_IMPACT_NOTES,
  MAX_IDEA_STATUS_REASON,
  MAX_IDEA_TITLE,
  MIN_IDEA_DESCRIPTION,
  MIN_IDEA_TITLE,
} from '@/domain/rules';
import {
  changeIdeaStatusAction,
  commentIdeaAction,
  createIdeaAction,
  promoteIdeaAction,
  setIdeaSupportAction,
} from '@/server/actions/ideas';
import type { IdeaView, IdeasPageView } from '@/server/services/ideas';
import { ActionError, useAction } from '@/lib/use-action';
import { cn, formatRelative } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge, Card, EmptyState, Input, Label, Select, Textarea } from '@/components/ui/primitives';
import { CharCounter } from '@/components/ui/char-counter';
import { DepartmentChip } from '@/components/shared/signals';
import { FilterChip, FilterCount } from '@/components/shared/filter-chip';

/**
 * Ideas / Backlog de producto (feedback del buzón, Sete): proponer, madurar,
 * comentar, apoyar y promover a iniciativa. Los permisos los decide el
 * servidor; aquí solo se ocultan los controles que no aplican.
 */

const STATUS_TONE: Record<IdeaStatus, 'neutral' | 'info' | 'success' | 'warning' | 'accent'> = {
  NEW: 'neutral',
  EVALUATING: 'info',
  APPROVED: 'success',
  SHELVED: 'warning',
  PROMOTED: 'accent',
};

const IMPACT_TONE: Record<IdeaImpact, 'neutral' | 'info' | 'accent'> = {
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'accent',
};

type Filter = 'OPEN' | IdeaStatus;

const FILTERS: Filter[] = ['OPEN', 'NEW', 'EVALUATING', 'APPROVED', 'SHELVED', 'PROMOTED'];

/** «En curso»: lo que aún madura (ni en el cajón ni convertido en iniciativa). */
const isInProgress = (idea: IdeaView): boolean => idea.status !== 'SHELVED' && idea.status !== 'PROMOTED';

export function IdeasBoard({ ideas, proposableDepartments }: IdeasPageView) {
  const [filter, setFilter] = React.useState<Filter>('OPEN');
  const [creating, setCreating] = React.useState(false);

  const countOf = (value: Filter): number =>
    value === 'OPEN' ? ideas.filter(isInProgress).length : ideas.filter((idea) => idea.status === value).length;

  // Las más apoyadas primero; a igualdad, la más reciente (el servidor ya las da así).
  const visible = ideas
    .filter((idea) => (filter === 'OPEN' ? isInProgress(idea) : idea.status === filter))
    .sort((a, b) => b.supportCount - a.supportCount);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label="Filtrar ideas por estado" className="flex flex-wrap items-center gap-1">
          {FILTERS.map((value) => (
            <FilterChip key={value} active={filter === value} onClick={() => setFilter(value)}>
              {value === 'OPEN' ? 'En curso' : IDEA_STATUS_LABELS[value]}
              <FilterCount value={countOf(value)} />
            </FilterChip>
          ))}
        </div>
        {proposableDepartments.length > 0 ? (
          <Button size="sm" className="ml-auto" onClick={() => setCreating(true)}>
            <Plus aria-hidden /> Nueva idea
          </Button>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title={ideas.length === 0 ? 'Aún no hay ideas' : 'Ninguna idea en este estado'}
          description={
            ideas.length === 0
              ? 'Propón la primera con «Nueva idea»: el equipo podrá comentarla y apoyarla antes de llevarla al tablero.'
              : 'Prueba con otro filtro.'
          }
        />
      ) : (
        <ul className="space-y-3">
          {visible.map((idea) => (
            <IdeaCard key={idea.id} idea={idea} />
          ))}
        </ul>
      )}

      {creating ? <CreateIdeaDialog departments={proposableDepartments} onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

function IdeaCard({ idea }: { idea: IdeaView }) {
  const support = useAction(setIdeaSupportAction);
  const status = useAction(changeIdeaStatusAction, { success: 'Estado de la idea actualizado' });
  const [showComments, setShowComments] = React.useState(false);
  const [shelving, setShelving] = React.useState(false);
  const [promoting, setPromoting] = React.useState(false);

  return (
    <li>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS_TONE[idea.status]}>{IDEA_STATUS_LABELS[idea.status]}</Badge>
          <Badge tone={IMPACT_TONE[idea.expectedImpact]}>{IDEA_IMPACT_LABELS[idea.expectedImpact]}</Badge>
          <DepartmentChip department={idea.proposingDepartment} />
          <span className="text-xs text-fg-muted">
            · {idea.isMine ? 'Tú' : idea.createdByName} · {formatRelative(idea.createdAt)}
          </span>
        </div>

        <div className="space-y-1.5">
          <h2 className="text-sm font-medium text-fg [overflow-wrap:anywhere]">{idea.title}</h2>
          <p className="whitespace-pre-wrap text-sm text-fg-muted [overflow-wrap:anywhere]">{idea.description}</p>
          {idea.impactNotes ? (
            <p className="whitespace-pre-wrap text-xs text-fg-muted [overflow-wrap:anywhere]">
              <span className="font-medium text-fg">Impacto esperado:</span> {idea.impactNotes}
            </p>
          ) : null}
        </div>

        {idea.statusReason ? (
          <p className="tone-neutral rounded-md px-2.5 py-1.5 text-xs [overflow-wrap:anywhere]">
            <span className="font-medium">Motivo:</span> {idea.statusReason}
          </p>
        ) : null}
        {idea.statusChangedByName && idea.statusChangedAt ? (
          <p className="text-xs text-fg-subtle">
            Estado cambiado por {idea.statusChangedByName} · {formatRelative(idea.statusChangedAt)}
          </p>
        ) : null}
        {idea.promotedInitiativeId ? (
          <Link
            href={`/board?iniciativa=${idea.promotedInitiativeId}` as Route}
            className="tone-accent inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium hover:underline"
          >
            <Rocket className="size-3.5" aria-hidden />
            Ahora es la iniciativa {idea.promotedInitiativeId}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
          <button
            type="button"
            disabled={!idea.isOpen || support.isPending}
            aria-pressed={idea.supportedByMe}
            onClick={() => support.run({ ideaId: idea.id, support: !idea.supportedByMe })}
            title={idea.supportedByMe ? 'Retirar mi apoyo' : 'Apoyar esta idea'}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
              idea.supportedByMe ? 'tone-accent' : 'border border-border text-fg-muted hover:bg-surface-2 hover:text-fg',
            )}
          >
            <ThumbsUp className="size-3.5" aria-hidden />
            {idea.supportedByMe ? 'Apoyada' : 'Apoyar'}
            <span className="tabular-nums opacity-70">{idea.supportCount}</span>
          </button>
          <button
            type="button"
            aria-expanded={showComments}
            onClick={() => setShowComments((current) => !current)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2 text-xs font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <MessageSquare className="size-3.5" aria-hidden />
            Comentarios
            <span className="tabular-nums opacity-70">{idea.comments.length}</span>
          </button>

          {idea.canManage ? (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Select
                aria-label={`Estado de «${idea.title}»`}
                className="h-7 text-xs sm:w-52"
                value={idea.status}
                disabled={status.isPending}
                onChange={(event) => {
                  const next = event.target.value as IdeaStatus;
                  // Al cajón, con motivo opcional; el resto se aplica directamente.
                  if (next === 'SHELVED') setShelving(true);
                  else status.run({ ideaId: idea.id, status: next });
                }}
              >
                {MANUAL_IDEA_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {IDEA_STATUS_LABELS[value]}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          {/* Ideación es de Producto y Psicología: solo sus LEAD o Dirección la envían. */}
          {idea.canPromote ? (
            <Button size="sm" className={idea.canManage ? undefined : 'ml-auto'} onClick={() => setPromoting(true)}>
              <Rocket aria-hidden /> Enviar a Ideación (tablero)
            </Button>
          ) : null}
        </div>
        {idea.status === 'APPROVED' && !idea.canPromote ? (
          <p className="text-xs text-fg-subtle">Lista para que Producto, Psicología o Dirección la envíen a Ideación.</p>
        ) : null}
        <ActionError message={support.error ?? status.error} />

        {showComments ? <CommentThread idea={idea} /> : null}
      </Card>

      {shelving ? <ShelveDialog idea={idea} onClose={() => setShelving(false)} /> : null}
      {promoting ? <PromoteDialog idea={idea} onClose={() => setPromoting(false)} /> : null}
    </li>
  );
}

function CommentThread({ idea }: { idea: IdeaView }) {
  const comment = useAction(commentIdeaAction);
  const [body, setBody] = React.useState('');

  return (
    <section aria-label={`Comentarios de «${idea.title}»`} className="space-y-2 rounded-md bg-surface-2 p-3">
      {idea.comments.length === 0 ? (
        <p className="text-xs text-fg-subtle">Sin comentarios todavía. Aporta alternativas técnicas, legales o de diseño.</p>
      ) : (
        <ul className="space-y-2">
          {idea.comments.map((item) => (
            <li key={item.id} className="space-y-0.5">
              <p className="text-xs text-fg-muted">
                <span className="font-medium text-fg">{item.authorName}</span>
                {item.authorDepartment ? ` · ${DEPARTMENT_LABELS[item.authorDepartment]}` : ''} ·{' '}
                {formatRelative(item.createdAt)}
              </p>
              <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{item.body}</p>
            </li>
          ))}
        </ul>
      )}
      {idea.isOpen ? (
        <form
          className="space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (body.trim().length < 2) return;
            comment.run({ ideaId: idea.id, body }, () => setBody(''));
          }}
        >
          <Label htmlFor={`idea-comment-${idea.id}`} className="sr-only">
            Tu comentario
          </Label>
          <Textarea
            id={`idea-comment-${idea.id}`}
            rows={2}
            value={body}
            maxLength={MAX_IDEA_COMMENT}
            placeholder="Una alternativa, un riesgo, una duda… Sin datos de pacientes."
            onChange={(event) => setBody(event.target.value)}
          />
          <ActionError message={comment.error} />
          <Button type="submit" size="sm" variant="outline" disabled={comment.isPending || body.trim().length < 2}>
            <Send aria-hidden /> Comentar
          </Button>
        </form>
      ) : (
        <p className="text-xs text-fg-subtle">La conversación sigue en su iniciativa.</p>
      )}
    </section>
  );
}

function CreateIdeaDialog({ departments, onClose }: { departments: Department[]; onClose: () => void }) {
  const create = useAction(createIdeaAction, { success: 'Idea propuesta' });
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [department, setDepartment] = React.useState<Department>(departments[0] ?? 'PRODUCT');
  const [impact, setImpact] = React.useState<IdeaImpact>('MEDIUM');
  const [impactNotes, setImpactNotes] = React.useState('');

  const ready = title.trim().length >= MIN_IDEA_TITLE && description.trim().length >= MIN_IDEA_DESCRIPTION;

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready) return;
            create.run(
              { title, description, proposingDepartment: department, expectedImpact: impact, impactNotes },
              onClose,
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Nueva idea</DialogTitle>
            <DialogDescription>
              Entra como «Nueva / En revisión». El equipo podrá comentarla y apoyarla antes de llevarla al tablero.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="idea-title">Título</Label>
              <Input id="idea-title" value={title} maxLength={MAX_IDEA_TITLE} onChange={(event) => setTitle(event.target.value)} />
              <p className="text-xs text-fg-subtle">Mínimo {MIN_IDEA_TITLE} caracteres.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="idea-description">Descripción</Label>
              <Textarea
                id="idea-description"
                rows={4}
                value={description}
                maxLength={MAX_IDEA_DESCRIPTION}
                className="max-h-60 overflow-y-auto field-sizing-content"
                aria-describedby="idea-description-count"
                placeholder="Qué problema resuelve y para quién. Sin datos de pacientes."
                onChange={(event) => setDescription(event.target.value)}
              />
              <CharCounter id="idea-description-count" value={description} max={MAX_IDEA_DESCRIPTION} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="idea-area">Área proponente</Label>
                <Select
                  id="idea-area"
                  value={department}
                  disabled={departments.length === 1}
                  onChange={(event) => setDepartment(event.target.value as Department)}
                >
                  {departments.map((value) => (
                    <option key={value} value={value}>
                      {DEPARTMENT_LABELS[value]}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="idea-impact">Impacto esperado</Label>
                <Select id="idea-impact" value={impact} onChange={(event) => setImpact(event.target.value as IdeaImpact)}>
                  {IDEA_IMPACTS.map((value) => (
                    <option key={value} value={value}>
                      {IDEA_IMPACT_LABELS[value]}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="idea-impact-notes">Detalle del impacto (opcional)</Label>
              <Textarea
                id="idea-impact-notes"
                rows={2}
                value={impactNotes}
                maxLength={MAX_IDEA_IMPACT_NOTES}
                placeholder="A quién beneficia y cuánto (p. ej. menos ausencias a sesión)."
                onChange={(event) => setImpactNotes(event.target.value)}
              />
            </div>
            <ActionError message={create.error} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!ready || create.isPending}>
              <Lightbulb aria-hidden /> Proponer idea
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ShelveDialog({ idea, onClose }: { idea: IdeaView; onClose: () => void }) {
  const status = useAction(changeIdeaStatusAction, { success: 'Idea guardada en el cajón' });
  const [reason, setReason] = React.useState('');

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            status.run({ ideaId: idea.id, status: 'SHELVED', reason: reason.trim() || null }, onClose);
          }}
        >
          <DialogHeader>
            <DialogTitle>Al cajón: «{idea.title}»</DialogTitle>
            <DialogDescription>Se descarta o se aparca. Podrás rescatarla más adelante.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-1.5">
            <Label htmlFor="idea-shelve-reason">Motivo (opcional)</Label>
            <Textarea
              id="idea-shelve-reason"
              rows={3}
              value={reason}
              maxLength={MAX_IDEA_STATUS_REASON}
              placeholder="Por qué no entra ahora."
              onChange={(event) => setReason(event.target.value)}
            />
            <ActionError message={status.error} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={status.isPending}>
              Guardar en el cajón
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PromoteDialog({ idea, onClose }: { idea: IdeaView; onClose: () => void }) {
  const router = useRouter();
  const promote = useAction(promoteIdeaAction, { success: 'Idea enviada a Ideación' });
  const [priority, setPriority] = React.useState<PriorityLevel>('NORMAL');
  const [reason, setReason] = React.useState<PriorityReason>('ROADMAP');

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            promote.run({ ideaId: idea.id, priority, priorityReason: reason }, (data) => {
              onClose();
              router.push(`/board?iniciativa=${data.initiativeId}` as Route);
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>Enviar a Ideación (tablero)</DialogTitle>
            <DialogDescription>
              Nace una iniciativa en Ideación con el título y la descripción de la idea. La idea queda enlazada a ella y deja
              de admitir comentarios.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <p className="tone-neutral rounded-md px-2.5 py-1.5 text-sm [overflow-wrap:anywhere]">{idea.title}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="promote-priority">Prioridad</Label>
                <Select
                  id="promote-priority"
                  value={priority}
                  onChange={(event) => setPriority(event.target.value as PriorityLevel)}
                >
                  {PRIORITY_LEVELS.map((value) => (
                    <option key={value} value={value}>
                      {PRIORITY_LABELS[value]}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="promote-reason">Motivo de la prioridad</Label>
                <Select
                  id="promote-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value as PriorityReason)}
                >
                  {PRIORITY_REASONS.map((value) => (
                    <option key={value} value={value}>
                      {PRIORITY_REASON_LABELS[value]}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <ActionError message={promote.error} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={promote.isPending}>
              <Rocket aria-hidden /> Crear iniciativa
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
