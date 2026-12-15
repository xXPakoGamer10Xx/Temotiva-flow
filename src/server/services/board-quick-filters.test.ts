import { describe, expect, it } from 'vitest';
import { getBoardView } from './views';
import { TEST_NOW, makeInitiative, makeTestStore, makeUser } from './test-utils';

const visibleIds = (columns: Awaited<ReturnType<typeof getBoardView>>): string[] =>
  columns.flatMap((column) => column.cards.map((card) => card.id)).sort();

/** Filtros rápidos pedidos en el buzón de feedback. */
describe('filtros rápidos del tablero', () => {
  it('Sin asignar deja solo las iniciativas sin persona asignada (Juan · Tech)', async () => {
    const someone = makeUser({ departments: ['LEGAL'], role: 'MEMBER' });
    const { store } = makeTestStore(
      [
        makeInitiative({ id: 'TEMO-601', currentAssigneeId: someone.id }),
        makeInitiative({ id: 'TEMO-602' }),
        makeInitiative({ id: 'TEMO-603', ownerDepartment: 'TECH' }),
      ],
      [someone],
    );

    const columns = await getBoardView(store, { now: TEST_NOW, filter: { unassigned: true } });

    expect(visibleIds(columns)).toEqual(['TEMO-602', 'TEMO-603']);
    // El WIP sigue describiendo la fase entera, no lo filtrado.
    expect(columns.reduce((total, column) => total + column.wipCount, 0)).toBe(3);
  });

  it('Prioritarias deja solo Alta y Crítica (Anda · Legal)', async () => {
    const { store } = makeTestStore([
      makeInitiative({ id: 'TEMO-611', priority: 'CRITICAL' }),
      makeInitiative({ id: 'TEMO-612', priority: 'HIGH' }),
      makeInitiative({ id: 'TEMO-613', priority: 'NORMAL' }),
      makeInitiative({ id: 'TEMO-614', priority: 'LOW' }),
    ]);

    const columns = await getBoardView(store, { now: TEST_NOW, filter: { urgent: true } });

    expect(visibleIds(columns)).toEqual(['TEMO-611', 'TEMO-612']);
  });

  it('los filtros rápidos se combinan entre sí', async () => {
    const someone = makeUser({ departments: ['LEGAL'], role: 'MEMBER' });
    const { store } = makeTestStore(
      [
        makeInitiative({ id: 'TEMO-621', priority: 'CRITICAL', currentAssigneeId: someone.id }),
        makeInitiative({ id: 'TEMO-622', priority: 'CRITICAL' }),
        makeInitiative({ id: 'TEMO-623', priority: 'NORMAL' }),
      ],
      [someone],
    );

    const columns = await getBoardView(store, { now: TEST_NOW, filter: { urgent: true, unassigned: true } });

    expect(visibleIds(columns)).toEqual(['TEMO-622']);
  });
});
