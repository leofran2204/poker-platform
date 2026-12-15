-- 080: Brazilian Pineapple v6 (`pineapple_draw_v6`) em todas as mesas.
--
-- Decisão do dono em 14/12/2026 («É assim q deve ser essa modalidade»): a v6 vale em tudo,
-- cash e torneios, Play Money e Jogo Real.
-- No flop, a rodada de troca (cada um troca ou mantém, um por vez) vem antes das apostas.
-- No turn, a rodada de troca, depois a rodada de descarte aberto, um por vez, e só então as apostas.
-- O river é como no Hold'em.
--
-- - Todas as mesas de Brazilian Pineapple ficam com `rule_version` = v6, inclusive as
--   gravadas na v5 pela migration 079.
-- - `rule_version` vazio já é a v6 (`PineappleRule::CURRENT` desde 14/12/2026):
--   mesa nova nasce na v6. Torneios usam a mesma regra vigente no código.
-- - Idempotente: o UPDATE pode rodar de novo, e o registro de auditoria entra uma vez.
-- - Para voltar uma mesa à v5: UPDATE tables SET rule_version = 'pineapple_draw_v5' WHERE ... (nova migration).

UPDATE tables
SET rule_version = 'pineapple_draw_v6'
WHERE poker_variant = 'pineapple_draw';

INSERT INTO audit_logs (user_id, action, metadata)
SELECT 'system', 'CATALOG_PINEAPPLE_DRAW_V6_080', jsonb_build_object(
    'migration', 80,
    'rule', 'pineapple_draw_v6',
    'money_modes', jsonb_build_array('play', 'real'),
    'game_types', jsonb_build_array('cash', 'tournament'),
    'empty_rule_version', 'pineapple_draw_v6',
    'change', 'v6 em todas as mesas: rodadas de troca e de descarte aberto antes das apostas; river sem troca nem descarte'
)
WHERE NOT EXISTS (
    SELECT 1 FROM audit_logs
    WHERE action = 'CATALOG_PINEAPPLE_DRAW_V6_080' AND metadata->>'migration' = '80'
);
