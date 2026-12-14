import { cookies } from 'next/headers';
import type { SessionContext } from '@/domain/types';
import { notificationsSeenCookie } from '@/lib/notifications-seen';
import { USER_ROLE_LABELS, departmentsLabel } from '@/domain/labels';
import { getDataStore } from '@/server/repositories';
import { getMyWork, getNotifications } from '@/server/services/views';
import { canManagePeople } from '@/server/services/rbac';
import { canSeeTechSprint } from '@/server/services/tech-sprint';
import { CommandCenter, type PaletteInitiative } from '@/components/command/command-center';
import { NewInitiativeDialog } from '@/components/initiative/new-initiative-dialog';
import { BulkArchiveDialog } from '@/components/initiative/bulk-archive-dialog';
import { WelcomeGuide } from '@/components/help/welcome-guide';
import { InstallAppHost } from '@/components/pwa/install-app';
import { MobileNav } from './mobile-nav';
import { Sidebar, type SidebarLink } from './sidebar';

/**
 * Marco de la aplicación: navegación lateral, barra para pantallas estrechas y
 * la capa de teclado (paleta de comandos y atajos), que necesita el índice de
 * iniciativas para poder saltar a cualquiera por su ID.
 */
export async function AppShell({
  session,
  children,
}: {
  session: SessionContext;
  children: React.ReactNode;
}) {
  const store = getDataStore();
  const [{ received }, myWork, initiatives, stages] = await Promise.all([
    getNotifications(store, session),
    getMyWork(store, session),
    store.listInitiatives(),
    store.listStages(),
  ]);

  // El badge cuenta lo que llegó después de la última vez que abriste la bandeja.
  const seenAt = (await cookies()).get(notificationsSeenCookie(session.userId))?.value;
  const unseenCount = received.filter((item) => !seenAt || item.dependency.createdAt > seenAt).length;

  const stageNames = new Map(stages.map((stage) => [stage.id, stage.name]));
  const paletteInitiatives: PaletteInitiative[] = initiatives.map((initiative) => ({
    id: initiative.id,
    title: initiative.title,
    // Spec 005: las finalizadas siguen localizables desde la paleta.
    stageName: initiative.finalizedAt ? 'Finalizada' : (stageNames.get(initiative.currentStageId) ?? '—'),
    ownerDepartment: initiative.ownerDepartment,
    isBlocked: initiative.isBlocked,
  }));

  const links: SidebarLink[] = [
    // Lo primero: lo que espera de mí. El badge cuenta solo eso, no lo asignado.
    { href: '/mi-trabajo', label: 'Mi trabajo', icon: 'mywork', shortcut: 'G M', badge: myWork.waiting.length },
    { href: '/tareas', label: 'Tareas', icon: 'tasks', shortcut: 'G T' },
    // Solo Tech y Dirección: para el resto la ruta responde 404.
    ...(canSeeTechSprint(session) ? [{ href: '/tech', label: 'Sprint Tech', icon: 'sprint' as const, shortcut: 'G S' }] : []),
    { href: '/dependencias', label: 'Dependencias', icon: 'dependencies' },
    { href: '/board', label: 'Tablero', icon: 'board', shortcut: 'G B' },
    // Feedback (Sete): las propuestas maduran aquí antes de entrar en el tablero.
    { href: '/ideas', label: 'Ideas / Backlog', icon: 'ideas', shortcut: 'G E' },
    { href: '/finalizadas', label: 'Finalizadas', icon: 'finalized', shortcut: 'G I' },
    { href: '/radar', label: 'Radar de esperas', icon: 'radar', shortcut: 'G R' },
    { href: '/executive', label: 'Dirección', icon: 'executive', shortcut: 'G D' },
    { href: '/notifications', label: 'Notificaciones', icon: 'notifications', badge: unseenCount },
    { href: '/documentos', label: 'Documentos', icon: 'documents', shortcut: 'G O' },
    { href: '/feedback', label: 'Feedback', icon: 'feedback', shortcut: 'G F' },
    { href: '/ayuda', label: 'Ayuda', icon: 'help', shortcut: 'G H' },
    // Los responsables también gestionan personas, solo que de sus áreas.
    ...(canManagePeople(session)
      ? [{ href: '/team', label: 'Equipo', icon: 'team' as const, shortcut: 'G A' }]
      : []),
  ];

  const user = {
    name: session.name,
    email: session.email,
    department: departmentsLabel(session.departments),
    departments: session.departments,
    role: USER_ROLE_LABELS[session.role],
  };

  return (
    // `relative` es el contenedor de los `sr-only` (position: absolute): sin él quedaban
    // anclados al documento, fuera del recorte de `overflow-hidden`, y dejaban arrastrar
    // la página por debajo del final del contenido.
    <div className="relative flex h-dvh overflow-hidden">
      <Sidebar links={links} user={user} />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <MobileNav links={links} user={user} />
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</main>
      </div>

      <NewInitiativeDialog
        departments={session.departments}
        role={session.role}
        stages={stages.map((stage) => ({ id: stage.id, name: stage.name, orderIndex: stage.orderIndex, defaultOwnerDepartment: stage.defaultOwnerDepartment }))}
      />
      <WelcomeGuide userId={session.userId} role={session.role} />
      {session.role === 'EXECUTIVE' ? <BulkArchiveDialog initiatives={paletteInitiatives} /> : null}
      <InstallAppHost />
      <CommandCenter
        initiatives={paletteInitiatives}
        canManagePeople={canManagePeople(session)}
        canSeeTechSprint={canSeeTechSprint(session)}
        canBulkArchive={session.role === 'EXECUTIVE'}
      />
    </div>
  );
}

/** Cabecera de página: título, una línea de contexto y las acciones de la vista. */
export function PageHeader({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-bg/85 backdrop-blur-sm">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-medium tracking-tight">{title}</h1>
          {description ? <p className="mt-0.5 text-xs text-fg-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}
