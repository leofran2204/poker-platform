-- 082: Brazilian Pineapple v7 (`pineapple_draw_v7`), No Limit, em todas as mesas.
--
-- Decisão do dono em 20/12/2026 («O Brazilian Pineapple será na modalidade No Limit.
-- Igual ao Texas Hold'em e ao Short Deck»): sai o limite do pote.
-- As rodadas de troca (flop e turn) e de descarte aberto (turn) seguem iguais às da v6.
--
-- - Todas as mesas de Brazilian Pineapple ficam com `rule_version` = v7.
-- - `rule_version` vazio já é a v7 (`PineappleRule::CURRENT` desde 20/12/2026):
--   mesa nova nasce na v7. Torneios usam a mesma regra vigente no código.
-- - Idempotente: o UPDATE pode rodar de novo, e o registro de auditoria entra uma vez.
-- - Para voltar uma mesa à v6: UPDATE tables SET rule_version = 'pineapple_draw_v6' WHERE ... (nova migration).

UPDATE tables
SET rule_version = 'pineapple_draw_v7'
WHERE poker_variant = 'pineapple_draw';

INSERT INTO audit_logs (user_id, action, metadata)
SELECT 'system', 'CATALOG_PINEAPPLE_DRAW_V7_082', jsonb_build_object(
    'migration', 82,
    'rule', 'pineapple_draw_v7',
    'money_modes', jsonb_build_array('play', 'real'),
    'game_types', jsonb_build_array('cash', 'tournament'),
    'empty_rule_version', 'pineapple_draw_v7',
    'change', 'v7 em todas as mesas: No Limit, sem o limite do pote; rodadas de troca e de descarte iguais às da v6'
)
WHERE NOT EXISTS (
    SELECT 1 FROM audit_logs
    WHERE action = 'CATALOG_PINEAPPLE_DRAW_V7_082' AND metadata->>'migration' = '82'
);
