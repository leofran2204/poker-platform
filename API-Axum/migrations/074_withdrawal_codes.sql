-- E-05 (Raio-X 11/2026): código por e-mail antes de cada saque PIX.
-- Limita o estrago de uma conta roubada: sem acesso ao e-mail do titular,
-- ninguém reserva saque. O código é guardado só como HMAC com pepper
-- (EMAIL_CODE_PEPPER), vale 10 minutos, aceita 5 tentativas e é de uso único.
CREATE TABLE IF NOT EXISTS withdrawal_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash VARCHAR(64) NOT NULL,
    expires_at BIGINT NOT NULL,
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    consumed_at BIGINT,
    created_at BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_withdrawal_codes_active
    ON withdrawal_codes(user_id, created_at DESC) WHERE consumed_at IS NULL;
