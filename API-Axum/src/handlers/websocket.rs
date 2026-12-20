// WebSocket handler — WS /ws/game/{table_id}
//
// Real-time game communication channel connected to the TableActor.

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::Json;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, oneshot};
use tracing::{debug, error, info, warn};

use crate::binary_codec::{BinaryOpcode, BinaryPacket};
use crate::error::ApiError;
use crate::game_actor::{PlayerCommand, TableActor};
use crate::middleware::auth::RequireAuth;
use crate::state::{AppState, TableActorHandle, WebSocketTicket};

const WS_TICKET_TTL_SECONDS: u64 = 60;
const WS_TICKET_REDIS_PREFIX: &str = "poker:ws-ticket";
/// Teto de quem assiste a uma mesa ao mesmo tempo (botão «Assistir», 15/12/2026).
pub const MAX_SPECTATORS_PER_TABLE: usize = 30;
/// Quem assiste recebe a mesa como alguém sem lugar: `filter_table_state` nunca
/// trata um id vazio como «eu», então nenhuma carta fechada sai antes do showdown.
const SPECTATOR_VIEWER: &str = "";

#[derive(Deserialize)]
pub struct WsQuery {
    pub ticket: Option<String>,
}

#[derive(Serialize)]
pub struct WsTicketResponse {
    pub ticket: String,
    pub expires_in: u64,
}

fn unix_timestamp() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn redis_ticket_key(ticket: &str, table_id: &str) -> String {
    format!("{WS_TICKET_REDIS_PREFIX}:{table_id}:{ticket}")
}

/// Valor numérico da ação: fichas nas apostas; na troca e no descarte do
/// Brazilian Pineapple, a posição da carta (`card`, 0 a 2), com `amount` aceito
/// como alternativa.
fn action_amount(message: &serde_json::Value, action: &str) -> u64 {
    let amount = message.get("amount").and_then(|value| value.as_u64());
    if action.eq_ignore_ascii_case("swap") || action.eq_ignore_ascii_case("discard") {
        return message
            .get("card")
            .and_then(|value| value.as_u64())
            .or(amount)
            .unwrap_or(u64::MAX);
    }
    amount.unwrap_or(0)
}

/// Contagem de quem assiste por mesa. Uma mesa vive num processo só (um ator),
/// então a contagem local basta.
fn spectator_counts() -> &'static std::sync::Mutex<std::collections::HashMap<String, usize>> {
    static COUNTS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, usize>>> =
        std::sync::OnceLock::new();
    COUNTS.get_or_init(Default::default)
}

/// Quantas pessoas assistem à mesa agora.
pub fn spectators_watching(table_id: &str) -> usize {
    spectator_counts()
        .lock()
        .map(|counts| counts.get(table_id).copied().unwrap_or(0))
        .unwrap_or(0)
}

/// Lugar de quem assiste: ocupa uma vaga ao nascer e a devolve ao cair.
struct SpectatorSlot {
    table_id: String,
}

impl SpectatorSlot {
    /// Ocupa uma vaga se a mesa ainda não chegou ao teto.
    fn take(table_id: &str) -> Option<Self> {
        let mut counts = spectator_counts().lock().ok()?;
        let count = counts.entry(table_id.to_string()).or_insert(0);
        if *count >= MAX_SPECTATORS_PER_TABLE {
            return None;
        }
        *count += 1;
        Some(Self {
            table_id: table_id.to_string(),
        })
    }
}

impl Drop for SpectatorSlot {
    fn drop(&mut self) {
        if let Ok(mut counts) = spectator_counts().lock() {
            if let Some(count) = counts.get_mut(&self.table_id) {
                *count = count.saturating_sub(1);
                if *count == 0 {
                    counts.remove(&self.table_id);
                }
            }
        }
    }
}

/// Avisa todos da mesa (jogadores e quem assiste) de quantos assistem agora.
fn broadcast_spectator_count(handle: &TableActorHandle, table_id: &str) {
    let _ = handle.tx_broadcast.send(serde_json::json!({
        "type": "spectators",
        "count": spectators_watching(table_id),
    }));
}

async fn send_ws_error(
    ws_sender: &mut futures_util::stream::SplitSink<WebSocket, Message>,
    message: &str,
) {
    let _ = ws_sender
        .send(Message::Text(
            serde_json::json!({ "type": "error", "message": message }).to_string(),
        ))
        .await;
}

async fn forward_player_action(
    tx_cmd: &mpsc::Sender<PlayerCommand>,
    player_id: &str,
    action: String,
    amount: u64,
) {
    let _ = tx_cmd
        .send(PlayerCommand::Action {
            player_id: player_id.to_string(),
            action,
            amount,
        })
        .await;
}

/// Manda a foto atual da mesa já filtrada para quem vê: primeiro o
/// `table_info` (lugares), depois o `table_state` (mão em andamento, com as
/// ações legais de `viewer`). Vale para cash e torneio: os dois atores
/// respondem a `GetTableInfo` e `GetState`.
async fn send_table_snapshot(
    tx_cmd: &mpsc::Sender<PlayerCommand>,
    tx_outbound: &mpsc::Sender<Message>,
    viewer: &str,
) {
    let (tx_info, mut rx_info) = mpsc::channel(1);
    let (tx_state, mut rx_state) = mpsc::channel(1);
    let asked = tx_cmd
        .send(PlayerCommand::GetTableInfo {
            respond_to: tx_info,
        })
        .await
        .is_ok()
        && tx_cmd
            .send(PlayerCommand::GetState {
                respond_to: tx_state,
            })
            .await
            .is_ok();
    if !asked {
        return;
    }
    for payload in [rx_info.recv().await, rx_state.recv().await]
        .into_iter()
        .flatten()
    {
        let safe = filter_table_state(payload, viewer);
        let _ = tx_outbound.send(Message::Text(safe.to_string())).await;
    }
}

async fn store_ws_ticket(
    state: &AppState,
    ticket: &str,
    ticket_record: WebSocketTicket,
) -> Result<(), ApiError> {
    if let Some(redis) = &state.redis {
        use redis::AsyncCommands;

        let payload = serde_json::to_string(&ticket_record).map_err(|error| {
            ApiError::Internal(format!("Failed to serialize WebSocket ticket: {error}"))
        })?;
        let mut connection = redis.clone();
        let _: () = connection
            .set_ex(
                redis_ticket_key(ticket, &ticket_record.table_id),
                payload,
                WS_TICKET_TTL_SECONDS,
            )
            .await
            .map_err(|error| {
                ApiError::Internal(format!("Failed to store WebSocket ticket: {error}"))
            })?;
        return Ok(());
    }

    let mut tickets = state.ws_tickets.lock().await;
    let now = unix_timestamp();
    tickets.retain(|_, record| record.expires_at > now);
    tickets.insert(ticket.to_string(), ticket_record);
    Ok(())
}

async fn consume_ws_ticket(
    state: &AppState,
    ticket: &str,
    table_id: &str,
) -> Result<Option<WebSocketTicket>, String> {
    let now = unix_timestamp();
    if let Some(redis) = &state.redis {
        let mut connection = redis.clone();
        let payload: Option<String> = redis::cmd("GETDEL")
            .arg(redis_ticket_key(ticket, table_id))
            .query_async(&mut connection)
            .await
            .map_err(|error| format!("Redis WebSocket ticket consume failed: {error}"))?;
        return payload
            .map(|payload| {
                serde_json::from_str::<WebSocketTicket>(&payload)
                    .map_err(|error| format!("Stored WebSocket ticket is malformed: {error}"))
            })
            .transpose()
            .map(|ticket| {
                ticket.filter(|record| {
                    record.expires_at > now && record.table_id.as_str() == table_id
                })
            });
    }

    let mut tickets = state.ws_tickets.lock().await;
    tickets.retain(|_, record| record.expires_at > now);
    match tickets.get(ticket) {
        Some(record) if record.table_id == table_id => Ok(tickets.remove(ticket)),
        _ => Ok(None),
    }
}

/// Linha de admissão na mesa: nome, blinds, rake (pontos-base, teto e tetos por
/// número de jogadores), fichas, cadeira e variante.
pub type SeatAdmissionRow = (
    String,
    i64,
    i64,
    i16,
    i64,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    i64,
    i16,
    String,
);

/// Assento ativo do jogador numa mesa de torneio, no mesmo formato do cash
/// (torneio não tem rake por mão). Os tipos seguem as colunas do cash:
/// `rake_basis_points` é SMALLINT. Entre 05/09 e 23/11/2026 esta consulta
/// devolvia BIGINT nessa posição, a leitura falhava e ninguém entrava na mesa.
pub async fn tournament_seat_admission(
    db: &sqlx::PgPool,
    table_id: &str,
    user_id: &str,
) -> Result<Option<SeatAdmissionRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT t.name, t.small_blind, t.big_blind, 0::smallint, 0::bigint, \
                NULL::bigint, NULL::bigint, NULL::bigint, s.stack, s.seat, \
                COALESCE(t.poker_variant, 'holdem') \
         FROM tournament_seats s \
         JOIN tables t ON t.id = s.table_id \
         WHERE s.table_id = $1::uuid AND s.player_id = $2 \
           AND s.status = 'ACTIVE' AND t.status = 'OPEN' \
           AND t.game_type = 'tournament'",
    )
    .bind(table_id)
    .bind(user_id)
    .fetch_optional(db)
    .await
}

/// POST /api/lobby/tables/:id/ws-ticket
/// Issues a short-lived, single-use ticket for the browser WebSocket handshake.
pub async fn create_ws_ticket(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
    Path(table_id): Path<String>,
) -> Result<Json<WsTicketResponse>, ApiError> {
    let table_id = uuid::Uuid::parse_str(&table_id)
        .map_err(|_| ApiError::BadRequest("Invalid table id".to_string()))?
        .to_string();
    let user_id = uuid::Uuid::parse_str(&auth_user.user_id)
        .map_err(|_| ApiError::Internal("Authenticated user id is invalid".to_string()))?;
    let has_active_seat: bool = sqlx::query_scalar(
        "SELECT EXISTS( \
             SELECT 1 FROM cash_game_seats s \
             JOIN tables t ON t.id = s.table_id \
             WHERE s.table_id = $1::uuid AND s.user_id = $2 \
               AND s.status = 'ACTIVE' AND s.chips > 0 AND t.status = 'OPEN' \
             UNION ALL \
             SELECT 1 FROM tournament_seats ts \
             JOIN tables t ON t.id = ts.table_id \
             WHERE ts.table_id = $1::uuid AND ts.player_id = $3 \
               AND ts.status = 'ACTIVE' AND ts.stack + ts.pending_chips > 0 AND t.status = 'OPEN' \
               AND t.game_type = 'tournament' \
         )",
    )
    .bind(&table_id)
    .bind(user_id)
    .bind(&auth_user.user_id)
    .fetch_one(&state.db)
    .await?;
    if !has_active_seat {
        return Err(ApiError::Forbidden(
            "An active funded seat is required to request a WebSocket ticket".to_string(),
        ));
    }

    let ticket = uuid::Uuid::new_v4().to_string();
    let ticket_record = WebSocketTicket {
        user_id: auth_user.user_id,
        username: auth_user.username,
        table_id,
        expires_at: unix_timestamp() + WS_TICKET_TTL_SECONDS as i64,
        spectator: false,
    };
    store_ws_ticket(&state, &ticket, ticket_record).await?;

    Ok(Json(WsTicketResponse {
        ticket,
        expires_in: WS_TICKET_TTL_SECONDS,
    }))
}

/// POST /api/lobby/tables/:id/watch-ticket
/// Ticket de uso único para assistir a uma mesa em andamento sem sentar
/// (botão «Assistir», 15/12/2026). Exige login; não exige lugar, buy-in nem KYC.
/// O socket desse ticket só recebe a mesa filtrada como para um adversário e
/// não aceita nenhuma ação.
pub async fn create_watch_ticket(
    State(state): State<AppState>,
    RequireAuth(auth_user): RequireAuth,
    Path(table_id): Path<String>,
) -> Result<Json<WsTicketResponse>, ApiError> {
    let table_id = uuid::Uuid::parse_str(&table_id)
        .map_err(|_| ApiError::BadRequest("Invalid table id".to_string()))?
        .to_string();
    let money_mode: Option<String> = sqlx::query_scalar(
        "SELECT COALESCE(money_mode, 'play') FROM tables WHERE id = $1::uuid AND status = 'OPEN'",
    )
    .bind(&table_id)
    .fetch_optional(&state.db)
    .await?;
    let Some(money_mode) = money_mode else {
        return Err(ApiError::NotFound("Mesa não encontrada".to_string()));
    };
    if money_mode == "real" {
        crate::responsible_gaming::ensure_real_money_watch_allowed(&state.db, &auth_user.user_id)
            .await?;
    }
    if !state.active_tables.read().await.contains_key(&table_id) {
        return Err(ApiError::Conflict(
            "Esta mesa ainda não começou a jogar. Tente daqui a pouco.".to_string(),
        ));
    }
    if spectators_watching(&table_id) >= MAX_SPECTATORS_PER_TABLE {
        return Err(ApiError::Conflict(format!(
            "Esta mesa já tem {MAX_SPECTATORS_PER_TABLE} pessoas assistindo. Tente daqui a pouco."
        )));
    }

    let ticket = uuid::Uuid::new_v4().to_string();
    let ticket_record = WebSocketTicket {
        user_id: auth_user.user_id,
        username: auth_user.username,
        table_id,
        expires_at: unix_timestamp() + WS_TICKET_TTL_SECONDS as i64,
        spectator: true,
    };
    store_ws_ticket(&state, &ticket, ticket_record).await?;

    Ok(Json(WsTicketResponse {
        ticket,
        expires_in: WS_TICKET_TTL_SECONDS,
    }))
}

/// WS /ws/game/{table_id}
/// Upgrades HTTPS to WSS for real-time game communication.
pub async fn game_websocket(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    Path(table_id): Path<String>,
    Query(query): Query<WsQuery>,
) -> Response {
    info!("WebSocket upgrade request for table: {}", table_id);

    ws.on_upgrade(move |socket| handle_game_socket(socket, state, table_id, query.ticket))
}

/// Handles the WebSocket connection lifecycle.
async fn handle_game_socket(
    socket: WebSocket,
    state: AppState,
    table_id: String,
    ticket: Option<String>,
) {
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let table_id = match uuid::Uuid::parse_str(&table_id) {
        Ok(id) => id.to_string(),
        Err(_) => {
            let _ = ws_sender
                .send(Message::Text(
                    serde_json::json!({
                        "type": "error",
                        "message": "Identificador de mesa inválido"
                    })
                    .to_string(),
                ))
                .await;
            return;
        }
    };

    // 1. Consume an opaque ticket. The access JWT is accepted only by the
    // authenticated ticket endpoint, never in a WebSocket URL.
    let (user_id, username) = match ticket {
        Some(ticket) if !ticket.is_empty() => {
            match consume_ws_ticket(&state, &ticket, &table_id).await {
                Ok(Some(record)) if record.spectator => {
                    handle_spectator_socket(
                        ws_sender,
                        ws_receiver,
                        state,
                        table_id,
                        record.username,
                    )
                    .await;
                    return;
                }
                Ok(Some(record)) => (record.user_id, record.username),
                Ok(None) => {
                    warn!("WebSocket connection rejected: missing, expired, or already consumed ticket");
                    let _ = ws_sender
                        .send(Message::Text(
                            serde_json::json!({
                                "type": "error",
                                "message": "Ticket WebSocket inválido, expirado ou já utilizado"
                            })
                            .to_string(),
                        ))
                        .await;
                    return;
                }
                Err(error) => {
                    error!(%error, "WebSocket ticket consume failed");
                    let _ = ws_sender
                        .send(Message::Text(
                            serde_json::json!({
                                "type": "error",
                                "message": "Não foi possível validar o ticket WebSocket"
                            })
                            .to_string(),
                        ))
                        .await;
                    return;
                }
            }
        }
        _ => {
            warn!("WebSocket connection rejected: missing WebSocket ticket");
            let _ = ws_sender
                .send(Message::Text(
                    serde_json::json!({
                        "type": "error",
                        "message": "Ticket WebSocket ausente"
                    })
                    .to_string(),
                ))
                .await;
            return;
        }
    };

    // Admission is authorized by a persisted, funded escrow seat. A valid JWT
    // alone is not enough to create a table or receive demo chips.
    let seat: Option<SeatAdmissionRow> = match sqlx::query_as(
        "SELECT t.name, t.small_blind, t.big_blind, t.rake_basis_points, t.rake_cap, t.rake_cap_heads_up, t.rake_cap_three_to_four, t.rake_cap_five_plus, s.chips, s.seat, \
                COALESCE(t.poker_variant, 'holdem') \
         FROM cash_game_seats s \
         JOIN tables t ON t.id = s.table_id \
         WHERE s.table_id = $1::uuid AND s.user_id = $2::uuid \
           AND s.status = 'ACTIVE' AND t.status = 'OPEN'",
    )
    .bind(&table_id)
    .bind(&user_id)
    .fetch_optional(&state.db)
    .await
    {
        Ok(seat) => seat,
        Err(database_error) => {
            error!(?database_error, "WebSocket seat admission query failed");
            let _ = ws_sender
                .send(Message::Text(
                    serde_json::json!({
                        "type": "error",
                        "message": "Não foi possível validar o assento da mesa"
                    })
                    .to_string(),
                ))
                .await;
            return;
        }
    };
    let seat: Option<SeatAdmissionRow> = if seat.is_some() {
        seat
    } else {
        match tournament_seat_admission(&state.db, &table_id, &user_id).await {
            Ok(seat) => seat,
            Err(database_error) => {
                error!(?database_error, "WebSocket tournament seat query failed");
                let _ = ws_sender
                    .send(Message::Text(
                        serde_json::json!({
                            "type": "error",
                            "message": "Não foi possível validar o assento do torneio"
                        })
                        .to_string(),
                    ))
                    .await;
                return;
            }
        }
    };
    let (
        table_name,
        small_blind,
        big_blind,
        rake_basis_points,
        rake_cap,
        rake_cap_heads_up,
        rake_cap_three_to_four,
        rake_cap_five_plus,
        chips,
        seat,
        poker_variant,
    ) = match seat {
        Some((
            table_name,
            small_blind,
            big_blind,
            rake_basis_points,
            rake_cap,
            rake_cap_heads_up,
            rake_cap_three_to_four,
            rake_cap_five_plus,
            chips,
            seat,
            poker_variant,
        )) if big_blind > 0
            && small_blind > 0
            && rake_basis_points >= 0
            && rake_cap >= 0
            && chips > 0
            && seat >= 0
            && matches!(
                (
                    rake_cap_heads_up,
                    rake_cap_three_to_four,
                    rake_cap_five_plus
                ),
                (None, None, None) | (Some(0..), Some(0..), Some(0..))
            ) =>
        {
            (
                table_name,
                small_blind as u64,
                big_blind as u64,
                rake_basis_points as u16,
                rake_cap as u64,
                rake_cap_heads_up.map(|value| value as u64),
                rake_cap_three_to_four.map(|value| value as u64),
                rake_cap_five_plus.map(|value| value as u64),
                chips as u64,
                seat as usize,
                poker_variant,
            )
        }
        _ => {
            warn!(
                "WebSocket connection rejected: no active funded seat for user {} at table {}",
                user_id, table_id
            );
            let _ = ws_sender
                .send(Message::Text(
                    serde_json::json!({
                        "type": "error",
                        "message": "É necessário entrar na mesa com buy-in antes de jogar"
                    })
                    .to_string(),
                ))
                .await;
            return;
        }
    };

    info!(
        "User '{}' ({}) connecting to table {}",
        username, user_id, table_id
    );
    let _connection_guard = crate::track_websocket_connection();

    // 2. Get or spawn the table actor (torneio usa TournamentActor).
    let is_tournament_table: bool =
        sqlx::query_as::<_, (String,)>("SELECT game_type FROM tables WHERE id = $1::uuid")
            .bind(&table_id)
            .fetch_optional(&state.db)
            .await
            .map(|row| row.is_some_and(|(game_type,)| game_type == "tournament"))
            .unwrap_or(false);
    let is_real_money_table: bool = sqlx::query_scalar(
        "SELECT COALESCE(money_mode,'play')='real' FROM tables WHERE id=$1::uuid",
    )
    .bind(&table_id)
    .fetch_optional(&state.db)
    .await
    .ok()
    .flatten()
    .unwrap_or(false);
    // Versão da regra do Brazilian Pineapple da mesa (migrations 078, 079, 080 e 082): vazia é a regra vigente (`PineappleRule::CURRENT`, a v7 No Limit desde 20/12).
    let pineapple_rule = poker_engine::types::PineappleRule::for_table(
        sqlx::query_scalar::<_, Option<String>>(
            "SELECT rule_version FROM tables WHERE id=$1::uuid",
        )
        .bind(&table_id)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten()
        .flatten()
        .as_deref(),
    );
    let tournament_handle: Option<TableActorHandle> = if is_tournament_table {
        let tournament_id: Option<(String,)> = sqlx::query_as(
            "SELECT tournament_id::text FROM tournament_seats WHERE table_id = $1::uuid LIMIT 1",
        )
        .bind(&table_id)
        .fetch_optional(&state.db)
        .await
        .unwrap_or(None);
        match tournament_id {
            Some((tournament_id,)) => {
                let table_index = {
                    let tournaments = state.tournaments.read().await;
                    tournaments
                        .get(&tournament_id)
                        .and_then(|s| {
                            s.live_table_ids
                                .iter()
                                .position(|id| id == &table_id)
                                .map(|idx| idx as u32)
                        })
                        .unwrap_or(0)
                };
                Some(
                    crate::tournament_actor::ensure_tournament_actor(
                        &state,
                        &tournament_id,
                        &table_id,
                        table_index,
                        table_name.clone(),
                    )
                    .await,
                )
            }
            None => None,
        }
    } else {
        None
    };
    let handle = match tournament_handle {
        Some(h) => h,
        None => {
            let mut active_tables = state.active_tables.write().await;
            if let Some(h) = active_tables.get(&table_id) {
                h.clone()
            } else {
                let (tx_cmd, rx_cmd) = mpsc::channel(100);
                let (tx_broadcast, _) = tokio::sync::broadcast::channel(100);

                let mut table_config =
                    poker_engine::types::TableConfig::new(big_blind, rake_basis_points, rake_cap)
                        .with_small_blind(small_blind)
                        .with_poker_variant(poker_engine::types::PokerVariant::parse(
                            &poker_variant,
                        ))
                        .with_pineapple_rule(pineapple_rule);
                if let (Some(heads_up), Some(three_to_four), Some(five_plus)) = (
                    rake_cap_heads_up,
                    rake_cap_three_to_four,
                    rake_cap_five_plus,
                ) {
                    table_config =
                        table_config.with_rake_cap_schedule(poker_engine::types::RakeCapSchedule {
                            heads_up,
                            three_to_four,
                            five_plus,
                        });
                }
                let mut actor =
                    TableActor::new(table_id.clone(), table_name, rx_cmd, tx_broadcast.clone())
                        .with_db(state.db.clone())
                        .with_audit_secret(state.jwt_secret.clone())
                        .with_config(table_config);
                if let Some(ref redis) = state.redis {
                    actor = actor.with_redis(redis.clone());
                }
                tokio::spawn(actor.run());

                let h = TableActorHandle {
                    tx_cmd,
                    tx_broadcast,
                };
                active_tables.insert(table_id.clone(), h.clone());
                h
            }
        }
    };

    // 3. Sit the player at the table
    let (tx_sit_resp, rx_sit_resp) = oneshot::channel();
    let sit_cmd = PlayerCommand::Sit {
        player_id: user_id.clone(),
        username: username.clone(),
        seat: Some(seat),
        chips,
        respond_to: tx_sit_resp,
    };

    if handle.tx_cmd.send(sit_cmd).await.is_err() {
        error!("Failed to send Sit command to TableActor");
        return;
    }

    let seat = match rx_sit_resp.await {
        Ok(s) => s,
        Err(_) => {
            error!("TableActor dropped Sit response channel");
            return;
        }
    };
    // Conta este socket na mesa; o `Disconnect` do fim fecha a conta (mesa em várias abas).
    if handle
        .tx_cmd
        .send(PlayerCommand::SocketOpened {
            player_id: user_id.clone(),
        })
        .await
        .is_err()
    {
        error!("Failed to send SocketOpened command to TableActor");
        return;
    }

    // 4. Send all outbound frames through one task. This lets heartbeat,
    // command replies, and broadcasts share the socket without bypassing the
    // redaction boundary below.
    let (tx_outbound, mut rx_outbound) = mpsc::channel::<Message>(64);
    let mut rx_broadcast = handle.tx_broadcast.subscribe();
    let user_id_for_broadcast = user_id.clone();
    let ws_sender_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                broadcast_message = rx_broadcast.recv() => {
                    match broadcast_message {
                        Ok(message) => {
                            let safe_message = filter_table_state(message, &user_id_for_broadcast);
                            if ws_sender.send(Message::Text(safe_message.to_string())).await.is_err() {
                                break;
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                            warn!(skipped, "WebSocket broadcast receiver lagged; waiting for the next authoritative state");
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
                outbound_message = rx_outbound.recv() => {
                    match outbound_message {
                        Some(message) => {
                            if ws_sender.send(message).await.is_err() {
                                break;
                            }
                        }
                        None => break,
                    }
                }
            }
        }
    });

    // 5. Send Welcome message
    let welcome = serde_json::json!({
        "type": "welcome",
        "player_id": &user_id,
        "seat": seat,
        "spectators": spectators_watching(&table_id)
    });

    if tx_outbound
        .send(Message::Text(welcome.to_string()))
        .await
        .is_err()
    {
        warn!("Failed to send welcome message for user {}", username);
        // O SocketOpened já contou este socket na mesa: avisa a queda para a conta fechar.
        ws_sender_task.abort();
        let _ = handle
            .tx_cmd
            .send(PlayerCommand::Disconnect { player_id: user_id })
            .await;
        return;
    }

    // 6. Main receive loop to process messages from WebSocket and forward to actor.
    // The outbound channel above is the only writer to the socket.
    let username_clone = username.clone();
    let tx_cmd = handle.tx_cmd.clone();
    let user_id_for_recv = user_id.clone();

    while let Some(msg_result) = ws_receiver.next().await {
        match msg_result {
            Ok(msg) => match msg {
                Message::Text(text) => {
                    debug!("WS recv from user {}: {}", username_clone, text);
                    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&text) {
                        let msg_type = parsed.get("type").and_then(|t| t.as_str()).unwrap_or("");
                        match msg_type {
                            "ping" => {
                                let _ = tx_outbound
                                    .send(Message::Text(
                                        serde_json::json!({"type": "pong"}).to_string(),
                                    ))
                                    .await;
                            }
                            "action" => {
                                if is_real_money_table
                                    && crate::responsible_gaming::ensure_real_money_action_allowed(
                                        &state.db,
                                        &user_id_for_recv,
                                    )
                                    .await
                                    .is_err()
                                {
                                    let _ = tx_cmd
                                        .send(PlayerCommand::SetSitting {
                                            player_id: user_id_for_recv.clone(),
                                            sitting: false,
                                        })
                                        .await;
                                    let _ = tx_outbound
                                        .send(Message::Text(
                                            serde_json::json!({"type":"error","message":"Jogo Real pausado por um controle de proteção. Consulte Jogo responsável."}).to_string(),
                                        ))
                                        .await;
                                    continue;
                                }
                                let action =
                                    parsed.get("action").and_then(|a| a.as_str()).unwrap_or("");
                                let amount = action_amount(&parsed, action);
                                forward_player_action(
                                    &tx_cmd,
                                    &user_id_for_recv,
                                    action.to_string(),
                                    amount,
                                )
                                .await;
                            }
                            "fair_seed" => {
                                // Semente do navegador para o lacre da próxima mão.
                                let text_field = |key: &str| {
                                    parsed
                                        .get(key)
                                        .and_then(|value| value.as_str())
                                        .unwrap_or("")
                                        .chars()
                                        .take(128)
                                        .collect::<String>()
                                };
                                let _ = tx_cmd
                                    .send(PlayerCommand::FairSeed {
                                        player_id: user_id_for_recv.clone(),
                                        commit: text_field("commit"),
                                        seed: text_field("seed"),
                                    })
                                    .await;
                            }
                            "get_table_info" => {
                                // O site pede isto a cada (re)conexão: devolve também a mão
                                // em andamento, senão quem volta fica sem board e sem botões
                                // até a próxima jogada (o aviso do `Sit` sai antes de este
                                // socket assinar o broadcast).
                                send_table_snapshot(&tx_cmd, &tx_outbound, &user_id_for_recv).await;
                            }
                            "sit_out" => {
                                let _ = tx_cmd
                                    .send(PlayerCommand::SetSitting {
                                        player_id: user_id_for_recv.clone(),
                                        sitting: false,
                                    })
                                    .await;
                            }
                            "sit_in" => {
                                let _ = tx_cmd
                                    .send(PlayerCommand::SetSitting {
                                        player_id: user_id_for_recv.clone(),
                                        sitting: true,
                                    })
                                    .await;
                            }
                            _ => {}
                        }
                    }
                }
                Message::Close(_) => {
                    break;
                }
                Message::Ping(payload) => {
                    let _ = tx_outbound.send(Message::Pong(payload)).await;
                }
                Message::Binary(bytes) => {
                    match BinaryPacket::decode(&bytes).and_then(|packet| {
                        BinaryOpcode::try_from(packet.opcode).map(|opcode| (opcode, packet))
                    }) {
                        Ok((BinaryOpcode::Ping, _)) => {
                            let pong = BinaryPacket::new(BinaryOpcode::Pong, Vec::new()).encode();
                            let _ = tx_outbound.send(Message::Binary(pong)).await;
                        }
                        Ok((BinaryOpcode::PlayerAction, packet)) => {
                            if is_real_money_table
                                && crate::responsible_gaming::ensure_real_money_action_allowed(
                                    &state.db,
                                    &user_id_for_recv,
                                )
                                .await
                                .is_err()
                            {
                                let _ = tx_cmd
                                    .send(PlayerCommand::SetSitting {
                                        player_id: user_id_for_recv.clone(),
                                        sitting: false,
                                    })
                                    .await;
                                let _ = tx_outbound
                                    .send(Message::Text(
                                        serde_json::json!({"type":"error","message":"Jogo Real pausado por um controle de proteção. Consulte Jogo responsável."}).to_string(),
                                    ))
                                    .await;
                                continue;
                            }
                            match serde_json::from_slice::<serde_json::Value>(&packet.payload) {
                                Ok(action) => {
                                    let name = action
                                        .get("action")
                                        .and_then(|value| value.as_str())
                                        .unwrap_or("");
                                    let amount = action_amount(&action, name);
                                    forward_player_action(
                                        &tx_cmd,
                                        &user_id_for_recv,
                                        name.to_string(),
                                        amount,
                                    )
                                    .await;
                                }
                                Err(_) => {
                                    let _ = tx_outbound
                                        .send(Message::Text(
                                            serde_json::json!({
                                                "type": "error",
                                                "message": "Ação binária inválida"
                                            })
                                            .to_string(),
                                        ))
                                        .await;
                                }
                            }
                        }
                        Ok((_opcode, _)) => {
                            let _ = tx_outbound
                                .send(Message::Text(
                                    serde_json::json!({
                                        "type": "error",
                                        "message": "Opcode binário não suportado"
                                    })
                                    .to_string(),
                                ))
                                .await;
                        }
                        Err(_) => {
                            let _ = tx_outbound
                                .send(Message::Text(
                                    serde_json::json!({
                                        "type": "error",
                                        "message": "Pacote binário inválido"
                                    })
                                    .to_string(),
                                ))
                                .await;
                        }
                    }
                }
                _ => {}
            },
            Err(e) => {
                warn!("WS error for user {}: {}", username_clone, e);
                break;
            }
        }
    }

    // 7. Cleanup on disconnect: notify actor and cancel sender task
    ws_sender_task.abort();
    let disconnect_cmd = PlayerCommand::Disconnect { player_id: user_id };
    let _ = handle.tx_cmd.send(disconnect_cmd).await;
    info!("WebSocket disconnected for user {}", username_clone);
}

/// Socket de quem só assiste: nunca cria ator, nunca senta, nunca manda comando
/// de jogador ao ator (nem `Disconnect`, que derrubaria um jogador com o mesmo
/// login em outra aba) e recebe tudo pelo mesmo filtro dos adversários.
async fn handle_spectator_socket(
    mut ws_sender: futures_util::stream::SplitSink<WebSocket, Message>,
    mut ws_receiver: futures_util::stream::SplitStream<WebSocket>,
    state: AppState,
    table_id: String,
    username: String,
) {
    let Some(handle) = state.active_tables.read().await.get(&table_id).cloned() else {
        send_ws_error(
            &mut ws_sender,
            "Esta mesa não está jogando agora. Volte ao lobby e tente outra.",
        )
        .await;
        return;
    };
    let Some(slot) = SpectatorSlot::take(&table_id) else {
        send_ws_error(
            &mut ws_sender,
            "Esta mesa já está com o máximo de pessoas assistindo. Tente daqui a pouco.",
        )
        .await;
        return;
    };
    let _connection_guard = crate::track_websocket_connection();
    info!("User '{}' watching table {}", username, table_id);

    let (tx_outbound, mut rx_outbound) = mpsc::channel::<Message>(64);
    let mut rx_broadcast = handle.tx_broadcast.subscribe();
    let ws_sender_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                broadcast_message = rx_broadcast.recv() => {
                    match broadcast_message {
                        Ok(message) => {
                            let safe_message = filter_table_state(message, SPECTATOR_VIEWER);
                            if ws_sender.send(Message::Text(safe_message.to_string())).await.is_err() {
                                break;
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                            warn!(skipped, "Spectator broadcast receiver lagged; waiting for the next authoritative state");
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
                outbound_message = rx_outbound.recv() => {
                    match outbound_message {
                        Some(message) => {
                            if ws_sender.send(message).await.is_err() {
                                break;
                            }
                        }
                        None => break,
                    }
                }
            }
        }
    });

    let welcome = serde_json::json!({
        "type": "welcome",
        "player_id": null,
        "seat": null,
        "spectator": true,
        "spectators": spectators_watching(&table_id)
    });
    let _ = tx_outbound.send(Message::Text(welcome.to_string())).await;
    broadcast_spectator_count(&handle, &table_id);
    // Quem chega no meio da mão vê a mesa já, sem esperar a próxima jogada.
    send_table_snapshot(&handle.tx_cmd, &tx_outbound, SPECTATOR_VIEWER).await;

    let read_only = serde_json::json!({
        "type": "error",
        "message": "Você está assistindo. Para jogar, sente-se na mesa pelo lobby."
    })
    .to_string();
    while let Some(Ok(msg)) = ws_receiver.next().await {
        match msg {
            Message::Text(text) => {
                let msg_type = serde_json::from_str::<serde_json::Value>(&text)
                    .ok()
                    .and_then(|parsed| {
                        parsed
                            .get("type")
                            .and_then(|value| value.as_str())
                            .map(str::to_owned)
                    })
                    .unwrap_or_default();
                match msg_type.as_str() {
                    "ping" => {
                        let _ = tx_outbound
                            .send(Message::Text(
                                serde_json::json!({"type": "pong"}).to_string(),
                            ))
                            .await;
                    }
                    "action" | "sit_in" | "sit_out" => {
                        let _ = tx_outbound.send(Message::Text(read_only.clone())).await;
                    }
                    // Semente do baralho e pedidos de jogador: ignorados.
                    _ => {}
                }
            }
            Message::Binary(bytes) => {
                if let Ok(packet) = BinaryPacket::decode(&bytes) {
                    if BinaryOpcode::try_from(packet.opcode).ok() == Some(BinaryOpcode::Ping) {
                        let pong = BinaryPacket::new(BinaryOpcode::Pong, Vec::new()).encode();
                        let _ = tx_outbound.send(Message::Binary(pong)).await;
                    } else {
                        let _ = tx_outbound.send(Message::Text(read_only.clone())).await;
                    }
                }
            }
            Message::Ping(payload) => {
                let _ = tx_outbound.send(Message::Pong(payload)).await;
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    ws_sender_task.abort();
    drop(slot);
    broadcast_spectator_count(&handle, &table_id);
    info!("User '{}' stopped watching table {}", username, table_id);
}

/// Redaction boundary for every server-originated WebSocket payload.
///
/// A recipient may see only their own hole cards. Credentials and server seeds
/// are never valid shared-socket fields, so they are removed recursively from
/// all event types as a defence against future JSON events.
pub(crate) fn filter_table_state(
    mut state_json: serde_json::Value,
    for_player_id: &str,
) -> serde_json::Value {
    redact_global_sensitive_fields(&mut state_json);
    let is_table_state =
        state_json.get("type").and_then(|value| value.as_str()) == Some("table_state");
    let mut legal = poker_engine::game_loop::LegalActions::default();

    // Showdown: mão terminada revela as cartas de quem pagou até o fim
    // (não foldou) — regra do poker real. Só há showdown com 2+ jogadores
    // vivos: quem vence porque todos foldaram nunca mostra as cartas
    // (senão o blefe vaza). Fora disso, cartas alheias nunca vazam.
    let is_finished = state_json
        .get("is_finished")
        .and_then(|value| value.as_bool())
        .unwrap_or(false);
    let live_players = state_json
        .get("players")
        .and_then(|v| v.as_array())
        .map(|players| {
            players
                .iter()
                .filter(|p| !p.get("folded").and_then(|f| f.as_bool()).unwrap_or(false))
                .count()
        })
        .unwrap_or(0);
    let showdown_reveal = is_finished && live_players >= 2;
    let has_public_player_shape = matches!(
        state_json.get("type").and_then(|value| value.as_str()),
        Some("table_state" | "table_info")
    );
    if let Some(players) = state_json.get_mut("players").and_then(|v| v.as_array_mut()) {
        for player in players {
            let player_legal = player
                .as_object_mut()
                .and_then(|p| p.remove("_legal_actions"));
            if let Some(p) = player.as_object_mut() {
                p.remove("_raise_allowed");
            }
            let pid = player.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let folded = player
                .get("folded")
                .and_then(|value| value.as_bool())
                .unwrap_or(false);
            let is_self = !pid.is_empty() && pid == for_player_id;
            // Bot da casa: no fim da mão as cartas dele abrem para todos, mesmo
            // quando desiste, para qualquer um conferir que ele não via nada a
            // mais (pacote de confiança, proprietário, 07/12/2026).
            let house_bot = crate::bots::is_house_bot(pid);
            let open_bot_hand = house_bot && is_finished;
            if is_self && is_table_state && !is_finished {
                legal = player_legal
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
            }
            if has_public_player_shape {
                // Allowlist: o jogador sai só com campos públicos conhecidos.
                // Campo novo no motor/ator não chega ao cliente até ser
                // adicionado aqui de propósito.
                let reveal_cards = is_self || (showdown_reveal && !folded) || open_bot_hand;
                *player = public_player_view(player, reveal_cards);
                if let Some(view) = player.as_object_mut() {
                    view.insert("is_bot".to_string(), serde_json::json!(house_bot));
                }
            } else if !is_self {
                // A broadcast state is shared by every socket; never leak an
                // opponent's private cards even when a future state adds an
                // alternative field name — EXCETO no showdown p/ quem não foldou.
                let reveal = (showdown_reveal && !folded) || open_bot_hand;
                if !reveal {
                    for private_cards_key in ["cards", "hole_cards", "private_cards"] {
                        if let Some(cards) = player
                            .get_mut(private_cards_key)
                            .and_then(|value| value.as_array_mut())
                        {
                            cards.clear();
                        }
                    }
                }
            }
        }
    }
    // A semente do embaralhamento só sai com a mão encerrada, nem que um
    // estado futuro a coloque antes por engano.
    if !is_finished {
        if let Some(fair) = state_json.get_mut("fair").and_then(|v| v.as_object_mut()) {
            fair.remove("reveal");
        }
    }
    if is_table_state {
        state_json["available_actions"] = serde_json::json!(legal.available_actions);
        state_json["call_amount"] = serde_json::json!(legal.call_amount);
        state_json["minimum_wager"] = serde_json::json!(legal.minimum_wager);
        state_json["maximum_wager"] = serde_json::json!(legal.maximum_wager);
    }
    state_json
}

/// Campos de jogador que podem ir para qualquer socket (`PlayerWsData` no
/// frontend). `cards` é tratado à parte: só sai preenchido para o próprio
/// jogador ou no showdown.
const PUBLIC_PLAYER_FIELDS: [&str; 11] = [
    "id",
    "name",
    "chips",
    "bet",
    "folded",
    "draw_count",
    "river_discard",
    "is_active",
    "is_dealer",
    "seat",
    "is_sitting",
];

fn public_player_view(player: &serde_json::Value, reveal_cards: bool) -> serde_json::Value {
    let mut view = serde_json::Map::new();
    let Some(source) = player.as_object() else {
        return serde_json::Value::Object(view);
    };
    for key in PUBLIC_PLAYER_FIELDS {
        if let Some(value) = source.get(key) {
            view.insert(key.to_string(), value.clone());
        }
    }
    // Mantém o formato (`cards` presente) sem expor cartas alheias.
    if let Some(cards) = source.get("cards") {
        let cards = if reveal_cards {
            cards.clone()
        } else {
            serde_json::json!([])
        };
        view.insert("cards".to_string(), cards);
    }
    serde_json::Value::Object(view)
}

fn redact_global_sensitive_fields(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::Array(values) => {
            for value in values {
                redact_global_sensitive_fields(value);
            }
        }
        serde_json::Value::Object(object) => {
            for key in [
                "server_seed",
                "server_seed_hex",
                "mfa_secret",
                "password_hash",
                "refresh_token",
            ] {
                object.remove(key);
            }
            for value in object.values_mut() {
                redact_global_sensitive_fields(value);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::{
        action_amount, filter_table_state, spectators_watching, SpectatorSlot,
        MAX_SPECTATORS_PER_TABLE, SPECTATOR_VIEWER,
    };
    use serde_json::json;

    fn running_hand(finished: bool) -> serde_json::Value {
        json!({
            "type": "table_state",
            "is_finished": finished,
            "players": [
                {"id": "ana", "cards": ["Ah", "Kd", "7c"], "folded": false,
                 "_legal_actions": {"available_actions": ["fold", "call"], "call_amount": 200}},
                {"id": "bia", "cards": ["Qs", "Qc", "2d"], "folded": false},
                {"id": "caio", "cards": ["9h", "9d", "3s"], "folded": true}
            ]
        })
    }

    #[test]
    fn spectator_never_sees_closed_cards_while_the_hand_runs() {
        let filtered = filter_table_state(running_hand(false), SPECTATOR_VIEWER);
        for player in filtered["players"].as_array().expect("players array") {
            assert_eq!(
                player["cards"],
                json!([]),
                "vazou carta de {}",
                player["id"]
            );
            assert!(player.get("_legal_actions").is_none());
        }
        assert_eq!(filtered["available_actions"], json!([]));
    }

    #[test]
    fn spectator_sees_the_showdown_like_any_opponent() {
        let filtered = filter_table_state(running_hand(true), SPECTATOR_VIEWER);
        let players = filtered["players"].as_array().expect("players array");
        assert_eq!(players[0]["cards"], json!(["Ah", "Kd", "7c"]));
        assert_eq!(players[1]["cards"], json!(["Qs", "Qc", "2d"]));
        // Quem desistiu não mostra as cartas, nem para quem assiste.
        assert_eq!(players[2]["cards"], json!([]));
    }

    #[test]
    fn spectator_slots_stop_at_the_cap_and_come_back_on_leave() {
        let table = "mesa-teste-teto-de-espectadores";
        let mut slots: Vec<SpectatorSlot> = (0..MAX_SPECTATORS_PER_TABLE)
            .map(|_| SpectatorSlot::take(table).expect("vaga dentro do teto"))
            .collect();
        assert_eq!(spectators_watching(table), MAX_SPECTATORS_PER_TABLE);
        assert!(SpectatorSlot::take(table).is_none(), "passou do teto");
        slots.pop();
        assert_eq!(spectators_watching(table), MAX_SPECTATORS_PER_TABLE - 1);
        slots.push(SpectatorSlot::take(table).expect("vaga devolvida"));
        slots.clear();
        assert_eq!(spectators_watching(table), 0);
    }

    #[test]
    fn ticket_without_the_spectator_field_is_a_player_ticket() {
        // Tickets gravados no Redis antes desta versão continuam valendo como de jogador.
        let ticket: crate::state::WebSocketTicket = serde_json::from_value(json!({
            "user_id": "u", "username": "n", "table_id": "t", "expires_at": 1
        }))
        .expect("ticket antigo");
        assert!(!ticket.spectator);
    }

    /// Reconexão: o `get_table_info` do jogador devolve a mão em andamento
    /// (com as cartas dele e sem as do adversário), não só os lugares.
    #[tokio::test]
    async fn table_snapshot_sends_running_hand_filtered_for_viewer() {
        use crate::game_actor::PlayerCommand;
        use axum::extract::ws::Message;
        use tokio::sync::mpsc;

        let (tx_cmd, mut rx_cmd) = mpsc::channel::<PlayerCommand>(4);
        let actor = tokio::spawn(async move {
            for _ in 0..2 {
                match rx_cmd.recv().await.expect("command") {
                    PlayerCommand::GetTableInfo { respond_to } => {
                        let info = json!({"type": "table_info", "players": []});
                        respond_to.send(info).await.expect("info reply");
                    }
                    PlayerCommand::GetState { respond_to } => {
                        let state = json!({
                            "type": "table_state",
                            "is_finished": false,
                            "stage": "flop",
                            "community_cards": ["2h", "7d", "Js"],
                            "players": [
                                {"id": "me", "cards": ["Ah", "Kd"]},
                                {"id": "opponent", "cards": ["Qs", "Qc"]}
                            ]
                        });
                        respond_to.send(state).await.expect("state reply");
                    }
                    _ => panic!("unexpected command"),
                }
            }
        });
        let (tx_out, mut rx_out) = mpsc::channel::<Message>(4);

        super::send_table_snapshot(&tx_cmd, &tx_out, "me").await;
        actor.await.expect("fake actor");
        drop(tx_out);

        let mut frames = Vec::new();
        while let Some(Message::Text(text)) = rx_out.recv().await {
            frames.push(serde_json::from_str::<serde_json::Value>(&text).expect("json"));
        }
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[0]["type"], "table_info");
        assert_eq!(frames[1]["type"], "table_state");
        assert_eq!(frames[1]["community_cards"], json!(["2h", "7d", "Js"]));
        let players = frames[1]["players"].as_array().expect("players array");
        assert_eq!(players[0]["cards"], json!(["Ah", "Kd"]));
        assert_eq!(players[1]["cards"], json!([]));
    }

    #[test]
    fn hides_opponent_cards_while_hand_runs() {
        let state = json!({
            "is_finished": false,
            "players": [
                {"id": "me", "cards": ["Ah", "Kd"]},
                {"id": "opponent", "cards": ["Qs", "Qc"]}
            ]
        });

        let filtered = filter_table_state(state, "me");
        let players = filtered["players"].as_array().expect("players array");

        assert_eq!(players[0]["cards"], json!(["Ah", "Kd"]));
        assert_eq!(players[1]["cards"], json!([]));
    }

    #[test]
    fn fair_seed_reaches_players_only_after_the_hand_ends() {
        let state = |finished: bool| {
            serde_json::json!({
                "type": "table_state",
                "is_finished": finished,
                "players": [],
                "fair": {
                    "hash": "lacre",
                    "next_hash": "proximo",
                    "reveal": {"seed": "segredo", "client_seed": "", "deal_log": ["h:a"]}
                }
            })
        };
        let during = filter_table_state(state(false), "a");
        assert_eq!(during["fair"]["hash"], "lacre");
        assert_eq!(during["fair"]["next_hash"], "proximo");
        assert!(during["fair"].get("reveal").is_none());
        let after = filter_table_state(state(true), "a");
        assert_eq!(after["fair"]["reveal"]["seed"], "segredo");
    }

    #[test]
    fn house_bot_cards_open_for_everyone_only_when_the_hand_ends() {
        crate::bots::remember_house_bots(["casa-bot".to_string()]);
        let state = |finished: bool| {
            json!({
                "type": "table_state",
                "is_finished": finished,
                "players": [
                    {"id": "me", "cards": ["Ah", "Kd"], "folded": false},
                    {"id": "casa-bot", "cards": ["9s", "8s"], "folded": true},
                    {"id": "humano", "cards": ["7c", "2d"], "folded": true}
                ]
            })
        };
        let running = filter_table_state(state(false), "me");
        assert_eq!(running["players"][1]["cards"], json!([]));
        assert_eq!(running["players"][1]["is_bot"], json!(true));
        assert_eq!(running["players"][2]["is_bot"], json!(false));
        // Mão terminada: o bot desistiu e mesmo assim mostra; o humano não.
        let ended = filter_table_state(state(true), "me");
        assert_eq!(ended["players"][1]["cards"], json!(["9s", "8s"]));
        assert_eq!(ended["players"][2]["cards"], json!([]));
    }

    #[test]
    fn reveals_non_folders_at_showdown() {
        let state = json!({
            "is_finished": true,
            "players": [
                {"id": "me", "cards": ["Ah", "Kd"], "folded": false},
                {"id": "caller", "cards": ["Qs", "Qc"], "folded": false},
                {"id": "folder", "cards": ["7c", "2d"], "folded": true}
            ]
        });

        let filtered = filter_table_state(state, "me");
        let players = filtered["players"].as_array().expect("players array");

        assert_eq!(players[0]["cards"], json!(["Ah", "Kd"]));
        assert_eq!(players[1]["cards"], json!(["Qs", "Qc"]));
        assert_eq!(players[2]["cards"], json!([]));
    }

    #[test]
    fn fold_win_never_reveals_winner_cards() {
        // Todos foldaram para a aposta do vencedor: não houve showdown,
        // então as cartas dele não podem ir para os outros sockets.
        let state = json!({
            "type": "table_state",
            "is_finished": true,
            "players": [
                {"id": "me", "cards": ["7c", "2d"], "folded": true},
                {"id": "bluffer", "cards": ["3s", "4h"], "folded": false},
                {"id": "other", "cards": ["Jc", "Td"], "folded": true}
            ],
            "showdown": []
        });

        let filtered = filter_table_state(state.clone(), "me");
        let players = filtered["players"].as_array().expect("players array");
        assert_eq!(players[0]["cards"], json!(["7c", "2d"]));
        assert_eq!(players[1]["cards"], json!([]));
        assert_eq!(players[2]["cards"], json!([]));

        // O próprio vencedor continua vendo as suas cartas.
        let own = filter_table_state(state, "bluffer");
        assert_eq!(own["players"][1]["cards"], json!(["3s", "4h"]));
    }

    #[test]
    fn unknown_player_fields_never_reach_clients() {
        // Simula um campo futuro adicionado ao estado do ator com outro nome.
        let state = json!({
            "type": "table_state",
            "is_finished": false,
            "players": [
                {"id": "me", "name": "Eu", "chips": 100, "bet": 0, "cards": ["Ah", "Kd"],
                 "folded": false, "is_active": true, "is_dealer": false, "seat": 1,
                 "is_sitting": true, "pocket": ["Ah", "Kd"], "equity": 0.81},
                {"id": "opp", "name": "Ele", "chips": 90, "bet": 10, "cards": ["Qs", "Qc"],
                 "folded": false, "is_active": false, "is_dealer": true, "seat": 2,
                 "is_sitting": true, "pocket": ["Qs", "Qc"], "equity": 0.19}
            ]
        });

        let filtered = filter_table_state(state, "me");
        let me = filtered["players"][0].as_object().unwrap();
        let opp = filtered["players"][1].as_object().unwrap();

        assert_eq!(me["cards"], json!(["Ah", "Kd"]));
        assert_eq!(opp["cards"], json!([]));
        for player in [me, opp] {
            assert!(player.get("pocket").is_none());
            assert!(player.get("equity").is_none());
            assert!(player.get("_legal_actions").is_none());
        }
        assert_eq!(opp["chips"], json!(90));
        assert_eq!(opp["seat"], json!(2));
        assert_eq!(opp["is_dealer"], json!(true));
    }

    #[test]
    fn table_info_players_keep_public_shape() {
        let info = json!({
            "type": "table_info",
            "players": [{"id": "opp", "name": "Ele", "chips": 90, "seat": 2, "is_sitting": true}]
        });

        let filtered = filter_table_state(info, "me");
        // Mesmo formato público, mais a marca de bot da casa.
        assert_eq!(
            filtered["players"],
            json!([{"id": "opp", "name": "Ele", "chips": 90, "seat": 2, "is_sitting": true,
                    "is_bot": false}])
        );
    }

    #[test]
    fn showdown_block_passes_through_untouched() {
        let state = json!({
            "type": "table_state",
            "is_finished": true,
            "players": [
                {"id": "me", "cards": ["Ah", "Kd"], "folded": false}
            ],
            "showdown": [
                {"player_id": "me", "player_name": "Eu", "hand_name": "Straight", "cards": ["5h", "6c", "7d", "8s", "9h"]}
            ]
        });

        let filtered = filter_table_state(state, "me");
        assert_eq!(filtered["showdown"][0]["hand_name"], json!("Straight"));
        assert_eq!(
            filtered["showdown"][0]["cards"].as_array().unwrap().len(),
            5
        );
    }

    #[test]
    fn removes_sensitive_fields_from_any_outbound_event() {
        let event = json!({
            "type": "future_event",
            "server_seed": "must-never-leave-the-server",
            "nested": {"mfa_secret": "private", "refresh_token": "private"}
        });

        let filtered = filter_table_state(event, "me");
        assert!(filtered.get("server_seed").is_none());
        assert!(filtered["nested"].get("mfa_secret").is_none());
        assert!(filtered["nested"].get("refresh_token").is_none());
    }

    #[tokio::test]
    async fn pineapple_cash_mtt_and_websocket_share_limits_and_rejection() {
        use crate::game_actor::{TableActor, TablePlayer};
        use crate::tournament_actor::TournamentActor;
        use poker_engine::{
            game_loop::{GameLoop, PlayerMove},
            hand_history::GameType,
            types::{PokerVariant, TableConfig},
        };
        use std::{collections::HashMap, sync::Arc};
        use tokio::sync::{broadcast, mpsc, RwLock};
        for game_type in [GameType::Cash, GameType::Tournament] {
            let config =
                TableConfig::new(100, 0, 0).with_poker_variant(PokerVariant::PineappleDraw);
            let mut g = GameLoop::new(config.clone(), "rule".into(), "rule".into(), game_type);
            g.add_player("me".into(), 10000);
            g.add_player("other".into(), 10000);
            g.start_hand().unwrap();
            g.player_action("me", PlayerMove::Raise(200)).unwrap();
            let expected = g.legal_actions("other");
            // Sem ante: pote de 300 depois do aumento; 100 + 100 + 300 = 500.
            assert_eq!((expected.minimum_wager, expected.maximum_wager), (300, 500));
            let (_, rx) = mpsc::channel(10);
            let (tx, mut messages) = broadcast::channel(10);
            let mut cash =
                TableActor::new("table".into(), "rule".into(), rx, tx).with_config(config);
            cash.players = g
                .state
                .players
                .iter()
                .map(|p| TablePlayer {
                    id: p.id.clone(),
                    name: p.id.clone(),
                    chips: p.stack,
                    seat: p.seat_index,
                    is_sitting: true,
                    disconnected_since: None,
                    left_hand: false,
                })
                .collect();
            cash.game_loop = Some(g);
            let state;
            if game_type == GameType::Cash {
                let before = format!("{:?}", cash.game_loop.as_ref().unwrap().state);
                let turn_before = cash.last_turn_start;
                cash.handle_action("other".into(), "raise".into(), 1000)
                    .await;
                assert_eq!(
                    before,
                    format!("{:?}", cash.game_loop.as_ref().unwrap().state)
                );
                assert_eq!(cash.last_turn_start, turn_before);
                cash.broadcast_state();
                state = messages.try_recv().unwrap();
            } else {
                let mut mtt = TournamentActor {
                    table_id: cash.table_id,
                    tournament_id: "mtt".into(),
                    table_index: 0,
                    name: cash.name,
                    players: cash.players,
                    game_loop: cash.game_loop,
                    rx: cash.rx,
                    tx_broadcast: cash.tx_broadcast,
                    next_hand_at: None,
                    dealer_index: 0,
                    dealer_seat: None,
                    antifraud: cash.antifraud,
                    last_turn_start: None,
                    turn_timeout: cash.turn_timeout,
                    time_banks: cash.time_banks,
                    db: sqlx::postgres::PgPoolOptions::new()
                        .connect_lazy("postgres://unused:unused@127.0.0.1:1/unused")
                        .unwrap(),
                    audit_secret: "synthetic".into(),
                    idle_ticks: 0,
                    last_winners: vec![],
                    tournaments: Arc::new(RwLock::new(HashMap::new())),
                    active_tables: Arc::new(RwLock::new(HashMap::new())),
                    persistence_halted: false,
                    fair: crate::fair_deal::FairTable::new(),
                    open_sockets: Default::default(),
                };
                let before = format!("{:?}", mtt.game_loop.as_ref().unwrap().state);
                mtt.handle_action("other".into(), "allin".into(), 0).await;
                assert_eq!(
                    before,
                    format!("{:?}", mtt.game_loop.as_ref().unwrap().state)
                );
                assert!(mtt.last_turn_start.is_none());
                mtt.broadcast_state();
                state = messages.try_recv().unwrap();
            }
            let view = filter_table_state(state.clone(), "other");
            assert_eq!(
                view["betting_structure"],
                poker_engine::game_loop::PINEAPPLE_DRAW_RULE_VERSION
            );
            assert_eq!(view["drawing"], false);
            assert_eq!(view["ante"], 0);
            assert_eq!(view["ante_paid"], 0);
            assert!(view["ante_player_id"].is_null());
            let actual: poker_engine::game_loop::LegalActions =
                serde_json::from_value(view.clone()).unwrap();
            assert_eq!(actual, expected);
            assert!(view["players"]
                .as_array()
                .unwrap()
                .iter()
                .all(|p| p.get("_legal_actions").is_none()));
            assert_eq!(
                filter_table_state(state, "spectator")["available_actions"],
                json!([])
            );
        }
    }

    #[tokio::test]
    async fn pineapple_draw_swap_comes_first_on_each_turn_and_cards_stay_private() {
        use crate::game_actor::{automatic_timeout_action, TableActor, TablePlayer};
        use poker_engine::{
            game_loop::{GameLoop, PlayerMove},
            hand_history::{Action, GameType},
            types::{GamePhase, PokerVariant, TableConfig},
        };
        use tokio::sync::{broadcast, mpsc};
        let config = TableConfig::new(100, 0, 0).with_poker_variant(PokerVariant::PineappleDraw);
        let mut g = GameLoop::new(config.clone(), "draw".into(), "draw".into(), GameType::Cash);
        g.add_player("me".into(), 10000);
        g.add_player("other".into(), 10000);
        g.set_dealer(0);
        g.start_hand().unwrap();
        g.player_action("me", PlayerMove::Call).unwrap();
        g.player_action("other", PlayerMove::Check).unwrap();
        // Flop: na vez dele, `other` troca ou mantém antes de apostar.
        assert!(g.state.drawing);
        assert_eq!(automatic_timeout_action(Some(&g)), "keep");
        let (_, rx) = mpsc::channel(10);
        let (tx, mut messages) = broadcast::channel(10);
        let mut cash = TableActor::new("table".into(), "draw".into(), rx, tx).with_config(config);
        cash.players = g
            .state
            .players
            .iter()
            .map(|p| TablePlayer {
                id: p.id.clone(),
                name: p.id.clone(),
                chips: p.stack,
                seat: p.seat_index,
                is_sitting: true,
                disconnected_since: None,
                left_hand: false,
            })
            .collect();
        cash.game_loop = Some(g);

        // A posição da carta chega em `amount`; a vez continua com `other` e o
        // relógio dele segue correndo até a aposta.
        let turn_start = Some(tokio::time::Instant::now());
        cash.last_turn_start = turn_start;
        let before = cash.game_loop.as_ref().unwrap().state.players[1]
            .hole_cards
            .clone();
        cash.handle_action("other".into(), "swap".into(), 2).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert_eq!(gl.state.players[1].draw_count, Some(1));
        assert_eq!(gl.state.players[1].hole_cards[..2], before[..2]);
        assert_ne!(gl.state.players[1].hole_cards[2], before[2]);
        assert!(!gl.state.drawing);
        assert_eq!(gl.state.active_player().unwrap().id, "other");
        assert_eq!(cash.last_turn_start, turn_start);

        cash.broadcast_state();
        let state = messages.try_recv().unwrap();
        let view = filter_table_state(state.clone(), "other");
        assert_eq!(view["drawing"], false);
        assert_eq!(view["available_actions"], json!(["fold", "check", "bet"]));
        let view = filter_table_state(state, "me");
        assert_eq!(view["available_actions"], json!([]));
        let players = view["players"].as_array().unwrap();
        let other = players.iter().find(|p| p["id"] == "other").unwrap();
        assert_eq!(other["draw_count"], 1);
        assert_eq!(other["cards"], json!([]));
        let me = players.iter().find(|p| p["id"] == "me").unwrap();
        assert_eq!(me["cards"].as_array().unwrap().len(), 3);
        assert!(me["draw_count"].is_null());

        cash.handle_action("other".into(), "check".into(), 0).await;
        assert_ne!(cash.last_turn_start, turn_start, "a aposta encerra a vez");
        while messages.try_recv().is_ok() {}
        cash.broadcast_state();
        let view = filter_table_state(messages.try_recv().unwrap(), "me");
        assert_eq!(view["drawing"], true);
        assert_eq!(view["available_actions"], json!(["keep", "swap", "fold"]));

        // Tempo esgotado sem aposta a pagar: mantém as cartas e dá check.
        cash.handle_automatic_action("me".into()).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert_eq!(gl.state.phase, GamePhase::Turn);
        let flop: Vec<(String, Action)> = gl
            .get_history()
            .unwrap()
            .actions
            .iter()
            .filter(|a| a.phase == GamePhase::Flop)
            .map(|a| (a.player_id.clone(), a.action))
            .collect();
        assert_eq!(
            flop,
            [
                ("other".to_string(), Action::Swap),
                ("other".to_string(), Action::Check),
                ("me".to_string(), Action::Keep),
                ("me".to_string(), Action::Check),
            ]
        );

        // Turn: com aposta a pagar, o tempo esgotado desiste já na troca.
        cash.handle_action("other".into(), "keep".into(), 0).await;
        cash.handle_action("other".into(), "bet".into(), 100).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert!(gl.state.drawing);
        assert_eq!(automatic_timeout_action(Some(gl)), "fold");
        cash.handle_action("me".into(), "keep".into(), 0).await;
        assert_eq!(automatic_timeout_action(cash.game_loop.as_ref()), "fold");
        cash.handle_action("me".into(), "call".into(), 0).await;

        // River: na sua vez, cada um troca (ou mantém), descarta e só então aposta.
        let gl = cash.game_loop.as_ref().unwrap();
        assert_eq!(gl.state.phase, GamePhase::River);
        assert!(gl.state.drawing);
        assert_eq!(automatic_timeout_action(Some(gl)), "keep");
        cash.handle_action("other".into(), "swap".into(), 2).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert!(gl.state.discarding);
        assert_eq!(gl.state.players[1].draw_count, Some(1));
        assert_eq!(automatic_timeout_action(Some(gl)), "auto_discard");
        while messages.try_recv().is_ok() {}
        cash.broadcast_state();
        let view = filter_table_state(messages.try_recv().unwrap(), "other");
        assert_eq!(view["discarding"], true);
        assert_eq!(view["available_actions"], json!(["discard", "fold"]));

        cash.handle_action("other".into(), "discard".into(), 7)
            .await;
        assert_eq!(
            cash.game_loop.as_ref().unwrap().state.players[1]
                .hole_cards
                .len(),
            3,
            "posição inválida não descarta"
        );
        let other_three = cash.game_loop.as_ref().unwrap().state.players[1]
            .hole_cards
            .clone();
        cash.handle_action("other".into(), "discard".into(), 0)
            .await;
        // v4: a carta descartada aparece aberta para toda a mesa; as outras
        // continuam fechadas.
        while messages.try_recv().is_ok() {}
        cash.broadcast_state();
        let view = filter_table_state(messages.try_recv().unwrap(), "me");
        let other = view["players"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == "other")
            .unwrap();
        assert_eq!(
            other["river_discard"],
            crate::game_actor::card_to_string(&other_three[0])
        );
        assert_eq!(other["cards"], json!([]));
        cash.handle_action("other".into(), "check".into(), 0).await;
        // `me` estoura o tempo: mantém, fica com as duas melhores e dá check
        // (três passos automáticos na mesma vez).
        let gl = cash.game_loop.as_ref().unwrap();
        assert_eq!(automatic_timeout_action(Some(gl)), "keep");
        let me_three = gl.state.players[0].hole_cards.clone();
        let mut me_two = me_three.clone();
        me_two.remove(
            poker_engine::deck::pineapple_draw_best_discard(&me_three, &gl.state.community_cards)
                .unwrap(),
        );
        cash.handle_automatic_action("me".into()).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert!(gl.state.is_finished);
        assert_eq!(gl.state.players[0].hole_cards, me_two);
        let river: Vec<_> = gl
            .history
            .as_ref()
            .unwrap()
            .actions
            .iter()
            .filter(|a| a.phase == GamePhase::River && a.player_id == "me")
            .map(|a| a.action)
            .collect();
        assert_eq!(river, vec![Action::Keep, Action::Discard, Action::Check]);
    }

    /// v6: troca e descarte em rodadas completas antes das apostas. Cada passo
    /// é uma vez nova, com relógio próprio; o tempo esgotado mantém ou descarta,
    /// nunca desiste.
    #[tokio::test]
    async fn pineapple_v6_card_rounds_pass_the_turn_and_time_out_without_folding() {
        use crate::game_actor::{automatic_timeout_action, TableActor, TablePlayer};
        use poker_engine::{
            game_loop::{GameLoop, PlayerMove},
            hand_history::{Action, GameType},
            types::{GamePhase, PineappleRule, PokerVariant, TableConfig},
        };
        use tokio::sync::{broadcast, mpsc};
        let config = TableConfig::new(100, 0, 0)
            .with_poker_variant(PokerVariant::PineappleDraw)
            .with_pineapple_rule(PineappleRule::V6);
        let mut g = GameLoop::new(config.clone(), "v6".into(), "v6".into(), GameType::Cash);
        g.add_player("me".into(), 10000);
        g.add_player("other".into(), 10000);
        g.set_dealer(0);
        g.start_hand().unwrap();
        g.player_action("me", PlayerMove::Call).unwrap();
        g.player_action("other", PlayerMove::Check).unwrap();
        let (_, rx) = mpsc::channel(10);
        let (tx, mut messages) = broadcast::channel(10);
        let mut cash = TableActor::new("table".into(), "v6".into(), rx, tx).with_config(config);
        cash.players = g
            .state
            .players
            .iter()
            .map(|p| TablePlayer {
                id: p.id.clone(),
                name: p.id.clone(),
                chips: p.stack,
                seat: p.seat_index,
                is_sitting: true,
                disconnected_since: None,
                left_hand: false,
            })
            .collect();
        cash.game_loop = Some(g);

        // Flop: rodada de troca sem «Desistir»; desistência é recusada.
        cash.broadcast_state();
        let view = filter_table_state(messages.try_recv().unwrap(), "other");
        assert_eq!(view["drawing"], true);
        assert_eq!(view["available_actions"], json!(["keep", "swap"]));
        cash.handle_action("other".into(), "fold".into(), 0).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert!(!gl.state.players[1].has_folded);
        assert_eq!(gl.state.active_player().unwrap().id, "other");

        // A troca passa a vez a `me`, com relógio novo.
        let turn_start = Some(tokio::time::Instant::now());
        cash.last_turn_start = turn_start;
        cash.handle_action("other".into(), "swap".into(), 2).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert!(gl.state.drawing);
        assert_eq!(gl.state.active_player().unwrap().id, "me");
        assert_ne!(
            cash.last_turn_start, turn_start,
            "cada troca é uma vez nova"
        );

        // Tempo esgotado de `me`: só mantém; depois abre a aposta com `other`.
        assert_eq!(automatic_timeout_action(cash.game_loop.as_ref()), "keep");
        cash.handle_automatic_action("me".into()).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert!(!gl.state.drawing);
        assert_eq!(gl.state.phase, GamePhase::Flop);
        assert_eq!(gl.state.active_player().unwrap().id, "other");
        while messages.try_recv().is_ok() {}
        cash.broadcast_state();
        let view = filter_table_state(messages.try_recv().unwrap(), "other");
        assert_eq!(view["available_actions"], json!(["fold", "check", "bet"]));
        cash.handle_action("other".into(), "bet".into(), 100).await;
        cash.handle_action("me".into(), "call".into(), 0).await;

        // Turn: rodada de troca, depois rodada de descarte aberto, um por vez.
        let gl = cash.game_loop.as_ref().unwrap();
        assert_eq!(gl.state.phase, GamePhase::Turn);
        assert!(gl.state.drawing);
        cash.handle_action("other".into(), "keep".into(), 0).await;
        cash.handle_automatic_action("me".into()).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert!(gl.state.discarding);
        assert_eq!(gl.state.active_player().unwrap().id, "other");
        assert_eq!(automatic_timeout_action(Some(gl)), "auto_discard");
        while messages.try_recv().is_ok() {}
        cash.broadcast_state();
        let view = filter_table_state(messages.try_recv().unwrap(), "other");
        assert_eq!(view["available_actions"], json!(["discard"]));
        let other_three = gl.state.players[1].hole_cards.clone();
        cash.handle_action("other".into(), "discard".into(), 0)
            .await;

        // `me` já vê o descarte aberto de `other` antes de descartar.
        while messages.try_recv().is_ok() {}
        cash.broadcast_state();
        let view = filter_table_state(messages.try_recv().unwrap(), "me");
        assert_eq!(view["discarding"], true);
        let other = view["players"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == "other")
            .unwrap();
        assert_eq!(
            other["river_discard"],
            crate::game_actor::card_to_string(&other_three[0])
        );
        cash.handle_automatic_action("me".into()).await;
        let gl = cash.game_loop.as_ref().unwrap();
        assert!(!gl.state.discarding);
        assert_eq!(gl.state.players[0].hole_cards.len(), 2);
        assert_eq!(gl.state.active_player().unwrap().id, "other");
        let turn: Vec<(String, Action)> = gl
            .get_history()
            .unwrap()
            .actions
            .iter()
            .filter(|a| a.phase == GamePhase::Turn)
            .map(|a| (a.player_id.clone(), a.action))
            .collect();
        assert_eq!(
            turn,
            [
                ("other".to_string(), Action::Keep),
                ("me".to_string(), Action::Keep),
                ("other".to_string(), Action::Discard),
                ("me".to_string(), Action::Discard),
            ]
        );
    }

    #[test]
    fn swap_reads_the_card_position_and_rejects_a_missing_one() {
        assert_eq!(
            action_amount(&json!({"action": "swap", "card": 1}), "swap"),
            1
        );
        assert_eq!(
            action_amount(&json!({"action": "swap", "amount": 2}), "swap"),
            2
        );
        assert_eq!(action_amount(&json!({"action": "swap"}), "swap"), u64::MAX);
        assert_eq!(
            action_amount(&json!({"action": "discard", "card": 2}), "discard"),
            2
        );
        assert_eq!(
            action_amount(&json!({"action": "discard"}), "discard"),
            u64::MAX
        );
        assert_eq!(
            action_amount(
                &json!({"action": "raise", "amount": 900, "card": 1}),
                "raise"
            ),
            900
        );
    }

    fn with_engine_actions(mut state: serde_json::Value) -> serde_json::Value {
        use poker_engine::{game_loop::GameLoop, hand_history::GameType, types::TableConfig};
        let mut game = GameLoop::new(
            TableConfig::new(25, 0, 0),
            "ws".into(),
            "ws".into(),
            GameType::Cash,
        );
        game.add_player("me".into(), 2500);
        game.add_player("other".into(), 2500);
        game.start_hand().unwrap();
        game.state.current_bet_to_match = state["current_bet_to_match"].as_u64().unwrap();
        game.state.min_raise = state["min_raise"].as_u64().unwrap();
        game.state.active_player_index = 0;
        game.state.players[0].current_bet = state["players"][0]["bet"].as_u64().unwrap();
        game.state.players[0].stack = state["players"][0]["chips"].as_u64().unwrap();
        let mut legal = game.legal_actions("me");
        if state["players"][0]["_raise_allowed"] == false {
            legal.available_actions.retain(|a| {
                a != "raise"
                    && a != "bet"
                    && (a != "allin" || game.state.players[0].stack <= legal.call_amount)
            });
            legal.minimum_wager = 0;
            legal.maximum_wager = 0;
        }
        state["players"][0]["_legal_actions"] = json!(legal);
        state
    }

    #[test]
    fn adds_recipient_specific_actions_without_exposing_them_to_opponents() {
        let state = json!({
            "type": "table_state",
            "current_bet_to_match": 200,
            "min_raise": 200,
            "players": [
                {"id": "me", "chips": 1800, "bet": 100, "is_active": true, "cards": ["Ah", "Kd"]},
                {"id": "opponent", "chips": 1800, "bet": 200, "is_active": false, "cards": ["Qs", "Qc"]}
            ]
        });

        let filtered = filter_table_state(with_engine_actions(state), "me");

        assert_eq!(
            filtered["available_actions"],
            json!(["fold", "call", "raise", "allin"])
        );
        assert_eq!(filtered["call_amount"], json!(100));
        assert_eq!(filtered["minimum_wager"], json!(400));
        assert_eq!(filtered["maximum_wager"], json!(1900));
        assert_eq!(filtered["players"][1]["cards"], json!([]));
    }

    #[test]
    fn exposes_check_and_bet_when_there_is_nothing_to_call() {
        let state = json!({
            "type": "table_state",
            "current_bet_to_match": 0,
            "min_raise": 200,
            "players": [
                {"id": "me", "chips": 1500, "bet": 0, "is_active": true, "cards": ["Ah", "Kd"]}
            ]
        });

        let filtered = filter_table_state(with_engine_actions(state), "me");

        assert_eq!(
            filtered["available_actions"],
            json!(["fold", "check", "bet", "allin"])
        );
        assert_eq!(filtered["minimum_wager"], json!(200));
        assert_eq!(filtered["maximum_wager"], json!(1500));
    }

    #[test]
    fn short_allin_does_not_offer_raise_or_shove_and_internal_flags_are_removed() {
        let state = json!({
            "type": "table_state",
            "current_bet_to_match": 100, "min_raise": 50,
            "players": [
                {"id":"me", "chips":1000, "bet":75, "is_active":true, "_raise_allowed":false},
                {"id":"other", "chips":0, "bet":100, "_raise_allowed":true}
            ]
        });
        let filtered = filter_table_state(with_engine_actions(state.clone()), "me");
        assert_eq!(filtered["available_actions"], json!(["fold", "call"]));
        assert_eq!(filtered["call_amount"], 25);
        assert_eq!(filtered["minimum_wager"], 0);
        for recipient in ["me", "spectator"] {
            let view = filter_table_state(with_engine_actions(state.clone()), recipient);
            assert!(view["players"]
                .as_array()
                .unwrap()
                .iter()
                .all(|p| p.get("_raise_allowed").is_none()));
        }
        let mut short = state;
        short["players"][0]["chips"] = json!(20);
        let filtered = filter_table_state(with_engine_actions(short), "me");
        assert_eq!(
            filtered["available_actions"],
            json!(["fold", "call", "allin"])
        );
        assert_eq!(filtered["call_amount"], 20);
    }

    #[test]
    fn big_blind_option_offers_raise_instead_of_bet() {
        let state = json!({
            "type": "table_state",
            "current_bet_to_match":25, "min_raise":25,
            "players":[{"id":"me", "chips":2475, "bet":25, "is_active":true, "_raise_allowed":true}]
        });
        let filtered = filter_table_state(with_engine_actions(state), "me");
        assert_eq!(
            filtered["available_actions"],
            json!(["fold", "check", "raise", "allin"])
        );
        assert_eq!(filtered["minimum_wager"], 50);
        assert_eq!(filtered["maximum_wager"], 2500);
    }
}
