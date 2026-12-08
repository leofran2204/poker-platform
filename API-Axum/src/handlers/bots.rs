//! Endpoints admin da frota de bots da casa (Play Money e Jogo Real).
//!
//! POST /api/admin/bots/ensure-pool — cria as 72 contas bot_*
//! POST /api/admin/bots/start — liga N bots numa mesa (Jogo Real: 1 por mesa)
//! POST /api/admin/bots/stop — desliga os bots da mesa (cashout)
//! POST /api/admin/bots/start-tournament — inscreve N bots num torneio (Jogo Real: 1)
//! POST /api/admin/bots/stop-tournament — desliga os bots do torneio (sit-out)
//! GET  /api/admin/bots/status — elenco + deploys ativos (mesas e torneios)
//! GET  /api/admin/bots/wallets — carteira real de cada bot
//! GET  /api/admin/bots/:id/ledger — últimos movimentos reais do bot
//! POST /api/admin/bots/:id/fund — admin repassa saldo real ao bot
//! POST /api/admin/bots/:id/defund — admin recolhe o saldo real do bot

use axum::extract::{Path, State};
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::bots::{all_strategies, BotError, BOT_POOL_SIZE};
use crate::error::ApiError;
use crate::middleware::auth::RequireAuth;
use crate::state::AppState;

fn bot_err(e: BotError) -> ApiError {
    ApiError::BadRequest(e.0)
}

#[derive(Debug, Serialize)]
pub struct PoolResponse {
    pub created: i64,
    pub total: i64,
    pub pool_size: i64,
}

/// POST /api/admin/bots/ensure-pool
pub async fn ensure_pool(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
) -> Result<Json<PoolResponse>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let (created, total) = state.bots.ensure_pool().await.map_err(bot_err)?;
    Ok(Json(PoolResponse {
        created,
        total,
        pool_size: BOT_POOL_SIZE,
    }))
}

#[derive(Debug, Deserialize)]
pub struct BotGroupBody {
    /// Estilo com características opcionais: `tag`, `lag+limp+tilt`.
    pub personality: String,
    pub count: usize,
}

fn parse_body_groups(
    groups: &Option<Vec<BotGroupBody>>,
) -> Result<Vec<(crate::bots::BotStyle, usize)>, ApiError> {
    let groups = groups.as_deref().unwrap_or(&[]);
    groups
        .iter()
        .map(|g| {
            crate::bots::BotStyle::parse(&g.personality)
                .map(|p| (p, g.count))
                .ok_or_else(|| {
                    ApiError::BadRequest(format!("personalidade desconhecida: {}", g.personality))
                })
        })
        .collect()
}

#[derive(Debug, Deserialize)]
pub struct StartBotsBody {
    pub table_id: String,
    pub count: usize,
    pub strategy: Option<String>,
    /// Mix opcional: [{"personality":"tag","count":2},...] somando `count`.
    /// Ausente = tudo Lag (compatível).
    pub groups: Option<Vec<BotGroupBody>>,
}

#[derive(Debug, Serialize)]
pub struct StartBotsResponse {
    pub table_id: String,
    pub table_name: String,
    pub strategy: String,
    pub bots: Vec<String>,
}

/// POST /api/admin/bots/start
pub async fn start_bots(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
    Json(body): Json<StartBotsBody>,
) -> Result<Json<StartBotsResponse>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let strategy = body
        .strategy
        .unwrap_or_else(|| crate::bots::STRATEGY_LAG_V2.to_string());
    let groups = parse_body_groups(&body.groups)?;
    let dep = state
        .bots
        .start(&body.table_id, body.count, &strategy, &groups)
        .await
        .map_err(bot_err)?;
    Ok(Json(StartBotsResponse {
        table_id: dep.table_id,
        table_name: dep.table_name,
        strategy: dep.strategy,
        bots: dep.bot_ids,
    }))
}

#[derive(Debug, Deserialize)]
pub struct StopBotsBody {
    pub table_id: String,
}

#[derive(Debug, Serialize)]
pub struct StopBotsResponse {
    pub table_id: String,
    pub refunded_chips: i64,
}

/// POST /api/admin/bots/stop
pub async fn stop_bots(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
    Json(body): Json<StopBotsBody>,
) -> Result<Json<StopBotsResponse>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let refunded = state.bots.stop(&body.table_id).await.map_err(bot_err)?;
    Ok(Json(StopBotsResponse {
        table_id: body.table_id,
        refunded_chips: refunded,
    }))
}

#[derive(Debug, Serialize)]
pub struct BotTableStatus {
    pub table_id: String,
    pub table_name: String,
    pub strategy: String,
    pub variant: String,
    pub started_at: i64,
    pub bots_total: i64,
    pub bots_alive: i64,
    pub hands_played: i64,
    pub leader: Option<BotSeatInfo>,
    pub seats: Vec<BotSeatInfo>,
    pub personalities: std::collections::HashMap<String, String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct BotSeatInfo {
    pub username: String,
    pub chips: i64,
    /// Personalidade do bot neste deploy (ex.: "tag"). None p/ humanos.
    pub personality: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct BotTournamentPlayer {
    pub username: String,
    pub personality: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BotTournamentStatus {
    pub tournament_id: String,
    pub tournament_name: String,
    pub strategy: String,
    pub bots_total: usize,
    pub personalities: std::collections::HashMap<String, String>,
    pub players: Vec<BotTournamentPlayer>,
}

#[derive(Debug, Serialize)]
pub struct BotsStatusResponse {
    pub pool_total: i64,
    pub pool_free: i64,
    pub strategies: Vec<String>,
    pub tables: Vec<BotTableStatus>,
    pub tournaments: Vec<BotTournamentStatus>,
}

/// GET /api/admin/bots/status
pub async fn bots_status(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
) -> Result<Json<BotsStatusResponse>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let pool_total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE is_bot")
        .fetch_one(&state.db)
        .await?;
    let deployments = state.bots.status().await;
    let busy: i64 = deployments.iter().map(|d| d.bot_ids.len() as i64).sum();
    let mut tables = Vec::new();
    for dep in deployments {
        let table_uuid = uuid::Uuid::parse_str(&dep.table_id)
            .map_err(|_| ApiError::BadRequest("deploy com table_id invalido".to_string()))?;
        let seats: Vec<(String, String, i64)> = sqlx::query_as(
            "SELECT u.id::text, u.username, s.chips FROM cash_game_seats s \
             JOIN users u ON u.id = s.user_id \
             WHERE s.table_id = $1 AND s.status = 'ACTIVE' AND u.is_bot \
             ORDER BY s.chips DESC",
        )
        .bind(table_uuid)
        .fetch_all(&state.db)
        .await?;
        let hands_played: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM hand_history WHERE table_id = $1")
                .bind(table_uuid)
                .fetch_one(&state.db)
                .await
                .unwrap_or(0)
                - dep.hands_at_start;
        let seat_infos: Vec<BotSeatInfo> = seats
            .into_iter()
            .map(|(user_id, username, chips)| BotSeatInfo {
                username,
                chips,
                personality: dep.personalities.get(&user_id).cloned(),
            })
            .collect();
        let alive = seat_infos.iter().filter(|s| s.chips > 0).count() as i64;
        tables.push(BotTableStatus {
            table_id: dep.table_id,
            table_name: dep.table_name,
            strategy: dep.strategy,
            variant: dep.variant,
            started_at: dep.started_at,
            bots_total: dep.bot_ids.len() as i64,
            bots_alive: alive,
            hands_played: hands_played.max(0),
            leader: seat_infos.first().cloned(),
            seats: seat_infos,
            personalities: dep.personalities,
        });
    }
    Ok(Json(BotsStatusResponse {
        pool_total,
        pool_free: pool_total - busy,
        strategies: all_strategies(),
        tables,
        tournaments: {
            let mut out = Vec::new();
            for d in state.bots.tournament_status().await {
                let names: Vec<(String, String)> =
                    sqlx::query_as("SELECT id::text, username FROM users WHERE is_bot")
                        .fetch_all(&state.db)
                        .await
                        .unwrap_or_default();
                let by_id: std::collections::HashMap<_, _> = names.into_iter().collect();
                out.push(BotTournamentStatus {
                    tournament_id: d.tournament_id,
                    tournament_name: d.tournament_name,
                    strategy: d.strategy,
                    bots_total: d.bot_ids.len(),
                    players: d
                        .bot_ids
                        .iter()
                        .map(|id| BotTournamentPlayer {
                            username: by_id.get(id).cloned().unwrap_or_else(|| id.clone()),
                            personality: d.personalities.get(id).cloned(),
                        })
                        .collect(),
                    personalities: d.personalities,
                });
            }
            out
        },
    }))
}

/// POST /api/admin/bots/start-tournament — inscreve N bots (lag_v2) no torneio play.
pub async fn start_tournament_bots(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
    Json(body): Json<StartTournamentBotsBody>,
) -> Result<Json<StartTournamentBotsResponse>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let strategy = body
        .strategy
        .unwrap_or_else(|| crate::bots::STRATEGY_LAG_V2.to_string());
    let groups = parse_body_groups(&body.groups)?;
    let dep = state
        .bots
        .start_tournament(&body.tournament_id, body.count, &strategy, &groups)
        .await
        .map_err(bot_err)?;
    Ok(Json(StartTournamentBotsResponse {
        tournament_id: dep.tournament_id,
        tournament_name: dep.tournament_name,
        strategy: dep.strategy,
        bots: dep.bot_ids,
    }))
}

/// POST /api/admin/bots/stop-tournament — desliga os bots do torneio (sit-out).
pub async fn stop_tournament_bots(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
    Json(body): Json<StopTournamentBotsBody>,
) -> Result<Json<StopTournamentBotsResponse>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let stopped = state
        .bots
        .stop_tournament(&body.tournament_id)
        .await
        .map_err(bot_err)?;
    Ok(Json(StopTournamentBotsResponse {
        tournament_id: body.tournament_id,
        bots_stopped: stopped,
    }))
}

#[derive(Debug, Deserialize)]
pub struct StartTournamentBotsBody {
    pub tournament_id: String,
    pub count: usize,
    pub strategy: Option<String>,
    pub groups: Option<Vec<BotGroupBody>>,
}

#[derive(Debug, Serialize)]
pub struct StartTournamentBotsResponse {
    pub tournament_id: String,
    pub tournament_name: String,
    pub strategy: String,
    pub bots: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct StopTournamentBotsBody {
    pub tournament_id: String,
}

#[derive(Debug, Serialize)]
pub struct StopTournamentBotsResponse {
    pub tournament_id: String,
    pub bots_stopped: usize,
}

// ─── Carteira de Jogo Real dos bots (decisão do proprietário em 07/12/2026) ───
//
// Cada bot tem a própria carteira real. O dinheiro vem do admin: ele deposita
// na conta dele e repassa uma parte para cada bot. Só o admin põe ou recolhe
// saldo; o bot não deposita, não saca por PIX e não transfere para jogador.

/// Teto de um repasse, contra erro de digitação (zeros a mais).
pub const MAX_BOT_TRANSFER_CENTS: i64 = 1_000_000;

#[derive(Debug, Deserialize)]
pub struct BotTransferBody {
    pub amount_cents: i64,
}

#[derive(Debug, Serialize)]
pub struct BotTransferResponse {
    pub bot_id: String,
    pub bot_balance_real_cents: i64,
    pub admin_balance_real_cents: i64,
}

#[derive(Debug, Serialize)]
pub struct BotWalletView {
    pub id: String,
    pub username: String,
    pub balance_real_cents: i64,
    /// Repasses menos recolhimentos: o dinheiro do admin que está com o bot.
    pub net_funded_cents: i64,
    /// Resultado em jogo no Jogo Real (cash + torneio), o mesmo do painel.
    pub profit_loss_cents: i64,
}

#[derive(Debug, Serialize)]
pub struct BotLedgerEntry {
    pub amount_cents: i64,
    pub balance_after_cents: i64,
    pub reason: String,
    pub reference: Option<String>,
    pub created_at: String,
}

/// GET /api/admin/bots/wallets
pub async fn bot_wallets(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
) -> Result<Json<Vec<BotWalletView>>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let rows: Vec<(uuid::Uuid, String, i64, i64)> = sqlx::query_as(
        "SELECT u.id, u.username, u.balance_real, \
           COALESCE((SELECT sum(l.amount_cents) FROM wallet_ledger l \
             WHERE l.user_id = u.id AND l.wallet = 'real' \
               AND l.reason IN ('bot_fund', 'bot_defund')), 0)::bigint \
         FROM users u WHERE u.is_bot ORDER BY u.username",
    )
    .fetch_all(&state.db)
    .await?;
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.0).collect();
    let profit = crate::player_profile::bot_profit_loss(&state.db, &ids).await?;
    Ok(Json(
        rows.into_iter()
            .map(|(id, username, balance, funded)| BotWalletView {
                id: id.to_string(),
                username,
                balance_real_cents: balance,
                net_funded_cents: funded,
                profit_loss_cents: profit.get(&id).copied().unwrap_or(0),
            })
            .collect(),
    ))
}

/// GET /api/admin/bots/:id/ledger — últimos 50 movimentos reais do bot.
pub async fn bot_ledger(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
    Path(bot_id): Path<String>,
) -> Result<Json<Vec<BotLedgerEntry>>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    let bot_uuid = parse_bot_id(&bot_id)?;
    let rows: Vec<(i64, i64, String, Option<String>, String)> = sqlx::query_as(
        "SELECT l.amount_cents, l.balance_after_cents, l.reason, l.reference, \
           to_char(l.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') \
         FROM wallet_ledger l JOIN users u ON u.id = l.user_id AND u.is_bot \
         WHERE l.user_id = $1 AND l.wallet = 'real' ORDER BY l.id DESC LIMIT 50",
    )
    .bind(bot_uuid)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(
                |(amount_cents, balance_after_cents, reason, reference, created_at)| {
                    BotLedgerEntry {
                        amount_cents,
                        balance_after_cents,
                        reason,
                        reference,
                        created_at,
                    }
                },
            )
            .collect(),
    ))
}

/// POST /api/admin/bots/:id/fund — repassa do saldo real do admin para o bot.
pub async fn fund_bot(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
    Path(bot_id): Path<String>,
    Json(body): Json<BotTransferBody>,
) -> Result<Json<BotTransferResponse>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    move_bot_money(&state, &auth_user.user_id, &bot_id, body.amount_cents, true).await
}

/// POST /api/admin/bots/:id/defund — recolhe o saldo real do bot para o admin.
pub async fn defund_bot(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
    Path(bot_id): Path<String>,
    Json(body): Json<BotTransferBody>,
) -> Result<Json<BotTransferResponse>, ApiError> {
    crate::admin_panel::require_admin(&auth_user)?;
    move_bot_money(
        &state,
        &auth_user.user_id,
        &bot_id,
        body.amount_cents,
        false,
    )
    .await
}

fn parse_bot_id(raw: &str) -> Result<uuid::Uuid, ApiError> {
    uuid::Uuid::parse_str(raw).map_err(|_| ApiError::BadRequest("Bot inválido".into()))
}

/// Confere o valor de um repasse.
pub fn validate_bot_transfer(amount_cents: i64) -> Result<(), ApiError> {
    if amount_cents <= 0 {
        return Err(ApiError::BadRequest("O valor precisa ser positivo".into()));
    }
    if amount_cents > MAX_BOT_TRANSFER_CENTS {
        return Err(ApiError::BadRequest(
            "Cada repasse vai até R$ 10.000,00; faça em partes".into(),
        ));
    }
    Ok(())
}

/// Move dinheiro real entre o admin e um bot numa transação só, com os dois
/// lançamentos no livro da carteira e o registro em `audit_logs`.
async fn move_bot_money(
    state: &AppState,
    admin_id: &str,
    bot_id: &str,
    amount_cents: i64,
    to_bot: bool,
) -> Result<Json<BotTransferResponse>, ApiError> {
    validate_bot_transfer(amount_cents)?;
    let bot_uuid = parse_bot_id(bot_id)?;
    let mut tx = state.db.begin().await?;
    // Trava o bot antes do admin: sempre na mesma ordem.
    let is_bot: Option<bool> =
        sqlx::query_scalar("SELECT is_bot FROM users WHERE id = $1 FOR UPDATE")
            .bind(bot_uuid)
            .fetch_optional(&mut *tx)
            .await?;
    if is_bot != Some(true) {
        return Err(ApiError::BadRequest(
            "Repasse só vale para conta de bot".into(),
        ));
    }
    let admin_is_bot: Option<bool> =
        sqlx::query_scalar("SELECT is_bot FROM users WHERE id = $1::uuid FOR UPDATE")
            .bind(admin_id)
            .fetch_optional(&mut *tx)
            .await?;
    if admin_is_bot != Some(false) {
        return Err(ApiError::Forbidden("Conta de admin inválida".into()));
    }
    let bot_id = bot_uuid.to_string();
    if to_bot {
        crate::wallet::debit_wallet(
            &mut *tx,
            admin_id,
            amount_cents,
            crate::wallet::WalletKind::Real,
            crate::wallet::LedgerReason::BotFund,
            Some(&bot_id),
        )
        .await
        .map_err(|_| ApiError::BadRequest("Seu saldo real não cobre esse repasse".into()))?;
        crate::wallet::credit_wallet(
            &mut *tx,
            &bot_id,
            amount_cents,
            crate::wallet::WalletKind::Real,
            crate::wallet::LedgerReason::BotFund,
            Some(admin_id),
        )
        .await?;
    } else {
        // `debit_wallet` recusa bot no Real; o recolhimento tem trava própria.
        let debited = sqlx::query(
            "UPDATE users SET balance_real = balance_real - $1, ledger_reason = 'bot_defund', \
             ledger_ref = $3 WHERE id = $2 AND is_bot AND balance_real >= $1",
        )
        .bind(amount_cents)
        .bind(bot_uuid)
        .bind(admin_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if debited != 1 {
            return Err(ApiError::BadRequest(
                "O bot não tem esse saldo na carteira".into(),
            ));
        }
        crate::wallet::credit_wallet(
            &mut *tx,
            admin_id,
            amount_cents,
            crate::wallet::WalletKind::Real,
            crate::wallet::LedgerReason::BotDefund,
            Some(&bot_id),
        )
        .await?;
    }
    let (bot_balance, admin_balance): (i64, i64) = sqlx::query_as(
        "SELECT (SELECT balance_real FROM users WHERE id = $1), \
                (SELECT balance_real FROM users WHERE id = $2::uuid)",
    )
    .bind(bot_uuid)
    .bind(admin_id)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO audit_logs (user_id, action, metadata) VALUES ($1, $2, $3)")
        .bind(admin_id)
        .bind(if to_bot { "BOT_FUND" } else { "BOT_DEFUND" })
        .bind(serde_json::json!({
            "bot_id": bot_id,
            "amount_cents": amount_cents,
            "bot_balance_real": bot_balance,
            "admin_balance_real": admin_balance,
        }))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(BotTransferResponse {
        bot_id,
        bot_balance_real_cents: bot_balance,
        admin_balance_real_cents: admin_balance,
    }))
}
