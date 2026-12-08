//! Perfil de estilo do jogador: números, selo e características.
//!
//! Decisão do proprietário em 06/12/2026: 7 selos com gírias do poker em
//! português e até 3 características. Usa as últimas 1.000 mãos do jogador,
//! separadas por modalidade e por cash ou torneio. As faixas são o ponto de
//! partida aprovado; serão ajustadas com os bots de cada estilo e, depois,
//! com jogadores humanos.

use serde::Serialize;
use std::collections::HashMap;

/// Janela de mãos recentes usada no perfil.
pub const RECENT_HANDS: i64 = 1_000;
/// Abaixo disso os números aparecem como «poucos dados».
pub const MIN_HANDS_NUMBERS: i64 = 50;
/// Abaixo disso o selo é provisório.
pub const MIN_HANDS_FIRM_SELO: i64 = 200;
/// Tubarão exige lucro em pelo menos estas mãos.
pub const MIN_HANDS_TUBARAO: i64 = 1_000;
/// Lucro mínimo do Tubarão, em big blinds a cada 100 mãos (decisão do proprietário em 07/12/2026).
pub const MIN_BB_PER_100_TUBARAO: f64 = 5.0;

/// Somas das marcas das mãos recentes de um jogador.
#[derive(Debug, Clone, Default, PartialEq, sqlx::FromRow)]
pub struct StatTotals {
    pub hands: i64,
    pub vpip: i64,
    pub pfr: i64,
    pub three_bet_opp: i64,
    pub three_bet: i64,
    pub limp: i64,
    pub preflop_shove: i64,
    pub saw_flop: i64,
    pub cbet_opp: i64,
    pub cbet: i64,
    pub fold_to_cbet_opp: i64,
    pub fold_to_cbet: i64,
    pub triple_barrel_opp: i64,
    pub triple_barrel: i64,
    pub postflop_aggressive: i64,
    pub postflop_calls: i64,
    pub went_to_showdown: i64,
    pub river_bet_shown: i64,
    pub river_bluff: i64,
    pub swap_opps: i64,
    pub swaps: i64,
    /// Lucro em big blinds, só nas mãos com big blind conhecido.
    pub profit_bb: f64,
    pub profit_hands: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Selo {
    Nit,
    ApertadoAgressivo,
    SoltoAgressivo,
    Maniaco,
    Pagador,
    SoltoPassivo,
    Tubarao,
}

impl Selo {
    pub fn label(self) -> &'static str {
        match self {
            Self::Nit => "Nit",
            Self::ApertadoAgressivo => "Apertado-agressivo",
            Self::SoltoAgressivo => "Solto-agressivo",
            Self::Maniaco => "Maníaco",
            Self::Pagador => "Pagador",
            Self::SoltoPassivo => "Solto-passivo",
            Self::Tubarao => "Tubarão",
        }
    }

    /// Uma linha para quem ainda não conhece a gíria.
    pub fn explanation(self) -> &'static str {
        match self {
            Self::Nit => "Joga pouquíssimas mãos e só aposta com mão forte.",
            Self::ApertadoAgressivo => "Joga poucas mãos, mas é agressivo quando entra.",
            Self::SoltoAgressivo => "Joga muitas mãos e pressiona o tempo todo.",
            Self::Maniaco => "Aumenta quase tudo.",
            Self::Pagador => "Paga até o fim para conferir.",
            Self::SoltoPassivo => "Entra em muitas mãos, mas aposta pouco.",
            Self::Tubarao => "Joga com disciplina e tem lucro no longo prazo.",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Trait {
    FoldaFacilParaCbet,
    DaMuito3Bet,
    BlefaMuitoNoRiver,
    EntraDeLimp,
    ShovaOuFolda,
    QuaseNaoTroca,
    TrocaMuito,
}

impl Trait {
    pub fn label(self) -> &'static str {
        match self {
            Self::FoldaFacilParaCbet => "Folda fácil para c-bet",
            Self::DaMuito3Bet => "Dá muito 3-bet",
            Self::BlefaMuitoNoRiver => "Blefa muito no river",
            Self::EntraDeLimp => "Entra de limp",
            Self::ShovaOuFolda => "Shova ou folda",
            Self::QuaseNaoTroca => "Quase não troca",
            Self::TrocaMuito => "Troca muito",
        }
    }
}

/// Perfil pronto para a mesa. Números em %, arredondados.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct PlayerProfile {
    pub hands: i64,
    /// Falso abaixo de 50 mãos: a mesa mostra «poucos dados».
    pub enough_data: bool,
    pub vpip: Option<u32>,
    pub pfr: Option<u32>,
    pub three_bet: Option<u32>,
    pub cbet: Option<u32>,
    pub fold_to_cbet: Option<u32>,
    /// Aposta no flop, no turn e no river. É raro: a mesa mostra as chances ao lado.
    pub triple_barrel: Option<u32>,
    pub triple_barrel_chances: i64,
    pub wtsd: Option<u32>,
    pub limp: Option<u32>,
    /// Apostas e aumentos por call depois do flop.
    pub aggression: Option<f64>,
    pub selo: Option<Selo>,
    pub selo_provisional: bool,
    pub traits: Vec<Trait>,
}

fn rate(part: i64, total: i64) -> Option<f64> {
    (total > 0).then(|| part as f64 / total as f64 * 100.0)
}

fn rounded(value: Option<f64>) -> Option<u32> {
    value.map(|v| v.round().clamp(0.0, 100.0) as u32)
}

/// Fator das faixas de VPIP e PFR por modalidade: com mais cartas na mão,
/// todo mundo joga mais mãos. Chute inicial, a calibrar com os bots.
fn variant_scale(poker_variant: &str) -> f64 {
    match poker_variant {
        "short_deck" => 1.2,
        "pineapple_draw" => 1.3,
        "omaha" => 1.5,
        _ => 1.0,
    }
}

fn selo_of(t: &StatTotals, poker_variant: &str) -> Option<Selo> {
    let scale = variant_scale(poker_variant);
    let vpip = rate(t.vpip, t.hands)?;
    let pfr = rate(t.pfr, t.hands)?;
    // Agressivo: aumenta na maioria das mãos que joga.
    let aggressive = vpip > 0.0 && pfr / vpip > 0.5;
    let calls_a_lot = t.saw_flop >= 20
        && rate(t.went_to_showdown, t.saw_flop).is_some_and(|wtsd| wtsd >= 35.0)
        && t.postflop_aggressive < t.postflop_calls;
    let profitable = t.profit_hands >= MIN_HANDS_TUBARAO
        && t.profit_bb / t.profit_hands as f64 * 100.0 >= MIN_BB_PER_100_TUBARAO;
    Some(if vpip > 40.0 * scale && pfr > 30.0 * scale {
        Selo::Maniaco
    } else if vpip >= 25.0 * scale && !aggressive && calls_a_lot {
        Selo::Pagador
    } else if vpip >= 25.0 * scale && !aggressive {
        Selo::SoltoPassivo
    } else if vpip < 14.0 * scale {
        Selo::Nit
    } else if aggressive && profitable {
        Selo::Tubarao
    } else if aggressive && vpip < 25.0 * scale {
        Selo::ApertadoAgressivo
    } else if aggressive {
        Selo::SoltoAgressivo
    } else {
        // Apertado e passivo: nenhum dos 7 selos; a mesa mostra só os números.
        return None;
    })
}

fn traits_of(t: &StatTotals, poker_variant: &str, game_type: &str) -> Vec<Trait> {
    let mut traits = Vec::new();
    let at_least = |part: i64, total: i64, min_total: i64, min_pct: f64| {
        total >= min_total && rate(part, total).is_some_and(|pct| pct >= min_pct)
    };
    if at_least(t.fold_to_cbet, t.fold_to_cbet_opp, 10, 60.0) {
        traits.push(Trait::FoldaFacilParaCbet);
    }
    if at_least(t.three_bet, t.three_bet_opp, 20, 10.0) {
        traits.push(Trait::DaMuito3Bet);
    }
    if at_least(t.river_bluff, t.river_bet_shown, 5, 40.0) {
        traits.push(Trait::BlefaMuitoNoRiver);
    }
    if at_least(t.limp, t.hands, MIN_HANDS_NUMBERS, 10.0) {
        traits.push(Trait::EntraDeLimp);
    }
    if game_type == "tournament" && at_least(t.preflop_shove, t.vpip, 10, 50.0) {
        traits.push(Trait::ShovaOuFolda);
    }
    if poker_variant == "pineapple_draw" && t.swap_opps >= 20 {
        match rate(t.swaps, t.swap_opps) {
            Some(pct) if pct <= 20.0 => traits.push(Trait::QuaseNaoTroca),
            Some(pct) if pct >= 70.0 => traits.push(Trait::TrocaMuito),
            _ => {}
        }
    }
    traits.truncate(3);
    traits
}

/// Monta o perfil a partir das somas. Abaixo de 50 mãos, só o total de mãos.
pub fn classify(t: &StatTotals, poker_variant: &str, game_type: &str) -> PlayerProfile {
    if t.hands < MIN_HANDS_NUMBERS {
        return PlayerProfile {
            hands: t.hands,
            ..Default::default()
        };
    }
    let selo = selo_of(t, poker_variant);
    PlayerProfile {
        hands: t.hands,
        enough_data: true,
        vpip: rounded(rate(t.vpip, t.hands)),
        pfr: rounded(rate(t.pfr, t.hands)),
        three_bet: rounded(rate(t.three_bet, t.three_bet_opp)),
        cbet: rounded(rate(t.cbet, t.cbet_opp)),
        fold_to_cbet: rounded(rate(t.fold_to_cbet, t.fold_to_cbet_opp)),
        triple_barrel: rounded(rate(t.triple_barrel, t.triple_barrel_opp)),
        triple_barrel_chances: t.triple_barrel_opp,
        wtsd: rounded(rate(t.went_to_showdown, t.saw_flop)),
        limp: rounded(rate(t.limp, t.hands)),
        aggression: (t.postflop_calls > 0).then(|| {
            (t.postflop_aggressive as f64 / t.postflop_calls as f64 * 10.0).round() / 10.0
        }),
        selo,
        selo_provisional: selo.is_some() && t.hands < MIN_HANDS_FIRM_SELO,
        traits: traits_of(t, poker_variant, game_type),
    }
}

#[derive(sqlx::FromRow)]
struct TotalsRow {
    user_id: uuid::Uuid,
    #[sqlx(flatten)]
    totals: StatTotals,
}

/// Perfis de vários jogadores de uma vez (os jogadores de uma mesa).
pub async fn load_profiles(
    db: &sqlx::PgPool,
    user_ids: &[uuid::Uuid],
    poker_variant: &str,
    game_type: &str,
    money_mode: &str,
) -> Result<HashMap<uuid::Uuid, PlayerProfile>, sqlx::Error> {
    let rows: Vec<TotalsRow> = sqlx::query_as(
        "SELECT u.user_id, a.* \
         FROM unnest($1::uuid[]) AS u(user_id) \
         CROSS JOIN LATERAL ( \
           SELECT count(*) AS hands, \
             count(*) FILTER (WHERE vpip) AS vpip, \
             count(*) FILTER (WHERE pfr) AS pfr, \
             count(*) FILTER (WHERE three_bet_opp) AS three_bet_opp, \
             count(*) FILTER (WHERE three_bet) AS three_bet, \
             count(*) FILTER (WHERE limp) AS limp, \
             count(*) FILTER (WHERE preflop_shove) AS preflop_shove, \
             count(*) FILTER (WHERE saw_flop) AS saw_flop, \
             count(*) FILTER (WHERE cbet_opp) AS cbet_opp, \
             count(*) FILTER (WHERE cbet) AS cbet, \
             count(*) FILTER (WHERE fold_to_cbet_opp) AS fold_to_cbet_opp, \
             count(*) FILTER (WHERE fold_to_cbet) AS fold_to_cbet, \
             count(*) FILTER (WHERE triple_barrel_opp) AS triple_barrel_opp, \
             count(*) FILTER (WHERE triple_barrel) AS triple_barrel, \
             COALESCE(sum(postflop_aggressive), 0)::bigint AS postflop_aggressive, \
             COALESCE(sum(postflop_calls), 0)::bigint AS postflop_calls, \
             count(*) FILTER (WHERE went_to_showdown) AS went_to_showdown, \
             count(*) FILTER (WHERE river_bet_shown) AS river_bet_shown, \
             count(*) FILTER (WHERE river_bluff) AS river_bluff, \
             COALESCE(sum(swap_opps), 0)::bigint AS swap_opps, \
             COALESCE(sum(swaps), 0)::bigint AS swaps, \
             COALESCE(sum(net_chips::float8 / big_blind) FILTER (WHERE big_blind > 0), 0)::float8 \
               AS profit_bb, \
             count(*) FILTER (WHERE big_blind > 0) AS profit_hands \
           FROM ( \
             SELECT * FROM hand_player_stats s \
             WHERE s.user_id = u.user_id AND s.money_mode = $5 \
               AND s.poker_variant = $2 AND s.game_type = $3 \
             ORDER BY s.played_at DESC LIMIT $4 \
           ) recent \
         ) a",
    )
    .bind(user_ids)
    .bind(poker_variant)
    .bind(game_type)
    .bind(RECENT_HANDS)
    .bind(money_mode)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let profile = classify(&row.totals, poker_variant, game_type);
            (row.user_id, profile)
        })
        .collect())
}

/// Total geral de mãos de cada jogador num modo: cash e torneio, todas as
/// modalidades. Aparece no painel de todos (decisão do proprietário em 07/12/2026).
pub async fn total_hands(
    db: &sqlx::PgPool,
    user_ids: &[uuid::Uuid],
    money_mode: &str,
) -> Result<HashMap<uuid::Uuid, i64>, sqlx::Error> {
    let rows: Vec<(uuid::Uuid, i64)> = sqlx::query_as(
        "SELECT user_id, count(*) FROM hand_player_stats \
         WHERE user_id = ANY($1) AND money_mode = $2 GROUP BY user_id",
    )
    .bind(user_ids)
    .bind(money_mode)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().collect())
}

/// Motivos do livro da carteira que são jogo. O Profit/Loss do bot soma só
/// estes: repasse do admin (`bot_fund`, `bot_defund`) e ajuste manual não são
/// lucro nem prejuízo.
pub const GAME_LEDGER_REASONS: [&str; 9] = [
    "cash_buy_in",
    "cash_out",
    "boot_cash_out",
    "tournament_buy_in",
    "tournament_fee",
    "tournament_unregister_refund",
    "tournament_rebuy",
    "tournament_addon",
    "tournament_prize",
];

/// Profit/Loss de cada bot no Jogo Real, em centavos: o que o saldo real dele
/// ganhou ou perdeu jogando (cash e torneio, todas as modalidades), mais as
/// fichas que estão na mesa agora. Depois do rake e com o Loss Deflator, porque
/// é o dinheiro que de fato entrou e saiu. Só bots (decisão de 07/12/2026).
pub async fn bot_profit_loss(
    db: &sqlx::PgPool,
    user_ids: &[uuid::Uuid],
) -> Result<HashMap<uuid::Uuid, i64>, sqlx::Error> {
    let rows: Vec<(uuid::Uuid, i64)> = sqlx::query_as(
        "SELECT u.id, \
           (COALESCE((SELECT sum(l.amount_cents) FROM wallet_ledger l \
              WHERE l.user_id = u.id AND l.wallet = 'real' AND l.reason = ANY($2)), 0) \
            + COALESCE((SELECT sum(s.chips) FROM cash_game_seats s \
              WHERE s.user_id = u.id AND s.status = 'ACTIVE' AND s.wallet_kind = 'real'), 0) \
           )::bigint \
         FROM users u WHERE u.id = ANY($1) AND u.is_bot",
    )
    .bind(user_ids)
    .bind(&GAME_LEDGER_REASONS[..])
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().collect())
}

/// Painel da mesa: quem está sentado e o perfil de cada um, no formato que a
/// tela recebe. A mesma função atende o jogador (`/profiles`) e o bot, para o
/// bot nunca saber nada além do que o painel mostra a qualquer jogador.
pub struct TablePanel {
    pub seated: Vec<String>,
    pub view: serde_json::Value,
}

pub async fn table_panel(
    db: &sqlx::PgPool,
    table_id: uuid::Uuid,
) -> Result<Option<TablePanel>, sqlx::Error> {
    let table: Option<(String, String, String)> = sqlx::query_as(
        "SELECT game_type, COALESCE(poker_variant, 'holdem'), COALESCE(money_mode, 'play') \
         FROM tables WHERE id = $1 AND status = 'OPEN'",
    )
    .bind(table_id)
    .fetch_optional(db)
    .await?;
    let Some((game_type, poker_variant, money_mode)) = table else {
        return Ok(None);
    };
    let seated: Vec<String> = sqlx::query_scalar(
        "SELECT user_id::text FROM cash_game_seats WHERE table_id = $1 AND status = 'ACTIVE' \
         UNION \
         SELECT player_id FROM tournament_seats WHERE table_id = $1 AND status = 'ACTIVE'",
    )
    .bind(table_id)
    .fetch_all(db)
    .await?;
    let user_ids: Vec<uuid::Uuid> = seated
        .iter()
        .filter_map(|id| uuid::Uuid::parse_str(id).ok())
        .collect();
    let game_type = if game_type == "tournament" {
        "tournament"
    } else {
        "cash"
    };
    let money_mode = if money_mode == "real" { "real" } else { "play" };
    let profiles = load_profiles(db, &user_ids, &poker_variant, game_type, money_mode).await?;
    let totals = total_hands(db, &user_ids, money_mode).await?;
    let bots: std::collections::HashSet<uuid::Uuid> =
        sqlx::query_scalar::<_, uuid::Uuid>("SELECT id FROM users WHERE id = ANY($1) AND is_bot")
            .bind(&user_ids)
            .fetch_all(db)
            .await?
            .into_iter()
            .collect();
    // Profit/Loss em reais só faz sentido no Jogo Real.
    let profit_loss = if money_mode == "real" && !bots.is_empty() {
        let bot_ids: Vec<uuid::Uuid> = bots.iter().copied().collect();
        bot_profit_loss(db, &bot_ids).await?
    } else {
        HashMap::new()
    };
    let players: serde_json::Map<String, serde_json::Value> = profiles
        .into_iter()
        .map(|(user_id, p)| {
            let view = serde_json::json!({
                "hands": p.hands,
                "total_hands": totals.get(&user_id).copied().unwrap_or(0),
                "is_bot": bots.contains(&user_id),
                "profit_loss_cents": profit_loss.get(&user_id),
                "enough_data": p.enough_data,
                "vpip": p.vpip,
                "pfr": p.pfr,
                "three_bet": p.three_bet,
                "cbet": p.cbet,
                "fold_to_cbet": p.fold_to_cbet,
                "triple_barrel": p.triple_barrel,
                "triple_barrel_chances": p.triple_barrel_chances,
                "selo": p.selo.map(|s| serde_json::json!({
                    "id": s,
                    "label": s.label(),
                    "explanation": s.explanation(),
                })),
                "selo_provisional": p.selo_provisional,
                "traits": p.traits.iter().map(|t| t.label()).collect::<Vec<_>>(),
            });
            (user_id.to_string(), view)
        })
        .collect();
    Ok(Some(TablePanel {
        seated,
        view: serde_json::json!({
            "poker_variant": poker_variant,
            "game_type": game_type,
            "money_mode": money_mode,
            "players": players,
        }),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Jogador com `hands` mãos e VPIP/PFR nas % pedidas.
    fn player(hands: i64, vpip: i64, pfr: i64) -> StatTotals {
        StatTotals {
            hands,
            vpip: hands * vpip / 100,
            pfr: hands * pfr / 100,
            ..Default::default()
        }
    }

    fn selo(t: &StatTotals) -> Option<Selo> {
        classify(t, "holdem", "cash").selo
    }

    #[test]
    fn approved_bands_give_each_selo() {
        assert_eq!(selo(&player(300, 10, 8)), Some(Selo::Nit));
        assert_eq!(selo(&player(300, 20, 16)), Some(Selo::ApertadoAgressivo));
        assert_eq!(selo(&player(300, 32, 25)), Some(Selo::SoltoAgressivo));
        assert_eq!(selo(&player(300, 55, 40)), Some(Selo::Maniaco));
        assert_eq!(selo(&player(300, 40, 6)), Some(Selo::SoltoPassivo));
        let mut pagador = player(300, 45, 5);
        pagador.saw_flop = 120;
        pagador.went_to_showdown = 60;
        pagador.postflop_aggressive = 10;
        pagador.postflop_calls = 90;
        assert_eq!(selo(&pagador), Some(Selo::Pagador));
        let mut tubarao = player(1_000, 22, 18);
        tubarao.profit_hands = 1_000;
        tubarao.profit_bb = 60.0;
        assert_eq!(selo(&tubarao), Some(Selo::Tubarao));
        // +3,5 bb a cada 100 mãos fica abaixo do mínimo de +5.
        tubarao.profit_bb = 35.0;
        assert_eq!(selo(&tubarao), Some(Selo::ApertadoAgressivo));
        tubarao.profit_bb = -5.0;
        assert_eq!(selo(&tubarao), Some(Selo::ApertadoAgressivo));
    }

    #[test]
    fn tight_passive_has_no_selo() {
        assert_eq!(selo(&player(300, 20, 5)), None);
    }

    #[test]
    fn few_hands_show_no_numbers_and_provisional_selo() {
        let few = classify(&player(49, 50, 40), "holdem", "cash");
        assert!(!few.enough_data && few.vpip.is_none() && few.selo.is_none());
        let some = classify(&player(120, 10, 8), "holdem", "cash");
        assert!(some.enough_data && some.selo_provisional);
        assert_eq!((some.vpip, some.pfr), (Some(10), Some(8)));
        let many = classify(&player(250, 10, 8), "holdem", "cash");
        assert!(!many.selo_provisional);
    }

    #[test]
    fn omaha_bands_are_wider() {
        // VPIP 30% é solto no Hold'em, mas apertado no Omaha.
        let t = player(300, 30, 24);
        assert_eq!(selo(&t), Some(Selo::SoltoAgressivo));
        assert_eq!(
            classify(&t, "omaha", "cash").selo,
            Some(Selo::ApertadoAgressivo)
        );
    }

    #[test]
    fn traits_need_enough_chances_and_stop_at_three() {
        let mut t = player(300, 30, 25);
        t.fold_to_cbet_opp = 20;
        t.fold_to_cbet = 15;
        t.three_bet_opp = 40;
        t.three_bet = 6;
        t.river_bet_shown = 6;
        t.river_bluff = 3;
        t.limp = 40;
        let traits = classify(&t, "holdem", "cash").traits;
        assert_eq!(
            traits,
            vec![
                Trait::FoldaFacilParaCbet,
                Trait::DaMuito3Bet,
                Trait::BlefaMuitoNoRiver
            ]
        );
        t.fold_to_cbet_opp = 9;
        t.fold_to_cbet = 9;
        assert!(!classify(&t, "holdem", "cash")
            .traits
            .contains(&Trait::FoldaFacilParaCbet));
    }

    #[test]
    fn shove_and_swap_traits_depend_on_game() {
        let mut t = player(300, 20, 15);
        t.preflop_shove = 40;
        assert!(classify(&t, "holdem", "tournament")
            .traits
            .contains(&Trait::ShovaOuFolda));
        assert!(!classify(&t, "holdem", "cash")
            .traits
            .contains(&Trait::ShovaOuFolda));
        t.swap_opps = 100;
        t.swaps = 10;
        assert!(classify(&t, "pineapple_draw", "cash")
            .traits
            .contains(&Trait::QuaseNaoTroca));
        t.swaps = 80;
        assert!(classify(&t, "pineapple_draw", "cash")
            .traits
            .contains(&Trait::TrocaMuito));
    }

    #[tokio::test]
    #[ignore = "Só leitura: use uma cópia com mãos preenchidas em PROFILE_DATABASE_URL"]
    async fn profiles_of_existing_players() {
        let url = std::env::var("PROFILE_DATABASE_URL").expect("PROFILE_DATABASE_URL");
        let db = sqlx::PgPool::connect(&url).await.unwrap();
        let (variant, game_type): (String, String) = sqlx::query_as(
            "SELECT poker_variant, game_type FROM hand_player_stats \
             GROUP BY 1, 2 ORDER BY count(*) DESC LIMIT 1",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        let users: Vec<uuid::Uuid> =
            sqlx::query_scalar("SELECT DISTINCT user_id FROM hand_player_stats")
                .fetch_all(&db)
                .await
                .unwrap();
        let profiles = load_profiles(&db, &users, &variant, &game_type, "play")
            .await
            .unwrap();
        assert_eq!(profiles.len(), users.len());
        for profile in profiles.values().filter(|p| p.enough_data) {
            println!(
                "{} mãos · {:?}/{:?}/{:?} · {:?}{} · {:?}",
                profile.hands,
                profile.vpip,
                profile.pfr,
                profile.three_bet,
                profile.selo.map(Selo::label),
                if profile.selo_provisional {
                    " (provisório)"
                } else {
                    ""
                },
                profile.traits.iter().map(|t| t.label()).collect::<Vec<_>>()
            );
        }
    }
}
