-- 077: marcas de estatística de cada jogador em cada mão (decisão do proprietário em 06/12/2026).
-- É a base do VPIP/PFR/3-bet na mesa e dos 7 selos de estilo.
-- Uma linha por jogador por mão; as estatísticas saem da soma das últimas mãos.
-- Só guarda informação pública: ações e cartas mostradas no showdown.
CREATE TABLE IF NOT EXISTS hand_player_stats (
    hand_id             UUID        NOT NULL REFERENCES hand_history(id) ON DELETE CASCADE,
    user_id             UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- Play Money e Jogo Real nunca se somam (decisão do proprietário em 07/12/2026).
    money_mode          VARCHAR(16) NOT NULL DEFAULT 'play' CHECK (money_mode IN ('play', 'real')),
    game_type           VARCHAR(20) NOT NULL CHECK (game_type IN ('cash', 'tournament')),
    poker_variant       VARCHAR(16) NOT NULL,
    played_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    big_blind           BIGINT      NOT NULL DEFAULT 0 CHECK (big_blind >= 0),
    net_chips           BIGINT      NOT NULL DEFAULT 0,

    -- Pré-flop
    vpip                BOOLEAN     NOT NULL DEFAULT FALSE,
    pfr                 BOOLEAN     NOT NULL DEFAULT FALSE,
    three_bet_opp       BOOLEAN     NOT NULL DEFAULT FALSE,
    three_bet           BOOLEAN     NOT NULL DEFAULT FALSE,
    limp                BOOLEAN     NOT NULL DEFAULT FALSE,
    preflop_shove       BOOLEAN     NOT NULL DEFAULT FALSE,

    -- Depois do flop
    saw_flop            BOOLEAN     NOT NULL DEFAULT FALSE,
    cbet_opp            BOOLEAN     NOT NULL DEFAULT FALSE,
    cbet                BOOLEAN     NOT NULL DEFAULT FALSE,
    fold_to_cbet_opp    BOOLEAN     NOT NULL DEFAULT FALSE,
    fold_to_cbet        BOOLEAN     NOT NULL DEFAULT FALSE,
    triple_barrel_opp   BOOLEAN     NOT NULL DEFAULT FALSE,
    triple_barrel       BOOLEAN     NOT NULL DEFAULT FALSE,
    postflop_aggressive SMALLINT    NOT NULL DEFAULT 0 CHECK (postflop_aggressive >= 0),
    postflop_calls      SMALLINT    NOT NULL DEFAULT 0 CHECK (postflop_calls >= 0),
    went_to_showdown    BOOLEAN     NOT NULL DEFAULT FALSE,
    won_at_showdown     BOOLEAN     NOT NULL DEFAULT FALSE,
    river_bet_shown     BOOLEAN     NOT NULL DEFAULT FALSE,
    river_bluff         BOOLEAN     NOT NULL DEFAULT FALSE,

    -- Brazilian Pineapple: decisões de troca e trocas feitas (nunca as cartas)
    swap_opps           SMALLINT    NOT NULL DEFAULT 0 CHECK (swap_opps >= 0),
    swaps               SMALLINT    NOT NULL DEFAULT 0 CHECK (swaps >= 0),

    PRIMARY KEY (hand_id, user_id),
    -- Uma ação só conta se houve a oportunidade dela.
    CHECK (vpip OR NOT pfr),
    CHECK (three_bet_opp OR NOT three_bet),
    CHECK (cbet_opp OR NOT cbet),
    CHECK (fold_to_cbet_opp OR NOT fold_to_cbet),
    CHECK (triple_barrel_opp OR NOT triple_barrel),
    CHECK (went_to_showdown OR NOT won_at_showdown),
    CHECK (river_bet_shown OR NOT river_bluff),
    CHECK (swaps <= swap_opps)
);

-- Consulta das últimas mãos de um jogador, por modo, modalidade e cash ou torneio.
CREATE INDEX IF NOT EXISTS idx_hand_player_stats_recent
    ON hand_player_stats (user_id, money_mode, poker_variant, game_type, played_at DESC);
