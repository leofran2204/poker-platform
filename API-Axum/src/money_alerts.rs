//! Alertas de dinheiro por e-mail (parecer de 20/12/2026): sem eles, um saque
//! retido (`HELD`) ou um saldo que não bate com o livro da carteira só aparecia
//! para quem abrisse o painel.
//!
//! O destino vem de `ALERT_EMAIL`; vazio desliga os alertas. Cada envio fica em
//! `audit_logs`, e é esse registro que impede repetir. O registro vem depois do
//! envio: se o e-mail falhar, a próxima volta tenta de novo.
//! O texto não leva nome, CPF nem chave Pix.

use std::future::Future;

use sqlx::{PgConnection, PgPool};

const SWEEP_SECONDS: u64 = 60;
/// O livro inteiro é somado na conferência: uma vez por hora basta.
const LEDGER_EVERY_SWEEPS: u64 = 60;
const MAX_WITHDRAWALS_PER_EMAIL: i64 = 20;

const ACTION_TEST: &str = "OPS_ALERT_TEST";
const ACTION_HELD: &str = "OPS_ALERT_WITHDRAWAL_HELD";
const ACTION_LEDGER: &str = "OPS_ALERT_LEDGER_MISMATCH";

fn alert_email() -> Option<String> {
    std::env::var("ALERT_EMAIL")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| value.contains('@'))
}

fn format_brl(cents: i64) -> String {
    let abs = cents.unsigned_abs();
    let sign = if cents < 0 { "-" } else { "" };
    format!("{sign}R$ {},{:02}", abs / 100, abs % 100)
}

async fn record(
    conn: &mut PgConnection,
    action: &str,
    metadata: serde_json::Value,
) -> Result<(), String> {
    sqlx::query("INSERT INTO audit_logs (user_id, action, metadata) VALUES ('system', $1, $2)")
        .bind(action)
        .bind(metadata)
        .execute(conn)
        .await
        .map(|_| ())
        .map_err(|e| format!("audit_logs: {e}"))
}

/// Um e-mail de teste por endereço, para o dono saber que os alertas chegam.
pub async fn alert_test_once<F, Fut>(
    conn: &mut PgConnection,
    to: &str,
    send: F,
) -> Result<bool, String>
where
    F: Fn(String, String) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let masked = crate::email_service::mask_email(to);
    let done: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM audit_logs \
          WHERE user_id = 'system' AND action = $1 AND metadata ->> 'to' = $2)",
    )
    .bind(ACTION_TEST)
    .bind(&masked)
    .fetch_one(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    if done {
        return Ok(false);
    }
    send(
        "Zero Tilt — alertas de dinheiro ligados".to_string(),
        "Este é um teste: os alertas chegam neste e-mail.\n\nVocê recebe um aviso quando um saque ficar retido e, no máximo uma vez por dia, se algum saldo não bater com o livro da carteira.".to_string(),
    )
    .await?;
    record(conn, ACTION_TEST, serde_json::json!({ "to": masked })).await?;
    Ok(true)
}

/// Avisa dos saques retidos ainda sem aviso. Um saque aprovado que volte a ficar
/// retido avisa de novo: o aviso só vale se for posterior à última mudança dele.
pub async fn alert_held_withdrawals<F, Fut>(
    conn: &mut PgConnection,
    send: F,
) -> Result<usize, String>
where
    F: Fn(String, String) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let rows: Vec<(String, i64, bool)> = sqlx::query_as(
        "SELECT wt.idempotency_key, wt.amount, \
                EXISTS (SELECT 1 FROM outbox_events o \
                        WHERE o.aggregate_id = wt.idempotency_key AND o.retry_count > 0) \
         FROM wallet_transactions wt \
         WHERE wt.transaction_type = 'WITHDRAW' AND wt.status = 'PENDING' \
           AND wt.provider_status = 'HELD' AND wt.idempotency_key IS NOT NULL \
           AND NOT EXISTS (SELECT 1 FROM audit_logs a \
                           WHERE a.user_id = 'system' AND a.action = $1 \
                             AND a.metadata ->> 'tx_id' = wt.idempotency_key \
                             AND a.created_at >= wt.updated_at) \
         ORDER BY wt.created_at LIMIT $2",
    )
    .bind(ACTION_HELD)
    .bind(MAX_WITHDRAWALS_PER_EMAIL)
    .fetch_all(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    if rows.is_empty() {
        return Ok(0);
    }

    let subject = if rows.len() == 1 {
        "Zero Tilt — 1 saque retido".to_string()
    } else {
        format!("Zero Tilt — {} saques retidos", rows.len())
    };
    let mut text = String::from("Saques que esperam a sua decisão:\n");
    for (tx_id, amount, send_failed) in &rows {
        text.push_str(&format!("\n- {} · {tx_id}", format_brl(*amount)));
        if *send_failed {
            text.push_str(
                "\n  O envio falhou; o dinheiro pode ter saído no DePix. Confira lá antes de aprovar.",
            );
        }
    }
    text.push_str("\n\nAbra o Painel admin e aprove ou recuse cada um.");
    send(subject, text).await?;
    for (tx_id, amount, _) in &rows {
        record(
            conn,
            ACTION_HELD,
            serde_json::json!({ "tx_id": tx_id, "amount_cents": amount }),
        )
        .await?;
    }
    Ok(rows.len())
}

/// Avisa, no máximo uma vez a cada 24 h, se algum saldo não bate com o livro.
pub async fn alert_ledger_mismatch<F, Fut>(conn: &mut PgConnection, send: F) -> Result<bool, String>
where
    F: Fn(String, String) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let recent: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM audit_logs \
          WHERE user_id = 'system' AND action = $1 AND created_at > NOW() - INTERVAL '24 hours')",
    )
    .bind(ACTION_LEDGER)
    .fetch_one(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;
    if recent {
        return Ok(false);
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM wallet_ledger_mismatches")
        .fetch_one(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
    if count == 0 {
        return Ok(false);
    }
    send(
        "Zero Tilt — saldo não bate com o livro da carteira".to_string(),
        format!("Carteiras em que o saldo é diferente da soma do livro: {count}.\n\nAbra a conciliação no Painel admin antes de aprovar saques. Este aviso se repete no máximo uma vez por dia, enquanto a diferença existir."),
    )
    .await?;
    record(conn, ACTION_LEDGER, serde_json::json!({ "count": count })).await?;
    Ok(true)
}

/// Laço dos alertas; sem `ALERT_EMAIL`, não faz nada.
pub async fn run_money_alerts(db: PgPool) {
    let Some(to) = alert_email() else {
        tracing::warn!("money alerts off: ALERT_EMAIL is not set");
        return;
    };
    tracing::info!("money alerts started");
    let send = |subject: String, text: String| {
        let to = to.clone();
        async move { crate::email_service::send_ops_alert_email(&to, &subject, &text).await }
    };
    let mut interval = tokio::time::interval(std::time::Duration::from_secs(SWEEP_SECONDS));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut sweep: u64 = 0;
    loop {
        interval.tick().await;
        let mut conn = match db.acquire().await {
            Ok(conn) => conn,
            Err(error) => {
                tracing::warn!("money alerts: database unavailable: {error}");
                continue;
            }
        };
        if let Err(error) = alert_test_once(&mut conn, &to, send).await {
            tracing::error!("money alerts: test e-mail failed: {error}");
        }
        if let Err(error) = alert_held_withdrawals(&mut conn, send).await {
            tracing::error!("money alerts: held withdrawals alert failed: {error}");
        }
        if sweep.is_multiple_of(LEDGER_EVERY_SWEEPS) {
            if let Err(error) = alert_ledger_mismatch(&mut conn, send).await {
                tracing::error!("money alerts: ledger alert failed: {error}");
            }
        }
        sweep += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::format_brl;

    #[test]
    fn cents_become_reais() {
        assert_eq!(format_brl(123_456), "R$ 1234,56");
        assert_eq!(format_brl(5), "R$ 0,05");
        assert_eq!(format_brl(-150), "-R$ 1,50");
    }
}
