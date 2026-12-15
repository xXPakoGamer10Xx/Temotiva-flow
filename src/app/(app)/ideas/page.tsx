import { requireSession } from '@/lib/session';
import { getDataStore } from '@/server/repositories';
import { getIdeasView } from '@/server/services/ideas';
import { PageHeader } from '@/components/layout/app-shell';
import { IdeasBoard } from '@/components/ideas/ideas-board';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Ideas / Backlog' };

/**
 * Ideas / Backlog de producto (feedback del buzón, Sete): propuestas que
 * maduran antes de entrar en el tablero. Todos proponen, comentan y apoyan; el
 * responsable del área proponente o Dirección las madura y las promueve.
 */
export default async function IdeasPage() {
  const session = await requireSession();
  const view = await getIdeasView(getDataStore(), session);

  return (
    <>
      <PageHeader
        title="Ideas / Backlog"
        description="Propuestas de producto que maduran aquí antes de convertirse en iniciativas del tablero."
      />
      <div className="scrollbar-slim flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <IdeasBoard {...view} />
        </div>
      </div>
    </>
  );
}
