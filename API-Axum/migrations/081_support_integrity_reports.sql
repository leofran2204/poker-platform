-- 081: denúncia de trapaça entra nos chamados do suporte.
--
-- Decisão do dono em 17/12/2026: o jogador denuncia trapaça pelo próprio site,
-- com o botão «Denunciar» da mesa, e a Plataforma responde em até 48 horas.
-- A denúncia é um chamado comum com a categoria `integrity`.
-- O formulário não pede nome de outro jogador: traz a mesa, o lacre da mão e o relato.
--
-- Idempotente: apaga toda regra CHECK da coluna `category`, qualquer que seja o nome que o
-- Postgres deu à da migration 058, e grava a nova com nome fixo.

DO $$
DECLARE
    rule record;
BEGIN
    FOR rule IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'support_tickets'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%category%'
    LOOP
        EXECUTE format('ALTER TABLE support_tickets DROP CONSTRAINT %I', rule.conname);
    END LOOP;
END $$;

ALTER TABLE support_tickets
    ADD CONSTRAINT support_tickets_category_check
    CHECK (category IN ('account', 'payments', 'responsible_gaming', 'technical', 'integrity', 'other'));
