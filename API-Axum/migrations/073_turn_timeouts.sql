-- 073: registro de cada ação automática da mesa (tempo esgotado ou jogador
-- desconectado na vez), pedido do proprietário em 01/12/2026. Antes, isso só
-- aparecia no log da API, que zera a cada publicação. Serve para medir quantas
-- mãos acabam por tempo esgotado, por jogo e por rua (sobretudo o river do
-- Brazilian Pineapple). Só inclusão; nenhum saldo depende desta tabela.
CREATE TABLE IF NOT EXISTS turn_timeouts (
    id BIGSERIAL PRIMARY KEY,
    table_id TEXT NOT NULL,
    hand_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    poker_variant TEXT NOT NULL,
    street TEXT NOT NULL,
    step TEXT NOT NULL CHECK (step IN ('draw', 'discard', 'bet')),
    action TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('timeout', 'disconnected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_turn_timeouts_created_at ON turn_timeouts (created_at);
