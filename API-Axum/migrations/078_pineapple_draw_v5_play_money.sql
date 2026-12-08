-- 078: Brazilian Pineapple v5 (`pineapple_draw_v5`) nas mesas de Play Money.
--
-- Decisão do dono em 08/12/2026: o descarte aberto sai do river e vai para o
-- turn (trocar ou manter, descartar 1 e então apostar); o river é jogado como no
-- Hold'em, sem troca nem descarte. A v5 entra primeiro só no Play Money; as
-- mesas de Jogo Real seguem na v4 até nova decisão.
--
-- - `tables.rule_version` guarda a versão da regra da mesa. Vazio é a regra
--   padrão do motor para a modalidade (no Brazilian Pineapple, a v4).
-- - Torneios não mudam nesta etapa.
-- - Idempotente: a coluna só é criada se faltar e o UPDATE pode rodar de novo.
-- - Para voltar à v4: UPDATE tables SET rule_version = NULL WHERE ... (nova migration).

ALTER TABLE tables
    ADD COLUMN IF NOT EXISTS rule_version VARCHAR(32);

UPDATE tables
SET rule_version = 'pineapple_draw_v5'
WHERE poker_variant = 'pineapple_draw'
  AND COALESCE(money_mode, 'play') = 'play'
  AND COALESCE(game_type, 'cash') = 'cash';

INSERT INTO audit_logs (user_id, action, metadata)
SELECT 'system', 'CATALOG_PINEAPPLE_DRAW_V5_078', jsonb_build_object(
    'migration', 78,
    'rule', 'pineapple_draw_v5',
    'money_modes', jsonb_build_array('play'),
    'game_types', jsonb_build_array('cash'),
    'real_money_rule', 'pineapple_draw_v4',
    'change', 'descarte aberto no turn; river sem troca nem descarte'
)
WHERE NOT EXISTS (
    SELECT 1 FROM audit_logs
    WHERE action = 'CATALOG_PINEAPPLE_DRAW_V5_078' AND metadata->>'migration' = '78'
);
