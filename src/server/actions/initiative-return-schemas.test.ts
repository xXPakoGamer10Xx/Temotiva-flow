import { describe, expect, it } from 'vitest';
import { MAX_RETURN_REASON, MIN_RETURN_REASON } from '@/domain/rules';
import { returnInitiativeSchema } from './initiative-return-schemas';

const VALID = { initiativeId: 'TEMO-500', toStageId: 3, reason: 'Fallo de consentimiento detectado en QA.' };

describe('returnInitiativeSchema', () => {
  it('acepta una devolución válida y recorta el motivo', () => {
    expect(returnInitiativeSchema.parse({ ...VALID, reason: `  ${VALID.reason}  ` }).reason).toBe(VALID.reason);
  });

  it('exige fase destino y motivo dentro de los límites del dominio', () => {
    expect(returnInitiativeSchema.safeParse({ ...VALID, toStageId: undefined }).success).toBe(false);
    expect(returnInitiativeSchema.safeParse({ ...VALID, reason: 'x'.repeat(MIN_RETURN_REASON - 1) }).success).toBe(false);
    expect(returnInitiativeSchema.safeParse({ ...VALID, reason: 'x'.repeat(MAX_RETURN_REASON + 1) }).success).toBe(false);
    expect(returnInitiativeSchema.safeParse({ ...VALID, initiativeId: 'X-1' }).success).toBe(false);
  });
});
