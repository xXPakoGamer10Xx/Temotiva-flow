import { describe, expect, it } from 'vitest';
import { IDEA_STATUSES } from './enums';
import { canBePromoted, isAllowedIdeaTransition } from './idea';

describe('maduración de ideas', () => {
  it('una idea promovida no cambia de estado y nadie llega a PROMOTED a mano', () => {
    for (const status of IDEA_STATUSES) {
      expect(isAllowedIdeaTransition('PROMOTED', status)).toBe(false);
      expect(isAllowedIdeaTransition(status, 'PROMOTED')).toBe(false);
    }
  });

  it('entre el resto se avanza, se retrocede y se rescata del cajón', () => {
    expect(isAllowedIdeaTransition('NEW', 'EVALUATING')).toBe(true);
    expect(isAllowedIdeaTransition('EVALUATING', 'APPROVED')).toBe(true);
    expect(isAllowedIdeaTransition('APPROVED', 'EVALUATING')).toBe(true);
    expect(isAllowedIdeaTransition('SHELVED', 'NEW')).toBe(true);
    expect(isAllowedIdeaTransition('NEW', 'NEW')).toBe(false);
  });

  it('solo se promueve una idea aprobada que aún no tiene iniciativa', () => {
    expect(canBePromoted({ status: 'APPROVED', promotedInitiativeId: null })).toBe(true);
    expect(canBePromoted({ status: 'EVALUATING', promotedInitiativeId: null })).toBe(false);
    expect(canBePromoted({ status: 'APPROVED', promotedInitiativeId: 'TEMO-500' })).toBe(false);
  });
});
