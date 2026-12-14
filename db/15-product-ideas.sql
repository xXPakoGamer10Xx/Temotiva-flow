-- ---------------------------------------------------------------------------
-- Migración idempotente: Ideas / Backlog de producto (feedback del buzón,
-- Sete). Se aplica en cada `npm run db:setup`, tras la 14. No altera ninguna
-- tabla existente.
--
-- Una idea madura (NEW → EVALUATING → APPROVED, o SHELVED) antes de entrar en
-- el tablero; al promoverla nace una iniciativa en la primera fase y la idea
-- queda en PROMOTED con el enlace `promoted_initiative_id` (trazabilidad).
-- Nada se borra: los comentarios son append-only y retirar un apoyo solo lo
-- desactiva (AGENTS.md §5.8).
--
-- Los límites son idénticos a `src/domain/rules.ts` (MIN/MAX_IDEA_*).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS product_ideas (
    id UUID PRIMARY KEY,
    title VARCHAR(120) NOT NULL CHECK (char_length(btrim(title)) >= 8),
    description TEXT NOT NULL CHECK (char_length(btrim(description)) BETWEEN 20 AND 4000),
    proposing_department department_enum NOT NULL,
    expected_impact VARCHAR(10) NOT NULL CHECK (expected_impact IN ('LOW', 'MEDIUM', 'HIGH')),
    impact_notes TEXT NOT NULL DEFAULT '' CHECK (char_length(impact_notes) <= 1000),
    status VARCHAR(12) NOT NULL DEFAULT 'NEW'
        CHECK (status IN ('NEW', 'EVALUATING', 'APPROVED', 'SHELVED', 'PROMOTED')),
    status_reason TEXT CHECK (status_reason IS NULL OR char_length(status_reason) <= 500),
    status_changed_by UUID REFERENCES users(id),
    status_changed_at TIMESTAMPTZ,
    promoted_initiative_id VARCHAR(20) REFERENCES initiatives(id),
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Solo una idea promovida apunta a una iniciativa. (PROMOTED sin enlace es
    -- el instante entre reservar la idea y crear su iniciativa.)
    CONSTRAINT product_ideas_promoted_link CHECK (promoted_initiative_id IS NULL OR status = 'PROMOTED')
);

CREATE INDEX IF NOT EXISTS product_ideas_status_idx ON product_ideas (status, created_at DESC);
-- Una iniciativa nace, como mucho, de una idea.
CREATE UNIQUE INDEX IF NOT EXISTS product_ideas_initiative_uidx
    ON product_ideas (promoted_initiative_id) WHERE promoted_initiative_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS product_idea_comments (
    id UUID PRIMARY KEY,
    idea_id UUID NOT NULL REFERENCES product_ideas(id),
    body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 2 AND 2000),
    author_id UUID NOT NULL REFERENCES users(id),
    author_department department_enum,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS product_idea_comments_idea_idx ON product_idea_comments (idea_id, created_at);

CREATE TABLE IF NOT EXISTS product_idea_supports (
    idea_id UUID NOT NULL REFERENCES product_ideas(id),
    user_id UUID NOT NULL REFERENCES users(id),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (idea_id, user_id)
);
