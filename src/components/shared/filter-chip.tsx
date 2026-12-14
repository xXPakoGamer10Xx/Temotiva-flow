'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Chip de filtro rápido con el mismo aspecto que los del tablero, para las
 * vistas que filtran en el cliente (tareas de área). Activo se pinta con su
 * tono; inactivo, como un botón fantasma.
 */
export function FilterChip({
  active,
  tone = 'accent',
  onClick,
  title,
  children,
}: {
  active: boolean;
  tone?: 'accent' | 'danger' | 'warning';
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  const activeTone = { accent: 'tone-accent', danger: 'tone-danger', warning: 'tone-warning' }[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
        active
          ? activeTone
          : 'border border-transparent text-fg-muted hover:border-border hover:bg-surface-2 hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}

export function FilterCount({ value }: { value: number }) {
  return <span className="tabular-nums opacity-60">{value}</span>;
}
