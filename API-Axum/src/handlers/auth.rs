// Auth handlers — POST /api/auth/register, /login, /mfa/verify, /refresh,
//                 /logout, /verify-email, /resend-verification

use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::{Arc, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Semaphore;

use crate::email_service::{
    codes_equal_hash, generate_numeric_code, hash_code, hash_password_reset_code,
    password_reset_codes_equal, send_password_reset_email, send_verification_email, CODE_TTL_SECS,
};
use crate::error::ApiError;
use crate::state::AppState;

type PersistedUserRow = (
    String,
    String,
    String,
    String,
    String,
    String,
    i64,
    bool,
    Option<String>,
    i32,
    Option<i64>,
    i64,
    Option<i64>,
    i64,
);

// ─── Request / Response DTOs ───

#[derive(Debug, Deserialize)]
pub struct RegisterBody {
    pub email: String,
    pub password: String,
    /// Confirmação de senha (obrigatória quando require_email_verification;
    /// se enviada, deve sempre coincidir).
    #[serde(default)]
    pub password_confirm: Option<String>,
    pub username: String,
    /// Código de convite (`?ref=`). Obrigatório quando REQUIRE_INVITE=true (exceto 1º usuário).
    #[serde(default)]
    pub invite_code: Option<String>,
    #[serde(default)]
    pub date_of_birth: Option<String>,
    #[serde(default)]
    pub over_18: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct VerifyEmailBody {
    pub email: String,
    pub code: String,
}

#[derive(Debug, Deserialize)]
pub struct ResendVerificationBody {
    pub email: String,
}

#[derive(Debug, Deserialize)]
pub struct LoginBody {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct MfaVerifyBody {
    pub challenge: String,
    pub code: String,
}

#[derive(Debug, Default, Deserialize)]
pub struct RefreshBody {
    /// Vazio quando o site usa a sessão por cookie (`zt_refresh`).
    #[serde(default)]
    pub refresh_token: String,
}

#[derive(Debug, Deserialize)]
pub struct ForgotPasswordBody {
    pub email: String,
}

#[derive(Debug, Deserialize)]
pub struct ResetPasswordBody {
    pub email: String,
    pub code: String,
    pub password: String,
    pub password_confirm: String,
}

#[derive(Debug, Serialize)]
pub struct TokenResponse {
    pub token: String,
    pub refresh_token: String,
    pub expires_in: u64,
}

#[allow(dead_code)]
#[derive(Debug, Serialize)]
pub struct MfaRequiredResponse {
    pub mfa_required: bool,
    pub message: String,
}

// ─── Helpers ───

fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn account_status_db(status: &poker_engine::auth::AccountStatus) -> &'static str {
    match status {
        poker_engine::auth::AccountStatus::Active => "active",
        poker_engine::auth::AccountStatus::Suspended => "suspended",
        poker_engine::auth::AccountStatus::Banned => "banned",
        poker_engine::auth::AccountStatus::PendingEmailVerification => "pending_email_verification",
    }
}

fn role_db(role: &poker_engine::auth::UserRole) -> &'static str {
    match role {
        poker_engine::auth::UserRole::Player => "player",
        poker_engine::auth::UserRole::Admin => "admin",
        poker_engine::auth::UserRole::Moderator => "moderator",
    }
}

/// Emite o par de tokens de uma entrada na conta (login, MFA, verificação de
/// e-mail ou cadastro sem verificação) e abre a família do refresh token.
async fn issue_session_tokens(
    state: &AppState,
    user: &poker_engine::auth::User,
) -> Result<poker_engine::auth::TokenPair, ApiError> {
    let tokens = state
        .auth
        .read()
        .await
        .issue_tokens_for_user(user)
        .map_err(|error| ApiError::Internal(format!("Token issue failed: {error:?}")))?;
    crate::refresh_tokens::open_family(
        &state.db,
        &user.id,
        &tokens.refresh_token,
        now_epoch() as i64,
    )
    .await?;
    Ok(tokens)
}

/// Resposta de entrada na conta: quando traz o par de tokens, grava também os
/// cookies da sessão (ver `session_cookie`); o site pede o corpo sem tokens.
fn session_response(headers: &HeaderMap, body: serde_json::Value) -> Response {
    let token = body
        .get("token")
        .and_then(|v| v.as_str())
        .map(str::to_owned);
    let refresh = body
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .map(str::to_owned);
    match (token, refresh) {
        (Some(token), Some(refresh)) => {
            let ttl = body
                .get("expires_in")
                .and_then(|v| v.as_u64())
                .unwrap_or(900);
            crate::session_cookie::with_session(headers, body, &token, ttl, &refresh)
        }
        _ => Json(body).into_response(),
    }
}

/// Refresh token do corpo (scripts) ou do cookie (site). Do cookie, o pedido
/// precisa do cabeçalho anti-CSRF.
fn presented_refresh_token(
    headers: &HeaderMap,
    body: Option<Json<RefreshBody>>,
) -> Result<Option<String>, ApiError> {
    let from_body = body
        .map(|Json(body)| body.refresh_token)
        .filter(|token| !token.is_empty());
    if from_body.is_some() {
        return Ok(from_body);
    }
    let from_cookie =
        crate::session_cookie::read_cookie(headers, crate::session_cookie::REFRESH_COOKIE);
    if from_cookie.is_some() && !crate::session_cookie::csrf_ok(&axum::http::Method::POST, headers)
    {
        return Err(ApiError::Forbidden("Missing CSRF header".to_string()));
    }
    Ok(from_cookie)
}

/// POST /api/auth/register
pub async fn register(
    state: State<AppState>,
    headers: HeaderMap,
    body: Json<RegisterBody>,
) -> Result<Response, ApiError> {
    let Json(value) = register_inner(state, body).await?;
    Ok(session_response(&headers, value))
}

/// POST /api/auth/login
pub async fn login(
    state: State<AppState>,
    headers: HeaderMap,
    body: Json<LoginBody>,
) -> Result<Response, ApiError> {
    let Json(value) = login_inner(state, body).await?;
    Ok(session_response(&headers, value))
}

/// POST /api/auth/verify-email
pub async fn verify_email(
    state: State<AppState>,
    headers: HeaderMap,
    body: Json<VerifyEmailBody>,
) -> Result<Response, ApiError> {
    let Json(value) = verify_email_inner(state, body).await?;
    Ok(session_response(&headers, value))
}

/// POST /api/auth/mfa/verify
pub async fn mfa_verify(
    state: State<AppState>,
    headers: HeaderMap,
    body: Json<MfaVerifyBody>,
) -> Result<Response, ApiError> {
    let Json(value) = mfa_verify_inner(state, body).await?;
    Ok(session_response(&headers, value))
}

/// POST /api/auth/refresh — refresh token no corpo ou no cookie `zt_refresh`.
/// Recusado, apaga os cookies da sessão.
pub async fn refresh(
    state: State<AppState>,
    headers: HeaderMap,
    body: Option<Json<RefreshBody>>,
) -> Response {
    let token = match presented_refresh_token(&headers, body) {
        Ok(Some(token)) => token,
        Ok(None) => {
            return crate::session_cookie::clear_session(ApiError::Unauthorized(
                "Invalid refresh token".to_string(),
            ))
        }
        Err(error) => return error.into_response(),
    };
    match refresh_inner(
        state,
        Json(RefreshBody {
            refresh_token: token,
        }),
    )
    .await
    {
        Ok(Json(tokens)) => session_response(&headers, json!(tokens)),
        Err(error) => crate::session_cookie::clear_session(error),
    }
}

/// POST /api/auth/logout — encerra a família do refresh token (corpo ou
/// cookie) e apaga os cookies da sessão.
pub async fn logout(
    state: State<AppState>,
    headers: HeaderMap,
    body: Option<Json<RefreshBody>>,
) -> Result<Response, ApiError> {
    let Some(token) = presented_refresh_token(&headers, body)? else {
        return Ok(crate::session_cookie::clear_session(Json(
            json!({ "ok": true }),
        )));
    };
    let value = logout_inner(
        state,
        Json(RefreshBody {
            refresh_token: token,
        }),
    )
    .await?;
    Ok(crate::session_cookie::clear_session(value))
}

fn passwords_match(password: &str, confirm: &Option<String>) -> bool {
    match confirm {
        Some(c) => password == c,
        None => true, // campo omitido: aceito se flag de verificação desligada
    }
}

async fn issue_verification_code(
    state: &AppState,
    user_id: &str,
    email: &str,
    username: &str,
) -> Result<(), ApiError> {
    let code = generate_numeric_code();
    let code_hash = hash_code(&code);
    let now = now_epoch() as i64;
    let expires_at = now + CODE_TTL_SECS as i64;

    // Invalida códigos anteriores não consumidos
    sqlx::query(
        "UPDATE email_verification_codes SET consumed_at = $1 \
         WHERE user_id = $2::uuid AND consumed_at IS NULL",
    )
    .bind(now)
    .bind(user_id)
    .execute(&state.db)
    .await?;

    sqlx::query(
        "INSERT INTO email_verification_codes (user_id, code_hash, expires_at, created_at) \
         VALUES ($1::uuid, $2, $3, $4)",
    )
    .bind(user_id)
    .bind(&code_hash)
    .bind(expires_at)
    .bind(now)
    .execute(&state.db)
    .await?;

    send_verification_email(email, username, &code)
        .await
        .map_err(ApiError::Internal)?;
    Ok(())
}

fn persisted_user_from_row(row: PersistedUserRow) -> Result<poker_engine::auth::User, ApiError> {
    let (
        id,
        username,
        email,
        password_hash,
        role,
        status,
        balance,
        mfa_enabled,
        mfa_secret,
        failed_login_attempts,
        locked_until,
        created_at,
        last_login,
        token_version,
    ) = row;

    let role = match role.as_str() {
        "player" => poker_engine::auth::UserRole::Player,
        "admin" => poker_engine::auth::UserRole::Admin,
        "moderator" => poker_engine::auth::UserRole::Moderator,
        _ => {
            return Err(ApiError::Internal(
                "Persisted user has an invalid role".to_string(),
            ))
        }
    };
    let status = match status.as_str() {
        "active" => poker_engine::auth::AccountStatus::Active,
        "suspended" => poker_engine::auth::AccountStatus::Suspended,
        "banned" => poker_engine::auth::AccountStatus::Banned,
        "pending_email_verification" => poker_engine::auth::AccountStatus::PendingEmailVerification,
        _ => {
            return Err(ApiError::Internal(
                "Persisted user has an invalid account status".to_string(),
            ))
        }
    };

    Ok(poker_engine::auth::User {
        id,
        username,
        email,
        password_hash,
        role,
        status,
        balance,
        mfa_enabled,
        mfa_secret,
        failed_login_attempts: u32::try_from(failed_login_attempts)
            .map_err(|_| ApiError::Internal("Persisted login attempts are invalid".to_string()))?,
        locked_until: locked_until
            .map(u64::try_from)
            .transpose()
            .map_err(|_| ApiError::Internal("Persisted lock timestamp is invalid".to_string()))?,
        created_at: u64::try_from(created_at).map_err(|_| {
            ApiError::Internal("Persisted creation timestamp is invalid".to_string())
        })?,
        last_login: last_login
            .map(u64::try_from)
            .transpose()
            .map_err(|_| ApiError::Internal("Persisted login timestamp is invalid".to_string()))?,
        token_version,
    })
}

async fn load_persisted_user(
    state: &AppState,
    // `&'static str`: o predicado é sempre uma coluna fixa escrita no código.
    predicate: &'static str,
    value: &str,
) -> Result<Option<poker_engine::auth::User>, ApiError> {
    let query = format!(
        "SELECT id::text, username, email, password_hash, role, status, balance, \
         mfa_enabled, mfa_secret, failed_login_attempts, locked_until, created_at, last_login, token_version \
         FROM users WHERE {predicate} = $1"
    );
    let row: Option<PersistedUserRow> = sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(value)
        .fetch_optional(&state.db)
        .await?;
    row.map(persisted_user_from_row).transpose()
}

fn password_work_slots() -> Arc<Semaphore> {
    static SLOTS: OnceLock<Arc<Semaphore>> = OnceLock::new();
    let permits = std::env::var("AUTH_PASSWORD_WORKERS")
        .ok()
        .and_then(|value| value.parse::<usize>().ok())
        .filter(|value| *value > 0)
        .unwrap_or(4);
    Arc::clone(SLOTS.get_or_init(|| Arc::new(Semaphore::new(permits))))
}

async fn register_user_off_runtime(
    request: poker_engine::auth::RegisterRequest,
    jwt_secret: String,
) -> Result<Result<poker_engine::auth::User, poker_engine::auth::AuthResult>, ApiError> {
    let _permit = password_work_slots()
        .acquire_owned()
        .await
        .map_err(|_| ApiError::Internal("Password worker pool is unavailable".to_string()))?;
    tokio::task::spawn_blocking(move || {
        let mut auth = poker_engine::auth::AuthManager::new(&jwt_secret);
        auth.register_user(&request)
    })
    .await
    .map_err(|error| ApiError::Internal(format!("Password worker failed: {error}")))
}

async fn verify_password_off_runtime(
    password: String,
    password_hash: String,
) -> Result<bool, ApiError> {
    let _permit = password_work_slots()
        .acquire_owned()
        .await
        .map_err(|_| ApiError::Internal("Password worker pool is unavailable".to_string()))?;
    tokio::task::spawn_blocking(move || {
        poker_engine::auth::verify_password_hash(&password, &password_hash)
    })
    .await
    .map_err(|error| ApiError::Internal(format!("Password worker failed: {error}")))
}

fn is_strong_password(password: &str) -> bool {
    password.len() >= 8
        && password.chars().any(|c| c.is_ascii_uppercase())
        && password.chars().any(|c| c.is_ascii_lowercase())
        && password.chars().any(|c| c.is_ascii_digit())
}

async fn hash_password_off_runtime(password: String) -> Result<String, ApiError> {
    let _permit = password_work_slots()
        .acquire_owned()
        .await
        .map_err(|_| ApiError::Internal("Password worker pool is unavailable".to_string()))?;
    tokio::task::spawn_blocking(move || bcrypt::hash(password, 12))
        .await
        .map_err(|error| ApiError::Internal(format!("Password worker failed: {error}")))?
        .map_err(|_| ApiError::Internal("Password hashing failed".into()))
}
const MFA_CHALLENGE_TTL_SECS: i64 = 5 * 60;
const MFA_CHALLENGE_MAX_ATTEMPTS: i16 = 5;
const MFA_CHALLENGE_RETENTION_SECS: i64 = 24 * 60 * 60;

fn hash_mfa_challenge(challenge: &str) -> String {
    format!("{:x}", Sha256::digest(challenge.as_bytes()))
}

async fn create_mfa_challenge(state: &AppState, user_id: &str) -> Result<String, ApiError> {
    let challenge = format!("{}.{}", uuid::Uuid::new_v4(), uuid::Uuid::new_v4());
    let token_hash = hash_mfa_challenge(&challenge);
    let now = now_epoch() as i64;
    let expires_at = now + MFA_CHALLENGE_TTL_SECS;
    let mut tx = state.db.begin().await?;
    // Limpeza oportunista, limitada e indexada: mantém o request path curto
    // mesmo após longos períodos de operação.
    sqlx::query("DELETE FROM auth_mfa_challenges WHERE id IN (SELECT id FROM auth_mfa_challenges WHERE expires_at < $1 ORDER BY expires_at LIMIT 1000)")
        .bind(now - MFA_CHALLENGE_RETENTION_SECS)
        .execute(&mut *tx)
        .await?;

    sqlx::query(
        "UPDATE auth_mfa_challenges SET consumed_at = $1 \
         WHERE user_id = $2::uuid AND consumed_at IS NULL",
    )
    .bind(now)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO auth_mfa_challenges (user_id, token_hash, expires_at, created_at) \
         VALUES ($1::uuid, $2, $3, $4)",
    )
    .bind(user_id)
    .bind(token_hash)
    .bind(expires_at)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(challenge)
}

fn normalize_invite(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_uppercase())
}

fn referral_code_from_id(id: &str) -> String {
    id.chars()
        .filter(|c| c.is_ascii_hexdigit())
        .take(8)
        .collect::<String>()
        .to_ascii_uppercase()
}

async fn resolve_sponsor(state: &AppState, code: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(code) = normalize_invite(code) else {
        if !state.require_invite {
            return Ok(None);
        }
        let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM users")
            .fetch_one(&state.db)
            .await?;
        if count == 0 {
            return Ok(None);
        }
        return Err(ApiError::Forbidden(
            "Cadastro só com convite de quem já tem conta.".to_string(),
        ));
    };
    let row: Option<(String,)> =
        sqlx::query_as("SELECT id::text FROM users WHERE referral_code = $1")
            .bind(&code)
            .fetch_optional(&state.db)
            .await?;
    match row {
        Some((id,)) => Ok(Some(id)),
        None => Err(ApiError::BadRequest("Convite inválido.".to_string())),
    }
}

async fn finish_network_link(
    state: &AppState,
    new_user_id: &str,
    sponsor_id: Option<&str>,
) -> Result<(), ApiError> {
    let code = referral_code_from_id(new_user_id);
    let sponsor_uuid = sponsor_id.and_then(|s| uuid::Uuid::parse_str(s).ok());
    sqlx::query("UPDATE users SET referral_code = $2, sponsored_by = $3 WHERE id = $1::uuid")
        .bind(new_user_id)
        .bind(&code)
        .bind(sponsor_uuid)
        .execute(&state.db)
        .await?;
    if let Some(sid) = sponsor_id {
        let _ = sqlx::query(
            "UPDATE club_agents SET total_players_referred = total_players_referred + 1 \
             WHERE status = 'active' AND club_id IN ( \
               SELECT club_id FROM club_memberships WHERE user_id = $1::uuid AND status = 'active' \
             )",
        )
        .bind(sid)
        .execute(&state.db)
        .await;
        let _ = sqlx::query(
            "INSERT INTO club_memberships (user_id, club_id, role, status) \
             SELECT $1::uuid, club_id, 'player', 'active' \
             FROM club_memberships WHERE user_id = $2::uuid AND status = 'active' \
             ON CONFLICT DO NOTHING",
        )
        .bind(new_user_id)
        .bind(sid)
        .execute(&state.db)
        .await;
    }
    Ok(())
}

// ─── Handlers ───

/// POST /api/auth/register
///
/// Com `REQUIRE_EMAIL_VERIFICATION=true` (padrão em runtime de produto):
/// `{email, password, password_confirm, username}` →
/// `{email_verification_required, email, username, message}` (sem JWT).
///
/// Com flag desligada (testes): devolve tokens como antes.
async fn register_inner(
    State(state): State<AppState>,
    Json(body): Json<RegisterBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let birth_date = match body.date_of_birth.as_deref() {
        Some(value) => {
            let date = crate::clock::parse_date(value.trim())
                .map_err(|_| ApiError::BadRequest("Data de nascimento inválida".into()))?;
            crate::responsible_gaming::validate_adult(date)?;
            Some(date)
        }
        None if state.require_email_verification => {
            return Err(ApiError::BadRequest("date_of_birth is required".into()))
        }
        None => None,
    };
    if state.require_email_verification && body.over_18 != Some(true) {
        return Err(ApiError::BadRequest(
            "A declaração de maioridade é obrigatória".into(),
        ));
    }
    if state.require_email_verification {
        match &body.password_confirm {
            None => {
                return Err(ApiError::BadRequest(
                    "password_confirm is required".to_string(),
                ));
            }
            Some(confirm) if confirm != &body.password => {
                return Err(ApiError::BadRequest(
                    "password and password_confirm do not match".to_string(),
                ));
            }
            Some(_) => {}
        }
    } else if !passwords_match(&body.password, &body.password_confirm) {
        return Err(ApiError::BadRequest(
            "password and password_confirm do not match".to_string(),
        ));
    }

    // «bot_» identifica os bots da casa na mesa; ninguém se passa por um deles.
    if crate::bots::is_reserved_bot_name(&body.username) {
        return Err(ApiError::BadRequest(
            "Nomes que começam com «bot_» são reservados aos bots da casa".into(),
        ));
    }

    let sponsor_id = resolve_sponsor(&state, body.invite_code.as_deref()).await?;

    let request = poker_engine::auth::RegisterRequest {
        username: body.username.clone(),
        email: body.email.clone(),
        password: body.password.clone(),
    };

    let mut user = register_user_off_runtime(request, state.jwt_secret.clone())
        .await?
        .map_err(|error| match error {
            poker_engine::auth::AuthResult::UsernameAlreadyExists => {
                ApiError::Conflict("Username already exists".to_string())
            }
            poker_engine::auth::AuthResult::EmailAlreadyExists => {
                ApiError::Conflict("Email already exists".to_string())
            }
            poker_engine::auth::AuthResult::PasswordTooWeak => ApiError::BadRequest(
                "Password too weak (min 8 chars, 1 upper, 1 lower, 1 digit)".to_string(),
            ),
            poker_engine::auth::AuthResult::InvalidEmail => {
                ApiError::BadRequest("Invalid email".to_string())
            }
            _ => ApiError::Internal(format!("Auth error: {error:?}")),
        })?;

    if state.require_email_verification {
        user.status = poker_engine::auth::AccountStatus::PendingEmailVerification;
    }

    // Persist user to PostgreSQL
    let persist_result = sqlx::query(
        r#"
        INSERT INTO users (
            id, username, email, password_hash, role, status, balance, mfa_enabled, created_at,
            balance_pm_cash, balance_pm_mtt, balance_real, last_pm_reset_date, preferred_wallet_mode,
            date_of_birth, over_18_declared_at
        )
        VALUES (
            $1::uuid, $2, $3, $4, $5, $6, $7, $8, $9,
            $10, $11, 0, (timezone('America/Sao_Paulo', now()))::date, 'real',
            $12, CASE WHEN $13 THEN NOW() ELSE NULL END
        )
        "#,
    )
    .bind(&user.id)
    .bind(&user.username)
    .bind(&user.email)
    .bind(&user.password_hash)
    .bind(role_db(&user.role))
    .bind(account_status_db(&user.status))
    .bind(crate::wallet::PM_CASH_DAILY_CENTS)
    .bind(user.mfa_enabled)
    .bind(user.created_at as i64)
    .bind(crate::wallet::PM_CASH_DAILY_CENTS)
    .bind(crate::wallet::PM_MTT_DAILY_CENTS)
    .bind(birth_date)
    .bind(body.over_18.unwrap_or(false))
    .execute(&state.db)
    .await;
    if let Err(error) = persist_result {
        return Err(error.into());
    }

    finish_network_link(&state, &user.id, sponsor_id.as_deref()).await?;

    state.auth.write().await.upsert_persisted_user(user.clone());

    if state.require_email_verification {
        if let Err(e) = issue_verification_code(&state, &user.id, &user.email, &user.username).await
        {
            tracing::error!(error = ?e, "failed to issue verification code after register");
            // Conta criada; usuário pode reenviar. Não desfaz o registro.
        }
        return Ok(Json(json!({
            "email_verification_required": true,
            "email": user.email,
            "username": user.username,
            "message": "Conta criada. Verifique seu e-mail e informe o código de 6 dígitos para ativar o acesso.",
        })));
    }

    // Generate token pair (modo legado / testes)
    let tokens = issue_session_tokens(&state, &user).await?;

    let expires_in = tokens.expires_at.saturating_sub(now_epoch());

    Ok(Json(json!({
        "token": tokens.access_token,
        "refresh_token": tokens.refresh_token,
        "expires_in": expires_in,
        "email_verification_required": false,
    })))
}

/// POST /api/auth/login
/// Request: `{email, password}` → Response: `{token, mfa_required?}`
async fn login_inner(
    State(state): State<AppState>,
    Json(body): Json<LoginBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    // PostgreSQL is authoritative. Bcrypt runs before the row lock, while the
    // counter transition is serialized so independent replicas cannot lose
    // failed attempts through read-modify-write races.
    let snapshot = load_persisted_user(&state, "email", &body.email)
        .await?
        .ok_or_else(|| ApiError::Unauthorized("Invalid credentials".to_string()))?;
    let password_valid =
        verify_password_off_runtime(body.password, snapshot.password_hash.clone()).await?;
    let now = now_epoch() as i64;
    let mut tx = state.db.begin().await?;
    let current_row: Option<PersistedUserRow> = sqlx::query_as(
        concat!(
            "SELECT id::text, username, email, password_hash, role, status, balance, ",
            "mfa_enabled, mfa_secret, failed_login_attempts, locked_until, created_at, last_login, token_version ",
            "FROM users WHERE id = $1::uuid FOR UPDATE"
        ),
    )
    .bind(&snapshot.id)
    .fetch_optional(&mut *tx)
    .await?;
    let mut user = current_row
        .map(persisted_user_from_row)
        .transpose()?
        .ok_or_else(|| ApiError::Unauthorized("Invalid credentials".to_string()))?;

    // A password change between the initial read and the row lock invalidates
    // this attempt. The client can retry against the new credential.
    if user.password_hash != snapshot.password_hash {
        tx.rollback().await?;
        return Err(ApiError::Unauthorized("Invalid credentials".to_string()));
    }

    if user
        .locked_until
        .is_some_and(|locked_until| locked_until > now as u64)
    {
        tx.rollback().await?;
        return Err(ApiError::Unauthorized("Invalid credentials".to_string()));
    }

    if !password_valid {
        let previous_lock_expired = user
            .locked_until
            .is_some_and(|locked_until| locked_until <= now as u64);
        let base_attempts = if previous_lock_expired {
            0
        } else {
            user.failed_login_attempts
        };
        let next_attempts = base_attempts.saturating_add(1);
        let next_locked_until = (next_attempts >= poker_engine::auth::MAX_LOGIN_ATTEMPTS)
            .then_some(
                now + i64::try_from(poker_engine::auth::LOCKOUT_DURATION_SECS)
                    .expect("lockout duration fits i64"),
            );
        sqlx::query(
            "UPDATE users SET failed_login_attempts = $1, locked_until = $2 WHERE id = $3::uuid",
        )
        .bind(i32::try_from(next_attempts).map_err(|_| {
            ApiError::Internal("Login attempt counter exceeds database range".to_string())
        })?)
        .bind(next_locked_until)
        .bind(&user.id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Err(ApiError::Unauthorized("Invalid credentials".to_string()));
    }

    match user.status {
        poker_engine::auth::AccountStatus::Suspended => {
            tx.rollback().await?;
            return Err(ApiError::Forbidden("Account suspended".to_string()));
        }
        poker_engine::auth::AccountStatus::Banned => {
            tx.rollback().await?;
            return Err(ApiError::Forbidden("Account banned".to_string()));
        }
        poker_engine::auth::AccountStatus::Active
        | poker_engine::auth::AccountStatus::PendingEmailVerification => {}
    }

    let username = user.username.clone();
    if user.mfa_enabled {
        tx.commit().await?;
        state.auth.write().await.upsert_persisted_user(user.clone());
        let challenge = create_mfa_challenge(&state, &user.id).await?;
        return Ok(Json(json!({
            "mfa_required": true,
            "mfa_challenge": challenge,
            "expires_in": MFA_CHALLENGE_TTL_SECS,
            "message": "MFA code required.",
        })));
    }

    sqlx::query(
        "UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login = $1 WHERE id = $2::uuid",
    )
    .bind(now)
    .bind(&user.id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    user.failed_login_attempts = 0;
    user.locked_until = None;
    user.last_login = Some(now as u64);
    state.auth.write().await.upsert_persisted_user(user.clone());

    if state.require_email_verification
        && user.status == poker_engine::auth::AccountStatus::PendingEmailVerification
    {
        return Ok(Json(json!({
            "email_verification_required": true,
            "email": body.email.to_lowercase(),
            "username": username,
            "message": "Confirme o código enviado ao seu e-mail para ativar a conta.",
            "mfa_required": false,
        })));
    }

    let tokens = issue_session_tokens(&state, &user).await?;
    let expires_in = tokens.expires_at.saturating_sub(now_epoch());
    Ok(Json(json!({
        "token": tokens.access_token,
        "refresh_token": tokens.refresh_token,
        "expires_in": expires_in,
        "mfa_required": false,
        "email_verification_required": false,
        "username": username,
    })))
}

/// POST /api/auth/verify-email
/// Request: `{email, code}` → tokens JWT se o código for válido.
async fn verify_email_inner(
    State(state): State<AppState>,
    Json(body): Json<VerifyEmailBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let email = body.email.trim().to_lowercase();
    let code = body.code.trim();
    if code.len() != 6 || !code.chars().all(|c| c.is_ascii_digit()) {
        return Err(ApiError::BadRequest(
            "Code must be a 6-digit number".to_string(),
        ));
    }

    let user = load_persisted_user(&state, "email", &email)
        .await?
        .ok_or_else(|| ApiError::BadRequest("Invalid verification request".to_string()))?;

    if user.status == poker_engine::auth::AccountStatus::Active {
        // Já ativo: devolve tokens se souber a senha? Não — pede login.
        return Ok(Json(json!({
            "already_verified": true,
            "message": "E-mail já verificado. Faça login.",
        })));
    }
    if user.status != poker_engine::auth::AccountStatus::PendingEmailVerification {
        return Err(ApiError::Forbidden(
            "Account cannot be verified in its current state".to_string(),
        ));
    }

    let now = now_epoch() as i64;
    let row: Option<(uuid::Uuid, String, i64)> = sqlx::query_as(
        "SELECT id, code_hash, expires_at FROM email_verification_codes \
         WHERE user_id = $1::uuid AND consumed_at IS NULL \
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(&user.id)
    .fetch_optional(&state.db)
    .await?;

    let (code_id, code_hash, expires_at) =
        row.ok_or_else(|| ApiError::BadRequest("No active verification code".to_string()))?;

    if expires_at < now {
        return Err(ApiError::BadRequest(
            "Verification code expired. Request a new one.".to_string(),
        ));
    }
    if !codes_equal_hash(code, &code_hash) {
        return Err(ApiError::Unauthorized(
            "Invalid verification code".to_string(),
        ));
    }

    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE email_verification_codes SET consumed_at = $1 WHERE id = $2")
        .bind(now)
        .bind(code_id)
        .execute(&mut *tx)
        .await?;

    sqlx::query("UPDATE users SET status = 'active', email_verified_at = $1 WHERE id = $2::uuid")
        .bind(now)
        .bind(&user.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    let mut active_user = user;
    active_user.status = poker_engine::auth::AccountStatus::Active;
    // O UPDATE de status acima dispara o trigger que incrementa token_version.
    // Recarrega para o JWT não nascer com versão antiga (e já revogado).
    active_user.token_version =
        sqlx::query_scalar("SELECT token_version FROM users WHERE id = $1::uuid")
            .bind(&active_user.id)
            .fetch_one(&state.db)
            .await?;
    {
        let mut auth = state.auth.write().await;
        auth.upsert_persisted_user(active_user.clone());
    }

    // Emite tokens sem revalidar senha (prova de posse do e-mail + código)
    let tokens = issue_session_tokens(&state, &active_user).await?;

    let expires_in = tokens.expires_at.saturating_sub(now_epoch());
    Ok(Json(json!({
        "token": tokens.access_token,
        "refresh_token": tokens.refresh_token,
        "expires_in": expires_in,
        "email_verification_required": false,
        "username": active_user.username,
        "message": "E-mail confirmado. Bem-vindo à Zero Tilt — o lobby é seu.",
    })))
}

/// POST /api/auth/resend-verification
/// Request: `{email}` — sempre responde generico (anti-enumeration).
pub async fn resend_verification(
    State(state): State<AppState>,
    Json(body): Json<ResendVerificationBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let email = body.email.trim().to_lowercase();
    let generic = Json(json!({
        "ok": true,
        "message": "Se o e-mail existir e estiver pendente, enviamos um novo código.",
    }));

    let Some(user) = load_persisted_user(&state, "email", &email).await? else {
        return Ok(generic);
    };
    if user.status != poker_engine::auth::AccountStatus::PendingEmailVerification {
        return Ok(generic);
    }

    // Rate limit simples: no máximo 1 reenvio a cada 60s
    let now = now_epoch() as i64;
    let last: Option<i64> = sqlx::query_scalar(
        "SELECT MAX(created_at) FROM email_verification_codes WHERE user_id = $1::uuid",
    )
    .bind(&user.id)
    .fetch_optional(&state.db)
    .await?
    .flatten();
    if let Some(created) = last {
        if now - created < 60 {
            return Err(ApiError::BadRequest(
                "Aguarde 60 segundos antes de reenviar o código".to_string(),
            ));
        }
    }

    let _ = issue_verification_code(&state, &user.id, &user.email, &user.username).await;
    Ok(generic)
}

/// POST /api/auth/forgot-password — resposta genérica para impedir enumeração.
pub async fn forgot_password(
    State(state): State<AppState>,
    Json(body): Json<ForgotPasswordBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let generic = Json(json!({
        "ok": true,
        "message": "Se o e-mail estiver cadastrado, enviaremos um código de redefinição."
    }));
    let email = body.email.trim().to_lowercase();
    let Some(user) = load_persisted_user(&state, "email", &email).await? else {
        return Ok(generic);
    };
    let now = now_epoch() as i64;
    let last: Option<i64> = sqlx::query_scalar(
        "SELECT MAX(created_at) FROM password_reset_codes WHERE user_id=$1::uuid",
    )
    .bind(&user.id)
    .fetch_optional(&state.db)
    .await?
    .flatten();
    if last.is_some_and(|created| now - created < 60) {
        return Ok(generic);
    }
    let code = generate_numeric_code();
    let hash = hash_password_reset_code(&code);
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE password_reset_codes SET consumed_at=$1 WHERE user_id=$2::uuid AND consumed_at IS NULL")
        .bind(now)
        .bind(&user.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO password_reset_codes(user_id,code_hash,expires_at,created_at) VALUES($1::uuid,$2,$3,$4)")
        .bind(&user.id)
        .bind(hash)
        .bind(now + CODE_TTL_SECS as i64)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    if let Err(error) = send_password_reset_email(&user.email, &user.username, &code).await {
        tracing::error!(?error, "failed to send password reset email");
    }
    Ok(generic)
}

/// POST /api/auth/reset-password — código de uso único + revogação de tokens.
pub async fn reset_password(
    State(state): State<AppState>,
    Json(body): Json<ResetPasswordBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if body.password != body.password_confirm {
        return Err(ApiError::BadRequest("As senhas não coincidem".into()));
    }
    if !is_strong_password(&body.password) {
        return Err(ApiError::BadRequest(
            "Senha fraca: use 8+ caracteres, maiúscula, minúscula e número".into(),
        ));
    }
    let code = body.code.trim();
    if code.len() != 6 || !code.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(ApiError::BadRequest("Código deve ter 6 dígitos".into()));
    }
    let user = load_persisted_user(&state, "email", &body.email.trim().to_lowercase())
        .await?
        .ok_or_else(|| ApiError::Unauthorized("Código inválido ou expirado".into()))?;
    let now = now_epoch() as i64;
    let mut tx = state.db.begin().await?;
    let row: Option<(uuid::Uuid, String, i64, i16)> = sqlx::query_as(
        "SELECT id,code_hash,expires_at,attempts FROM password_reset_codes \
         WHERE user_id=$1::uuid AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
    )
    .bind(&user.id)
    .fetch_optional(&mut *tx)
    .await?;
    let (id, stored_hash, expires_at, attempts) =
        row.ok_or_else(|| ApiError::Unauthorized("Código inválido ou expirado".into()))?;
    if expires_at < now || attempts >= 5 {
        sqlx::query("UPDATE password_reset_codes SET consumed_at=$1 WHERE id=$2")
            .bind(now)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        return Err(ApiError::Unauthorized("Código inválido ou expirado".into()));
    }
    if !password_reset_codes_equal(code, &stored_hash) {
        sqlx::query("UPDATE password_reset_codes SET attempts=attempts+1,consumed_at=CASE WHEN attempts+1>=5 THEN $1 ELSE consumed_at END WHERE id=$2")
            .bind(now)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        return Err(ApiError::Unauthorized("Código inválido ou expirado".into()));
    }
    let password_hash = hash_password_off_runtime(body.password).await?;
    sqlx::query("UPDATE users SET password_hash=$1,failed_login_attempts=0,locked_until=NULL WHERE id=$2::uuid")
        .bind(password_hash)
        .bind(&user.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE password_reset_codes SET consumed_at=$1 WHERE user_id=$2::uuid AND consumed_at IS NULL")
        .bind(now)
        .bind(&user.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO audit_logs(user_id,action,metadata) VALUES($1,'PASSWORD_RESET','{}'::jsonb)",
    )
    .bind(&user.id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(
        json!({"ok": true, "message": "Senha redefinida. Entre novamente."}),
    ))
}

/// Completes a password-authenticated login with a durable, single-use MFA challenge.
async fn mfa_verify_inner(
    State(state): State<AppState>,
    Json(body): Json<MfaVerifyBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let challenge = body.challenge.trim();
    let code = body.code.trim();
    if challenge.len() != 73 || code.len() != 6 || !code.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(ApiError::Unauthorized(
            "Invalid MFA credentials".to_string(),
        ));
    }

    let now = now_epoch() as i64;
    let token_hash = hash_mfa_challenge(challenge);
    let mut tx = state.db.begin().await?;
    let challenge_row: Option<(uuid::Uuid, String, i64, i16)> = sqlx::query_as(
        "SELECT id, user_id::text, expires_at, attempts \
         FROM auth_mfa_challenges \
         WHERE token_hash = $1 AND consumed_at IS NULL \
         FOR UPDATE",
    )
    .bind(token_hash)
    .fetch_optional(&mut *tx)
    .await?;
    let (challenge_id, user_id, expires_at, attempts) = challenge_row
        .ok_or_else(|| ApiError::Unauthorized("Invalid MFA credentials".to_string()))?;

    if expires_at <= now || attempts >= MFA_CHALLENGE_MAX_ATTEMPTS {
        sqlx::query(
            "UPDATE auth_mfa_challenges SET consumed_at = COALESCE(consumed_at, $1) WHERE id = $2",
        )
        .bind(now)
        .bind(challenge_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Err(ApiError::Unauthorized(
            "Invalid MFA credentials".to_string(),
        ));
    }

    let user_row: Option<PersistedUserRow> = sqlx::query_as(
        "SELECT id::text, username, email, password_hash, role, status, balance, \
         mfa_enabled, mfa_secret, failed_login_attempts, locked_until, created_at, last_login, token_version \
         FROM users WHERE id = $1::uuid FOR UPDATE",
    )
    .bind(&user_id)
    .fetch_optional(&mut *tx)
    .await?;
    let mut user = user_row
        .map(persisted_user_from_row)
        .transpose()?
        .ok_or_else(|| ApiError::Unauthorized("Invalid MFA credentials".to_string()))?;

    if user.status != poker_engine::auth::AccountStatus::Active || !user.mfa_enabled {
        sqlx::query("UPDATE auth_mfa_challenges SET consumed_at = $1 WHERE id = $2")
            .bind(now)
            .bind(challenge_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        return Err(ApiError::Unauthorized(
            "Invalid MFA credentials".to_string(),
        ));
    }

    let valid = {
        let mut auth = poker_engine::auth::AuthManager::new(&state.jwt_secret);
        auth.upsert_persisted_user(user.clone());
        auth.verify_mfa_for_user(&user.username, code)
            .unwrap_or(false)
    };
    if !valid {
        let next_attempt = attempts.saturating_add(1);
        sqlx::query(
            "UPDATE auth_mfa_challenges \
             SET attempts = $1, consumed_at = CASE WHEN $1 >= $2 THEN $3 ELSE consumed_at END \
             WHERE id = $4",
        )
        .bind(next_attempt)
        .bind(MFA_CHALLENGE_MAX_ATTEMPTS)
        .bind(now)
        .bind(challenge_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Err(ApiError::Unauthorized(
            "Invalid MFA credentials".to_string(),
        ));
    }

    sqlx::query("UPDATE auth_mfa_challenges SET consumed_at = $1 WHERE id = $2")
        .bind(now)
        .bind(challenge_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login = $1 \
         WHERE id = $2::uuid",
    )
    .bind(now)
    .bind(&user.id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    user.failed_login_attempts = 0;
    user.locked_until = None;
    user.last_login = Some(now as u64);
    state.auth.write().await.upsert_persisted_user(user.clone());
    let tokens = issue_session_tokens(&state, &user).await?;
    let expires_in = tokens.expires_at.saturating_sub(now_epoch());

    Ok(Json(json!({
        "token": tokens.access_token,
        "refresh_token": tokens.refresh_token,
        "expires_in": expires_in,
        "mfa_verified": true,
        "username": user.username,
    })))
}

/// POST /api/auth/refresh
/// Request: `{refresh_token}` → Response: `{token, refresh_token, expires_in}`
///
/// O refresh token recebido deixa de valer: a resposta traz o substituto, e o
/// cliente deve guardá-lo. Ver `refresh_tokens.rs`.
async fn refresh_inner(
    State(state): State<AppState>,
    Json(body): Json<RefreshBody>,
) -> Result<Json<TokenResponse>, ApiError> {
    let invalid = || ApiError::Unauthorized("Invalid refresh token".to_string());
    let request = poker_engine::auth::RefreshRequest {
        refresh_token: body.refresh_token,
    };
    let claims = state
        .auth
        .read()
        .await
        .validate_token(&request.refresh_token, "refresh")
        .map_err(|e| match e {
            poker_engine::auth::AuthResult::TokenExpired => {
                ApiError::Unauthorized("Refresh token expired".to_string())
            }
            _ => invalid(),
        })?;
    let presented =
        crate::refresh_tokens::PresentedToken::from_claims(&request.refresh_token, &claims)
            .ok_or_else(invalid)?;
    let user = load_persisted_user(&state, "id::text", &claims.sub)
        .await?
        .ok_or_else(invalid)?;
    let tokens = {
        let mut auth = state.auth.write().await;
        auth.upsert_persisted_user(user);
        auth.refresh_access_token(&request)
    }
    .map_err(|e| match e {
        poker_engine::auth::AuthResult::TokenExpired => {
            ApiError::Unauthorized("Refresh token expired".to_string())
        }
        poker_engine::auth::AuthResult::TokenInvalid => invalid(),
        _ => ApiError::Internal(format!("Refresh error: {e:?}")),
    })?;

    // O par novo só sai daqui se o token apresentado ainda podia ser trocado.
    match crate::refresh_tokens::rotate(
        &state.db,
        &presented,
        &tokens.refresh_token,
        now_epoch() as i64,
    )
    .await?
    {
        crate::refresh_tokens::Rotation::Rotated => {}
        crate::refresh_tokens::Rotation::Rejected
        | crate::refresh_tokens::Rotation::ReuseDetected => return Err(invalid()),
    }

    let expires_in = tokens.expires_at.saturating_sub(now_epoch());

    Ok(Json(TokenResponse {
        token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_in,
    }))
}

/// POST /api/auth/logout
/// Request: `{refresh_token}` → Response: `{ok}`
///
/// Encerra a sessão no servidor: o refresh token apresentado e os demais da
/// mesma família deixam de renovar. Responde `ok` também para token inválido
/// ou vencido, que já não renova nada.
async fn logout_inner(
    State(state): State<AppState>,
    Json(body): Json<RefreshBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let claims = state
        .auth
        .read()
        .await
        .validate_token(&body.refresh_token, "refresh")
        .ok();
    if let Some(presented) = claims.as_ref().and_then(|claims| {
        crate::refresh_tokens::PresentedToken::from_claims(&body.refresh_token, claims)
    }) {
        let account_exists: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1)")
                .bind(presented.user_id)
                .fetch_one(&state.db)
                .await?;
        if account_exists {
            crate::refresh_tokens::revoke_family(&state.db, &presented, now_epoch() as i64).await?;
        }
    }
    Ok(Json(json!({ "ok": true })))
}

/// GET /api/auth/me — current authenticated user profile (no secrets).
#[derive(Debug, Serialize)]
pub struct MeResponse {
    pub user_id: String,
    pub username: String,
    pub role: String,
    pub status: String,
    /// Legacy mirror of Play Money cash (compat).
    pub balance: i64,
    pub balance_pm_cash: i64,
    pub balance_pm_mtt: i64,
    pub balance_real: i64,
    pub preferred_wallet_mode: String,
    pub last_pm_reset_date: Option<String>,
    pub pm_cash_rebuy_available: bool,
    pub pm_mtt_rebuy_available: bool,
    pub email: String,
    pub referral_code: Option<String>,
}

/// GET /api/auth/check — 204 com sessão válida (cookie ou Bearer), 401 sem.
/// O Caddy consulta esta rota (`forward_auth`) antes de entregar os vídeos das
/// aulas: visitante só assiste aos vídeos de apresentação.
pub async fn check(
    crate::middleware::auth::RequireAuth(_auth_user): crate::middleware::auth::RequireAuth,
) -> axum::http::StatusCode {
    axum::http::StatusCode::NO_CONTENT
}

pub async fn me(
    crate::middleware::auth::RequireAuth(auth_user): crate::middleware::auth::RequireAuth,
    State(state): State<AppState>,
) -> Result<Json<MeResponse>, ApiError> {
    let snap = crate::wallet::load_snapshot(&state.db, &auth_user.user_id).await?;
    let row: Option<(String, String, String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT id::text, username, role, status, email, referral_code FROM users WHERE id = $1::uuid",
    )
    .bind(&auth_user.user_id)
    .fetch_optional(&state.db)
    .await?;

    let (user_id, username, role, status, email, referral_code) =
        row.ok_or_else(|| ApiError::NotFound("User not found".to_string()))?;

    Ok(Json(MeResponse {
        user_id,
        username,
        role,
        status,
        balance: snap.balance_pm_cash,
        balance_pm_cash: snap.balance_pm_cash,
        balance_pm_mtt: snap.balance_pm_mtt,
        balance_real: snap.balance_real,
        preferred_wallet_mode: snap.preferred_wallet_mode,
        last_pm_reset_date: snap.last_pm_reset_date,
        pm_cash_rebuy_available: snap.pm_cash_rebuy_available,
        pm_mtt_rebuy_available: snap.pm_mtt_rebuy_available,
        email,
        referral_code,
    }))
}
