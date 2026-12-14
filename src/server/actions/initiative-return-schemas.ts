import { z } from 'zod';
import { MAX_RETURN_REASON, MIN_RETURN_REASON } from '@/domain/rules';

/**
 * Entrada de «Devolver a etapa previa» (solo Dirección). Vive fuera del archivo
 * `'use server'` para poder probarla sin sesión ni Next. Quién devuelve y
 * cuándo los pone el servidor; el permiso y la fase destino válida los decide
 * el servicio.
 */
export const returnInitiativeSchema = z.object({
  initiativeId: z.string().trim().regex(/^TEMO-\d+$/, 'Identificador de iniciativa no válido.'),
  toStageId: z.number({ error: 'Elige la fase a la que vuelve.' }).int().positive('Elige la fase a la que vuelve.'),
  reason: z
    .string({ error: 'Explica el motivo de la devolución.' })
    .trim()
    .min(MIN_RETURN_REASON, `Explica qué error o bloqueo obliga a volver (mínimo ${MIN_RETURN_REASON} caracteres).`)
    .max(MAX_RETURN_REASON, `El motivo admite hasta ${MAX_RETURN_REASON} caracteres.`),
});
