// e2e_player_journey_tests.rs — Teste E2E da Jornada Completa do Jogador
// Simula a experiência completa: Registro -> Login -> Depósito PIX -> Entrada no Lobby -> Split Pot Odd Cent -> Saque PIX.

use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use hmac::{Hmac, Mac};
use http_body_util::BodyExt;
use sha2::Sha256;
use std::sync::Arc;
use tokio::sync::RwLock;
use tower::ServiceExt;

use poker_api::build_router;
use poker_api::state::AppState;
use poker_engine::auth::AuthManager;

fn make_test_state() -> AppState {
    let url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://unused:unused@localhost:5432/unused".to_string());
    let db = sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .connect_lazy(&url)
        .unwrap();

    let auth_mgr = AuthManager::new("e2e-jwt-secret-key-32-chars-long");

    AppState {
        db,
        auth: Arc::new(RwLock::new(auth_mgr)),
        tournaments: Arc::new(RwLock::new(std::collections::HashMap::new())),
        active_tables: Arc::new(RwLock::new(std::collections::HashMap::new())),
        jwt_secret: "e2e-jwt-secret-key-32-chars-long".to_string(),
        rate_limiter: poker_api::middleware::rate_limit::RateLimiter::default(),
        redis: None,
        ws_tickets: Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::new())),
        require_email_verification: false,
        require_invite: false,
        presence: poker_api::presence::PresenceTracker::new(),
        bots: poker_api::bots::BotFleet::for_test(),
    }
}

type HmacSha256 = Hmac<Sha256>;

fn webhook_signature(body: &[u8]) -> String {
    let mut mac = HmacSha256::new_from_slice(b"poker-pix-webhook-secret-key-32chars")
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

async fn cleanup_e2e_user(state: &AppState, user_id: &str) {
    let _ = sqlx::query("DELETE FROM outbox_events WHERE payload ->> 'user_id' = $1")
        .bind(user_id)
        .execute(&state.db)
        .await;
    sqlx::query("DELETE FROM users WHERE id = $1::uuid")
        .bind(user_id)
        .execute(&state.db)
        .await
        .expect("E2E user cleanup must succeed");
}

#[tokio::test]
#[ignore]
async fn test_e2e_full_player_journey_deposit_lobby_splitpot_withdraw() {
    // O saque cifra a chave PIX antes de reservar; sem chave de teste ele
    // recusa com 500 (fail-closed), como em produção.
    std::env::set_var(
        "DEPIX_PIXKEY_ENC_KEY",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    let state = make_test_state();
    let app = build_router(state.clone());
    let uid = uuid::Uuid::new_v4().simple().to_string();
    let username = format!("e2e_{}", &uid[..12]);
    let email = format!("{username}@example.com");

    // 1. Registro de Jogador
    let reg_payload = serde_json::json!({
        "username": username.clone(),
        "email": email.clone(),
        "password": "Password123!"
    });
    let req = Request::builder()
        .method("POST")
        .uri("/api/auth/register")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(serde_json::to_vec(&reg_payload).unwrap()))
        .unwrap();

    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let user_id: String = sqlx::query_scalar("SELECT id::text FROM users WHERE username = $1")
        .bind(&username)
        .fetch_one(&state.db)
        .await
        .expect("registered E2E user must be persisted");
    let initial_balance: i64 =
        sqlx::query_scalar("SELECT balance_real FROM users WHERE id = $1::uuid")
            .bind(&user_id)
            .fetch_one(&state.db)
            .await
            .expect("registered E2E user must have a balance");

    // 2. Login e Emissão de Token JWT
    let login_payload = serde_json::json!({
        "email": email,
        "password": "Password123!"
    });
    let req = Request::builder()
        .method("POST")
        .uri("/api/auth/login")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(serde_json::to_vec(&login_payload).unwrap()))
        .unwrap();

    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body_bytes = res.into_body().collect().await.unwrap().to_bytes();
    let login_json: serde_json::Value = serde_json::from_slice(&body_bytes).unwrap();
    let access_token = login_json["token"].as_str().unwrap().to_string();

    // 3. KYC aprovado (exigido para depositar e sacar no Real) e depósito PIX
    let cpf = format!("{:011}", uuid::Uuid::new_v4().as_u128() % 100_000_000_000);
    sqlx::query(
        "UPDATE users SET kyc_status = 'verified', kyc_tax_id_hash = $2 WHERE id = $1::uuid",
    )
    .bind(&user_id)
    .bind(poker_api::kyc::tax_id_hash(&cpf))
    .execute(&state.db)
    .await
    .unwrap();
    let deposit_payload = serde_json::json!({
        "amount": 10_000
    });
    let req = Request::builder()
        .method("POST")
        .uri("/api/payments/pix/deposit")
        .header(header::AUTHORIZATION, format!("Bearer {}", access_token))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(serde_json::to_vec(&deposit_payload).unwrap()))
        .unwrap();

    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body_bytes = res.into_body().collect().await.unwrap().to_bytes();
    let deposit_json: serde_json::Value = serde_json::from_slice(&body_bytes).unwrap();
    let tx_id = deposit_json["tx_id"]
        .as_str()
        .expect("deposit response must contain tx_id")
        .to_string();
    let external_tx_id: String = sqlx::query_scalar(
        "SELECT external_tx_id FROM wallet_transactions WHERE idempotency_key = $1",
    )
    .bind(&tx_id)
    .fetch_one(&state.db)
    .await
    .expect("deposit must persist its provider transaction id");

    let webhook = serde_json::json!({
        "tx_id": tx_id,
        "external_tx_id": external_tx_id,
        "amount": 10_000,
        "status": "COMPLETED"
    })
    .to_string();
    let req = Request::builder()
        .method("POST")
        .uri("/api/webhooks/pix")
        .header("X-Signature", webhook_signature(webhook.as_bytes()))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(webhook))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    let balance: i64 = sqlx::query_scalar("SELECT balance_real FROM users WHERE id = $1::uuid")
        .bind(&user_id)
        .fetch_one(&state.db)
        .await
        .expect("settled deposit must update the wallet balance");
    assert_eq!(balance, initial_balance + 10_000);

    // 4. Listagem do Lobby
    let req = Request::builder()
        .method("GET")
        .uri("/api/lobby/tables")
        .body(Body::empty())
        .unwrap();

    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // 5. Teste da Regra do Centavo Ímpar no Motor (TDA Rule 68 Split Pot)
    let vencedores = vec!["alice".to_string(), "bob".to_string()];
    let assentos = vec!["alice".to_string(), "bob".to_string()];
    let payouts = poker_engine::utils::dividir_pote_empatado(1005, &vencedores, &assentos);
    assert_eq!(*payouts.get("alice").unwrap(), 503);
    assert_eq!(*payouts.get("bob").unwrap(), 502);

    // 6. Saque PIX — só para o CPF do KYC do próprio titular (passo 3), com
    // o código do e-mail (E-05), gravado aqui como se tivesse chegado.
    sqlx::query(
        "INSERT INTO withdrawal_codes (user_id, code_hash, expires_at) \
         VALUES ($1::uuid, $2, EXTRACT(EPOCH FROM NOW())::BIGINT + 600)",
    )
    .bind(&user_id)
    .bind(poker_api::email_service::hash_withdrawal_code("135790"))
    .execute(&state.db)
    .await
    .expect("withdrawal code must be stored");
    let withdraw_payload = serde_json::json!({
        "amount": 5_000,
        "pix_key_type": "cpf",
        "pix_key": cpf,
        "code": "135790"
    });
    let req = Request::builder()
        .method("POST")
        .uri("/api/payments/pix/withdraw")
        .header(header::AUTHORIZATION, format!("Bearer {}", access_token))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(serde_json::to_vec(&withdraw_payload).unwrap()))
        .unwrap();

    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::ACCEPTED);
    cleanup_e2e_user(&state, &user_id).await;
}

/// CPF com dígitos verificadores válidos, para passar pela validação do cadastro.
fn valid_cpf_from(seed: u128) -> String {
    let mut nums: Vec<u32> = format!("{:09}", seed % 1_000_000_000)
        .bytes()
        .map(|byte| u32::from(byte - b'0'))
        .collect();
    for len in [9_usize, 10] {
        let sum: u32 = nums[..len]
            .iter()
            .enumerate()
            .map(|(index, digit)| digit * (len as u32 + 1 - index as u32))
            .sum();
        nums.push(if sum % 11 < 2 { 0 } else { 11 - sum % 11 });
    }
    nums.iter()
        .map(|digit| char::from_digit(*digit, 10).unwrap())
        .collect()
}

async fn register_and_login(
    app: &axum::Router,
    state: &AppState,
    prefix: &str,
) -> (String, String) {
    let uid = uuid::Uuid::new_v4().simple().to_string();
    let username = format!("{prefix}_{}", &uid[..12]);
    let email = format!("{username}@example.com");
    let payload = serde_json::json!({
        "username": username.clone(),
        "email": email.clone(),
        "password": "Password123!"
    });
    let req = Request::builder()
        .method("POST")
        .uri("/api/auth/register")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(serde_json::to_vec(&payload).unwrap()))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let user_id: String = sqlx::query_scalar("SELECT id::text FROM users WHERE username = $1")
        .bind(&username)
        .fetch_one(&state.db)
        .await
        .expect("registered user must be persisted");
    let payload = serde_json::json!({ "email": email, "password": "Password123!" });
    let req = Request::builder()
        .method("POST")
        .uri("/api/auth/login")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(serde_json::to_vec(&payload).unwrap()))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body_bytes = res.into_body().collect().await.unwrap().to_bytes();
    let login_json: serde_json::Value = serde_json::from_slice(&body_bytes).unwrap();
    let token = login_json["token"].as_str().unwrap().to_string();
    (user_id, token)
}

#[tokio::test]
#[ignore]
async fn test_e2e_kyc_duplicate_cpf_attempt_is_recorded_for_admin() {
    let state = make_test_state();
    let app = build_router(state.clone());
    let (owner_id, _) = register_and_login(&app, &state, "kda").await;
    let (user_id, token) = register_and_login(&app, &state, "kdb").await;

    // A conta dona já tem o CPF aprovado.
    let cpf = valid_cpf_from(uuid::Uuid::new_v4().as_u128());
    sqlx::query(
        "UPDATE users SET kyc_status = 'verified', kyc_tax_id_hash = $2, kyc_tax_id_last4 = $3 \
         WHERE id = $1::uuid",
    )
    .bind(&owner_id)
    .bind(poker_api::kyc::tax_id_hash(&cpf))
    .bind(&cpf[7..])
    .execute(&state.db)
    .await
    .unwrap();

    // A outra conta tenta o mesmo CPF duas vezes e é recusada nas duas.
    let payload = serde_json::json!({
        "legal_name": "Jogador Teste Repetido",
        "tax_id": cpf.clone(),
        "date_of_birth": "1990-05-20"
    });
    for _ in 0..2 {
        let req = Request::builder()
            .method("POST")
            .uri("/api/kyc")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::from(serde_json::to_vec(&payload).unwrap()))
            .unwrap();
        let res = app.clone().oneshot(req).await.unwrap();
        assert_eq!(res.status(), StatusCode::CONFLICT);
    }

    // O admin vê as duas tentativas agrupadas, com a conta dona do CPF.
    let attempts = poker_api::kyc::fetch_duplicate_tax_id_attempts(&state.db)
        .await
        .unwrap();
    let row = attempts
        .iter()
        .find(|attempt| attempt.user_id == user_id)
        .expect("duplicate CPF attempt must be listed for admin");
    assert_eq!(row.owner_user_id, owner_id);
    assert_eq!(row.attempts, 2);
    assert_eq!(row.tax_id_last4.as_deref(), Some(&cpf[7..]));
    assert_eq!(row.owner_kyc_status.as_deref(), Some("verified"));

    sqlx::query("DELETE FROM audit_logs WHERE user_id = $1 OR user_id = $2")
        .bind(&owner_id)
        .bind(&user_id)
        .execute(&state.db)
        .await
        .unwrap();
    cleanup_e2e_user(&state, &user_id).await;
    cleanup_e2e_user(&state, &owner_id).await;
}
