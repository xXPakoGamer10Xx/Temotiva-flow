import { describe, expect, it, vi } from 'vitest';
import {
  changeIdeaStatus,
  commentOnIdea,
  createIdea,
  getIdeasView,
  promoteIdea,
  setIdeaSupport,
} from './ideas';
import { STAGE_ID_BY_KEY } from '@/domain/workflow';
import { TEST_NOW, makeInitiative, makeTestStore, makeUser, sessionOf } from './test-utils';

/** Ideas / Backlog de producto (feedback del buzón, Sete). */
function setup() {
  const productLead = makeUser({ departments: ['PRODUCT'], role: 'LEAD' });
  const productMember = makeUser({ departments: ['PRODUCT'], role: 'MEMBER' });
  const legalLead = makeUser({ departments: ['LEGAL'], role: 'LEAD' });
  const techMember = makeUser({ departments: ['TECH'], role: 'MEMBER' });
  const techLead = makeUser({ departments: ['TECH'], role: 'LEAD' });
  const psychLead = makeUser({ departments: ['PSYCHOLOGY'], role: 'LEAD' });
  const boss = makeUser({ departments: ['HR'], role: 'EXECUTIVE' });
  const ctx = makeTestStore(
    [makeInitiative()],
    [productLead, productMember, legalLead, techMember, techLead, psychLead, boss],
  );
  return { ...ctx, productLead, productMember, legalLead, techMember, techLead, psychLead, boss };
}

type Setup = ReturnType<typeof setup>;

const IDEA = {
  title: 'Recordatorios de sesión por WhatsApp',
  description: 'Enviar un recordatorio 24 h antes de cada sesión para reducir ausencias.',
  proposingDepartment: 'PRODUCT' as const,
  expectedImpact: 'HIGH' as const,
  now: TEST_NOW,
};

const propose = (s: Setup, user = s.productMember) => createIdea(s.store, sessionOf(user), IDEA);

async function approved(s: Setup) {
  const idea = await propose(s);
  await changeIdeaStatus(s.store, sessionOf(s.productLead), { ideaId: idea.id, status: 'APPROVED', now: TEST_NOW });
  return idea;
}

describe('ideas: proponer', () => {
  it('cualquiera propone para sus áreas; para otra, solo Dirección', async () => {
    const s = setup();
    const idea = await propose(s);
    expect(idea).toMatchObject({ status: 'NEW', proposingDepartment: 'PRODUCT', promotedInitiativeId: null });

    await expect(
      createIdea(s.store, sessionOf(s.techMember), { ...IDEA, proposingDepartment: 'LEGAL' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await createIdea(s.store, sessionOf(s.boss), { ...IDEA, proposingDepartment: 'LEGAL' })).proposingDepartment).toBe(
      'LEGAL',
    );
  });

  it('valida título, descripción e impacto con los límites de una iniciativa', async () => {
    const s = setup();
    await expect(createIdea(s.store, sessionOf(s.productMember), { ...IDEA, title: 'Corta' })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    await expect(createIdea(s.store, sessionOf(s.productMember), { ...IDEA, description: 'Muy breve' })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    await expect(
      createIdea(s.store, sessionOf(s.productMember), { ...IDEA, expectedImpact: 'HUGE' as never }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});

describe('ideas: madurar', () => {
  it('un MEMBER o el LEAD de otra área (salvo Producto y Psicología) no cambian el estado', async () => {
    const s = setup();
    const idea = await propose(s);
    for (const user of [s.productMember, s.legalLead, s.techMember]) {
      await expect(
        changeIdeaStatus(s.store, sessionOf(user), { ideaId: idea.id, status: 'EVALUATING' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    expect((await changeIdeaStatus(s.store, sessionOf(s.productLead), { ideaId: idea.id, status: 'EVALUATING' })).status).toBe(
      'EVALUATING',
    );
    expect((await changeIdeaStatus(s.store, sessionOf(s.boss), { ideaId: idea.id, status: 'APPROVED' })).status).toBe('APPROVED');
  });

  it('al cajón con motivo opcional, se puede rescatar, y nunca a PROMOTED a mano', async () => {
    const s = setup();
    const idea = await propose(s);
    const shelved = await changeIdeaStatus(s.store, sessionOf(s.productLead), {
      ideaId: idea.id,
      status: 'SHELVED',
      reason: 'No encaja en el roadmap de este trimestre.',
    });
    expect(shelved).toMatchObject({ status: 'SHELVED', statusReason: 'No encaja en el roadmap de este trimestre.' });
    expect((await changeIdeaStatus(s.store, sessionOf(s.productLead), { ideaId: idea.id, status: 'NEW' })).statusReason).toBeNull();
    await expect(
      changeIdeaStatus(s.store, sessionOf(s.productLead), { ideaId: idea.id, status: 'PROMOTED' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(
      changeIdeaStatus(s.store, sessionOf(s.productLead), { ideaId: idea.id, status: 'NEW' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('la transición es condicional: si otra petición cambió el estado, no se pisa', async () => {
    const s = setup();
    const idea = await propose(s);
    // Simula que entre la lectura y la escritura otra persona movió la idea.
    const original = s.store.transitionIdea.bind(s.store);
    vi.spyOn(s.store, 'transitionIdea').mockImplementationOnce(async (id, _from, patch) => original(id, 'EVALUATING', patch));
    await expect(
      changeIdeaStatus(s.store, sessionOf(s.productLead), { ideaId: idea.id, status: 'APPROVED' }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await s.store.ideaById(idea.id))?.status).toBe('NEW');
  });
});

describe('ideas: comentar y apoyar', () => {
  it('todo el equipo comenta y apoya; el apoyo es uno por persona y se puede retirar', async () => {
    const s = setup();
    const idea = await propose(s);
    await commentOnIdea(s.store, sessionOf(s.techMember), { ideaId: idea.id, body: 'Ojo con la API de WhatsApp Business.' });
    await commentOnIdea(s.store, sessionOf(s.legalLead), { ideaId: idea.id, body: 'Requiere consentimiento expreso (RGPD).' });

    await setIdeaSupport(s.store, sessionOf(s.techMember), { ideaId: idea.id, support: true });
    await setIdeaSupport(s.store, sessionOf(s.techMember), { ideaId: idea.id, support: true });
    await setIdeaSupport(s.store, sessionOf(s.legalLead), { ideaId: idea.id, support: true });
    await setIdeaSupport(s.store, sessionOf(s.legalLead), { ideaId: idea.id, support: false });

    const view = (await getIdeasView(s.store, sessionOf(s.techMember))).ideas[0];
    expect(view?.supportCount).toBe(1);
    expect(view?.supportedByMe).toBe(true);
    expect(view?.comments.map((comment) => comment.authorDepartment)).toEqual(['TECH', 'LEGAL']);
    expect(view?.canManage).toBe(false);
  });

  it('rechaza comentarios vacíos', async () => {
    const s = setup();
    const idea = await propose(s);
    await expect(commentOnIdea(s.store, sessionOf(s.techMember), { ideaId: idea.id, body: '  ' })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
  });

  it('la caja negra guarda ids y longitudes, nunca el texto del comentario', async () => {
    const s = setup();
    const idea = await propose(s);
    await commentOnIdea(s.store, sessionOf(s.techMember), { ideaId: idea.id, body: 'CENTINELA texto privado' });
    const log = JSON.stringify(await s.store.listActivityLog());
    expect(log).not.toContain('CENTINELA');
    expect(log).toContain('IDEA_COMMENTED');
  });
});

describe('ideas: enviar a Ideación (solo Producto, Psicología y Dirección)', () => {
  const PROMOTE = { priority: 'HIGH' as const, priorityReason: 'ROADMAP' as const, now: TEST_NOW };

  it.each([
    ['LEGAL', 'legalLead'],
    ['TECH', 'techLead'],
  ] as const)('un LEAD de %s madura su idea hasta Aprobada, pero no la envía a Ideación', async (department, who) => {
    const s = setup();
    const lead = s[who];
    const idea = await createIdea(s.store, sessionOf(lead), { ...IDEA, proposingDepartment: department });
    await changeIdeaStatus(s.store, sessionOf(lead), { ideaId: idea.id, status: 'EVALUATING' });
    await changeIdeaStatus(s.store, sessionOf(lead), { ideaId: idea.id, status: 'APPROVED' });

    await expect(promoteIdea(s.store, sessionOf(lead), { ideaId: idea.id, ...PROMOTE })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(await s.store.ideaById(idea.id)).toMatchObject({ status: 'APPROVED', promotedInitiativeId: null });

    const view = (await getIdeasView(s.store, sessionOf(lead))).ideas.find((item) => item.id === idea.id);
    expect(view).toMatchObject({ canManage: true, canPromote: false });
  });

  it.each(['productLead', 'psychLead', 'boss'] as const)('%s sí envía a Ideación una idea aprobada de otra área', async (who) => {
    const s = setup();
    const idea = await createIdea(s.store, sessionOf(s.legalLead), { ...IDEA, proposingDepartment: 'LEGAL' });
    await changeIdeaStatus(s.store, sessionOf(s.legalLead), { ideaId: idea.id, status: 'APPROVED' });

    const view = (await getIdeasView(s.store, sessionOf(s[who]))).ideas.find((item) => item.id === idea.id);
    expect(view?.canPromote).toBe(true);

    const initiative = await promoteIdea(s.store, sessionOf(s[who]), { ideaId: idea.id, ...PROMOTE });
    expect(initiative.currentStageId).toBe(STAGE_ID_BY_KEY.IDEATION);
    expect(await s.store.ideaById(idea.id)).toMatchObject({ status: 'PROMOTED', promotedInitiativeId: initiative.id });
  });

  it('los LEAD de Producto y Psicología también maduran ideas de otras áreas; otros LEAD no', async () => {
    const s = setup();
    const idea = await createIdea(s.store, sessionOf(s.legalLead), { ...IDEA, proposingDepartment: 'LEGAL' });
    expect((await changeIdeaStatus(s.store, sessionOf(s.psychLead), { ideaId: idea.id, status: 'EVALUATING' })).status).toBe(
      'EVALUATING',
    );
    expect((await changeIdeaStatus(s.store, sessionOf(s.productLead), { ideaId: idea.id, status: 'APPROVED' })).status).toBe(
      'APPROVED',
    );
    await expect(
      changeIdeaStatus(s.store, sessionOf(s.techLead), { ideaId: idea.id, status: 'SHELVED' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('un MEMBER de Producto no envía a Ideación', async () => {
    const s = setup();
    const idea = await approved(s);
    await expect(promoteIdea(s.store, sessionOf(s.productMember), { ideaId: idea.id, ...PROMOTE })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('ideas: promover a iniciativa', () => {
  it('solo una idea aprobada, y nunca un MEMBER ni el LEAD de otra área', async () => {
    const s = setup();
    const idea = await propose(s);
    const input = { ideaId: idea.id, priority: 'HIGH' as const, priorityReason: 'ROADMAP' as const, now: TEST_NOW };
    await expect(promoteIdea(s.store, sessionOf(s.productLead), input)).rejects.toMatchObject({ code: 'VALIDATION' });

    await changeIdeaStatus(s.store, sessionOf(s.productLead), { ideaId: idea.id, status: 'APPROVED' });
    await expect(promoteIdea(s.store, sessionOf(s.productMember), input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(promoteIdea(s.store, sessionOf(s.legalLead), input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('crea la iniciativa en la primera fase y enlaza ambos sentidos', async () => {
    const s = setup();
    const idea = await approved(s);

    const initiative = await promoteIdea(s.store, sessionOf(s.productLead), {
      ideaId: idea.id,
      priority: 'HIGH',
      priorityReason: 'ROADMAP',
      now: TEST_NOW,
    });

    expect(initiative).toMatchObject({
      title: IDEA.title,
      description: IDEA.description,
      priority: 'HIGH',
      priorityReason: 'ROADMAP',
      currentStageId: STAGE_ID_BY_KEY.IDEATION,
    });
    expect(await s.store.ideaById(idea.id)).toMatchObject({ status: 'PROMOTED', promotedInitiativeId: initiative.id });
    const promoted = (await s.store.listActivityLog()).find((entry) => entry.actionType === 'IDEA_PROMOTED');
    expect(promoted).toMatchObject({ initiativeId: initiative.id, newValue: { ideaId: idea.id } });

    // Ya es una iniciativa: ni se promueve otra vez ni admite más conversación.
    await expect(
      promoteIdea(s.store, sessionOf(s.productLead), { ideaId: idea.id, priority: 'HIGH', priorityReason: 'ROADMAP' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(commentOnIdea(s.store, sessionOf(s.techMember), { ideaId: idea.id, body: 'Tarde' })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    await expect(
      changeIdeaStatus(s.store, sessionOf(s.boss), { ideaId: idea.id, status: 'SHELVED' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('dos promociones a la vez crean una sola iniciativa', async () => {
    const s = setup();
    const idea = await approved(s);
    const before = (await s.store.listInitiatives()).length;
    const input = { ideaId: idea.id, priority: 'NORMAL' as const, priorityReason: 'ROADMAP' as const, now: TEST_NOW };

    const results = await Promise.allSettled([
      promoteIdea(s.store, sessionOf(s.productLead), input),
      promoteIdea(s.store, sessionOf(s.boss), input),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect((await s.store.listInitiatives()).length).toBe(before + 1);
  });

  it('si la iniciativa no se puede crear, la idea vuelve a «Aprobada»', async () => {
    const s = setup();
    const idea = await approved(s);
    vi.spyOn(s.store, 'insertInitiative').mockRejectedValueOnce(new Error('fallo de base de datos'));

    await expect(
      promoteIdea(s.store, sessionOf(s.productLead), { ideaId: idea.id, priority: 'HIGH', priorityReason: 'ROADMAP' }),
    ).rejects.toThrow('fallo de base de datos');
    expect(await s.store.ideaById(idea.id)).toMatchObject({ status: 'APPROVED', promotedInitiativeId: null });
  });

  it('si falla el enlace final tras crear la iniciativa, devuelve INVALID_STATE', async () => {
    const s = setup();
    const idea = await approved(s);
    const original = s.store.transitionIdea.bind(s.store);
    vi.spyOn(s.store, 'transitionIdea').mockImplementation(async (id, from, patch) => {
      if (patch.promotedInitiativeId) throw new Error('corte de red');
      return original(id, from, patch);
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      promoteIdea(s.store, sessionOf(s.productLead), { ideaId: idea.id, priority: 'HIGH', priorityReason: 'ROADMAP' }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });
});
