import { describe, expect, it } from 'vitest';
import { MAX_IDEA_COMMENT, MAX_IDEA_TITLE } from '@/domain/rules';
import { commentIdeaSchema, createIdeaSchema, promoteIdeaSchema } from './ideas-schemas';

const VALID = {
  title: 'Recordatorios de sesión',
  description: 'Enviar un recordatorio 24 h antes de cada sesión.',
  proposingDepartment: 'PRODUCT',
  expectedImpact: 'MEDIUM',
};

describe('esquemas de ideas', () => {
  it('acepta una idea válida y recorta espacios', () => {
    const parsed = createIdeaSchema.parse({ ...VALID, title: `  ${VALID.title}  ` });
    expect(parsed.title).toBe(VALID.title);
  });

  it('aplica los mismos límites que el dominio y la BD', () => {
    expect(createIdeaSchema.safeParse({ ...VALID, title: 'x'.repeat(MAX_IDEA_TITLE + 1) }).success).toBe(false);
    expect(createIdeaSchema.safeParse({ ...VALID, proposingDepartment: 'CYBERSECURITY' }).success).toBe(false);
    expect(createIdeaSchema.safeParse({ ...VALID, expectedImpact: 'HUGE' }).success).toBe(false);
    expect(commentIdeaSchema.safeParse({ ideaId: 'i-1', body: 'x'.repeat(MAX_IDEA_COMMENT + 1) }).success).toBe(false);
  });

  it('promover exige prioridad y motivo', () => {
    expect(promoteIdeaSchema.safeParse({ ideaId: 'i-1', priority: 'HIGH' }).success).toBe(false);
    expect(promoteIdeaSchema.safeParse({ ideaId: 'i-1', priority: 'HIGH', priorityReason: 'ROADMAP' }).success).toBe(true);
  });
});
