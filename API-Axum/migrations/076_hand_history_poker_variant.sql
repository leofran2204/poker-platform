-- 076: modalidade de cada mão no histórico (decisão do proprietário em 06/12/2026).
-- É a base das estatísticas e dos selos de jogador, que são separados por modalidade.
-- No torneio a modalidade pode mudar na mesa final, por isso ela é gravada mão a mão.
-- Mãos antigas ficam com NULL (modalidade desconhecida) até o preenchimento posterior.
ALTER TABLE hand_history
    ADD COLUMN IF NOT EXISTS poker_variant VARCHAR(16);
