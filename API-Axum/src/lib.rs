// Library crate for Poker API — exposes modules for integration testing
//
// This lib.rs re-exports the public API surface so that integration tests
// in `tests/` can access `build_router`, `AppState`, and `TournamentStore`
// without needing to duplicate the router construction logic.

pub mod academy;
pub mod admin_panel;
pub mod admin_routes;
pub mod antifraud_report;
pub mod binary_codec;
pub mod bots;
pub mod cash_seats;
pub mod clock;
pub mod deposit_requests;
pub mod email_service;
pub mod error;
pub mod estrutura;
pub mod fair_deal;
pub mod game_actor;
pub mod hand_stats;
pub mod handlers;
pub mod integrity_hold;
pub mod kyc;
pub mod middleware;
pub mod money_alerts;
pub mod payment_gateway;
pub mod payments_routes;
pub mod payout_worker;
pub mod pix_key_crypto;
pub mod player_profile;
pub mod presence;
pub mod refresh_tokens;
pub mod responsible_gaming;
pub mod seat_ip_guard;
pub mod session_cookie;
pub mod state;
pub mod support;
pub mod telemetry;
pub mod time_bank;
pub mod tournament_actor;
pub mod tournament_catalog;
pub mod tournament_coordinator;
pub mod tournament_store;
pub mod wallet;

use axum::extract::State;
use axum::routing::{get, patch, post, put};
use axum::Router;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::Instant;

use crate::handlers::course as course_handlers;
use crate::handlers::course_exam as course_exam_handlers;
use crate::handlers::course_watch as course_watch_handlers;
use crate::handlers::estrutura as estrutura_api;
use crate::handlers::presence as presence_handlers;
use crate::handlers::{auth, bots as bots_handlers, hand_history, lobby, tournament, websocket};
use crate::middleware::auth::RequireAuth;
use crate::middleware::rate_limit::{EnforceAcademyRateLimit, EnforceRateLimit};
use crate::state::AppState;
use axum::middleware::from_extractor_with_state;

static API_STARTED_AT: OnceLock<Instant> = OnceLock::new();
static ACTIVE_WEBSOCKET_CONNECTIONS: AtomicUsize = AtomicUsize::new(0);

pub struct WebSocketConnectionGuard;

impl Drop for WebSocketConnectionGuard {
    fn drop(&mut self) {
        ACTIVE_WEBSOCKET_CONNECTIONS.fetch_sub(1, Ordering::Relaxed);
    }
}

pub fn track_websocket_connection() -> WebSocketConnectionGuard {
    ACTIVE_WEBSOCKET_CONNECTIONS.fetch_add(1, Ordering::Relaxed);
    WebSocketConnectionGuard
}

/// Builds the Axum router with all routes wired.
///
/// Public routes (no auth):
///   - POST /api/auth/register
///   - POST /api/auth/login
///   - POST /api/auth/mfa/verify
///   - POST /api/auth/refresh
///   - POST /api/auth/logout
///   - GET  /api/lobby/tables
///   - GET  /api/lobby/tables/:id
///   - GET  /api/tournament/:id
///   - GET  /health
///   - POST /api/webhooks/pix (PIX Payment Webhook)
///
/// Protected routes (RequireAuth middleware):
///   - POST /api/lobby/join
///   - POST /api/lobby/leave
///   - POST /api/lobby/tables/:id/ws-ticket (short-lived WebSocket ticket)
///   - POST /api/lobby/tables/:id/watch-ticket (ticket to watch a running table)
///   - GET  /api/lobby/tables/:id/profiles (perfil de estilo de quem está sentado)
///   - POST /api/tournament/register
///   - POST /api/tournament/rebuy
///   - POST /api/tournament/addon
///   - GET  /api/hand-history/:hand_id
///   - POST /api/payments/pix/deposit
///   - POST /api/payments/pix/withdraw
///   - POST /api/payments/pix/withdraw/code (E-05: código por e-mail exigido no saque)
///   - WS   /ws/game/:table_id (JWT + funded active seat required)
///   - POST /api/admin/tables and PATCH /api/admin/tables/:id/status (admin role)
pub fn build_router(state: AppState) -> Router {
    API_STARTED_AT.get_or_init(Instant::now);
    Router::new()
        .route(
            "/api/academy/play",
            post(academy::play)
                .layer(axum::extract::DefaultBodyLimit::max(16 * 1024))
                .route_layer(
                    from_extractor_with_state::<EnforceAcademyRateLimit, AppState>(state.clone()),
                ),
        )
        // ─── Auth routes (public + rate limited) ───
        .route(
            "/api/auth/register",
            post(auth::register).route_layer(
                from_extractor_with_state::<EnforceRateLimit, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/auth/login",
            post(auth::login).route_layer(from_extractor_with_state::<EnforceRateLimit, AppState>(
                state.clone(),
            )),
        )
        .route(
            "/api/auth/mfa/verify",
            post(auth::mfa_verify)
                .route_layer(from_extractor_with_state::<EnforceRateLimit, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/auth/refresh",
            post(auth::refresh).route_layer(
                from_extractor_with_state::<EnforceRateLimit, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/auth/logout",
            post(auth::logout).route_layer(
                from_extractor_with_state::<EnforceRateLimit, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/auth/verify-email",
            post(auth::verify_email)
                .route_layer(from_extractor_with_state::<EnforceRateLimit, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/auth/resend-verification",
            post(auth::resend_verification)
                .route_layer(from_extractor_with_state::<EnforceRateLimit, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/auth/forgot-password",
            post(auth::forgot_password)
                .route_layer(from_extractor_with_state::<EnforceRateLimit, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/auth/reset-password",
            post(auth::reset_password)
                .route_layer(from_extractor_with_state::<EnforceRateLimit, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/auth/check",
            get(auth::check).route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                state.clone(),
            )),
        )
        .route(
            "/api/auth/me",
            get(auth::me).route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                state.clone(),
            )),
        )
        // ─── Proteção do jogador, KYC e suporte ───
        .route(
            "/api/responsible-gaming/settings",
            get(responsible_gaming::get_settings)
                .put(responsible_gaming::update_limits)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/responsible-gaming/self-exclusion",
            post(responsible_gaming::self_exclude)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/responsible-gaming/play-heartbeat",
            post(responsible_gaming::play_heartbeat)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/kyc",
            get(kyc::get_my_kyc)
                .post(kyc::submit_kyc)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/support/tickets",
            get(support::my_tickets)
                .post(support::create_ticket)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/kyc",
            get(kyc::list_kyc).route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                state.clone(),
            )),
        )
        .route(
            "/api/admin/kyc-duplicate-attempts",
            get(kyc::list_kyc_duplicate_attempts)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/kyc/:id",
            patch(kyc::review_kyc).route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                state.clone(),
            )),
        )
        .route(
            "/api/admin/support/tickets",
            get(support::admin_tickets)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/support/tickets/:id",
            patch(support::reply_ticket)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        // ─── Payment routes (PIX Deposit, Webhook & Withdraw + rate limited) ───
        .route(
            "/api/payments/pix/deposit",
            post(payments_routes::create_pix_deposit_handler).route_layer(
                from_extractor_with_state::<EnforceRateLimit, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/payments/pix/deposit/:tx_id",
            get(payments_routes::get_pix_deposit_status_handler).route_layer(
                from_extractor_with_state::<EnforceRateLimit, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/payments/pix/deposit/:tx_id/simulate",
            post(payments_routes::simulate_pix_deposit_handler).route_layer(
                from_extractor_with_state::<EnforceRateLimit, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/webhooks/pix",
            post(payments_routes::pix_webhook_handler),
        )
        .route(
            "/api/payments/pix/withdraw",
            post(payments_routes::create_pix_withdraw_handler).route_layer(
                from_extractor_with_state::<EnforceRateLimit, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/payments/pix/withdraw/code",
            post(payments_routes::request_withdraw_code_handler).route_layer(
                from_extractor_with_state::<EnforceRateLimit, AppState>(state.clone()),
            ),
        )
        // ─── Presence (online counter) ───
        .route("/api/presence/online", get(presence_handlers::online_count))
        .route(
            "/api/presence/heartbeat",
            post(presence_handlers::heartbeat)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/presence/offline",
            post(presence_handlers::offline)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        // ─── Course (progresso do aluno) ───
        .route(
            "/api/course/progress",
            get(course_handlers::get_progress)
                .post(course_handlers::save_progress)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/course/material",
            get(course_handlers::get_material)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/course/lesson",
            get(course_watch_handlers::get_lesson_state)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/course/watch",
            post(course_watch_handlers::post_watch)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/course/check",
            post(course_watch_handlers::post_check)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/course/certificate",
            get(course_exam_handlers::get_status)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/course/exam/start",
            post(course_exam_handlers::start_exam)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/course/exam/submit",
            post(course_exam_handlers::submit_exam)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        // Verificação pública do certificado (sem login, com limite de pedidos).
        .route(
            "/api/certificate/verify",
            get(course_exam_handlers::verify_certificate)
                .route_layer(
                    from_extractor_with_state::<EnforceAcademyRateLimit, AppState>(state.clone()),
                ),
        )
        // ─── Lobby routes ───
        .route("/api/lobby/tables", get(lobby::list_tables))
        .route(
            "/api/lobby/join",
            post(lobby::join_table).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/lobby/leave",
            post(lobby::leave_table).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/lobby/tables/:id/watch-ticket",
            post(websocket::create_watch_ticket)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                ))
                .route_layer(from_extractor_with_state::<EnforceRateLimit, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/lobby/tables/:id/ws-ticket",
            post(websocket::create_ws_ticket)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                ))
                .route_layer(from_extractor_with_state::<EnforceRateLimit, AppState>(
                    state.clone(),
                )),
        )
        .route("/api/lobby/tables/:id", get(lobby::get_table))
        .route(
            "/api/lobby/tables/:id/profiles",
            get(lobby::table_profiles)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                ))
                .route_layer(from_extractor_with_state::<EnforceRateLimit, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/estrutura",
            get(estrutura_api::get_estrutura)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/estrutura/backfill",
            get(estrutura_api::preview_backfill)
                .post(estrutura_api::execute_backfill)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/agentes/:id",
            patch(estrutura_api::configure_agent)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/agentes/:id/adjustments",
            post(estrutura_api::add_agent_adjustment)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/agentes/:id/cycle",
            get(estrutura_api::preview_agent_cycle)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/agentes/:id/close",
            post(estrutura_api::close_agent_cycle)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/lobby/waitlist",
            post(lobby::join_waitlist)
                .delete(lobby::leave_waitlist)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        // ─── Tournament routes ───
        .route("/api/lobby/tournaments", get(tournament::list_tournaments))
        .route(
            "/api/tournament/register",
            post(tournament::register_player)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route("/api/tournament/:id", get(tournament::get_tournament))
        .route(
            "/api/tournament/rebuy",
            post(tournament::rebuy_player)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/tournament/addon",
            post(tournament::addon_player)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/tournament/unregister",
            post(tournament::unregister_player)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/tournament/:id/registration",
            get(tournament::my_registration)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        // ─── Hand history routes (protected) ───
        .route(
            "/api/hand-history/:hand_id",
            get(hand_history::get_hand_history)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/tables/:id/history",
            get(hand_history::list_table_hand_histories)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        // ─── Admin & Antifraud routes (protected admin role) ───
        .route(
            "/api/wallet/mode",
            post(wallet::set_wallet_mode)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/wallet/pm-rebuy",
            post(wallet::pm_rebuy_handler)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/wallet/deposit-info",
            get(deposit_requests::deposit_info)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/wallet/ledger",
            get(wallet::my_ledger).route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                state.clone(),
            )),
        )
        .route(
            "/api/admin/ledger/reconcile",
            get(wallet::admin_ledger_reconcile)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/wallet/transactions",
            get(payments_routes::list_my_wallet_transactions).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/wallet/deposit-requests",
            get(deposit_requests::list_my_deposit_requests)
                .post(deposit_requests::create_deposit_request)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/deposit-requests",
            get(deposit_requests::admin_list_deposit_requests).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/admin/deposit-requests/:id/approve",
            post(deposit_requests::approve_deposit_request).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/admin/deposit-requests/:id/reject",
            post(deposit_requests::reject_deposit_request).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/admin/payouts/held",
            get(payout_worker::list_held_payouts)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/payouts/:id/approve",
            post(payout_worker::approve_payout)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/payouts/:id/reject",
            post(payout_worker::reject_payout)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/liabilities",
            get(admin_panel::admin_liabilities)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/stats",
            get(admin_panel::admin_stats)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/users",
            get(admin_panel::list_users)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/users/:id",
            patch(admin_panel::patch_user)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/users/:id/adjust-balance",
            post(admin_panel::adjust_balance)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/tournaments",
            get(admin_panel::list_admin_tournaments)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/tournaments",
            post(admin_panel::create_tournament)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/tournaments/:id",
            patch(admin_panel::patch_tournament)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/tournaments/:id/players",
            get(admin_panel::list_tournament_players)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/presence",
            get(admin_panel::admin_presence)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/audit-logs",
            get(admin_panel::list_audit_logs)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/antifraud/alerts",
            get(admin_routes::get_antifraud_alerts_handler).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/admin/antifraud/holds",
            get(integrity_hold::list_holds_handler)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/antifraud/holds/:id/release",
            post(integrity_hold::release_hold_handler)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/antifraud/holds/:id/ban",
            post(integrity_hold::ban_hold_handler)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/me/integrity-hold",
            get(integrity_hold::my_hold_handler)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/tables",
            get(admin_panel::list_admin_tables)
                .post(admin_routes::create_cash_table_handler)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/tables/:id/recovery/abort",
            post(admin_routes::abort_table_recovery_handler).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        .route(
            "/api/admin/tables/:id/status",
            patch(admin_routes::update_table_status_handler).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        // ─── B2B SaaS Admin routes ───
        .route(
            "/api/admin/clubs",
            post(admin_routes::create_club)
                .get(admin_routes::list_clubs)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/clubs/:id/financials",
            get(admin_routes::get_club_financials)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/clubs/:id/withdraw",
            post(admin_routes::withdraw_club_balance)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/clubs/:id/theme",
            put(admin_routes::update_club_theme)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/clubs/:id/agents",
            post(admin_routes::create_club_agent)
                .get(admin_routes::list_club_agents)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        // ─── Frota de bots jogadores (treino/testes; não é coach) ───
        .route(
            "/api/admin/bots/ensure-pool",
            post(bots_handlers::ensure_pool)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/bots/start",
            post(bots_handlers::start_bots)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/bots/stop",
            post(bots_handlers::stop_bots)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/bots/status",
            get(bots_handlers::bots_status)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/bots/start-tournament",
            post(bots_handlers::start_tournament_bots)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/bots/stop-tournament",
            post(bots_handlers::stop_tournament_bots)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/bots/wallets",
            get(bots_handlers::bot_wallets)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/bots/:id/ledger",
            get(bots_handlers::bot_ledger)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/bots/:id/fund",
            post(bots_handlers::fund_bot)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        .route(
            "/api/admin/bots/:id/defund",
            post(bots_handlers::defund_bot)
                .route_layer(from_extractor_with_state::<RequireAuth, AppState>(
                    state.clone(),
                )),
        )
        // ─── WebSocket route ───
        .route("/ws/game/:table_id", get(websocket::game_websocket))
        // ─── Health & Security Metrics check ───
        .route("/health", get(health_check))
        .route("/api/health", get(health_check))
        .route("/api/health/security", get(security_health_check))
        .route(
            "/api/metrics",
            get(prometheus_metrics).route_layer(
                from_extractor_with_state::<RequireAuth, AppState>(state.clone()),
            ),
        )
        .with_state(state)
}

/// Readiness endpoint. A process is healthy only while its authoritative
/// database is reachable; Redis is also checked whenever configured.
async fn health_check(
    State(state): State<AppState>,
) -> Result<&'static str, crate::error::ApiError> {
    let _: i32 = sqlx::query_scalar("SELECT 1").fetch_one(&state.db).await?;
    if let Some(redis) = &state.redis {
        let mut connection = redis.clone();
        let _: String = redis::cmd("PING")
            .query_async(&mut connection)
            .await
            .map_err(|error| {
                crate::error::ApiError::Internal(format!("Redis health check failed: {error}"))
            })?;
    }
    Ok("OK")
}

/// Public security-boundary metadata.
///
/// This endpoint intentionally does not claim that headers, TLS certificates,
/// container flags, or anti-fraud rules have been verified at runtime: those
/// controls are owned by the deployment gateway and operational checks. It
/// only exposes facts that this process can truthfully assert.
async fn security_health_check() -> axum::Json<serde_json::Value> {
    axum::Json(serde_json::json!({
        "status": "INFORMATIONAL",
        "transport": "HTTPS is terminated by the deployment gateway",
        "metrics_access": "administrator authentication required",
        "runtime_security_attestation": "not available from the application process"
    }))
}

/// Prometheus metrics endpoint (format: text/plain; version=0.0.4)
async fn prometheus_metrics(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
) -> Result<(axum::http::HeaderMap, String), crate::error::ApiError> {
    if auth_user.role != "admin" {
        return Err(crate::error::ApiError::Forbidden(
            "Metrics access is restricted to administrators".to_string(),
        ));
    }
    let mut headers = axum::http::HeaderMap::new();
    headers.insert(
        axum::http::header::CONTENT_TYPE,
        axum::http::HeaderValue::from_static("text/plain; version=0.0.4"),
    );

    let started_at = API_STARTED_AT.get_or_init(Instant::now);
    let uptime_seconds = started_at.elapsed().as_secs();
    let active_tables = state.active_tables.read().await.len();
    let active_websockets = ACTIVE_WEBSOCKET_CONNECTIONS.load(Ordering::Relaxed);
    let metrics_text = format!(
        "# HELP poker_uptime_seconds Total server uptime in seconds.\n\
         # TYPE poker_uptime_seconds counter\n\
         poker_uptime_seconds {uptime_seconds}\n\
         # HELP poker_active_websocket_connections Current active WebSockets.\n\
         # TYPE poker_active_websocket_connections gauge\n\
         poker_active_websocket_connections {active_websockets}\n\
         # HELP poker_active_table_actors Current in-process table actors.\n\
         # TYPE poker_active_table_actors gauge\n\
         poker_active_table_actors {active_tables}\n"
    );

    Ok((headers, metrics_text))
}
