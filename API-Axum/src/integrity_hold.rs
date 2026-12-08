//! Trava preventiva de integridade (Termos 2.4; decisão do proprietário em 04/12/2026).
//!
//! Ao fim de cada mão cash com cashback do Loss Deflator, o ator da mesa pede a
//! checagem do par perdedor/ganhador: o alerta do relatório antifraude mais a
//! frequência de cashback entre os dois, de pelo menos 10 a cada 100 mãos jogadas juntos
//! (`crate::antifraud_report::deflator_hold`). A frequência entrou depois da simulação
//! de falso positivo de 04/12 (`FULL_VALIDATION.md`). Se o par passa da regra, as duas
//! contas ficam travadas no Jogo Real: não entram em mesa nem em torneio, não
//! depositam e não sacam. Quem está sentado sai da mesa no começo da mão seguinte.
//! Torneio em andamento segue até o fim. A trava só cai por decisão de um admin
//! (liberar ou banir); a análise tem prazo de 48 horas e, passado o prazo, a trava
//! continua e aparece como atrasada no painel.
//!
//! `ANTIFRAUD_AUTO_HOLD=false` desliga a trava automática; o relatório continua.

use axum::extract::{Path, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use sqlx::{PgExecutor, PgPool};
use tracing::{error, info, warn};

use crate::error::ApiError;
use crate::middleware::auth::RequireAuth;
use crate::state::AppState;

pub const REVIEW_HOURS: i64 = 48;
pub const REASON_DEFLATOR_PAIR: &str = "DEFLATOR_PAIR";
pub const HOLD_MESSAGE: &str = "Conta em análise de integridade. O resultado sai em até 48 horas.";

/// A trava automática fica ligada, a não ser que `ANTIFRAUD_AUTO_HOLD=false`.
pub fn auto_hold_enabled() -> bool {
    auto_hold_enabled_from(std::env::var("ANTIFRAUD_AUTO_HOLD").ok().as_deref())
}

fn auto_hold_enabled_from(value: Option<&str>) -> bool {
    !matches!(
        value.map(|v| v.trim().to_ascii_lowercase()).as_deref(),
        Some("false" | "0" | "off" | "no")
    )
}

/// Recusa a ação de Jogo Real quando a conta tem trava aberta.
pub async fn ensure_no_open_hold<'e, E>(executor: E, user_id: &str) -> Result<(), ApiError>
where
    E: PgExecutor<'e>,
{
    let open: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM integrity_holds WHERE user_id = $1::uuid AND status = 'OPEN')",
    )
    .bind(user_id)
    .fetch_one(executor)
    .await?;
    if open {
        return Err(ApiError::Forbidden(HOLD_MESSAGE.into()));
    }
    Ok(())
}

/// Entre as contas informadas, as que têm trava aberta.
pub async fn open_hold_users(db: &PgPool, user_ids: &[String]) -> Result<Vec<String>, sqlx::Error> {
    if user_ids.is_empty() {
        return Ok(Vec::new());
    }
    sqlx::query_scalar(
        "SELECT user_id::text FROM integrity_holds \
         WHERE status = 'OPEN' AND user_id::text = ANY($1)",
    )
    .bind(user_ids)
    .fetch_all(db)
    .await
}

/// Checa cada par perdedor/ganhador da mão e trava os dois quando passa da regra.
/// Devolve as contas travadas agora. Erros vão para o log e não param a mesa.
pub async fn check_deflator_pairs_after_hand(
    db: &PgPool,
    pairs: Vec<(String, String)>,
) -> Vec<String> {
    if !auto_hold_enabled() {
        return Vec::new();
    }
    let mut unique: Vec<(String, String)> = pairs
        .into_iter()
        .filter(|(a, b)| a != b)
        .map(|(a, b)| if a <= b { (a, b) } else { (b, a) })
        .collect();
    unique.sort();
    unique.dedup();
    // Par com bot da casa fica fora: a trava procura 2 pessoas combinadas, e o
    // bot não combina jogada com ninguém (proprietário, 07/12/2026).
    let ids: Vec<String> = unique
        .iter()
        .flat_map(|(a, b)| [a.clone(), b.clone()])
        .collect();
    let bots: Vec<String> =
        sqlx::query_scalar("SELECT id::text FROM users WHERE id::text = ANY($1) AND is_bot")
            .bind(&ids)
            .fetch_all(db)
            .await
            .unwrap_or_default();
    unique.retain(|(a, b)| !bots.contains(a) && !bots.contains(b));

    let mut held = Vec::new();
    for (a, b) in unique {
        match check_pair(db, &a, &b).await {
            Ok(mut new_holds) => held.append(&mut new_holds),
            Err(err) => {
                error!(error = ?err, player_a = %a, player_b = %b, "Integrity hold check failed")
            }
        }
    }
    held
}

async fn check_pair(db: &PgPool, a: &str, b: &str) -> Result<Vec<String>, sqlx::Error> {
    // Depois de uma liberação, só conta o que aconteceu depois dela.
    let since: i64 = sqlx::query_scalar(
        "SELECT COALESCE(EXTRACT(EPOCH FROM MAX(decided_at))::BIGINT, 0) FROM integrity_holds \
         WHERE status = 'RELEASED' AND reason = $3 \
           AND ((user_id::text = $1 AND partner_user_id::text = $2) \
             OR (user_id::text = $2 AND partner_user_id::text = $1))",
    )
    .bind(a)
    .bind(b)
    .bind(REASON_DEFLATOR_PAIR)
    .fetch_one(db)
    .await?;
    let stats = crate::antifraud_report::pair_deflator_stats(db, a, b, since).await?;
    if !stats.hold() {
        return Ok(Vec::new());
    }
    let evidence = serde_json::json!({
        "deflator_hands": stats.deflator_hands,
        "hands_together": stats.hands_together,
        "cashback_cents": stats.cashback_cents,
        "gross_cents": stats.gross_cents,
        "net_cents": stats.net_cents,
        "window_days": crate::antifraud_report::DEFAULT_WINDOW_DAYS,
    });

    let mut tx = db.begin().await?;
    let mut opened = Vec::new();
    for (user, partner) in [(a, b), (b, a)] {
        let inserted: Option<String> = sqlx::query_scalar(
            "INSERT INTO integrity_holds (user_id, partner_user_id, reason, evidence, review_due_at) \
             SELECT u.id, p.id, $3, $4, NOW() + make_interval(hours => $5) \
             FROM users u LEFT JOIN users p ON p.id::text = $2 \
             WHERE u.id::text = $1 \
             ON CONFLICT (user_id) WHERE status = 'OPEN' DO NOTHING \
             RETURNING user_id::text",
        )
        .bind(user)
        .bind(partner)
        .bind(REASON_DEFLATOR_PAIR)
        .bind(&evidence)
        .bind(REVIEW_HOURS as i32)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(user_id) = inserted {
            sqlx::query(
                "INSERT INTO audit_logs (user_id, action, metadata) \
                 VALUES ($1, 'INTEGRITY_HOLD_OPENED', $2)",
            )
            .bind(&user_id)
            .bind(serde_json::json!({
                "partner_user_id": partner,
                "reason": REASON_DEFLATOR_PAIR,
                "evidence": evidence,
            }))
            .execute(&mut *tx)
            .await?;
            opened.push(user_id);
        }
    }
    tx.commit().await?;

    if !opened.is_empty() {
        info!(held = ?opened, "Integrity hold opened for cross deflator cashback");
        notify_admins(db, a, b, &evidence).await;
    }
    Ok(opened)
}

async fn notify_admins(db: &PgPool, a: &str, b: &str, evidence: &serde_json::Value) {
    let names: Vec<String> =
        sqlx::query_scalar("SELECT username FROM users WHERE id::text = ANY($1) ORDER BY username")
            .bind(vec![a.to_string(), b.to_string()])
            .fetch_all(db)
            .await
            .unwrap_or_default();
    let admins: Vec<String> = match sqlx::query_scalar(
        "SELECT email FROM users WHERE role = 'admin' AND status = 'active' AND email <> ''",
    )
    .fetch_all(db)
    .await
    {
        Ok(emails) => emails,
        Err(err) => {
            warn!(error = ?err, "Could not load admin e-mails for integrity hold alert");
            return;
        }
    };
    let cashback = evidence["cashback_cents"].as_i64().unwrap_or(0);
    let hands = evidence["deflator_hands"].as_i64().unwrap_or(0);
    for email in admins {
        if let Err(err) =
            crate::email_service::send_integrity_hold_email(&email, &names, hands, cashback).await
        {
            warn!(error = %err, "Integrity hold alert e-mail failed");
        }
    }
}

// ─── Painel do admin ───

#[derive(Debug, Serialize)]
pub struct HoldView {
    pub id: String,
    pub user_id: String,
    pub username: String,
    pub partner_user_id: Option<String>,
    pub partner_username: Option<String>,
    pub reason: String,
    pub evidence: serde_json::Value,
    pub status: String,
    pub opened_at: String,
    pub review_due_at: String,
    /// Aberta e com o prazo de 48 horas vencido.
    pub overdue: bool,
    pub decided_at: Option<String>,
    pub decision_note: Option<String>,
}

type HoldRow = (
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    String,
    serde_json::Value,
    String,
    String,
    String,
    bool,
    Option<String>,
    Option<String>,
);

pub async fn list_holds(db: &PgPool) -> Result<Vec<HoldView>, sqlx::Error> {
    let rows: Vec<HoldRow> = sqlx::query_as(
        "SELECT h.id::text, h.user_id::text, COALESCE(u.username, ''), h.partner_user_id::text, \
                p.username, h.reason, h.evidence, h.status, \
                to_char(h.opened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), \
                to_char(h.review_due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), \
                h.status = 'OPEN' AND h.review_due_at < NOW(), \
                to_char(h.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), \
                h.decision_note \
         FROM integrity_holds h \
         LEFT JOIN users u ON u.id = h.user_id \
         LEFT JOIN users p ON p.id = h.partner_user_id \
         WHERE h.status = 'OPEN' OR h.decided_at > NOW() - INTERVAL '30 days' \
         ORDER BY (h.status = 'OPEN') DESC, h.review_due_at ASC, h.decided_at DESC \
         LIMIT 200",
    )
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(
                id,
                user_id,
                username,
                partner_user_id,
                partner_username,
                reason,
                evidence,
                status,
                opened_at,
                review_due_at,
                overdue,
                decided_at,
                decision_note,
            )| HoldView {
                id,
                user_id,
                username,
                partner_user_id,
                partner_username,
                reason,
                evidence,
                status,
                opened_at,
                review_due_at,
                overdue,
                decided_at,
                decision_note,
            },
        )
        .collect())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Release,
    Ban,
}

/// Fecha a trava. Banir também muda a conta para `banned` e derruba as sessões.
pub async fn decide(
    db: &PgPool,
    hold_id: &str,
    admin_id: &str,
    decision: Decision,
    note: Option<&str>,
) -> Result<HoldView, ApiError> {
    let hold_uuid = uuid::Uuid::parse_str(hold_id)
        .map_err(|_| ApiError::BadRequest("Invalid hold id".into()))?;
    let status = match decision {
        Decision::Release => "RELEASED",
        Decision::Ban => "BANNED",
    };
    let mut tx = db.begin().await?;
    let user_id: Option<uuid::Uuid> = sqlx::query_scalar(
        "UPDATE integrity_holds SET status = $2, decided_at = NOW(), decided_by = $3::uuid, \
             decision_note = $4 \
         WHERE id = $1 AND status = 'OPEN' RETURNING user_id",
    )
    .bind(hold_uuid)
    .bind(status)
    .bind(admin_id)
    .bind(note.map(str::trim).filter(|n| !n.is_empty()))
    .fetch_optional(&mut *tx)
    .await?;
    let Some(user_id) = user_id else {
        return Err(ApiError::BadRequest(
            "Trava não encontrada ou já decidida".into(),
        ));
    };
    if decision == Decision::Ban {
        if user_id.to_string() == admin_id {
            return Err(ApiError::BadRequest(
                "Cannot suspend or ban your own admin account".into(),
            ));
        }
        sqlx::query(
            "UPDATE users SET status = 'banned', token_version = token_version + 1 WHERE id = $1",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query("INSERT INTO audit_logs (user_id, action, metadata) VALUES ($1, $2, $3)")
        .bind(admin_id)
        .bind(match decision {
            Decision::Release => "INTEGRITY_HOLD_RELEASED",
            Decision::Ban => "INTEGRITY_HOLD_BANNED",
        })
        .bind(serde_json::json!({
            "hold_id": hold_id,
            "target_user_id": user_id,
            "note": note,
        }))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    list_holds(db)
        .await?
        .into_iter()
        .find(|hold| hold.id == hold_id)
        .ok_or_else(|| ApiError::Internal("Hold vanished after decision".into()))
}

#[derive(Debug, Deserialize, Default)]
pub struct DecisionBody {
    pub note: Option<String>,
}

/// GET /api/admin/antifraud/holds — travas abertas e as decididas nos últimos 30 dias.
pub async fn list_holds_handler(
    RequireAuth(auth_user): RequireAuth,
    State(state): State<AppState>,
) -> Result<Json<Vec<HoldView>>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    Ok(Json(list_holds(&state.db).await?))
}

/// POST /api/admin/antifraud/holds/:id/release — libera a conta.
pub async fn release_hold_handler(
    RequireAuth(auth_user): RequireAuth,
    State(state): State<AppState>,
    Path(hold_id): Path<String>,
    body: Option<Json<DecisionBody>>,
) -> Result<Json<HoldView>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let note = body.and_then(|Json(body)| body.note);
    Ok(Json(
        decide(
            &state.db,
            &hold_id,
            &auth_user.user_id,
            Decision::Release,
            note.as_deref(),
        )
        .await?,
    ))
}

/// POST /api/admin/antifraud/holds/:id/ban — bane a conta.
pub async fn ban_hold_handler(
    RequireAuth(auth_user): RequireAuth,
    State(state): State<AppState>,
    Path(hold_id): Path<String>,
    body: Option<Json<DecisionBody>>,
) -> Result<Json<HoldView>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let note = body.and_then(|Json(body)| body.note);
    Ok(Json(
        decide(
            &state.db,
            &hold_id,
            &auth_user.user_id,
            Decision::Ban,
            note.as_deref(),
        )
        .await?,
    ))
}

/// GET /api/me/integrity-hold — o jogador vê se a conta está em análise.
#[derive(Debug, Serialize)]
pub struct MyHold {
    pub on_hold: bool,
    pub review_due_at: Option<String>,
    pub message: Option<&'static str>,
}

pub async fn my_hold_handler(
    RequireAuth(auth_user): RequireAuth,
    State(state): State<AppState>,
) -> Result<Json<MyHold>, ApiError> {
    let due: Option<String> = sqlx::query_scalar(
        "SELECT to_char(review_due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') \
         FROM integrity_holds WHERE user_id = $1::uuid AND status = 'OPEN'",
    )
    .bind(&auth_user.user_id)
    .fetch_optional(&state.db)
    .await?;
    Ok(Json(MyHold {
        on_hold: due.is_some(),
        message: due.as_ref().map(|_| HOLD_MESSAGE),
        review_due_at: due,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_hold_is_on_unless_explicitly_disabled() {
        assert!(auto_hold_enabled_from(None));
        assert!(auto_hold_enabled_from(Some("true")));
        assert!(auto_hold_enabled_from(Some("")));
        assert!(!auto_hold_enabled_from(Some("false")));
        assert!(!auto_hold_enabled_from(Some(" FALSE ")));
        assert!(!auto_hold_enabled_from(Some("0")));
        assert!(!auto_hold_enabled_from(Some("off")));
    }
}
