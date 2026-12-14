import { ChevronsUp, Flame } from 'lucide-react';
import type { PriorityLevel, PriorityReason } from '@/domain/enums';
import { PRIORITY_LABELS, PRIORITY_REASON_LABELS } from '@/domain/labels';
import { isUrgentPriority } from '@/domain/work-filters';
import { cn } from '@/lib/utils';

/**
 * Destacado de prioridad (feedback del buzón, Anda · Legal/DPO): Crítica en
 * rojo y Alta en ámbar, con franja, contorno y tinte en la tarjeta y una
 * etiqueta sólida en su cabecera. Normal y Baja no cambian.
 */

/** Clase de la tarjeta según su prioridad; la tarjeta debe ser `relative`. */
export function priorityHighlightClass(priority: PriorityLevel): string | undefined {
  if (priority === 'CRITICAL') return 'priority-critical';
  if (priority === 'HIGH') return 'priority-high';
  return undefined;
}

/**
 * Iconos lucide y no emoji: ⚠️ ya significa «avance excepcional» y 🚨 «solicitar
 * override» en el tablero (AGENTS.md §4.12), así que reusarlos confundiría.
 */
const URGENT_COPY: Partial<Record<PriorityLevel, { Icon: typeof Flame; label: string; tone: string }>> = {
  CRITICAL: { Icon: Flame, label: 'Crítica', tone: 'tone-danger-solid' },
  HIGH: { Icon: ChevronsUp, label: 'Alta prioridad', tone: 'tone-warning-solid' },
};

/**
 * Etiqueta de alto contraste para Alta y Crítica; `null` en el resto, para que
 * cada vista siga pintando su prioridad normal como hasta ahora.
 */
export function UrgentPriorityBadge({
  priority,
  reason,
  className,
}: {
  priority: PriorityLevel;
  /** Motivo de la prioridad (solo iniciativas): se muestra tras la etiqueta. */
  reason?: PriorityReason;
  className?: string;
}) {
  const copy = isUrgentPriority(priority) ? URGENT_COPY[priority] : undefined;
  if (!copy) return null;
  const title = `Prioridad ${PRIORITY_LABELS[priority]}${reason ? ` · ${PRIORITY_REASON_LABELS[reason]}` : ''}`;

  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide',
        copy.tone,
        className,
      )}
    >
      <copy.Icon className="size-3.5" aria-hidden />
      {copy.label}
      {reason ? <span className="font-normal normal-case tracking-normal opacity-85">· {PRIORITY_REASON_LABELS[reason]}</span> : null}
    </span>
  );
}
