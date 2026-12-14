'use client';

import * as React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import type { Route } from 'next';
import {
  ListTodo,
  GitPullRequest,
  Archive,
  Bell,
  CircleCheckBig,
  CircleHelp,
  CornerDownLeft,
  Download,
  Inbox,
  KanbanSquare,
  Lightbulb,
  FolderOpen,
  Handshake,
  MessageSquarePlus,
  Moon,
  Plus,
  Radar,
  Search,
  ShieldCheck,
  TrendingUp,
  UserRound,
} from 'lucide-react';
import type { Department } from '@/domain/enums';
import { DEPARTMENT_LABELS } from '@/domain/labels';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Badge, Kbd, SectionLabel } from '@/components/ui/primitives';
import { DepartmentDot } from '@/components/shared/signals';
import { SHORTCUTS } from './shortcuts';
import { useInstallMode } from '@/components/pwa/install-store';
import { cn } from '@/lib/utils';
import {
  UI_EVENTS,
  focusBoardFilter,
  isTypingTarget,
  openBulkArchive,
  openInstallApp,
  openNewInitiative,
  openShortcutsHelp,
  useUiEvent,
} from './command-bus';

export interface PaletteInitiative {
  id: string;
  title: string;
  stageName: string;
  ownerDepartment: Department;
  isBlocked: boolean;
}

interface Command {
  id: string;
  label: string;
  hint?: string;
  group: 'Iniciativas' | 'Ir a' | 'Acciones';
  icon?: React.ReactNode;
  keywords?: string;
  run: () => void;
}

/** Quita acentos y mayúsculas: buscar "diseno" tiene que encontrar "Diseño". */
function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/**
 * Paleta de comandos (⌘K) y atajos globales.
 *
 * Es la capa que convierte el tablero en herramienta de uso diario: saltar a
 * una iniciativa por su ID, cambiar de vista o abrir un alta sin tocar el ratón.
 */
export function CommandCenter({
  initiatives,
  canManagePeople,
  canSeeTechSprint = false,
  canBulkArchive = false,
}: {
  initiatives: PaletteInitiative[];
  canManagePeople: boolean;
  canSeeTechSprint?: boolean;
  canBulkArchive?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [open, setOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement>(null);

  const installMode = useInstallMode();

  useUiEvent(UI_EVENTS.openPalette, () => setOpen(true));
  useUiEvent(UI_EVENTS.openShortcuts, () => setShortcutsOpen(true));

  const go = React.useCallback(
    (href: string) => {
      setOpen(false);
      router.push(href as Route);
    },
    [router],
  );

  const commands = React.useMemo<Command[]>(() => {
    const views: Command[] = [
      {
        id: 'go-my-work',
        label: 'Mi trabajo',
        hint: 'G M',
        group: 'Ir a',
        icon: <Inbox className="size-3.5" />,
        keywords: 'lo que me toca mias pendientes inicio',
        run: () => go('/mi-trabajo'),
      },
      {
        id: 'view-mine',
        label: 'Tablero: mías',
        group: 'Ir a',
        icon: <KanbanSquare className="size-3.5" />,
        keywords: 'filtro asignadas a mi',
        run: () => go('/board?vista=mias'),
      },
      {
        id: 'view-waiting',
        label: 'Tablero: esperando de mí',
        group: 'Ir a',
        icon: <KanbanSquare className="size-3.5" />,
        keywords: 'filtro solicitudes compuerta pendientes',
        run: () => go('/board?vista=esperando'),
      },
      {
        id: 'view-blocked',
        label: 'Tablero: mis bloqueadas',
        group: 'Ir a',
        icon: <KanbanSquare className="size-3.5" />,
        keywords: 'filtro paradas bloqueadas',
        run: () => go('/board?vista=bloqueadas'),
      },
      {
        id: 'view-unassigned',
        label: 'Tablero: sin asignar',
        group: 'Ir a',
        icon: <KanbanSquare className="size-3.5" />,
        keywords: 'filtro libres nadie responsable tomar coger',
        run: () => go('/board?sinasignar=1'),
      },
      {
        id: 'view-urgent',
        label: 'Tablero: prioritarias',
        group: 'Ir a',
        icon: <KanbanSquare className="size-3.5" />,
        keywords: 'filtro urgentes critica alta prioridad',
        run: () => go('/board?prioritarias=1'),
      },
      {
        id: 'go-board',
        label: 'Tablero de flujo',
        hint: 'G B',
        group: 'Ir a',
        icon: <KanbanSquare className="size-3.5" />,
        run: () => go('/board'),
      },
      {
        id: 'go-ideas',
        label: 'Ideas / Backlog',
        hint: 'G E',
        group: 'Ir a',
        icon: <Lightbulb className="size-3.5" />,
        keywords: 'propuestas producto backlog votos apoyos cajon promover',
        run: () => go('/ideas'),
      },
      {
        id: 'go-finalized',
        label: 'Iniciativas finalizadas',
        hint: 'G I',
        group: 'Ir a',
        icon: <CircleCheckBig className="size-3.5" />,
        keywords: 'historico terminadas cerradas produccion entregadas',
        run: () => go('/finalizadas'),
      },
      {
        id: 'go-radar',
        label: 'Radar de esperas',
        hint: 'G R',
        group: 'Ir a',
        icon: <Radar className="size-3.5" />,
        run: () => go('/radar'),
      },
      {
        id: 'go-executive',
        label: 'Panel de dirección',
        hint: 'G D',
        group: 'Ir a',
        icon: <TrendingUp className="size-3.5" />,
        run: () => go('/executive'),
      },
      {
        id: 'go-notifications',
        label: 'Notificaciones',
        hint: 'G N',
        group: 'Ir a',
        icon: <Bell className="size-3.5" />,
        run: () => go('/notifications'),
      },
      {
        id: 'go-help',
        label: 'Ayuda y glosario',
        hint: 'G H',
        group: 'Ir a',
        icon: <CircleHelp className="size-3.5" />,
        keywords: 'ayuda glosario sle wip compuerta guía tutorial',
        run: () => go('/ayuda'),
      },
    ];

    views.push({
      id: 'go-tasks',
      label: 'Tareas del área',
      hint: 'G T',
      group: 'Ir a',
      icon: <ListTodo className="size-3.5" />,
      keywords: 'tareas pendientes equipo supervisor asignar por hacer en curso hecha',
      run: () => go('/tareas'),
    });

    if (canSeeTechSprint) {
      views.push({
        id: 'go-tech-sprint',
        label: 'Sprint de Tech',
        hint: 'G S',
        group: 'Ir a',
        icon: <GitPullRequest className="size-3.5" />,
        keywords: 'sprint tech desarrollo horas capacidad carga pull request github pr miércoles project manager',
        run: () => go('/tech'),
      });
    }

    views.push({
      id: 'go-dependencies',
      label: 'Dependencias',
      hint: 'G P',
      group: 'Ir a',
      icon: <Handshake className="size-3.5" />,
      keywords: 'peticiones buzón entre áreas pedir ayuda solicitudes ayuda 🆘 responder pendientes archivos enlaces',
      run: () => go('/dependencias'),
    });

    views.push({
      id: 'go-documents',
      label: 'Documentos',
      hint: 'G O',
      group: 'Ir a',
      icon: <FolderOpen className="size-3.5" />,
      keywords: 'archivos biblioteca pdf word subir compartir material enlaces google docs drive links',
      run: () => go('/documentos'),
    });

    views.push({
      id: 'go-feedback',
      label: 'Feedback',
      hint: 'G F',
      group: 'Ir a',
      icon: <MessageSquarePlus className="size-3.5" />,
      keywords: 'comentarios sugerencias mejoras app web plataforma',
      run: () => go('/feedback'),
    });

    views.push({
      id: 'go-account',
      label: 'Mi cuenta',
      group: 'Ir a',
      icon: <UserRound className="size-3.5" />,
      keywords: 'perfil nombre contraseña',
      run: () => go('/cuenta'),
    });

    if (canManagePeople) {
      views.push({
        id: 'go-team',
        label: 'Equipo y accesos',
        hint: 'G A',
        group: 'Ir a',
        icon: <ShieldCheck className="size-3.5" />,
        keywords: 'personas usuarios altas',
        run: () => go('/team'),
      });
    }

    const actions: Command[] = [
      {
        id: 'new-initiative',
        label: 'Nueva iniciativa',
        hint: 'C',
        group: 'Acciones',
        icon: <Plus className="size-3.5" />,
        keywords: 'crear alta',
        run: () => {
          setOpen(false);
          if (pathname !== '/board') router.push('/board');
          // Deja que la vista monte antes de pedirle que abra el formulario.
          window.setTimeout(openNewInitiative, pathname === '/board' ? 0 : 350);
        },
      },
      ...(canBulkArchive
        ? [
            {
              id: 'bulk-archive',
              label: 'Archivar iniciativas en bloque',
              group: 'Acciones' as const,
              icon: <Archive className="size-3.5" />,
              keywords: 'limpiar pruebas borrar archivar varias',
              run: () => {
                setOpen(false);
                openBulkArchive();
              },
            },
          ]
        : []),
      {
        id: 'toggle-theme',
        label: 'Cambiar el tema claro u oscuro',
        group: 'Acciones',
        icon: <Moon className="size-3.5" />,
        keywords: 'modo oscuro claro tema',
        run: () => {
          const next = !document.documentElement.classList.contains('dark');
          document.documentElement.classList.toggle('dark', next);
          try {
            localStorage.setItem('temotiva-theme', next ? 'dark' : 'light');
          } catch {
            // Almacenamiento bloqueado: el tema dura la sesión.
          }
          setOpen(false);
        },
      },
      // Spec 002: solo si este navegador permite instalar y aún no está instalada.
      ...(installMode === 'native' || installMode === 'ios'
        ? [
            {
              id: 'install-app',
              label: 'Descargar app',
              group: 'Acciones' as const,
              icon: <Download className="size-3.5" />,
              keywords: 'instalar pwa movil pantalla de inicio aplicacion descargar',
              run: () => {
                setOpen(false);
                openInstallApp();
              },
            },
          ]
        : []),
      {
        id: 'shortcuts',
        label: 'Ver los atajos de teclado',
        hint: '?',
        group: 'Acciones',
        icon: <CornerDownLeft className="size-3.5" />,
        keywords: 'ayuda teclado',
        run: () => {
          setOpen(false);
          setShortcutsOpen(true);
        },
      },
    ];

    const initiativeCommands: Command[] = initiatives.map((initiative) => ({
      id: `initiative-${initiative.id}`,
      label: initiative.title,
      hint: initiative.id,
      group: 'Iniciativas',
      icon: <DepartmentDot department={initiative.ownerDepartment} />,
      keywords: `${initiative.id} ${initiative.stageName} ${DEPARTMENT_LABELS[initiative.ownerDepartment]}`,
      run: () => {
        // Se conservan los filtros que ya hubiera puestos: abrir una ficha desde
        // la paleta no debería reescribir la vista que tienes montada.
        const next = new URLSearchParams(searchParams.toString());
        next.set('iniciativa', initiative.id);
        go(`${pathname === '/' ? '/board' : pathname}?${next.toString()}`);
      },
    }));

    return [...initiativeCommands, ...views, ...actions];
  }, [canBulkArchive, canManagePeople, canSeeTechSprint, go, initiatives, installMode, pathname, router, searchParams]);

  const results = React.useMemo(() => {
    const needle = normalize(query.trim());
    if (!needle) return commands.slice(0, 40);
    return commands
      .filter((command) => normalize(`${command.label} ${command.hint ?? ''} ${command.keywords ?? ''}`).includes(needle))
      .slice(0, 40);
  }, [commands, query]);

  const safeIndex = Math.min(activeIndex, Math.max(0, results.length - 1));

  // --- Atajos globales -------------------------------------------------------
  React.useEffect(() => {
    let pendingGo = 0;

    const onKeyDown = (event: KeyboardEvent): void => {
      const isPaletteCombo = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k';
      if (isPaletteCombo) {
        event.preventDefault();
        setOpen((current) => !current);
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;

      const key = event.key.toLowerCase();

      if (Date.now() - pendingGo < 1200) {
        const destination = { m: '/mi-trabajo', b: '/board', e: '/ideas', i: '/finalizadas', r: '/radar', d: '/executive', n: '/notifications', a: '/team', h: '/ayuda', f: '/feedback', o: '/documentos', t: '/tareas', p: '/dependencias', s: '/tech' }[key];
        pendingGo = 0;
        if (destination && (destination !== '/team' || canManagePeople) && (destination !== '/tech' || canSeeTechSprint)) {
          event.preventDefault();
          router.push(destination as Route);
          return;
        }
      }

      if (key === 'g') {
        pendingGo = Date.now();
        return;
      }
      if (key === 'c') {
        event.preventDefault();
        openNewInitiative();
        return;
      }
      if (key === '/') {
        event.preventDefault();
        focusBoardFilter();
        return;
      }
      if (event.key === '?') {
        event.preventDefault();
        openShortcutsHelp();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canManagePeople, canSeeTechSprint, router]);

  const onListKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % Math.max(1, results.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => (current - 1 + results.length) % Math.max(1, results.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      results[safeIndex]?.run();
    }
  };

  let lastGroup = '';

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setQuery('');
            setActiveIndex(0);
          }
        }}
      >
        <DialogContent hideClose className="top-[16%] w-[min(34rem,calc(100vw-2rem))] translate-y-0 p-0">
          <DialogTitle className="sr-only">Paleta de comandos</DialogTitle>
          <div className="flex items-center gap-2 border-b border-border px-3.5">
            <Search className="size-4 shrink-0 text-fg-subtle" />
            <input
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={onListKeyDown}
              placeholder="Busca una iniciativa, una vista o una acción…"
              aria-label="Buscar"
              role="combobox"
              aria-expanded="true"
              aria-controls="command-results"
              aria-autocomplete="list"
              aria-activedescendant={results[safeIndex] ? `command-${results[safeIndex].id}` : undefined}
              className="h-11 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-subtle"
            />
            <Kbd>Esc</Kbd>
          </div>

          <div
            ref={listRef}
            id="command-results"
            role="listbox"
            aria-label="Resultados"
            className="scrollbar-slim max-h-80 overflow-y-auto p-1.5"
          >
            {results.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-fg-muted">Nada coincide con «{query}».</p>
            ) : (
              results.map((command, index) => {
                const showGroup = command.group !== lastGroup;
                lastGroup = command.group;

                return (
                  <React.Fragment key={command.id}>
                    {showGroup ? <SectionLabel className="px-2 pb-1 pt-2">{command.group}</SectionLabel> : null}
                    <button
                      type="button"
                      id={`command-${command.id}`}
                      role="option"
                      aria-selected={index === safeIndex}
                      tabIndex={-1}
                      onClick={command.run}
                      onMouseEnter={() => setActiveIndex(index)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
                        index === safeIndex ? 'bg-surface-2 text-fg' : 'text-fg-muted hover:bg-surface-2/60',
                      )}
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center text-fg-subtle">
                        {command.icon}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{command.label}</span>
                      {command.hint ? (
                        <span className="shrink-0 font-mono text-xs text-fg-subtle">{command.hint}</span>
                      ) : null}
                    </button>
                  </React.Fragment>
                );
              })
            )}
          </div>

          <div className="flex items-center gap-3 border-t border-border px-3.5 py-2 text-xs text-fg-subtle">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> moverse
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> abrir
            </span>
            <span className="ml-auto flex items-center gap-1">
              <Kbd>?</Kbd> atajos
            </span>
          </div>
        </DialogContent>
      </Dialog>

      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </>
  );
}

function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(26rem,calc(100vw-2rem))]">
        <div className="border-b border-border px-5 py-3.5">
          <DialogTitle>Atajos de teclado</DialogTitle>
        </div>
        <div className="p-2">
          {SHORTCUTS.map((shortcut) => (
            <div
              key={shortcut.label}
              className="flex items-center justify-between gap-4 rounded-md px-3 py-1.5 text-sm"
            >
              <span className="text-fg-muted">{shortcut.label}</span>
              <span className="flex shrink-0 items-center gap-1">
                {shortcut.keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </span>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-2.5">
          <Badge tone="neutral">Los atajos de una tecla se desactivan mientras escribes en un campo</Badge>
          <Link href="/ayuda" onClick={() => onOpenChange(false)} className="text-xs font-medium text-accent-text hover:underline">
            Abrir la ayuda
          </Link>
        </div>
      </DialogContent>
    </Dialog>
  );
}
