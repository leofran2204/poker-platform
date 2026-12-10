-- 079: Brazilian Pineapple v5 (`pineapple_draw_v5`) em todas as mesas.
--
-- Decisão do dono em 08/12/2026: a v5 (descarte aberto no turn, river como no
-- Hold'em) sai do Play Money e passa a valer em tudo: cash e torneios, Play Money
-- e Jogo Real.
--
-- - Todas as mesas de Brazilian Pineapple ficam com `rule_version` = v5.
-- - Desde esta versão, `rule_version` vazio também é a v5 (`PineappleRule::CURRENT`):
--   mesa nova nasce na v5. Torneios usam a mesma regra vigente no código.
-- - Idempotente: o UPDATE pode rodar de novo, e o registro de auditoria entra uma vez.
-- - Para voltar uma mesa à v4: UPDATE tables SET rule_version = 'pineapple_draw_v4' WHERE ... (nova migration).

UPDATE tables
SET rule_version = 'pineapple_draw_v5'
WHERE poker_variant = 'pineapple_draw';

INSERT INTO audit_logs (user_id, action, metadata)
SELECT 'system', 'CATALOG_PINEAPPLE_DRAW_V5_079', jsonb_build_object(
    'migration', 79,
    'rule', 'pineapple_draw_v5',
    'money_modes', jsonb_build_array('play', 'real'),
    'game_types', jsonb_build_array('cash', 'tournament'),
    'empty_rule_version', 'pineapple_draw_v5',
    'change', 'v5 em todas as mesas: descarte aberto no turn; river sem troca nem descarte'
)
WHERE NOT EXISTS (
    SELECT 1 FROM audit_logs
    WHERE action = 'CATALOG_PINEAPPLE_DRAW_V5_079' AND metadata->>'migration' = '79'
);
