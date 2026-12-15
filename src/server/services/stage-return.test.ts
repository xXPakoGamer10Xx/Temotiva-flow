import { describe, expect, it } from 'vitest';
import type { StageKey } from '@/domain/enums';
import { STAGE_ID_BY_KEY } from '@/domain/workflow';
import { setManualStop } from './blocking';
import { evaluateGate } from './gate';
import { advanceStage, returnInitiativeToPreviousStage } from './initiatives';
import { getInitiativeDetail } from './views';
import {
  TEST_ADVANCE_NOTE,
  TEST_NOW,
  completeGate,
  makeInitiative,
  makeSession,
  makeTestStore,
  makeUser,
  sessionOf,
} from './test-utils';

const REASON = 'En QA apareció un fallo de consentimiento que obliga a revisar el diseño.';

/** Lleva TEMO-500 desde Viabilidad hasta `target`, cerrando cada compuerta como Dirección. */
async function setupAt(target: StageKey) {
  const boss = makeUser({ departments: ['PRODUCT'], role: 'EXECUTIVE' });
  const ctx = makeTestStore([makeInitiative({ currentAssigneeId: boss.id })], [boss]);
  const order: StageKey[] = ['FEASIBILITY', 'CO_DESIGN', 'READY', 'DEV', 'QA', 'PROD'];
  for (const key of order.slice(0, order.indexOf(target))) {
    await completeGate(ctx.store, 'TEMO-500', key, boss.id);
    const result = await advanceStage(ctx.store, sessionOf(boss), { initiativeId: 'TEMO-500', note: TEST_ADVANCE_NOTE });
    expect(result.status).toBe('ADVANCED');
  }
  return { ...ctx, boss };
}

const returnAs = (
  store: Awaited<ReturnType<typeof setupAt>>['store'],
  session: ReturnType<typeof sessionOf>,
  to: StageKey,
  reason = REASON,
) => returnInitiativeToPreviousStage(store, session, { initiativeId: 'TEMO-500', toStageId: STAGE_ID_BY_KEY[to], reason, now: TEST_NOW });

describe('devolver una iniciativa a una fase previa', () => {
  it.each(['CO_DESIGN', 'FEASIBILITY'] as const)('Dirección la devuelve de Desarrollo a %s y queda en la caja negra', async (to) => {
    const s = await setupAt('DEV');

    const { initiative } = await returnAs(s.store, sessionOf(s.boss), to);

    expect(initiative).toMatchObject({
      currentStageId: STAGE_ID_BY_KEY[to],
      ownerDepartment: to === 'CO_DESIGN' ? 'DESIGN' : 'LEGAL',
      currentAssigneeId: null,
      stageEnteredAt: TEST_NOW.toISOString(),
      blockedMsInStage: 0,
    });
    const event = (await s.store.listActivityLog()).find((entry) => entry.actionType === 'STAGE_RETURNED');
    expect(event).toMatchObject({
      userId: s.boss.id,
      fromStageId: STAGE_ID_BY_KEY.DEV,
      toStageId: STAGE_ID_BY_KEY[to],
      newValue: { stageKey: to, reason: REASON },
    });
    // Los avances anteriores siguen en la caja negra.
    expect((await s.store.listActivityLog()).filter((entry) => entry.actionType === 'STAGE_TRANSITION')).toHaveLength(3);
  });

  it('anula las aprobaciones de las fases reabiertas: al volver a avanzar se exigen de nuevo', async () => {
    const s = await setupAt('DEV');
    await returnAs(s.store, sessionOf(s.boss), 'CO_DESIGN');

    const initiative = await s.store.initiativeById('TEMO-500');
    const gate = await evaluateGate(s.store, initiative!);
    expect(gate.isComplete).toBe(false);
    const blocked = await advanceStage(s.store, sessionOf(s.boss), { initiativeId: 'TEMO-500', note: TEST_ADVANCE_NOTE });
    expect(blocked.status).toBe('GATE_BLOCKED');

    // Las de fases anteriores a la destino no se tocan; la instantánea de lo anulado queda en el log.
    const signoffs = await s.store.listStageSignoffs('TEMO-500');
    expect(signoffs.filter((row) => row.stageId === STAGE_ID_BY_KEY.FEASIBILITY).every((row) => row.isApproved)).toBe(true);
    expect(signoffs.filter((row) => row.stageId >= STAGE_ID_BY_KEY.CO_DESIGN).some((row) => row.isApproved)).toBe(false);
    const event = (await s.store.listActivityLog()).find((entry) => entry.actionType === 'STAGE_RETURNED');
    const reset = (event?.newValue as { resetSignoffs: { stageKey: string }[] }).resetSignoffs.map((item) => item.stageKey);
    expect(new Set(reset)).toEqual(new Set(['CO_DESIGN', 'READY']));

    // Cerrando de nuevo la compuerta, avanza con normalidad.
    await completeGate(s.store, 'TEMO-500', 'CO_DESIGN', s.boss.id);
    const advanced = await advanceStage(s.store, sessionOf(s.boss), { initiativeId: 'TEMO-500', note: TEST_ADVANCE_NOTE });
    expect(advanced.status).toBe('ADVANCED');
  });

  it('el historial muestra la devolución con su motivo', async () => {
    const s = await setupAt('DEV');
    await returnAs(s.store, sessionOf(s.boss), 'READY');
    const detail = await getInitiativeDetail(s.store, 'TEMO-500', { now: TEST_NOW });
    const returned = detail.history.find((block) => block.kind === 'RETURNED');
    expect(returned).toMatchObject({ stageId: STAGE_ID_BY_KEY.DEV, toStageName: 'Ready (DoR)', note: REASON });
    expect(detail.returnTargets.map((stage) => stage.id)).toEqual([
      STAGE_ID_BY_KEY.CO_DESIGN,
      STAGE_ID_BY_KEY.FEASIBILITY,
      STAGE_ID_BY_KEY.IDEATION,
    ]);
  });

  it('una parada vigente se conserva', async () => {
    const s = await setupAt('DEV');
    await setManualStop(s.store, sessionOf(s.boss), {
      initiativeId: 'TEMO-500',
      stopReason: 'BLOQUEO_TECNICO',
      description: 'Entorno de QA caído.',
    });
    const { initiative } = await returnAs(s.store, sessionOf(s.boss), 'CO_DESIGN');
    expect(initiative.isBlocked).toBe(true);
    expect(initiative.blockedSince).toBe(TEST_NOW.toISOString());
  });

  it.each([
    ['LEAD del área propietaria', makeSession('TECH', 'LEAD')],
    ['LEAD de otra área', makeSession('PRODUCT', 'LEAD')],
    ['MEMBER', makeSession('TECH', 'MEMBER')],
  ])('un %s recibe FORBIDDEN', async (_label, session) => {
    const s = await setupAt('DEV');
    await expect(returnAs(s.store, session, 'CO_DESIGN')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.store.initiativeById('TEMO-500'))?.currentStageId).toBe(STAGE_ID_BY_KEY.DEV);
  });

  it('no mueve hacia delante, ni a la misma fase, ni sin motivo suficiente', async () => {
    const s = await setupAt('CO_DESIGN');
    await expect(returnAs(s.store, sessionOf(s.boss), 'READY')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(returnAs(s.store, sessionOf(s.boss), 'CO_DESIGN')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(returnAs(s.store, sessionOf(s.boss), 'FEASIBILITY', 'Error')).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('no aplica en la primera fase, ni a una fase marcada No aplica, ni sobre una finalizada o archivada', async () => {
    const boss = makeUser({ departments: ['PRODUCT'], role: 'EXECUTIVE' });
    const { store } = makeTestStore(
      [
        makeInitiative({ id: 'TEMO-501', currentStageId: STAGE_ID_BY_KEY.IDEATION }),
        makeInitiative({ id: 'TEMO-502', currentStageId: STAGE_ID_BY_KEY.READY, skippedStageIds: [STAGE_ID_BY_KEY.CO_DESIGN] }),
        makeInitiative({ id: 'TEMO-503', currentStageId: STAGE_ID_BY_KEY.PROD, finalizedAt: TEST_NOW.toISOString() }),
        makeInitiative({ id: 'TEMO-504', currentStageId: STAGE_ID_BY_KEY.DEV, isArchived: true }),
      ],
      [boss],
    );
    const run = (initiativeId: string, to: StageKey) =>
      returnInitiativeToPreviousStage(store, sessionOf(boss), { initiativeId, toStageId: STAGE_ID_BY_KEY[to], reason: REASON });

    await expect(run('TEMO-501', 'IDEATION')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(run('TEMO-502', 'CO_DESIGN')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(run('TEMO-503', 'DEV')).rejects.toBeTruthy();
    await expect(run('TEMO-504', 'READY')).rejects.toBeTruthy();
    expect((await store.initiativeById('TEMO-503'))?.currentStageId).toBe(STAGE_ID_BY_KEY.PROD);
    expect((await store.initiativeById('TEMO-504'))?.currentStageId).toBe(STAGE_ID_BY_KEY.DEV);
  });

  it('conserva las aprobaciones y talla originales del historial tras devolver y volver a aprobar', async () => {
    const boss = makeUser({ departments: ['PRODUCT'], role: 'EXECUTIVE' });
    const otherLead = makeUser({ departments: ['TECH'], role: 'LEAD' });
    const { store } = makeTestStore([makeInitiative({ currentAssigneeId: boss.id })], [boss, otherLead]);

    // Primer paso por Viabilidad: Legal con nota y Tech con talla M.
    await completeGate(store, 'TEMO-500', 'FEASIBILITY', boss.id);
    await store.upsertStageSignoff(
      {
        initiativeId: 'TEMO-500',
        stageId: STAGE_ID_BY_KEY.FEASIBILITY,
        department: 'LEGAL',
        isApproved: true,
        approvedBy: boss.id,
        approvedAt: TEST_NOW.toISOString(),
        note: 'Validado consentimiento inicial.',
        noObservations: false,
        tshirtSize: null,
        updatedAt: TEST_NOW.toISOString(),
      },
      { expectedStageId: STAGE_ID_BY_KEY.FEASIBILITY },
    );
    const t1 = new Date(TEST_NOW.getTime() + 1000);
    await advanceStage(store, sessionOf(boss), { initiativeId: 'TEMO-500', note: TEST_ADVANCE_NOTE, now: t1 });
    await completeGate(store, 'TEMO-500', 'CO_DESIGN', boss.id);
    const t2 = new Date(TEST_NOW.getTime() + 2000);
    await advanceStage(store, sessionOf(boss), { initiativeId: 'TEMO-500', note: TEST_ADVANCE_NOTE, now: t2 });

    // Se devuelve a Viabilidad; el primer cierre debe conservar su talla M y aprobadores.
    const t3 = new Date(TEST_NOW.getTime() + 3000);
    await returnInitiativeToPreviousStage(store, sessionOf(boss), {
      initiativeId: 'TEMO-500',
      toStageId: STAGE_ID_BY_KEY.FEASIBILITY,
      reason: REASON,
      now: t3,
    });

    const detailAfterReturn = await getInitiativeDetail(store, 'TEMO-500', { now: t3 });
    const firstFeasibility = detailAfterReturn.history.find(
      (block) => block.kind === 'ADVANCED' && block.stageId === STAGE_ID_BY_KEY.FEASIBILITY,
    );
    expect(firstFeasibility?.tshirtSize).toBe('M');
    expect(firstFeasibility?.signoffs.every((s) => s.isApproved && s.isSatisfied)).toBe(true);
    expect(firstFeasibility?.signoffs.find((s) => s.department === 'LEGAL')?.hadNote).toBe(true);

    // Segundo paso por Viabilidad con otro aprobador de Tech y talla XL: no pisa el primer cierre.
    await completeGate(store, 'TEMO-500', 'FEASIBILITY', boss.id);
    await store.upsertStageSignoff(
      {
        initiativeId: 'TEMO-500',
        stageId: STAGE_ID_BY_KEY.FEASIBILITY,
        department: 'TECH',
        isApproved: true,
        approvedBy: otherLead.id,
        approvedAt: new Date(TEST_NOW.getTime() + 4000).toISOString(),
        note: null,
        noObservations: false,
        tshirtSize: 'XL',
        updatedAt: new Date(TEST_NOW.getTime() + 4000).toISOString(),
      },
      { expectedStageId: STAGE_ID_BY_KEY.FEASIBILITY },
    );
    const t5 = new Date(TEST_NOW.getTime() + 5000);
    await advanceStage(store, sessionOf(boss), { initiativeId: 'TEMO-500', note: TEST_ADVANCE_NOTE, now: t5 });

    const detailAfterSecond = await getInitiativeDetail(store, 'TEMO-500', { now: t5 });
    const feasibilityBlocks = detailAfterSecond.history.filter(
      (block) => block.kind === 'ADVANCED' && block.stageId === STAGE_ID_BY_KEY.FEASIBILITY,
    );
    expect(feasibilityBlocks).toHaveLength(2);
    expect(feasibilityBlocks[0]?.tshirtSize).toBe('M');
    expect(feasibilityBlocks[0]?.signoffs.find((s) => s.department === 'TECH')?.approvedBy?.id).toBe(boss.id);
    expect(feasibilityBlocks[1]?.tshirtSize).toBe('XL');
    expect(feasibilityBlocks[1]?.signoffs.find((s) => s.department === 'TECH')?.approvedBy?.id).toBe(otherLead.id);
  });

  it('limpia los avisos de SLE en riesgo de las fases reabiertas', async () => {
    const s = await setupAt('DEV');
    await s.store.insertSleRiskNotice({
      initiativeId: 'TEMO-500',
      stageId: STAGE_ID_BY_KEY.CO_DESIGN,
      notifiedAt: TEST_NOW.toISOString(),
    });
    // Antes de devolver ya existía el aviso.
    expect(
      await s.store.insertSleRiskNotice({
        initiativeId: 'TEMO-500',
        stageId: STAGE_ID_BY_KEY.CO_DESIGN,
        notifiedAt: TEST_NOW.toISOString(),
      }),
    ).toBe(false);

    await returnAs(s.store, sessionOf(s.boss), 'CO_DESIGN');

    // Al devolver a Diseño, se limpia su marca para poder volver a avisar si entra en riesgo.
    expect(
      await s.store.insertSleRiskNotice({
        initiativeId: 'TEMO-500',
        stageId: STAGE_ID_BY_KEY.CO_DESIGN,
        notifiedAt: TEST_NOW.toISOString(),
      }),
    ).toBe(true);
  });
});
