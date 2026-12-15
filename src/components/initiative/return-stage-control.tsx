'use client';

import * as React from 'react';
import { Undo2 } from 'lucide-react';
import { MAX_RETURN_REASON, MIN_RETURN_REASON } from '@/domain/rules';
import { returnInitiativeAction } from '@/server/actions/initiatives';
import { ActionError, useAction } from '@/lib/use-action';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label, Select, Textarea } from '@/components/ui/primitives';
import { CharCounter } from '@/components/ui/char-counter';

/**
 * «Devolver a etapa previa» (solo Dirección): cuando en Desarrollo o QA aparece
 * un error que obliga a revisar una fase anterior. Solo ofrece fases previas de
 * la ruta; el servidor vuelve a comprobar rol, destino y motivo.
 */
export function ReturnStageControl({
  initiativeId,
  currentStageName,
  targets,
}: {
  initiativeId: string;
  currentStageName: string;
  /** Fases previas válidas, la más cercana primero. */
  targets: { id: number; name: string }[];
}) {
  const [open, setOpen] = React.useState(false);
  if (targets.length === 0) return null;

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} title="Solo Dirección">
        <Undo2 aria-hidden /> Devolver a etapa previa
      </Button>
      {open ? (
        <ReturnStageDialog
          initiativeId={initiativeId}
          currentStageName={currentStageName}
          targets={targets}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function ReturnStageDialog({
  initiativeId,
  currentStageName,
  targets,
  onClose,
}: {
  initiativeId: string;
  currentStageName: string;
  targets: { id: number; name: string }[];
  onClose: () => void;
}) {
  const action = useAction(returnInitiativeAction);
  const [toStageId, setToStageId] = React.useState<number>(targets[0]?.id ?? 0);
  const [reason, setReason] = React.useState('');
  const missing = Math.max(0, MIN_RETURN_REASON - reason.trim().length);
  const targetName = targets.find((target) => target.id === toStageId)?.name ?? '—';

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (missing > 0) return;
            action.run({ initiativeId, toStageId, reason }, (data) => {
              toast(`${initiativeId} devuelta a ${data.toStageName}`);
              onClose();
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>Devolver {initiativeId} a una etapa previa</DialogTitle>
            <DialogDescription>
              Sale de {currentStageName}. Las aprobaciones de la fase destino y de las siguientes se anulan y habrá que
              volver a darlas al avanzar; el historial y la caja negra conservan las anteriores. La propiedad pasa al área
              de la fase destino y se quita la persona asignada.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="return-stage">Fase destino</Label>
              <Select id="return-stage" value={toStageId} onChange={(event) => setToStageId(Number(event.target.value))}>
                {targets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="return-reason">Motivo de la devolución</Label>
              <Textarea
                id="return-reason"
                rows={4}
                value={reason}
                maxLength={MAX_RETURN_REASON}
                aria-describedby="return-reason-count"
                placeholder="Qué error o bloqueo se detectó y qué hay que revisar en la fase destino."
                onChange={(event) => setReason(event.target.value)}
              />
              <CharCounter id="return-reason-count" value={reason} max={MAX_RETURN_REASON} />
              {missing > 0 ? (
                <p className="text-xs text-fg-subtle">
                  Faltan {missing} {missing === 1 ? 'carácter' : 'caracteres'} (mínimo {MIN_RETURN_REASON}).
                </p>
              ) : null}
            </div>
            <ActionError message={action.error} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={missing > 0 || action.isPending}>
              <Undo2 aria-hidden /> Devolver a {targetName}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
