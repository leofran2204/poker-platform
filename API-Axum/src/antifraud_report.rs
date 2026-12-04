//! Relatório antifraude do painel do admin (E-01 do exame de 01/12/2026).
//!
//! Só dados reais do Jogo Real, sem nota inventada:
//! 1. pares que mais trocam fichas nas mesas cash (pela liquidação assinada de cada mão);
//! 2. pares de contas que dividiram a mesma sub-rede (impressão HMAC, migration 072);
//! 3. saques segurados para revisão (`HELD`) cujo titular aparece em 1, 2 ou 4;
//! 4. pares com cashback cruzado do Loss Deflator: all-ins repetidos entre os mesmos
//!    dois jogadores, com fichas que vão e voltam e cashback para quem perde
//!    (decisão do proprietário em 04/12/2026).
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
/// Alerta de cashback cruzado: pelo menos 3 mãos em que um do par recebeu o cashback
/// do Loss Deflator jogando contra o outro…
pub const DEFLATOR_ALERT_MIN_HANDS: i64 = 3;
/// …cashback somado acima de R$ 20,00…
pub const DEFLATOR_ALERT_MIN_CASHBACK_CENTS: i64 = 2_000;
/// …e fichas que vão e voltam: saldo líquido abaixo de 50% do volume trocado.
/// É o oposto do alerta de fichas, que pega o que vai quase todo num sentido só.
pub const DEFLATOR_ALERT_MAX_ONE_WAY_PERCENT: i64 = 50;
/// Trava preventiva (decisão de 04/12/2026, depois da simulação de falso positivo):
/// além do alerta, cashback em pelo menos 10 de cada 100 mãos jogadas juntos.
/// Honesto agressivo chegou a 4,5; conluio ficou em 13,6 ou mais.
pub const DEFLATOR_HOLD_MIN_PER_100_HANDS: i64 = 10;

const CHIP_PAIR_LIMIT: i64 = 20;
const DEFLATOR_PAIR_LIMIT: i64 = 20;
const NETWORK_PAIR_LIMIT: i64 = 50;
const HELD_LIMIT: i64 = 100;

pub const FLAG_CHIP_RECEIVER: &str = "CHIP_PAIR_RECEIVER";
pub const FLAG_DEFLATOR_PAIR: &str = "DEFLATOR_PAIR";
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
    pub deflator_alerts_count: usize,
    pub chip_pairs: Vec<ChipPair>,
    pub network_pairs: Vec<NetworkPair>,
    pub held_withdrawals: Vec<HeldWithdrawal>,
    pub deflator_pairs: Vec<DeflatorPair>,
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
pub struct DeflatorPair {
    pub player_a_id: String,
    pub player_a_name: String,
    pub player_b_id: String,
    pub player_b_name: String,
    /// Mãos em que um dos dois recebeu o cashback do Loss Deflator contra o outro.
    pub deflator_hands: i64,
    /// Cashback somado dessas mãos, em centavos.
    pub cashback_cents: i64,
    /// Volume trocado entre os dois em todas as mãos da janela, em centavos.
    pub gross_cents: i64,
    /// Saldo líquido entre os dois, em centavos (sempre positivo).
    pub net_cents: i64,
    pub one_way_percent: i64,
    pub same_network: bool,
    pub alert: bool,
    /// `HIGH` (alerta e mesma rede), `MEDIUM` (só alerta) ou `NONE`.
    pub severity: &'static str,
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

/// Regra do alerta de cashback cruzado (ver as constantes acima).
pub fn deflator_alert(
    deflator_hands: i64,
    cashback_cents: i64,
    net_cents: i64,
    gross_cents: i64,
) -> bool {
    deflator_hands >= DEFLATOR_ALERT_MIN_HANDS
        && cashback_cents > DEFLATOR_ALERT_MIN_CASHBACK_CENTS
        && gross_cents > 0
        && net_cents.saturating_mul(100)
            < gross_cents.saturating_mul(DEFLATOR_ALERT_MAX_ONE_WAY_PERCENT)
}

/// Regra da trava preventiva: o alerta mais a frequência de cashback entre os dois
/// (`DEFLATOR_HOLD_MIN_PER_100_HANDS`). O relatório continua mostrando o alerta sozinho.
pub fn deflator_hold(
    deflator_hands: i64,
    cashback_cents: i64,
    net_cents: i64,
    gross_cents: i64,
    hands_together: i64,
) -> bool {
    deflator_alert(deflator_hands, cashback_cents, net_cents, gross_cents)
        && hands_together > 0
        && deflator_hands.saturating_mul(100)
            >= hands_together.saturating_mul(DEFLATOR_HOLD_MIN_PER_100_HANDS)
}

/// Gravidade do cashback cruzado: dividir a rede com o parceiro agrava o alerta.
pub fn deflator_severity(alert: bool, same_network: bool) -> &'static str {
    match (alert, same_network) {
        (true, true) => "HIGH",
        (true, false) => "MEDIUM",
        (false, _) => "NONE",
    }
}

fn one_way_percent(net_cents: i64, gross_cents: i64) -> i64 {
    if gross_cents > 0 {
        net_cents.saturating_mul(100) / gross_cents
    } else {
        0
    }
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
type DeflatorRow = (String, String, String, String, i64, i64, i64, i64, bool);
type NetworkRow = (String, String, String, String, i64, String, i64, i64);
type HeldRow = (String, String, String, i64, String, bool);

/// Início comum das consultas de fichas e de cashback cruzado, para as duas medirem
/// as trocas do mesmo jeito. Em cada mão, o saldo de cada jogador (`p`) é prêmio
/// bruto menos o que apostou. O que cada perdedor perdeu é repartido entre os
/// ganhadores na proporção do que cada um ganhou (`flows`). Só mesas cash de Jogo
/// Real (torneio tem blinds 0 no histórico e fichas que não são dinheiro); `$1` é a
/// janela em dias. O argumento é um filtro SQL extra sobre `hh` (vazio no relatório).
macro_rules! hand_flows_cte {
    ($($hand_filter:tt)*) => {
        concat!(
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
               AND hh.created_at >= EXTRACT(EPOCH FROM NOW())::BIGINT - $1 * 86400 ",
            $($hand_filter)*,
            " \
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
         pairs AS ( \
             SELECT LEAST(from_id, to_id) AS a, GREATEST(from_id, to_id) AS b, \
                    SUM(CASE WHEN from_id < to_id THEN amount ELSE -amount END) AS net_a_to_b, \
                    SUM(amount) AS gross \
             FROM flows GROUP BY 1, 2 \
         )"
        )
    };
}

/// Mesmo recorte de mãos do cashback (`d`): Loss Deflator das mesas cash de Jogo Real.
macro_rules! deflator_cte {
    ($($hand_filter:tt)*) => {
        concat!(
            "d AS ( \
             SELECT hh.id AS hand_id, x->>'loser_id' AS loser_id, x->>'winner_id' AS winner_id, \
                    COALESCE((x->>'cashback')::NUMERIC, 0) AS cashback \
             FROM hand_history hh \
             JOIN tables t ON t.id = hh.table_id AND t.money_mode = 'real' \
             CROSS JOIN LATERAL jsonb_array_elements( \
                 CASE WHEN jsonb_typeof(hh.loss_deflators_json) = 'array' \
                      THEN hh.loss_deflators_json ELSE '[]'::jsonb END) x \
             WHERE hh.big_blind > 0 \
               AND hh.created_at >= EXTRACT(EPOCH FROM NOW())::BIGINT - $1 * 86400 ",
            $($hand_filter)*,
            " \
         ), \
         deflator_pairs AS ( \
             SELECT LEAST(loser_id, winner_id) AS a, GREATEST(loser_id, winner_id) AS b, \
                    COUNT(DISTINCT hand_id) AS hands, SUM(cashback) AS cashback \
             FROM d \
             WHERE cashback > 0 AND loser_id <> winner_id \
             GROUP BY 1, 2 \
         )"
        )
    };
}

/// Filtro das consultas de um par só: mãos que os dois jogaram juntos (`$2`, `$3`)
/// gravadas depois de `$4` (segundos desde 1970, arredondados como `created_at`),
/// para não contar de novo o que já foi analisado e liberado.
macro_rules! pair_hand_filter {
    () => {
        "AND hh.created_at > $4 \
         AND hh.id IN (SELECT hp1.hand_id FROM hand_participants hp1 \
                       JOIN hand_participants hp2 ON hp2.hand_id = hp1.hand_id \
                       WHERE hp1.user_id::text = $2 AND hp2.user_id::text = $3)"
    };
}

/// Números de cashback cruzado de um par só, na janela padrão do relatório.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairDeflatorStats {
    pub deflator_hands: i64,
    pub cashback_cents: i64,
    pub gross_cents: i64,
    pub net_cents: i64,
    /// Mãos de Jogo Real que os dois jogaram juntos no mesmo recorte.
    pub hands_together: i64,
}

impl PairDeflatorStats {
    pub fn alert(&self) -> bool {
        deflator_alert(
            self.deflator_hands,
            self.cashback_cents,
            self.net_cents,
            self.gross_cents,
        )
    }

    pub fn hold(&self) -> bool {
        deflator_hold(
            self.deflator_hands,
            self.cashback_cents,
            self.net_cents,
            self.gross_cents,
            self.hands_together,
        )
    }
}

/// Mede um par com a mesma conta do relatório, só com as mãos jogadas a partir de
/// `since_epoch`. Usado pela trava preventiva ao fim de cada mão com cashback.
pub async fn pair_deflator_stats(
    db: &PgPool,
    player_a: &str,
    player_b: &str,
    since_epoch: i64,
) -> Result<PairDeflatorStats, sqlx::Error> {
    let (a, b) = if player_a <= player_b {
        (player_a, player_b)
    } else {
        (player_b, player_a)
    };
    let (hands, cashback, gross, net_a_to_b, together): (i64, i64, i64, i64, i64) =
        sqlx::query_as(concat!(
            hand_flows_cte!(pair_hand_filter!()),
            ", ",
            deflator_cte!(pair_hand_filter!()),
            " \
         SELECT COALESCE(dp.hands, 0)::BIGINT, COALESCE(ROUND(dp.cashback), 0)::BIGINT, \
                COALESCE(ROUND(pairs.gross), 0)::BIGINT, \
                COALESCE(ROUND(pairs.net_a_to_b), 0)::BIGINT, \
                (SELECT COUNT(*) FROM hand_history hh \
                 JOIN tables t ON t.id = hh.table_id AND t.money_mode = 'real' \
                 WHERE hh.big_blind > 0 \
                   AND hh.created_at >= EXTRACT(EPOCH FROM NOW())::BIGINT - $1 * 86400 ",
            pair_hand_filter!(),
            ")::BIGINT \
         FROM (SELECT 1) one \
         LEFT JOIN deflator_pairs dp ON dp.a = $2 AND dp.b = $3 \
         LEFT JOIN pairs ON pairs.a = $2 AND pairs.b = $3"
        ))
        .bind(DEFAULT_WINDOW_DAYS)
        .bind(a)
        .bind(b)
        .bind(since_epoch)
        .fetch_one(db)
        .await?;
    Ok(PairDeflatorStats {
        deflator_hands: hands,
        cashback_cents: cashback,
        gross_cents: gross,
        net_cents: net_a_to_b.saturating_abs(),
        hands_together: together,
    })
}

pub async fn build_report(db: &PgPool, window_days: i64) -> Result<AntifraudReport, sqlx::Error> {
    let window_days = window_days.clamp(1, MAX_WINDOW_DAYS);

    sqlx::query(
        "DELETE FROM antifraud_network_seen WHERE last_seen_at < NOW() - make_interval(days => $1)",
    )
    .bind(NETWORK_RETENTION_DAYS)
    .execute(db)
    .await?;

    let chip_rows: Vec<ChipRow> = sqlx::query_as(concat!(
        hand_flows_cte!(""),
        ", \
         together AS ( \
             SELECT a.player_id AS a, b.player_id AS b, COUNT(*) AS hands \
             FROM p a JOIN p b ON b.hand_id = a.hand_id AND a.player_id < b.player_id \
             GROUP BY 1, 2 \
         ) \
         SELECT pairs.a, COALESCE(ua.username, ''), pairs.b, COALESCE(ub.username, ''), \
                together.hands, ROUND(pairs.gross)::BIGINT, ROUND(pairs.net_a_to_b)::BIGINT \
         FROM pairs \
         JOIN together ON together.a = pairs.a AND together.b = pairs.b \
         LEFT JOIN users ua ON ua.id::text = pairs.a \
         LEFT JOIN users ub ON ub.id::text = pairs.b \
         ORDER BY ABS(pairs.net_a_to_b) DESC, pairs.gross DESC \
         LIMIT $2"
    ))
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
            ChipPair {
                player_a_id: a_id,
                player_a_name: a_name,
                player_b_id: b_id,
                player_b_name: b_name,
                hands_together: hands,
                gross_cents: gross,
                net_cents: net,
                receiver_id,
                one_way_percent: one_way_percent(net, gross),
                alert: chip_alert(net, gross),
            }
        })
        .collect();

    // Cashback cruzado: cada entrada do Loss Deflator liga quem perdeu a quem ganhou.
    // O volume e o saldo do par vêm de todas as mãos da janela (`pairs`), não só das
    // mãos com cashback, para mostrar se as fichas vão e voltam.
    let deflator_rows: Vec<DeflatorRow> = sqlx::query_as(concat!(
        hand_flows_cte!(""),
        ", ",
        deflator_cte!(""),
        " \
         SELECT dp.a, COALESCE(ua.username, ''), dp.b, COALESCE(ub.username, ''), \
                dp.hands, ROUND(dp.cashback)::BIGINT, \
                COALESCE(ROUND(pairs.gross), 0)::BIGINT, \
                COALESCE(ROUND(pairs.net_a_to_b), 0)::BIGINT, \
                EXISTS ( \
                    SELECT 1 FROM antifraud_network_seen na \
                    JOIN antifraud_network_seen nb ON nb.subnet_fingerprint = na.subnet_fingerprint \
                    WHERE na.user_id::text = dp.a AND nb.user_id::text = dp.b \
                ) \
         FROM deflator_pairs dp \
         LEFT JOIN pairs ON pairs.a = dp.a AND pairs.b = dp.b \
         LEFT JOIN users ua ON ua.id::text = dp.a \
         LEFT JOIN users ub ON ub.id::text = dp.b \
         ORDER BY dp.cashback DESC, dp.hands DESC \
         LIMIT $2"
    ))
    .bind(window_days)
    .bind(DEFLATOR_PAIR_LIMIT)
    .fetch_all(db)
    .await?;

    let deflator_pairs: Vec<DeflatorPair> = deflator_rows
        .into_iter()
        .map(
            |(a_id, a_name, b_id, b_name, hands, cashback, gross, net_a_to_b, same_network)| {
                let net = net_a_to_b.saturating_abs();
                let alert = deflator_alert(hands, cashback, net, gross);
                DeflatorPair {
                    player_a_id: a_id,
                    player_a_name: a_name,
                    player_b_id: b_id,
                    player_b_name: b_name,
                    deflator_hands: hands,
                    cashback_cents: cashback,
                    gross_cents: gross,
                    net_cents: net,
                    one_way_percent: one_way_percent(net, gross),
                    same_network,
                    alert,
                    severity: deflator_severity(alert, same_network),
                }
            },
        )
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
                if deflator_pairs.iter().any(|pair| {
                    pair.alert && (pair.player_a_id == user_id || pair.player_b_id == user_id)
                }) {
                    flags.push(FLAG_DEFLATOR_PAIR);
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
    let deflator_alerts_count = deflator_pairs.iter().filter(|pair| pair.alert).count();
    let flagged_held_withdrawals_count = held_withdrawals
        .iter()
        .filter(|held| !held.flags.is_empty())
        .count();
    let system_status = if chip_alerts_count > 0
        || deflator_alerts_count > 0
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
        deflator_alerts_count,
        chip_pairs,
        network_pairs,
        held_withdrawals,
        deflator_pairs,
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

    #[test]
    fn deflator_alert_needs_hands_cashback_and_chips_going_both_ways() {
        // 3 mãos, R$ 25 de cashback, R$ 100 líquidos de R$ 300 trocados (33%).
        assert!(deflator_alert(3, 2_500, 10_000, 30_000));
        // Só 2 mãos com cashback.
        assert!(!deflator_alert(2, 2_500, 10_000, 30_000));
        // Cashback de exatamente R$ 20: precisa passar de R$ 20.
        assert!(!deflator_alert(3, 2_000, 10_000, 30_000));
        // Fichas quase todas num sentido só (80%): é o alerta de fichas, não este.
        assert!(!deflator_alert(3, 2_500, 24_000, 30_000));
        // 50% exatos ainda não contam como «vão e voltam».
        assert!(!deflator_alert(3, 2_500, 15_000, 30_000));
        assert!(deflator_alert(3, 2_500, 14_999, 30_000));
        // Sem volume trocado, não há como medir o vaivém.
        assert!(!deflator_alert(3, 2_500, 0, 0));
    }

    #[test]
    fn deflator_severity_rises_with_same_network() {
        assert_eq!(deflator_severity(true, true), "HIGH");
        assert_eq!(deflator_severity(true, false), "MEDIUM");
        assert_eq!(deflator_severity(false, true), "NONE");
        assert_eq!(deflator_severity(false, false), "NONE");
    }

    #[test]
    fn deflator_hold_needs_alert_and_ten_cashback_hands_per_hundred_together() {
        // Conluio: 3 mãos com cashback em 20 juntos (15 por 100).
        assert!(deflator_hold(3, 2_500, 10_000, 30_000, 20));
        // Exatamente 10 por 100 ainda trava.
        assert!(deflator_hold(3, 2_500, 10_000, 30_000, 30));
        // Regulares: 3 mãos com cashback em 31 ou mais juntos não travam.
        assert!(!deflator_hold(3, 2_500, 10_000, 30_000, 31));
        assert!(!deflator_hold(12, 90_000, 10_000, 300_000, 250));
        // Sem o alerta (fichas num sentido só) não trava, mesmo com frequência alta.
        assert!(!deflator_hold(3, 2_500, 30_000, 30_000, 3));
        assert!(!deflator_hold(3, 2_500, 10_000, 30_000, 0));
    }
}
