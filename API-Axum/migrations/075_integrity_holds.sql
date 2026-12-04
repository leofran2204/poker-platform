-- Trava preventiva de integridade (decisão do proprietário em 04/12/2026).
-- Quando o antifraude aponta cashback cruzado do Loss Deflator, as duas contas
-- do par ficam travadas no Jogo Real até um admin decidir: liberar ou banir.
-- A análise tem prazo de 48 horas; passado o prazo, a trava continua.
CREATE TABLE IF NOT EXISTS integrity_holds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    partner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    reason TEXT NOT NULL,
    evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RELEASED', 'BANNED')),
    opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    review_due_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '48 hours',
    decided_at TIMESTAMPTZ,
    decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
    decision_note TEXT
);

-- No máximo uma trava aberta por conta.
CREATE UNIQUE INDEX IF NOT EXISTS integrity_holds_one_open_per_user
    ON integrity_holds (user_id) WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS integrity_holds_status_due
    ON integrity_holds (status, review_due_at);
