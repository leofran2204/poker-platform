//! Relatório antifraude do painel do admin (E-01 do exame de 01/12/2026).
//!
//! Só dados reais do Jogo Real, sem nota inventada:
//! 1. pares que mais trocam fichas nas mesas cash (pela liquidação assinada de cada mão);
//! 2. pares de contas que dividiram a mesma sub-rede (impressão HMAC, migration 072);
//! 3. saques segurados para revisão (`HELD`) cujo titular aparece em 1 ou 2.
//!
//! O relatório aponta casos para um humano revisar. Ele não bloqueia nada sozinho.
//! A detecção de robô continua inativa e o relatório diz isso (`bot_detection_active`).

use serde::Serialize;
use sqlx::PgPool;

/// Retenção do histórico de rede, contada da última vez em que a sub-rede foi vista
/// (decisão do proprietário em 01/12/2026).
pub const NETWORK_RETENTION_DAYS: i32 = 90;
/// Janela padrão das mãos analisadas.
pub const DEFAULT_WINDOW_DAYS: i64 = 30;
/// Janela máxima aceita em `?days=`.
pub const MAX_WINDOW_DAYS: i64 = 90;
/// Alerta de fichas: o par precisa ter saldo líquido de pelo menos R$ 50,00…
pub const CHIP_ALERT_MIN_NET_CENTS: i64 = 5_000;
/// …e o saldo líquido precisa ser pelo menos 80% do volume trocado (quase tudo num sentido só).
pub const CHIP_ALERT_MIN_ONE_WAY_PERCENT: i64 = 80;

const CHIP_PAIR_LIMIT: i64 = 20;
const NETWORK_PAIR_LIMIT: i64 = 50;
const HELD_LIMIT: i64 = 100;

pub const FLAG_CHIP_RECEIVER: &str = "CHIP_PAIR_RECEIVER";
pub const FLAG_SAME_NETWORK: &str = "SAME_NETWORK";

#[derive(Debug, Serialize)]
pub struct AntifraudReport {
    pub window_days: i64,
    pub network_retention_days: i32,
    pub bot_detection_active: bool,
    /// `REVIEW` quando há qualquer alerta; `NO_ALERTS` quando não há.
    pub system_status: &'static str,
    pub chip_alerts_count: usize,
    pub same_network_pairs_count: i64,
    pub flagged_held_withdrawals_count: usize,
    pub chip_pairs: Vec<ChipPair>,
    pub network_pairs: Vec<NetworkPair>,
    pub held_withdrawals: Vec<HeldWithdrawal>,
}

#[derive(Debug, Serialize)]
pub struct ChipPair {
    pub player_a_id: String,
    pub player_a_name: String,
    pub player_b_id: String,
    pub player_b_name: String,
    pub hands_together: i64,
    /// Volume trocado entre os dois, nos dois sentidos, em centavos.
    pub gross_cents: i64,
    /// Saldo líquido que foi parar com `receiver_id`, em centavos.
    pub net_cents: i64,
    pub receiver_id: String,
    pub one_way_percent: i64,
    pub alert: bool,
}

#[derive(Debug, Serialize)]
pub struct NetworkPair {
    pub player_a_id: String,
    pub player_a_name: String,
    pub player_b_id: String,
    pub player_b_name: String,
    pub shared_networks: i64,
    pub last_seen_at: String,
    /// Mãos de Jogo Real que os dois jogaram juntos dentro da janela.
    pub hands_together: i64,
}

#[derive(Debug, Serialize)]
pub struct HeldWithdrawal {
    pub tx_id: String,
    pub user_id: String,
    pub username: String,
    pub amount_cents: i64,
    pub created_at: String,
    pub flags: Vec<&'static str>,
}

/// Regra do alerta de fichas (ver as constantes acima).
pub fn chip_alert(net_cents: i64, gross_cents: i64) -> bool {
    net_cents >= CHIP_ALERT_MIN_NET_CENTS
        && gross_cents > 0
        && net_cents.saturating_mul(100)
            >= gross_cents.saturating_mul(CHIP_ALERT_MIN_ONE_WAY_PERCENT)
}

/// Grava (ou renova) a sub-rede vista para a conta, só no Jogo Real, e apaga o que
/// passou da retenção. Roda na mesma transação da entrada na mesa ou da inscrição.
pub async fn record_network_seen<'e, E>(
    executor: E,
    user_id: &str,
    subnet_fingerprint: &str,
) -> Result<(), sqlx::Error>
where
    E: sqlx::PgExecutor<'e>,
{
    // A linha que está sendo renovada fica fora do DELETE, para o upsert não
    // esbarrar numa linha apagada pelo mesmo comando.
    sqlx::query(
        "WITH purge AS ( \
             DELETE FROM antifraud_network_seen \
             WHERE last_seen_at < NOW() - make_interval(days => $3) \
               AND NOT (user_id = $1::uuid AND subnet_fingerprint = $2) \
         ) \
         INSERT INTO antifraud_network_seen (user_id, subnet_fingerprint) \
         VALUES ($1::uuid, $2) \
         ON CONFLICT (user_id, subnet_fingerprint) DO UPDATE SET last_seen_at = NOW()",
    )
    .bind(user_id)
    .bind(subnet_fingerprint)
    .bind(NETWORK_RETENTION_DAYS)
    .execute(executor)
    .await?;
    Ok(())
}

type ChipRow = (String, String, String, String, i64, i64, i64);
type NetworkRow = (String, String, String, String, i64, String, i64, i64);
type HeldRow = (String, String, String, i64, String, bool);

pub async fn build_report(db: &PgPool, window_days: i64) -> Result<AntifraudReport, sqlx::Error> {
    let window_days = window_days.clamp(1, MAX_WINDOW_DAYS);

    sqlx::query(
        "DELETE FROM antifraud_network_seen WHERE last_seen_at < NOW() - make_interval(days => $1)",
    )
    .bind(NETWORK_RETENTION_DAYS)
    .execute(db)
    .await?;

    // Em cada mão, o saldo de cada jogador é prêmio bruto menos o que apostou.
    // O que cada perdedor perdeu é repartido entre os ganhadores na proporção
    // do que cada um ganhou. Só mesas cash de Jogo Real (torneio tem blinds 0
    // no histórico e fichas que não são dinheiro).
    let chip_rows: Vec<ChipRow> = sqlx::query_as(
        "WITH p AS ( \
             SELECT hh.id AS hand_id, pl->>'player_id' AS player_id, \
                    COALESCE((pl->>'chips_won')::NUMERIC, 0) \
                      - COALESCE((pl->>'chips_lost')::NUMERIC, 0) AS net \
             FROM hand_history hh \
             JOIN tables t ON t.id = hh.table_id AND t.money_mode = 'real' \
             CROSS JOIN LATERAL jsonb_array_elements( \
                 CASE WHEN jsonb_typeof(hh.settlement_json->'players') = 'array' \
                      THEN hh.settlement_json->'players' ELSE '[]'::jsonb END) pl \
             WHERE hh.big_blind > 0 \
               AND hh.created_at >= EXTRACT(EPOCH FROM NOW())::BIGINT - $1 * 86400 \
         ), \
         tot AS (SELECT hand_id, SUM(net) AS won FROM p WHERE net > 0 GROUP BY hand_id), \
         flows AS ( \
             SELECT l.player_id AS from_id, w.player_id AS to_id, \
                    (-l.net) * w.net / tot.won AS amount \
             FROM p l \
             JOIN p w ON w.hand_id = l.hand_id AND w.net > 0 \
             JOIN tot ON tot.hand_id = l.hand_id \
             WHERE l.net < 0 \
         ), \
         together AS ( \
             SELECT a.player_id AS a, b.player_id AS b, COUNT(*) AS hands \
             FROM p a JOIN p b ON b.hand_id = a.hand_id AND a.player_id < b.player_id \
             GROUP BY 1, 2 \
         ), \
         pairs AS ( \
             SELECT LEAST(from_id, to_id) AS a, GREATEST(from_id, to_id) AS b, \
                    SUM(CASE WHEN from_id < to_id THEN amount ELSE -amount END) AS net_a_to_b, \
                    SUM(amount) AS gross \
             FROM flows GROUP BY 1, 2 \
         ) \
         SELECT pairs.a, COALESCE(ua.username, ''), pairs.b, COALESCE(ub.username, ''), \
                together.hands, ROUND(pairs.gross)::BIGINT, ROUND(pairs.net_a_to_b)::BIGINT \
         FROM pairs \
         JOIN together ON together.a = pairs.a AND together.b = pairs.b \
         LEFT JOIN users ua ON ua.id::text = pairs.a \
         LEFT JOIN users ub ON ub.id::text = pairs.b \
         ORDER BY ABS(pairs.net_a_to_b) DESC, pairs.gross DESC \
         LIMIT $2",
    )
    .bind(window_days)
    .bind(CHIP_PAIR_LIMIT)
    .fetch_all(db)
    .await?;

    let chip_pairs: Vec<ChipPair> = chip_rows
        .into_iter()
        .map(|(a_id, a_name, b_id, b_name, hands, gross, net_a_to_b)| {
            let net = net_a_to_b.saturating_abs();
            let receiver_id = if net_a_to_b >= 0 {
                b_id.clone()
            } else {
                a_id.clone()
            };
            let one_way_percent = if gross > 0 {
                net.saturating_mul(100) / gross
            } else {
                0
            };
            ChipPair {
                player_a_id: a_id,
                player_a_name: a_name,
                player_b_id: b_id,
                player_b_name: b_name,
                hands_together: hands,
                gross_cents: gross,
                net_cents: net,
                receiver_id,
                one_way_percent,
                alert: chip_alert(net, gross),
            }
        })
        .collect();

    let network_rows: Vec<NetworkRow> = sqlx::query_as(
        "WITH pairs AS ( \
             SELECT a.user_id AS a_id, b.user_id AS b_id, COUNT(*) AS shared_networks, \
                    MAX(LEAST(a.last_seen_at, b.last_seen_at)) AS last_seen_at \
             FROM antifraud_network_seen a \
             JOIN antifraud_network_seen b \
               ON b.subnet_fingerprint = a.subnet_fingerprint AND b.user_id > a.user_id \
             GROUP BY 1, 2 \
         ), \
         ranked AS ( \
             SELECT pairs.*, \
                    (SELECT COUNT(*) FROM hand_participants x \
                       JOIN hand_participants y ON y.hand_id = x.hand_id AND y.user_id = pairs.b_id \
                       JOIN hand_history hh ON hh.id = x.hand_id \
                       JOIN tables t ON t.id = hh.table_id AND t.money_mode = 'real' \
                      WHERE x.user_id = pairs.a_id \
                        AND hh.created_at >= EXTRACT(EPOCH FROM NOW())::BIGINT - $1 * 86400 \
                    ) AS hands_together, \
                    COUNT(*) OVER () AS total \
             FROM pairs \
         ) \
         SELECT ranked.a_id::text, ua.username, ranked.b_id::text, ub.username, \
                ranked.shared_networks, \
                to_char(ranked.last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), \
                ranked.hands_together, ranked.total \
         FROM ranked \
         JOIN users ua ON ua.id = ranked.a_id \
         JOIN users ub ON ub.id = ranked.b_id \
         ORDER BY ranked.hands_together DESC, ranked.last_seen_at DESC \
         LIMIT $2",
    )
    .bind(window_days)
    .bind(NETWORK_PAIR_LIMIT)
    .fetch_all(db)
    .await?;

    let same_network_pairs_count = network_rows.first().map(|row| row.7).unwrap_or(0);
    let network_pairs: Vec<NetworkPair> = network_rows
        .into_iter()
        .map(
            |(a_id, a_name, b_id, b_name, shared, last_seen_at, hands, _)| NetworkPair {
                player_a_id: a_id,
                player_a_name: a_name,
                player_b_id: b_id,
                player_b_name: b_name,
                shared_networks: shared,
                last_seen_at,
                hands_together: hands,
            },
        )
        .collect();

    let held_rows: Vec<HeldRow> = sqlx::query_as(
        "SELECT COALESCE(wt.idempotency_key, wt.id::text), wt.user_id::text, COALESCE(u.username, ''), wt.amount, \
                wt.created_at::text, \
                EXISTS ( \
                    SELECT 1 FROM antifraud_network_seen a \
                    JOIN antifraud_network_seen b \
                      ON b.subnet_fingerprint = a.subnet_fingerprint AND b.user_id <> a.user_id \
                    WHERE a.user_id = wt.user_id \
                ) \
         FROM wallet_transactions wt \
         LEFT JOIN users u ON u.id = wt.user_id \
         WHERE wt.transaction_type = 'WITHDRAW' AND wt.status = 'PENDING' \
           AND wt.provider_status = 'HELD' \
         ORDER BY wt.created_at LIMIT $1",
    )
    .bind(HELD_LIMIT)
    .fetch_all(db)
    .await?;

    let held_withdrawals: Vec<HeldWithdrawal> = held_rows
        .into_iter()
        .map(
            |(tx_id, user_id, username, amount_cents, created_at, same_network)| {
                let mut flags = Vec::new();
                if chip_pairs
                    .iter()
                    .any(|pair| pair.alert && pair.receiver_id == user_id)
                {
                    flags.push(FLAG_CHIP_RECEIVER);
                }
                if same_network {
                    flags.push(FLAG_SAME_NETWORK);
                }
                HeldWithdrawal {
                    tx_id,
                    user_id,
                    username,
                    amount_cents,
                    created_at,
                    flags,
                }
            },
        )
        .collect();

    let chip_alerts_count = chip_pairs.iter().filter(|pair| pair.alert).count();
    let flagged_held_withdrawals_count = held_withdrawals
        .iter()
        .filter(|held| !held.flags.is_empty())
        .count();
    let system_status = if chip_alerts_count > 0
        || same_network_pairs_count > 0
        || flagged_held_withdrawals_count > 0
    {
        "REVIEW"
    } else {
        "NO_ALERTS"
    };

    Ok(AntifraudReport {
        window_days,
        network_retention_days: NETWORK_RETENTION_DAYS,
        bot_detection_active: false,
        system_status,
        chip_alerts_count,
        same_network_pairs_count,
        flagged_held_withdrawals_count,
        chip_pairs,
        network_pairs,
        held_withdrawals,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chip_alert_needs_amount_and_one_direction() {
        // R$ 60 líquidos de R$ 60 trocados: tudo num sentido só.
        assert!(chip_alert(6_000, 6_000));
        // R$ 50 líquidos de R$ 62,50 trocados = 80%: no limite.
        assert!(chip_alert(5_000, 6_250));
        // Saldo alto, mas o par troca fichas nos dois sentidos (50%).
        assert!(!chip_alert(6_000, 12_000));
        // Tudo num sentido só, mas abaixo de R$ 50.
        assert!(!chip_alert(4_999, 4_999));
        assert!(!chip_alert(0, 0));
    }
}
