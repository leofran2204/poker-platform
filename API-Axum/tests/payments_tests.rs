// payments_tests.rs — Testes de Integração do Módulo de Pagamentos e Depósitos PIX Instantâneos

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use hmac::{Hmac, Mac};
use poker_api::build_router;
use poker_api::state::AppState;
use poker_engine::auth::{AuthManager, LoginRequest, RegisterRequest};
use sha2::Sha256;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use tower::ServiceExt;

fn make_test_state() -> AppState {
    let url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://unused:unused@localhost:5432/unused".to_string());
    let db = sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .connect_lazy(&url)
        .unwrap();

    let auth_mgr = AuthManager::new("payments-jwt-secret-key-32chars");

    AppState {
        db,
        auth: Arc::new(RwLock::new(auth_mgr)),
        tournaments: Arc::new(RwLock::new(HashMap::new())),
        active_tables: Arc::new(RwLock::new(HashMap::new())),
        jwt_secret: "payments-jwt-secret-key-32chars".to_string(),
        rate_limiter: poker_api::middleware::rate_limit::RateLimiter::default(),
        redis: None,
        ws_tickets: Arc::new(tokio::sync::Mutex::new(HashMap::new())),
        require_email_verification: false,
        require_invite: false,
        presence: poker_api::presence::PresenceTracker::new(),
        bots: poker_api::bots::BotFleet::for_test(),
    }
}

async fn get_valid_access_token(state: &AppState, username: &str) -> String {
    let mut auth_mgr = state.auth.write().await;
    let _ = auth_mgr.register_user(&RegisterRequest {
        username: username.to_string(),
        email: format!("{}@test.com", username),
        password: "Password123".to_string(),
    });

    let token_pair = auth_mgr
        .login(&LoginRequest {
            username: username.to_string(),
            password: "Password123".to_string(),
            mfa_code: None,
        })
        .unwrap();

    token_pair.access_token
}

async fn make_persistent_state(username: &str) -> (AppState, String, String) {
    // Initialize the mock provider before concurrent wallet requests; no test
    // may depend on another test setting the payout encryption key first.
    static TEST_PAYMENT_ENV: std::sync::Once = std::sync::Once::new();
    TEST_PAYMENT_ENV.call_once(|| {
        std::env::set_var("PIX_PROVIDER", "mock");
        std::env::set_var("PIX_MODE", "mock");
        std::env::set_var("ENVIRONMENT", "development");
        std::env::set_var(
            "DEPIX_PIXKEY_ENC_KEY",
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        );
    });
    let database_url =
        std::env::var("DATABASE_URL").expect("DATABASE_URL is required for wallet contract tests");
    let db = sqlx::postgres::PgPoolOptions::new()
        .max_connections(5)
        .connect(&database_url)
        .await
        .expect("wallet test database must be reachable");
    let mut auth = AuthManager::new("payments-jwt-secret-key-32chars");
    let user = auth
        .register_user(&RegisterRequest {
            username: username.to_string(),
            email: format!("{username}@test.invalid"),
            password: "Password123".to_string(),
        })
        .expect("test user must be valid");
    sqlx::query(
        "INSERT INTO users (id, username, email, password_hash, role, status, balance, mfa_enabled, created_at) \
         VALUES ($1::uuid, $2, $3, $4, 'player', 'active', 0, false, $5)",
    )
    .bind(&user.id)
    .bind(&user.username)
    .bind(&user.email)
    .bind(&user.password_hash)
    .bind(i64::try_from(user.created_at).expect("test timestamp fits i64"))
    .execute(&db)
    .await
    .expect("test user must persist");
    let state = AppState {
        db,
        auth: Arc::new(RwLock::new(auth)),
        tournaments: Arc::new(RwLock::new(HashMap::new())),
        active_tables: Arc::new(RwLock::new(HashMap::new())),
        jwt_secret: "payments-jwt-secret-key-32chars".to_string(),
        rate_limiter: poker_api::middleware::rate_limit::RateLimiter::default(),
        redis: None,
        ws_tickets: Arc::new(tokio::sync::Mutex::new(HashMap::new())),
        require_email_verification: false,
        require_invite: false,
        presence: poker_api::presence::PresenceTracker::new(),
        bots: poker_api::bots::BotFleet::for_test(),
    };
    let token = get_valid_access_token(&state, username).await;
    (state, user.id, token)
}

/// KYC aprovado com CPF único por teste (hash tem índice único) — o saque só
/// vai para o mesmo CPF. Retorna o CPF para usar como chave PIX.
async fn verify_kyc_with_unique_cpf(state: &AppState, user_id: &str) -> String {
    let cpf = format!("{:011}", uuid::Uuid::new_v4().as_u128() % 100_000_000_000);
    sqlx::query(
        "UPDATE users SET kyc_status = 'verified', kyc_tax_id_hash = $2 WHERE id = $1::uuid",
    )
    .bind(user_id)
    .bind(poker_api::kyc::tax_id_hash(&cpf))
    .execute(&state.db)
    .await
    .expect("test KYC must persist");
    cpf
}

async fn cleanup_persistent_user(state: &AppState, user_id: &str) {
    let _ = sqlx::query("DELETE FROM outbox_events WHERE payload ->> 'user_id' = $1")
        .bind(user_id)
        .execute(&state.db)
        .await;
    sqlx::query("DELETE FROM users WHERE id = $1::uuid")
        .bind(user_id)
        .execute(&state.db)
        .await
        .expect("test user cleanup must succeed");
}

/// E-05: código de saque fixo dos testes, gravado como se tivesse chegado por e-mail.
const KNOWN_WITHDRAW_CODE: &str = "246810";

async fn issue_withdraw_code_expiring_in(state: &AppState, user_id: &str, seconds: i64) {
    sqlx::query(
        "INSERT INTO withdrawal_codes (user_id, code_hash, expires_at) \
         VALUES ($1::uuid, $2, EXTRACT(EPOCH FROM NOW())::BIGINT + $3)",
    )
    .bind(user_id)
    .bind(poker_api::email_service::hash_withdrawal_code(
        KNOWN_WITHDRAW_CODE,
    ))
    .bind(seconds)
    .execute(&state.db)
    .await
    .expect("test withdrawal code must be stored");
}

async fn issue_known_withdraw_code(state: &AppState, user_id: &str) {
    issue_withdraw_code_expiring_in(state, user_id, 600).await;
}

fn withdraw_request(token: &str, body: serde_json::Value) -> Request<Body> {
    Request::builder()
        .method(Method::POST)
        .uri("/api/payments/pix/withdraw")
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

async fn real_balance(state: &AppState, user_id: &str) -> i64 {
    sqlx::query_scalar("SELECT balance_real FROM users WHERE id = $1::uuid")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap()
}

/// Usuário com R$ 100,00 de saldo real e KYC aprovado; devolve o CPF do KYC.
async fn funded_verified_user(prefix: &str) -> (AppState, String, String, String) {
    let username = unique_username(prefix);
    let (state, user_id, token) = make_persistent_state(&username).await;
    sqlx::query(
        "UPDATE users SET balance_real = 10000, ledger_reason = 'test_fixture' WHERE id = $1::uuid",
    )
    .bind(&user_id)
    .execute(&state.db)
    .await
    .unwrap();
    let cpf = verify_kyc_with_unique_cpf(&state, &user_id).await;
    (state, user_id, token, cpf)
}

fn webhook_signature(body: &[u8]) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(b"poker-pix-webhook-secret-key-32chars")
        .expect("test HMAC key is valid");
    mac.update(body);
    let signature = mac
        .finalize()
        .into_bytes()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    format!("sha256={signature}")
}

fn unique_username(prefix: &str) -> String {
    let suffix = uuid::Uuid::new_v4().simple().to_string();
    // AuthManager accepts user names with at most 30 characters. Keeping the
    // random suffix short also makes the PostgreSQL integration fixtures
    // independent when they run in parallel.
    let suffix_len = 30usize.saturating_sub(prefix.len() + 1).min(suffix.len());
    format!("{prefix}_{}", &suffix[..suffix_len])
}

// ─── Rejeição de Depósito Negativo ou Zero ───
#[tokio::test]
#[ignore = "Requires PostgreSQL authorization state — run with DATABASE_URL"]
async fn test_pix_deposit_invalid_amount_returns_400() {
    let username = unique_username("deposit_zero");
    let (state, user_id, valid_token) = make_persistent_state(&username).await;

    let app = build_router(state.clone());
    let payload = serde_json::json!({
        "amount": 0
    })
    .to_string();

    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/payments/pix/deposit")
        .header("Authorization", format!("Bearer {}", valid_token))
        .header("Content-Type", "application/json")
        .body(Body::from(payload))
        .unwrap();

    let response = app.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    cleanup_persistent_user(&state, &user_id).await;
}

// ─── Rejeição de Webhook com Assinatura Inválida ───
#[tokio::test]
async fn test_pix_webhook_invalid_secret_returns_401() {
    let state = make_test_state();
    let app = build_router(state);

    let webhook_payload = serde_json::json!({
        "tx_id": "tx_dep_fake",
        "amount": 50000,
        "status": "APPROVED"
    })
    .to_string();

    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/webhooks/pix")
        .header("X-Webhook-Secret", "wrong-secret-key")
        .header("Content-Type", "application/json")
        .body(Body::from(webhook_payload))
        .unwrap();

    let response = app.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn wallet_deposit_webhook_is_atomic_and_idempotent() {
    let username = unique_username("wallet_dep");
    let (state, user_id, token) = make_persistent_state(&username).await;
    let request = || {
        Request::builder()
            .method(Method::POST)
            .uri("/api/payments/pix/deposit")
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .body(Body::from(r#"{"amount":5000}"#))
            .unwrap()
    };
    let response = poker_api::build_router(state.clone())
        .oneshot(request())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let pending: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM wallet_transactions WHERE user_id = $1::uuid")
            .bind(&user_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(pending, 0, "KYC rejection must not create a pending charge");
    sqlx::query("UPDATE users SET kyc_status = 'verified' WHERE id = $1::uuid")
        .bind(&user_id)
        .execute(&state.db)
        .await
        .unwrap();
    let response = poker_api::build_router(state.clone())
        .oneshot(request())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), 10_000)
        .await
        .unwrap();
    let deposit: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let tx_id = deposit["tx_id"].as_str().unwrap().to_string();
    let external_tx_id: String = sqlx::query_scalar(
        "SELECT external_tx_id FROM wallet_transactions WHERE idempotency_key = $1",
    )
    .bind(&tx_id)
    .fetch_one(&state.db)
    .await
    .unwrap();

    let webhook = serde_json::json!({
        "tx_id": tx_id,
        "external_tx_id": external_tx_id,
        "amount": 5000,
        "status": "COMPLETED"
    })
    .to_string();
    for expected_status in ["COMPLETED", "IGNORED"] {
        let signature = webhook_signature(webhook.as_bytes());
        let request = Request::builder()
            .method(Method::POST)
            .uri("/api/webhooks/pix")
            .header("X-Signature", signature)
            .header("Content-Type", "application/json")
            .body(Body::from(webhook.clone()))
            .unwrap();
        let response = poker_api::build_router(state.clone())
            .oneshot(request)
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), 10_000)
            .await
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&body).unwrap()["status"],
            expected_status
        );
    }
    let balance: i64 = sqlx::query_scalar("SELECT balance_real FROM users WHERE id = $1::uuid")
        .bind(&user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(balance, 5_000);
    cleanup_persistent_user(&state, &user_id).await;
}

#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn concurrent_withdrawals_cannot_reserve_the_same_balance_twice() {
    let username = unique_username("wallet_wdr");
    let (state, user_id, token) = make_persistent_state(&username).await;
    sqlx::query(
        "UPDATE users SET balance_real = 10000, ledger_reason = 'test_fixture' WHERE id = $1::uuid",
    )
    .bind(&user_id)
    .execute(&state.db)
    .await
    .unwrap();
    let cpf = verify_kyc_with_unique_cpf(&state, &user_id).await;
    issue_known_withdraw_code(&state, &user_id).await;
    let request = || {
        Request::builder()
            .method(Method::POST)
            .uri("/api/payments/pix/withdraw")
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .body(Body::from(
                serde_json::json!({"amount": 8000, "pix_key_type": "cpf", "pix_key": cpf, "code": KNOWN_WITHDRAW_CODE})
                    .to_string(),
            ))
            .unwrap()
    };
    let (first, second) = tokio::join!(
        poker_api::build_router(state.clone()).oneshot(request()),
        poker_api::build_router(state.clone()).oneshot(request())
    );
    let statuses = [first.unwrap().status(), second.unwrap().status()];
    assert!(statuses.contains(&StatusCode::ACCEPTED));
    assert!(statuses.contains(&StatusCode::BAD_REQUEST));
    let balance: i64 = sqlx::query_scalar("SELECT balance_real FROM users WHERE id = $1::uuid")
        .bind(&user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(balance, 2_000);
    let reservations: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM wallet_transactions WHERE user_id = $1::uuid AND transaction_type = 'WITHDRAW'",
    )
    .bind(&user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(reservations, 1);
    cleanup_persistent_user(&state, &user_id).await;
}

#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn provisional_deposit_blocks_withdrawals() {
    let username = unique_username("wallet_hold");
    let (state, user_id, token) = make_persistent_state(&username).await;
    sqlx::query(
        "UPDATE users SET balance_real = 10000, ledger_reason = 'test_fixture' WHERE id = $1::uuid",
    )
    .bind(&user_id)
    .execute(&state.db)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO wallet_transactions \
         (user_id, amount, transaction_type, status, idempotency_key, provider, credited_amount_cents, provider_status) \
         VALUES ($1::uuid, 5000, 'DEPOSIT', 'PENDING', $2, 'depix', 5000, 'PROCESSING')",
    )
    .bind(&user_id)
    .bind(format!("pix_dep_{}", uuid::Uuid::new_v4().simple()))
    .execute(&state.db)
    .await
    .unwrap();
    let cpf = verify_kyc_with_unique_cpf(&state, &user_id).await;
    issue_known_withdraw_code(&state, &user_id).await;
    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/payments/pix/withdraw")
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::json!({"amount": 1000, "pix_key_type": "cpf", "pix_key": cpf, "code": KNOWN_WITHDRAW_CODE}).to_string(),
        ))
        .unwrap();
    let response = poker_api::build_router(state.clone())
        .oneshot(request)
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let balance: i64 = sqlx::query_scalar("SELECT balance_real FROM users WHERE id = $1::uuid")
        .bind(&user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(balance, 10_000);
    cleanup_persistent_user(&state, &user_id).await;
}

#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn withdrawal_to_another_holder_is_refused_without_debit() {
    let username = unique_username("wallet_3rd");
    let (state, user_id, token) = make_persistent_state(&username).await;
    sqlx::query(
        "UPDATE users SET balance_real = 10000, ledger_reason = 'test_fixture' WHERE id = $1::uuid",
    )
    .bind(&user_id)
    .execute(&state.db)
    .await
    .unwrap();
    let cpf = verify_kyc_with_unique_cpf(&state, &user_id).await;
    issue_known_withdraw_code(&state, &user_id).await;
    // Chave de outro CPF (terceiro): mesmo comprimento, dígito final trocado.
    let mut other = cpf.into_bytes();
    other[10] = if other[10] == b'9' {
        b'0'
    } else {
        other[10] + 1
    };
    let other = String::from_utf8(other).unwrap();
    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/payments/pix/withdraw")
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .body(Body::from(
            serde_json::json!({"amount": 1000, "pix_key_type": "cpf", "pix_key": other, "code": KNOWN_WITHDRAW_CODE})
                .to_string(),
        ))
        .unwrap();
    let response = poker_api::build_router(state.clone())
        .oneshot(request)
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let balance: i64 = sqlx::query_scalar("SELECT balance_real FROM users WHERE id = $1::uuid")
        .bind(&user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(balance, 10_000);
    cleanup_persistent_user(&state, &user_id).await;
}

/// E-04: esgotadas as tentativas de envio, o saque fica retido para revisão
/// e o saldo não volta sozinho (o PIX pode ter saído e só a resposta se perdeu).
#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn exhausted_payout_attempts_hold_withdrawal_without_recredit() {
    let username = unique_username("wallet_hold");
    let (state, user_id, token) = make_persistent_state(&username).await;
    sqlx::query(
        "UPDATE users SET balance_real = 10000, ledger_reason = 'test_fixture' WHERE id = $1::uuid",
    )
    .bind(&user_id)
    .execute(&state.db)
    .await
    .unwrap();
    let cpf = verify_kyc_with_unique_cpf(&state, &user_id).await;
    issue_known_withdraw_code(&state, &user_id).await;
    let response = poker_api::build_router(state.clone())
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/payments/pix/withdraw")
                .header("Authorization", format!("Bearer {token}"))
                .header("Content-Type", "application/json")
                .body(Body::from(
                    serde_json::json!({"amount": 8000, "pix_key_type": "cpf", "pix_key": cpf, "code": KNOWN_WITHDRAW_CODE})
                        .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::ACCEPTED);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let tx_key = serde_json::from_slice::<serde_json::Value>(&body).unwrap()["tx_id"]
        .as_str()
        .unwrap()
        .to_string();
    let outbox_id: uuid::Uuid = sqlx::query_scalar(
        "SELECT id FROM outbox_events WHERE aggregate_id = $1 AND status = 'PENDING'",
    )
    .bind(&tx_key)
    .fetch_one(&state.db)
    .await
    .unwrap();
    // Oito falhas já registradas; cada rodada simula o claim do worker.
    sqlx::query("UPDATE outbox_events SET retry_count = 8 WHERE id = $1")
        .bind(outbox_id)
        .execute(&state.db)
        .await
        .unwrap();
    let claim = || {
        sqlx::query(
            "UPDATE wallet_transactions SET provider_status = 'SENDING' WHERE idempotency_key = $1",
        )
        .bind(&tx_key)
        .execute(&state.db)
    };
    let snapshot = || {
        sqlx::query_as::<_, (String, String, i32, String)>(
            "SELECT wt.status, wt.provider_status, o.retry_count, o.status \
             FROM wallet_transactions wt JOIN outbox_events o ON o.aggregate_id = wt.idempotency_key \
             WHERE wt.idempotency_key = $1 AND o.id = $2",
        )
        .bind(&tx_key)
        .bind(outbox_id)
        .fetch_one(&state.db)
    };

    claim().await.unwrap();
    assert!(poker_api::payout_worker::record_send_failure_for_test(
        &state.db,
        outbox_id,
        &tx_key,
        "provider timeout"
    )
    .await
    .unwrap());
    let (status, provider_status, retries, outbox_status) = snapshot().await.unwrap();
    assert_eq!(
        (
            status.as_str(),
            provider_status.as_str(),
            retries,
            outbox_status.as_str()
        ),
        ("PENDING", "QUEUED", 9, "PENDING")
    );

    claim().await.unwrap();
    assert!(poker_api::payout_worker::record_send_failure_for_test(
        &state.db,
        outbox_id,
        &tx_key,
        "provider timeout"
    )
    .await
    .unwrap());
    let (status, provider_status, _, outbox_status) = snapshot().await.unwrap();
    assert_eq!(
        (
            status.as_str(),
            provider_status.as_str(),
            outbox_status.as_str()
        ),
        ("PENDING", "HELD", "PROCESSED")
    );
    let balance: i64 = sqlx::query_scalar("SELECT balance_real FROM users WHERE id = $1::uuid")
        .bind(&user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(balance, 2_000, "o saldo não pode voltar sozinho");
    let audits: Vec<String> = sqlx::query_scalar(
        "SELECT action FROM audit_logs WHERE metadata ->> 'tx_id' = $1 \
         AND action IN ('PIX_WITHDRAWAL_HELD', 'PIX_WITHDRAWAL_REJECTED') ORDER BY action",
    )
    .bind(&tx_key)
    .fetch_all(&state.db)
    .await
    .unwrap();
    assert_eq!(audits, vec!["PIX_WITHDRAWAL_HELD".to_string()]);
    cleanup_persistent_user(&state, &user_id).await;
}

/// E-05: sem o código do e-mail não há saque, e nada é debitado.
#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn withdrawal_without_email_code_is_refused_without_debit() {
    let (state, user_id, token, cpf) = funded_verified_user("wdr_nocode").await;
    let response = poker_api::build_router(state.clone())
        .oneshot(withdraw_request(
            &token,
            serde_json::json!({"amount": 1000, "pix_key_type": "cpf", "pix_key": cpf}),
        ))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(real_balance(&state, &user_id).await, 10_000);
    cleanup_persistent_user(&state, &user_id).await;
}

/// E-05: cinco erros matam o código; depois disso nem o certo vale.
#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn fifth_wrong_withdrawal_code_kills_it() {
    let (state, user_id, token, cpf) = funded_verified_user("wdr_brute").await;
    issue_known_withdraw_code(&state, &user_id).await;
    let attempt = |code: &str| {
        withdraw_request(
            &token,
            serde_json::json!({"amount": 1000, "pix_key_type": "cpf", "pix_key": cpf, "code": code}),
        )
    };
    for _ in 0..5 {
        let response = poker_api::build_router(state.clone())
            .oneshot(attempt("000000"))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
    let response = poker_api::build_router(state.clone())
        .oneshot(attempt(KNOWN_WITHDRAW_CODE))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(real_balance(&state, &user_id).await, 10_000);
    cleanup_persistent_user(&state, &user_id).await;
}

/// E-05: código vencido não vale.
#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn expired_withdrawal_code_is_refused() {
    let (state, user_id, token, cpf) = funded_verified_user("wdr_expired").await;
    issue_withdraw_code_expiring_in(&state, &user_id, -60).await;
    let response = poker_api::build_router(state.clone())
        .oneshot(withdraw_request(
            &token,
            serde_json::json!({"amount": 1000, "pix_key_type": "cpf", "pix_key": cpf, "code": KNOWN_WITHDRAW_CODE}),
        ))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(real_balance(&state, &user_id).await, 10_000);
    cleanup_persistent_user(&state, &user_id).await;
}

/// E-05: saque recusado por saldo não gasta o código; o saque aceito gasta,
/// e o mesmo código não serve para um segundo saque.
#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn withdrawal_code_is_spent_only_by_an_accepted_withdrawal() {
    let (state, user_id, token, cpf) = funded_verified_user("wdr_once").await;
    issue_known_withdraw_code(&state, &user_id).await;
    let attempt = |amount: u64| {
        withdraw_request(
            &token,
            serde_json::json!({"amount": amount, "pix_key_type": "cpf", "pix_key": cpf, "code": KNOWN_WITHDRAW_CODE}),
        )
    };
    let too_much = poker_api::build_router(state.clone())
        .oneshot(attempt(20_000))
        .await
        .unwrap();
    assert_eq!(too_much.status(), StatusCode::BAD_REQUEST);
    let accepted = poker_api::build_router(state.clone())
        .oneshot(attempt(1_000))
        .await
        .unwrap();
    assert_eq!(accepted.status(), StatusCode::ACCEPTED);
    let reused = poker_api::build_router(state.clone())
        .oneshot(attempt(1_000))
        .await
        .unwrap();
    assert_eq!(reused.status(), StatusCode::BAD_REQUEST);
    assert_eq!(real_balance(&state, &user_id).await, 9_000);
    cleanup_persistent_user(&state, &user_id).await;
}

/// E-05: o pedido de código exige KYC, mascara o e-mail e espera 60 s
/// entre um envio e outro.
#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn withdrawal_code_request_needs_kyc_and_waits_between_sends() {
    let username = unique_username("wdr_send");
    let (state, user_id, token) = make_persistent_state(&username).await;
    let ask = || {
        Request::builder()
            .method(Method::POST)
            .uri("/api/payments/pix/withdraw/code")
            .header("Authorization", format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap()
    };
    let without_kyc = poker_api::build_router(state.clone())
        .oneshot(ask())
        .await
        .unwrap();
    assert_eq!(without_kyc.status(), StatusCode::FORBIDDEN);
    verify_kyc_with_unique_cpf(&state, &user_id).await;
    let sent = poker_api::build_router(state.clone())
        .oneshot(ask())
        .await
        .unwrap();
    assert_eq!(sent.status(), StatusCode::OK);
    let body = axum::body::to_bytes(sent.into_body(), 10_000)
        .await
        .unwrap();
    let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(body["email_hint"].as_str().unwrap().contains("***@"));
    assert_eq!(body["expires_in"], 600);
    let again = poker_api::build_router(state.clone())
        .oneshot(ask())
        .await
        .unwrap();
    assert_eq!(again.status(), StatusCode::TOO_MANY_REQUESTS);
    let active: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM withdrawal_codes WHERE user_id = $1::uuid AND consumed_at IS NULL",
    )
    .bind(&user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(active, 1);
    cleanup_persistent_user(&state, &user_id).await;
}

/// Alertas de dinheiro: um aviso por saque retido e um por dia para o livro.
/// Tudo numa transação desfeita no fim, para não tocar nos outros testes.
#[tokio::test]
#[ignore = "Requires PostgreSQL ledger — run with DATABASE_URL"]
async fn money_alerts_warn_once_and_retry_after_failure() {
    use poker_api::money_alerts::{alert_held_withdrawals, alert_ledger_mismatch, alert_test_once};
    use std::sync::Mutex;

    let (state, user_id, _token) = make_persistent_state(&format!(
        "alert_{}",
        &uuid::Uuid::new_v4().simple().to_string()[..10]
    ))
    .await;
    let mut tx = state.db.begin().await.unwrap();
    let tx_key = format!("pix_wdr_{}", uuid::Uuid::new_v4());
    sqlx::query(
        "INSERT INTO wallet_transactions (user_id, transaction_type, amount, status, idempotency_key, provider_status) \
         VALUES ($1::uuid, 'WITHDRAW', 8000, 'PENDING', $2, 'HELD')",
    )
    .bind(&user_id)
    .bind(&tx_key)
    .execute(&mut *tx)
    .await
    .unwrap();

    let sent: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let ok = |_subject: String, text: String| {
        sent.lock().unwrap().push(text);
        async { Ok::<(), String>(()) }
    };
    let broken = |_: String, _: String| async { Err::<(), String>("fora do ar".to_string()) };
    let times = || {
        let all = sent.lock().unwrap();
        all.iter().filter(|text| text.contains(&tx_key)).count()
    };

    // E-mail falhou: nada fica marcado e a volta seguinte avisa.
    assert!(alert_held_withdrawals(&mut tx, broken).await.is_err());
    assert!(alert_held_withdrawals(&mut tx, ok).await.unwrap() >= 1);
    assert_eq!(times(), 1);
    assert!(sent.lock().unwrap()[0].contains("R$ 80,00"));
    alert_held_withdrawals(&mut tx, ok).await.unwrap();
    assert_eq!(times(), 1, "o mesmo saque não avisa duas vezes");

    // Aprovado e retido de novo: é outra decisão, então avisa outra vez.
    sqlx::query(
        "UPDATE wallet_transactions SET updated_at = NOW() + INTERVAL '1 second' WHERE idempotency_key = $1",
    )
    .bind(&tx_key)
    .execute(&mut *tx)
    .await
    .unwrap();
    alert_held_withdrawals(&mut tx, ok).await.unwrap();
    assert_eq!(times(), 2);

    // Livro: uma linha solta faz o saldo divergir; avisa uma vez por dia.
    sqlx::query(
        "INSERT INTO wallet_ledger (user_id, wallet, amount_cents, balance_after_cents, reason) \
         VALUES ($1::uuid, 'real', 1, 1, 'test_mismatch')",
    )
    .bind(&user_id)
    .execute(&mut *tx)
    .await
    .unwrap();
    assert!(alert_ledger_mismatch(&mut tx, broken).await.is_err());
    assert!(alert_ledger_mismatch(&mut tx, ok).await.unwrap());
    assert!(!alert_ledger_mismatch(&mut tx, ok).await.unwrap());

    // Teste de entrega: um por endereço.
    let to = format!("{}@alerta.invalid", uuid::Uuid::new_v4().simple());
    assert!(alert_test_once(&mut tx, &to, ok).await.unwrap());
    assert!(!alert_test_once(&mut tx, &to, ok).await.unwrap());

    tx.rollback().await.unwrap();
    cleanup_persistent_user(&state, &user_id).await;
}
