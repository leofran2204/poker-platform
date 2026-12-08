//! Grava as marcas de estatística de cada jogador numa mão (`hand_player_stats`).
//!
//! Roda depois que a mão já foi gravada, numa tarefa separada: um erro aqui vai
//! para o log e nunca pausa a mesa nem desfaz a mão.

use poker_engine::deck::{Card, HandRank, HandResult};
use poker_engine::hand_history::{
    create_hand_history, Action, EndReason, GameType, HandHistory, PlayerAction, PlayerResult,
    TableConfig,
};
use poker_engine::player_stats::{compute_hand_stats, PlayerHandStats};
use poker_engine::types::PokerVariant;
use std::collections::HashMap;
use tracing::{info, warn};

fn small(value: u16) -> i16 {
    i16::try_from(value).unwrap_or(i16::MAX)
}

/// Contexto da mão comum a todas as linhas.
pub(crate) struct HandStatsContext {
    pub hand_id: uuid::Uuid,
    pub game_type: &'static str,
    pub poker_variant: &'static str,
    pub big_blind: u64,
    /// Momento da mão (segundos UNIX); `None` usa o horário da gravação.
    pub played_at: Option<i64>,
}

/// Insere uma linha por jogador. Repetir a mesma mão não duplica nada.
pub(crate) async fn insert_hand_stats(
    conn: &mut sqlx::PgConnection,
    context: &HandStatsContext,
    stats: &[PlayerHandStats],
) -> Result<u64, sqlx::Error> {
    let big_blind = i64::try_from(context.big_blind).unwrap_or(i64::MAX);
    let mut inserted = 0;
    for s in stats {
        let Ok(user_id) = uuid::Uuid::parse_str(&s.player_id) else {
            continue;
        };
        let result = sqlx::query(
            "INSERT INTO hand_player_stats (hand_id, user_id, game_type, poker_variant, big_blind, net_chips, \
             vpip, pfr, three_bet_opp, three_bet, limp, preflop_shove, saw_flop, cbet_opp, cbet, \
             fold_to_cbet_opp, fold_to_cbet, triple_barrel_opp, triple_barrel, postflop_aggressive, \
             postflop_calls, went_to_showdown, won_at_showdown, river_bet_shown, river_bluff, swap_opps, \
             swaps, played_at, money_mode) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, \
             $19, $20, $21, $22, $23, $24, $25, $26, $27, COALESCE(to_timestamp($28), NOW()), \
             COALESCE(( \
               SELECT CASE WHEN hh.game_type = 'tournament' THEN tr.money_mode ELSE t.money_mode END \
               FROM hand_history hh \
               LEFT JOIN tables t ON t.id = hh.table_id \
               LEFT JOIN tournaments tr ON hh.game_type = 'tournament' \
                 AND tr.id::text = hh.settlement_json->>'tournament_id' \
               WHERE hh.id = $1), 'play')) \
             ON CONFLICT (hand_id, user_id) DO NOTHING",
        )
        .bind(context.hand_id)
        .bind(user_id)
        .bind(context.game_type)
        .bind(context.poker_variant)
        .bind(big_blind)
        .bind(s.net_chips)
        .bind(s.vpip)
        .bind(s.pfr)
        .bind(s.three_bet_opp)
        .bind(s.three_bet)
        .bind(s.limp)
        .bind(s.preflop_shove)
        .bind(s.saw_flop)
        .bind(s.cbet_opp)
        .bind(s.cbet)
        .bind(s.fold_to_cbet_opp)
        .bind(s.fold_to_cbet)
        .bind(s.triple_barrel_opp)
        .bind(s.triple_barrel)
        .bind(small(s.postflop_aggressive))
        .bind(small(s.postflop_calls))
        .bind(s.went_to_showdown)
        .bind(s.won_at_showdown)
        .bind(s.river_bet_shown)
        .bind(s.river_bluff)
        .bind(small(s.swap_opps))
        .bind(small(s.swaps))
        .bind(context.played_at)
        .execute(&mut *conn)
        .await?;
        inserted += result.rows_affected();
    }
    Ok(inserted)
}

/// Grava as marcas em segundo plano, numa transação própria.
pub(crate) fn spawn_hand_stats(
    db: sqlx::PgPool,
    hand_id: &str,
    game_type: &'static str,
    poker_variant: &'static str,
    big_blind: u64,
    stats: Vec<PlayerHandStats>,
) {
    if stats.is_empty() {
        return;
    }
    let Ok(hand_id) = uuid::Uuid::parse_str(hand_id) else {
        warn!(
            hand_id,
            "estatísticas: id da mão inválido; marcas ignoradas"
        );
        return;
    };
    let context = HandStatsContext {
        hand_id,
        game_type,
        poker_variant,
        big_blind,
        played_at: None,
    };
    tokio::spawn(async move {
        let result = async {
            let mut tx = db.begin().await?;
            insert_hand_stats(&mut tx, &context, &stats).await?;
            tx.commit().await
        }
        .await;
        if let Err(error) = result {
            warn!(?error, %hand_id, "estatísticas da mão não foram gravadas");
        }
    });
}

// ─── Preenchimento das mãos antigas (gravadas antes da migration 076) ───

const BACKFILL_BATCH: i64 = 200;

/// Mão antiga lida do banco: id, tipo, big blind, ações, mesa, acerto, fim,
/// horário, modalidade da mesa, modalidade da mesa final e participantes.
type OldHandRow = (
    uuid::Uuid,
    String,
    i64,
    serde_json::Value,
    serde_json::Value,
    serde_json::Value,
    Option<String>,
    i64,
    Option<String>,
    Option<String>,
    Option<Vec<uuid::Uuid>>,
);

/// Modalidade de uma mão antiga. No torneio com mesa final em outra
/// modalidade não dá para saber qual valia na mão: devolve `None`.
fn old_hand_variant(
    game_type: &str,
    table_variant: Option<&str>,
    final_table_variant: Option<&str>,
) -> Option<&'static str> {
    let table = PokerVariant::parse(table_variant?).as_str();
    match final_table_variant {
        Some(final_table)
            if game_type == "tournament" && PokerVariant::parse(final_table).as_str() != table =>
        {
            None
        }
        _ => Some(table),
    }
}

fn rank_from_name(name: &str) -> Option<HandRank> {
    Some(match name {
        "High Card" => HandRank::HighCard,
        "One Pair" => HandRank::OnePair,
        "Two Pair" => HandRank::TwoPair,
        "Three of a Kind" => HandRank::ThreeOfAKind,
        "Straight" => HandRank::Straight,
        "Flush" => HandRank::Flush,
        "Full House" => HandRank::FullHouse,
        "Four of a Kind" => HandRank::FourOfAKind,
        "Straight Flush" => HandRank::StraightFlush,
        "Royal Flush" => HandRank::RoyalFlush,
        _ => return None,
    })
}

fn json_u64(value: &serde_json::Value) -> u64 {
    value.as_u64().unwrap_or(0)
}

/// Remonta o histórico de uma mão antiga com o que o banco guardou.
/// Cash: resultados completos pelo acerto. Torneio: o acerto só tem os
/// prêmios, então quem desistiu sai das ações e a força da mão fica de fora.
fn old_hand_history(row: &OldHandRow) -> Option<HandHistory> {
    let (id, game_type, _, actions, board, settlement, end_reason, _, _, _, participants) = row;
    let actions: Vec<PlayerAction> = serde_json::from_value(actions.clone()).ok()?;
    let board: Vec<Card> = serde_json::from_value(board.clone()).unwrap_or_default();
    let end_reason = match end_reason.as_deref() {
        Some("Showdown") => EndReason::Showdown,
        Some("AllFolded") => EndReason::AllFolded,
        Some("Cancelled") => EndReason::Cancelled,
        _ => return None,
    };
    let tournament = game_type == "tournament";
    let players: Vec<String> = participants
        .as_deref()
        .unwrap_or_default()
        .iter()
        .map(uuid::Uuid::to_string)
        .collect();
    let results: Vec<PlayerResult> = if tournament {
        let payouts = settlement["payouts"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        players
            .iter()
            .map(|player| PlayerResult {
                player_id: player.clone(),
                finish_position: 0,
                hole_cards: Vec::new(),
                best_hand: None,
                best_hand_name: None,
                chips_won: payouts
                    .iter()
                    .filter(|p| p["player_id"].as_str() == Some(player.as_str()))
                    .map(|p| json_u64(&p["amount"]))
                    .sum(),
                chips_lost: 0,
                folded: actions
                    .iter()
                    .any(|a| a.player_id == *player && a.action == Action::Fold),
                was_all_in: false,
            })
            .collect()
    } else {
        settlement["players"]
            .as_array()?
            .iter()
            .map(|p| PlayerResult {
                player_id: p["player_id"].as_str().unwrap_or_default().to_string(),
                finish_position: 0,
                hole_cards: Vec::new(),
                best_hand: p["best_hand_name"]
                    .as_str()
                    .and_then(rank_from_name)
                    .map(|rank| HandResult {
                        rank,
                        cards: Vec::new(),
                        kickers: Vec::new(),
                        value: 0,
                    }),
                best_hand_name: None,
                chips_won: json_u64(&p["chips_won"]),
                chips_lost: json_u64(&p["chips_lost"]),
                folded: p["folded"].as_bool().unwrap_or(false),
                was_all_in: p["was_all_in"].as_bool().unwrap_or(false),
            })
            .collect()
    };
    let config = TableConfig {
        table_name: String::new(),
        small_blind: 0,
        big_blind: 0,
        ante: None,
        max_players: 9,
        game_type: if tournament {
            GameType::Tournament
        } else {
            GameType::Cash
        },
    };
    let mut history = create_hand_history(id.to_string(), config, players, HashMap::new());
    history.actions = actions;
    history.community_cards = board;
    history.end_reason = end_reason;
    history.results = results;
    Some(history)
}

/// Resumo do preenchimento.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct BackfillSummary {
    /// Mãos que ganharam a modalidade.
    pub hands: u64,
    /// Linhas de estatística gravadas.
    pub stat_rows: u64,
    /// Mãos sem modalidade certa (ficam como estavam).
    pub skipped: u64,
}

/// Preenche a modalidade e as marcas das mãos antigas, em lotes.
/// Só olha mãos sem modalidade; repetir não duplica nada.
pub async fn backfill_old_hands(db: &sqlx::PgPool) -> Result<BackfillSummary, sqlx::Error> {
    let mut summary = BackfillSummary::default();
    let mut cursor = uuid::Uuid::nil();
    loop {
        let rows: Vec<OldHandRow> = sqlx::query_as(
            "SELECT hh.id, hh.game_type, hh.big_blind, hh.actions_json, hh.community_cards_json, \
             hh.settlement_json, hh.end_reason, hh.created_at, t.poker_variant, tr.final_table_variant, \
             (SELECT array_agg(hp.user_id) FROM hand_participants hp WHERE hp.hand_id = hh.id) \
             FROM hand_history hh \
             LEFT JOIN tables t ON t.id = hh.table_id \
             LEFT JOIN tournaments tr ON hh.game_type = 'tournament' \
               AND tr.id::text = hh.settlement_json->>'tournament_id' \
             WHERE hh.poker_variant IS NULL AND hh.id > $1 \
             ORDER BY hh.id LIMIT $2",
        )
        .bind(cursor)
        .bind(BACKFILL_BATCH)
        .fetch_all(db)
        .await?;
        let Some(last) = rows.last() else {
            return Ok(summary);
        };
        cursor = last.0;
        let mut tx = db.begin().await?;
        for row in &rows {
            let Some(variant) = old_hand_variant(&row.1, row.8.as_deref(), row.9.as_deref()) else {
                summary.skipped += 1;
                continue;
            };
            sqlx::query(
                "UPDATE hand_history SET poker_variant = $1 WHERE id = $2 AND poker_variant IS NULL",
            )
            .bind(variant)
            .bind(row.0)
            .execute(&mut *tx)
            .await?;
            summary.hands += 1;
            let Some(history) = old_hand_history(row) else {
                continue;
            };
            let tournament = row.1 == "tournament";
            let mut stats = compute_hand_stats(&history);
            if tournament {
                // O torneio antigo não guardou quanto cada um apostou.
                for s in &mut stats {
                    s.net_chips = 0;
                }
            }
            let context = HandStatsContext {
                hand_id: row.0,
                game_type: if tournament { "tournament" } else { "cash" },
                poker_variant: variant,
                big_blind: u64::try_from(row.2).unwrap_or(0),
                played_at: Some(row.7),
            };
            summary.stat_rows += insert_hand_stats(&mut tx, &context, &stats).await?;
        }
        tx.commit().await?;
    }
}

/// Roda o preenchimento em segundo plano, ao subir a API.
pub fn spawn_backfill(db: sqlx::PgPool) {
    tokio::spawn(async move {
        match backfill_old_hands(&db).await {
            Ok(summary) if summary == BackfillSummary::default() => {}
            Ok(summary) => info!(?summary, "estatísticas: mãos antigas preenchidas"),
            Err(error) => warn!(
                ?error,
                "estatísticas: preenchimento das mãos antigas falhou"
            ),
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "Muda o banco: use só uma cópia descartável em BACKFILL_DATABASE_URL"]
    async fn backfill_fills_old_hands_once() {
        let url = std::env::var("BACKFILL_DATABASE_URL").expect("BACKFILL_DATABASE_URL");
        let db = sqlx::PgPool::connect(&url).await.unwrap();
        let first = backfill_old_hands(&db).await.unwrap();
        println!("primeira rodada: {first:?}");
        assert!(first.hands > 0 && first.stat_rows > 0);
        let second = backfill_old_hands(&db).await.unwrap();
        assert_eq!((second.hands, second.stat_rows), (0, 0));
        assert_eq!(second.skipped, first.skipped);
    }

    #[test]
    fn old_tournament_with_other_final_table_variant_is_skipped() {
        assert_eq!(
            old_hand_variant("tournament", Some("holdem"), Some("short_deck")),
            None
        );
        assert_eq!(
            old_hand_variant("tournament", Some("holdem"), None),
            Some("holdem")
        );
        assert_eq!(
            old_hand_variant("cash", Some("pineapple_draw"), Some("short_deck")),
            Some("pineapple_draw")
        );
        assert_eq!(old_hand_variant("cash", None, None), None);
    }

    #[test]
    fn rank_names_from_the_engine_are_understood() {
        assert_eq!(rank_from_name("High Card"), Some(HandRank::HighCard));
        assert_eq!(rank_from_name("One Pair"), Some(HandRank::OnePair));
        assert_eq!(rank_from_name("Royal Flush"), Some(HandRank::RoyalFlush));
        assert_eq!(rank_from_name("Carta Alta"), None);
    }

    fn old_row(game_type: &str, settlement: serde_json::Value) -> OldHandRow {
        let (a, b) = (uuid::Uuid::new_v4(), uuid::Uuid::new_v4());
        let actions = serde_json::json!([
            {"player_id": a.to_string(), "action": "call", "amount": 5, "phase": "preflop", "timestamp_ms": 1},
            {"player_id": b.to_string(), "action": "raise", "amount": 10, "phase": "preflop", "timestamp_ms": 2},
            {"player_id": a.to_string(), "action": "raise", "amount": 30, "phase": "preflop", "timestamp_ms": 3},
            {"player_id": b.to_string(), "action": "fold", "amount": 0, "phase": "preflop", "timestamp_ms": 4}
        ]);
        let settlement = serde_json::from_str(
            &settlement
                .to_string()
                .replace("PLAYER_A", &a.to_string())
                .replace("PLAYER_B", &b.to_string()),
        )
        .unwrap();
        (
            uuid::Uuid::new_v4(),
            game_type.into(),
            10,
            actions,
            serde_json::json!([]),
            settlement,
            Some("AllFolded".into()),
            1_700_000_000,
            Some("holdem".into()),
            None,
            Some(vec![a, b]),
        )
    }

    #[test]
    fn old_cash_hand_is_rebuilt_from_the_settlement() {
        let row = old_row(
            "cash",
            serde_json::json!({"players": [
                {"player_id": "PLAYER_A", "chips_won": 40, "chips_lost": 30, "folded": false},
                {"player_id": "PLAYER_B", "chips_won": 0, "chips_lost": 10, "folded": true}
            ]}),
        );
        let stats = compute_hand_stats(&old_hand_history(&row).unwrap());
        let a = stats.iter().find(|s| s.vpip).unwrap();
        assert!(a.pfr && !a.limp);
        assert_eq!(a.net_chips, 10);
        assert_eq!(stats.iter().filter(|s| s.vpip).count(), 1);
    }

    #[test]
    fn old_tournament_hand_uses_payouts_and_actions() {
        let row = old_row(
            "tournament",
            serde_json::json!({"payouts": [{"player_id": "PLAYER_A", "amount": 40}]}),
        );
        let history = old_hand_history(&row).unwrap();
        let folded: Vec<bool> = history.results.iter().map(|r| r.folded).collect();
        assert_eq!(folded, vec![false, true]);
        assert_eq!(history.results[0].chips_won, 40);
    }

    #[tokio::test]
    #[ignore = "Requires PostgreSQL — run with DATABASE_URL"]
    async fn hand_stats_are_inserted_once_per_player() {
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
        let db = sqlx::PgPool::connect(&url).await.unwrap();
        let mut tx = db.begin().await.unwrap();
        // Tudo dentro de uma transação desfeita no fim: o banco não muda.
        sqlx::raw_sql(include_str!(
            "../migrations/076_hand_history_poker_variant.sql"
        ))
        .execute(&mut *tx)
        .await
        .unwrap();
        sqlx::raw_sql(include_str!("../migrations/077_hand_player_stats.sql"))
            .execute(&mut *tx)
            .await
            .unwrap();
        // Sem as chaves estrangeiras, para não precisar criar usuário e mão.
        sqlx::raw_sql("SET LOCAL session_replication_role = replica")
            .execute(&mut *tx)
            .await
            .unwrap();
        let player = uuid::Uuid::new_v4();
        let context = HandStatsContext {
            hand_id: uuid::Uuid::new_v4(),
            game_type: "cash",
            poker_variant: "pineapple_draw",
            big_blind: 10,
            played_at: None,
        };
        let stats = vec![
            PlayerHandStats {
                player_id: player.to_string(),
                net_chips: -30,
                vpip: true,
                pfr: true,
                postflop_aggressive: 2,
                swap_opps: 3,
                swaps: 1,
                ..Default::default()
            },
            PlayerHandStats {
                player_id: "bot-sem-uuid".into(),
                ..Default::default()
            },
        ];
        assert_eq!(
            insert_hand_stats(&mut tx, &context, &stats).await.unwrap(),
            1
        );
        assert_eq!(
            insert_hand_stats(&mut tx, &context, &stats).await.unwrap(),
            0
        );
        let row: (String, i64, i64, bool, i16, i16) = sqlx::query_as(
            "SELECT poker_variant, big_blind, net_chips, pfr, postflop_aggressive, swaps \
             FROM hand_player_stats WHERE user_id = $1",
        )
        .bind(player)
        .fetch_one(&mut *tx)
        .await
        .unwrap();
        assert_eq!(row, ("pineapple_draw".into(), 10, -30, true, 2, 1));
        tx.rollback().await.unwrap();
    }
}
