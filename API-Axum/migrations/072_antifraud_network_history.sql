-- 072: histórico de rede do relatório antifraude (E-01 do exame de 01/12/2026).
-- Antes de criar: maior migration em arquivos e em origin/master = 071; a VPS
-- registrou 71 migrations na publicação de 30/11/2026 (QUALITY.md).
--
-- As impressões de rede dos assentos (061) e dos torneios (067) são apagadas
-- quando o assento termina. Para o relatório "mesma rede" do painel do admin,
-- a API grava aqui, só no Jogo Real, a impressão HMAC da sub-rede (/24 em IPv4,
-- /64 em IPv6) de quem entra numa mesa cash ou se inscreve num torneio. O IP em
-- claro nunca é gravado. Retenção: 90 dias desde a última vez em que a sub-rede
-- foi vista (decisão do proprietário em 01/12/2026); a API apaga o que passou
-- desse prazo. Idempotente; não altera migrations anteriores nem dados.

CREATE TABLE IF NOT EXISTS antifraud_network_seen (
    user_id            UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subnet_fingerprint VARCHAR(64) NOT NULL
        CHECK (subnet_fingerprint ~ '^[0-9a-f]{64}$'),
    first_seen_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, subnet_fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_antifraud_network_seen_subnet
    ON antifraud_network_seen (subnet_fingerprint);

CREATE INDEX IF NOT EXISTS idx_antifraud_network_seen_last_seen
    ON antifraud_network_seen (last_seen_at);
