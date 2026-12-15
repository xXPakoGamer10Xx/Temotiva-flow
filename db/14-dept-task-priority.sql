-- ---------------------------------------------------------------------------
-- Migración idempotente: prioridad en las tareas de área (feedback del buzón,
-- Anda · Legal/DPO). Se aplica en cada `npm run db:setup`, tras la 13.
--
-- Reutiliza `priority_level_enum` (LOW | NORMAL | HIGH | CRITICAL), el mismo de
-- las iniciativas, para que «Alta» y «Crítica» signifiquen lo mismo en todo el
-- sistema. Las tareas existentes quedan en NORMAL. La fija el responsable del
-- área o Dirección (crear / planificar), como el resto de la planificación.
-- ---------------------------------------------------------------------------

ALTER TABLE dept_tasks
    ADD COLUMN IF NOT EXISTS priority priority_level_enum NOT NULL DEFAULT 'NORMAL';

-- El filtro «Prioritarias» busca Alta y Crítica entre las abiertas.
CREATE INDEX IF NOT EXISTS dept_tasks_priority_idx ON dept_tasks (priority)
    WHERE NOT is_archived AND priority IN ('HIGH', 'CRITICAL');
