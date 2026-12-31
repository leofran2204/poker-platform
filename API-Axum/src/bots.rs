//! Frota de bots jogadores da casa para treino e testes.
//!
//! 72 contas `bot_001..072` (is_bot) gerenciadas pelo servidor: o admin liga N
//! bots numa mesa play pelo painel, eles sentam via assento normal (buy-in em
//! PM debitado da carteira do bot) e jogam pelos comandos internos do
//! TableActor, sem WebSocket. A estrategia unica e LAG com avaliacao de mao
//! real pelo proprio motor (Hold'em, Short Deck, Omaha 4 e Brazilian Pineapple) — potes crescem, quebras
//! acontecem, sobra 1 vencedor.
//!
//! Bots nao tem convite nem senha valida: nunca logam, nunca pontuam na
//! Minha Estrutura como beneficiarios com VP (sponsored_by NULL). O futuro
//! coach pós-mão é um componente separado: estes bots não aconselham jogadores.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::RwLock;
use tokio::task::JoinHandle;

use crate::game_actor::{PlayerCommand, TableActor};
use crate::state::TableActorHandle;

mod strategy;
pub use strategy::{BotStyle, BotTraits};

pub const BOT_POOL_SIZE: i64 = 72;
pub const BOT_NAME_PREFIX: &str = "bot_";
pub const BOT_EMAIL_DOMAIN: &str = "@bots.local";

/// Ids das contas de bot da casa (`users.is_bot`), para o filtro da mesa
/// mostrar o bot como bot e abrir as cartas dele no fim da mão.
static HOUSE_BOT_IDS: std::sync::OnceLock<std::sync::RwLock<std::collections::HashSet<String>>> =
    std::sync::OnceLock::new();

fn house_bot_ids() -> &'static std::sync::RwLock<std::collections::HashSet<String>> {
    HOUSE_BOT_IDS.get_or_init(|| std::sync::RwLock::new(std::collections::HashSet::new()))
}

/// A conta é um bot da casa?
pub fn is_house_bot(user_id: &str) -> bool {
    house_bot_ids()
        .read()
        .map(|ids| ids.contains(user_id))
        .unwrap_or(false)
}

/// Guarda os ids de bot (uso direto em teste; na API vem do banco).
pub fn remember_house_bots(ids: impl IntoIterator<Item = String>) {
    if let Ok(mut set) = house_bot_ids().write() {
        set.extend(ids);
    }
}

/// Lê do banco as contas `is_bot`. Roda na subida da API e ao criar o elenco.
pub async fn load_house_bots(db: &sqlx::PgPool) {
    match sqlx::query_scalar::<_, String>("SELECT id::text FROM users WHERE is_bot")
        .fetch_all(db)
        .await
    {
        Ok(ids) => remember_house_bots(ids),
        Err(e) => tracing::warn!(error = %e, "nao leu os ids dos bots da casa"),
    }
}

/// Nome reservado aos bots da casa: humano não se cadastra com ele, para
/// ninguém se passar por bot na mesa (proprietário, 07/12/2026).
pub fn is_reserved_bot_name(name: &str) -> bool {
    name.trim()
        .to_ascii_lowercase()
        .starts_with(BOT_NAME_PREFIX)
}
/// Banca PM de cada bot (suficiente p/ dezenas de recompras de teste).
pub const BOT_PM_BALANCE: i64 = 1_000_000;

/// Estrategia unica da frota: base LAG com avaliacao da mao pelo proprio
/// motor por variante (Hold'em, Short Deck, Omaha 4 e Brazilian Pineapple).
pub const STRATEGY_LAG_V2: &str = "lag_v2";

pub const SUPPORTED_VARIANTS: &[&str] = &["holdem", "short_deck", "omaha", "pineapple_draw"];

pub fn all_strategies() -> Vec<String> {
    vec![STRATEGY_LAG_V2.to_string()]
}

/// Expande grupos [(estilo, qtd)] na ordem dos bots sentados.
/// Soma ≠ count → erro. Vazio → todos Lag (compatível com deploys antigos).
pub fn expand_groups(
    groups: &[(BotStyle, usize)],
    count: usize,
) -> Result<Vec<BotStyle>, BotError> {
    if groups.is_empty() {
        return Ok(vec![BotStyle::from(Personality::Lag); count]);
    }
    let total: usize = groups.iter().map(|(_, n)| n).sum();
    if total != count {
        return Err(BotError(format!("grupos somam {total}, esperado {count}")));
    }
    let mut out = Vec::with_capacity(count);
    for (personality, n) in groups {
        out.extend(std::iter::repeat_n(*personality, *n));
    }
    Ok(out)
}

/// Parse "tag:2,lag+limp:4,nit:1,station:1" (caixa de opção do painel).
/// Características vêm depois do estilo, com `+` (ver `BotTraits`).
pub fn parse_groups(spec: &str) -> Result<Vec<(BotStyle, usize)>, BotError> {
    let spec = spec.trim();
    if spec.is_empty() {
        return Ok(Vec::new());
    }
    spec.split(',')
        .map(|part| {
            let (name, n) = part
                .split_once(':')
                .ok_or_else(|| BotError(format!("grupo inválido (use nome:qtd): {part}")))?;
            let personality = BotStyle::parse(name)
                .ok_or_else(|| BotError(format!("estilo desconhecido: {name}")))?;
            let n: usize = n
                .trim()
                .parse()
                .map_err(|_| BotError(format!("qtd inválida em: {part}")))?;
            if n == 0 {
                return Err(BotError(format!("qtd zerada em: {part}")));
            }
            Ok((personality, n))
        })
        .collect()
}

/// Personalidades jogáveis. Cada uma mira a faixa de VPIP/PFR do selo de
/// mesmo nome no perfil público (passo 5b, 06/12/2026); nenhuma joga 0% ou
/// 100% de nada, e a diferença aparece na média de centenas de mãos.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Personality {
    /// Nit.
    Nit,
    /// Apertado-agressivo.
    Tag,
    /// Solto-agressivo.
    Lag,
    /// Pagador.
    Station,
    /// Maníaco.
    Maniac,
    /// Solto-passivo.
    LoosePassive,
    /// Tubarão.
    Shark,
}

impl Personality {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "nit" | "rock" => Some(Self::Nit),
            "tag" | "apertado_agressivo" => Some(Self::Tag),
            "lag" | "solto_agressivo" => Some(Self::Lag),
            "station" | "calling-station" | "calling_station" | "pagador" => Some(Self::Station),
            "maniac" | "maniaco" | "maníaco" => Some(Self::Maniac),
            "loose_passive" | "solto_passivo" | "fish" => Some(Self::LoosePassive),
            "shark" | "tubarao" | "tubarão" => Some(Self::Shark),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Nit => "nit",
            Self::Tag => "tag",
            Self::Lag => "lag",
            Self::Station => "station",
            Self::Maniac => "maniac",
            Self::LoosePassive => "loose_passive",
            Self::Shark => "shark",
        }
    }

    pub fn all() -> Vec<String> {
        [
            "nit",
            "tag",
            "lag",
            "station",
            "maniac",
            "loose_passive",
            "shark",
        ]
        .into_iter()
        .map(str::to_string)
        .collect()
    }
}

/// Perfil vivo de um bot: estilo + jitter individual + humor da sessão.
/// O jitter (±15, fixo por seed) separa bots iguais; o humor (±10, deriva
/// lenta com reversão à média) impede jogo engessado. Juntos alargam ou
/// estreitam as faixas do estilo em até 8%, sem tirar o bot da faixa do selo.
#[derive(Debug, Clone)]
pub struct BotProfile {
    pub style: BotStyle,
    jitter: i8,
    mood: i8,
    /// Mãos que ainda faltam do tilt depois de perder um pote grande.
    tilt_hands: u8,
    memory: strategy::HandMemory,
    /// Números do painel da mesa, os mesmos que qualquer jogador vê.
    reads: strategy::PanelReads,
}

impl BotProfile {
    pub fn new(style: impl Into<BotStyle>, seed: u64) -> Self {
        let mut rng = seed.max(1);
        let mut xorshift = move || {
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            rng
        };
        let jitter = (xorshift() % 31) as i8 - 15;
        Self {
            style: style.into(),
            jitter,
            mood: 0,
            tilt_hands: 0,
            memory: strategy::HandMemory::default(),
            reads: strategy::PanelReads::new(),
        }
    }

    pub fn personality(&self) -> Personality {
        self.style.personality
    }

    /// Deriva lenta do humor: ±1 por chamada com reversão à média.
    pub fn tick_mood(&mut self, rnd: &mut dyn FnMut() -> u64) {
        let roll = rnd() % 100;
        if roll < 8 {
            if self.mood > 0 {
                self.mood -= 1;
            } else if self.mood < 0 {
                self.mood += 1;
            } else if rnd().is_multiple_of(2) {
                self.mood = 1;
            } else {
                self.mood = -1;
            }
        }
        self.mood = self.mood.clamp(-10, 10);
    }

    /// Lê um estado da mesa: lembra quem aumentou e, com a característica
    /// de tilt, entra em tilt depois de perder 40 big blinds numa mão.
    fn observe(&mut self, state: &serde_json::Value, bot_id: &str) {
        let Some((before, now)) = self.memory.observe(state, bot_id) else {
            return;
        };
        self.tilt_hands = self.tilt_hands.saturating_sub(1);
        let big_blind = strategy::big_blind_of(state);
        if self.style.traits.tilts && before >= now.saturating_add(40 * big_blind) {
            self.tilt_hands = 12;
            self.mood = 10;
        }
    }

    /// Quanto as faixas do estilo alargam agora (1 = estilo puro).
    fn looseness(&self) -> f64 {
        let base = 1.0 + f64::from(i16::from(self.jitter) + i16::from(self.mood)) / 300.0;
        if self.tilt_hands > 0 {
            base * 1.5
        } else {
            base
        }
    }

    /// Rótulo p/ painel: `tag·loose`, `nit·steady`, `lag+tilt·tilt`...
    pub fn mood_label(&self) -> &'static str {
        if self.tilt_hands > 0 {
            "tilt"
        } else if self.mood > 3 {
            "loose"
        } else if self.mood < -3 {
            "tight"
        } else {
            "steady"
        }
    }

    pub fn label(&self) -> String {
        format!("{}·{}", self.style.label(), self.mood_label())
    }
}

/// Erro de negocio da frota (vira 4xx/500 no handler admin).
#[derive(Debug)]
pub struct BotError(pub String);

impl std::fmt::Display for BotError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

/// Dependencias que a frota precisa (sem carregar o AppState inteiro).
#[derive(Clone)]
pub struct BotEnv {
    pub db: sqlx::PgPool,
    pub active_tables: Arc<RwLock<HashMap<String, TableActorHandle>>>,
    pub tournaments: Arc<RwLock<HashMap<String, crate::tournament_store::TournamentStore>>>,
    pub jwt_secret: String,
    pub redis: Option<redis::aio::ConnectionManager>,
}

/// Um deploy ativo: N bots numa mesa.
#[derive(Debug, Clone)]
pub struct BotDeployment {
    pub table_id: String,
    pub table_name: String,
    pub strategy: String,
    pub variant: String,
    pub started_at: i64,
    pub hands_at_start: i64,
    pub bot_ids: Vec<String>,
    /// Personalidade por bot (padrão: lag). Ex.: "tag·loose" no painel.
    pub personalities: HashMap<String, String>,
}

/// Um deploy ativo num torneio: N bots inscritos que jogam nas 3 mesas.
/// Bots têm `sponsored_by` NULL: nunca pontuam nem geram rede — o fee deles
/// é 100% da casa. Play Money usa a banca PM; Jogo Real, a carteira real do
/// bot, abastecida pelo admin (1 bot por torneio real, por enquanto).
#[derive(Debug, Clone)]
pub struct BotTournamentDeployment {
    pub tournament_id: String,
    pub tournament_name: String,
    pub strategy: String,
    pub money_mode: String,
    pub started_at: i64,
    pub bot_ids: Vec<String>,
    /// Personalidade por bot (padrão: lag).
    pub personalities: HashMap<String, String>,
}

/// Estado da frota: deploys por mesa + tasks por (mesa, bot).
pub struct BotFleet {
    env: BotEnv,
    deployments: RwLock<HashMap<String, BotDeployment>>,
    tasks: RwLock<HashMap<(String, String), JoinHandle<()>>>,
    tournament_deployments: RwLock<HashMap<String, BotTournamentDeployment>>,
    tournament_tasks: RwLock<HashMap<(String, String), JoinHandle<()>>>,
}

/// Linha da tabela cash lida pelo ensure_actor: 9 colunas.
type BotTableRow = (
    String,
    i64,
    i64,
    i16,
    i64,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    String,
    Option<String>,
);

impl BotFleet {
    pub fn new(env: BotEnv) -> Arc<Self> {
        Arc::new(Self {
            env,
            deployments: RwLock::new(HashMap::new()),
            tasks: RwLock::new(HashMap::new()),
            tournament_deployments: RwLock::new(HashMap::new()),
            tournament_tasks: RwLock::new(HashMap::new()),
        })
    }

    /// Construtor p/ testes (pool preguiçoso, sem Redis, sem mesas).
    pub fn for_test() -> Arc<Self> {
        let db = sqlx::postgres::PgPoolOptions::new()
            .max_connections(1)
            .connect_lazy("postgres://localhost:5432/unused_test_db")
            .expect("URL de teste invalida");
        Self::new(BotEnv {
            db,
            active_tables: Arc::new(RwLock::new(HashMap::new())),
            tournaments: Arc::new(RwLock::new(HashMap::new())),
            jwt_secret: "test-secret".to_string(),
            redis: None,
        })
    }

    fn now_epoch() -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0)
    }

    // ─── Pool ───

    /// Cria as contas bot_001..072 que faltarem. Retorna (criadas, total).
    pub async fn ensure_pool(&self) -> Result<(i64, i64), BotError> {
        let mut created = 0i64;
        for n in 1..=BOT_POOL_SIZE {
            let username = format!("{BOT_NAME_PREFIX}{n:03}");
            let email = format!("{username}{BOT_EMAIL_DOMAIN}");
            let r = sqlx::query(
                "INSERT INTO users (username, email, password_hash, role, status, \
                 balance_pm_cash, balance_pm_mtt, is_bot, email_verified_at) \
                 VALUES ($1, $2, 'BOT_NO_LOGIN', 'player', 'active', $3, $3, TRUE, \
                 EXTRACT(epoch FROM now())::BIGINT) \
                 ON CONFLICT (username) DO NOTHING",
            )
            .bind(&username)
            .bind(&email)
            .bind(BOT_PM_BALANCE)
            .execute(&self.env.db)
            .await
            .map_err(|e| BotError(format!("pool insert: {e}")))?;
            created += r.rows_affected() as i64;
        }
        // Garante marca/banca só das contas criadas por esta rotina (e-mail
        // `@bots.local`, sem senha). Antes valia para qualquer nome `bot_*`, e
        // uma conta humana com esse nome virava bot (achado em 07/12/2026).
        sqlx::query(
            "UPDATE users SET is_bot = TRUE, status = 'active', \
             balance_pm_cash = GREATEST(balance_pm_cash, $1), ledger_reason = 'bot_top_up' \
             WHERE username LIKE 'bot\\_%' AND email LIKE $2 \
               AND password_hash = 'BOT_NO_LOGIN'",
        )
        .bind(BOT_PM_BALANCE)
        .bind(format!("%{BOT_EMAIL_DOMAIN}"))
        .execute(&self.env.db)
        .await
        .map_err(|e| BotError(format!("pool normalize: {e}")))?;
        load_house_bots(&self.env.db).await;
        let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE is_bot")
            .fetch_one(&self.env.db)
            .await
            .map_err(|e| BotError(format!("pool count: {e}")))?;
        Ok((created, total))
    }

    /// Bots livres (não destacados em nenhuma mesa nem torneio). Com
    /// `min_real`, só os que têm esse saldo real (mesa ou torneio de Jogo Real).
    pub async fn free_bots(
        &self,
        limit: i64,
        min_real: Option<i64>,
    ) -> Result<Vec<(String, String)>, BotError> {
        let busy: Vec<String> = {
            let deps = self.deployments.read().await;
            let tdeps = self.tournament_deployments.read().await;
            deps.values()
                .flat_map(|d| d.bot_ids.clone())
                .chain(tdeps.values().flat_map(|d| d.bot_ids.clone()))
                .collect()
        };
        let rows: Vec<(String, String)> = sqlx::query_as(
            "SELECT id::TEXT, username FROM users WHERE is_bot AND status = 'active' \
             AND ($2::BIGINT IS NULL OR balance_real >= $2) \
             ORDER BY username LIMIT $1",
        )
        .bind(limit + busy.len() as i64 + 8)
        .bind(min_real)
        .fetch_all(&self.env.db)
        .await
        .map_err(|e| BotError(format!("free bots: {e}")))?;
        let busy_set: std::collections::HashSet<String> = busy.into_iter().collect();
        Ok(rows
            .into_iter()
            .filter(|(id, _)| !busy_set.contains(id))
            .take(limit as usize)
            .collect())
    }

    // ─── Deploy ───

    /// Liga `count` bots na mesa (buy-in = min da mesa). Jogo Real: 1 bot,
    /// pago pela carteira real dele.
    /// `groups` distribui personalidades na ordem dos sentados; vazio = tudo Lag.
    pub async fn start(
        self: &Arc<Self>,
        table_id: &str,
        count: usize,
        strategy: &str,
        groups: &[(BotStyle, usize)],
    ) -> Result<BotDeployment, BotError> {
        if strategy != STRATEGY_LAG_V2 {
            return Err(BotError(format!("estrategia desconhecida: {strategy}")));
        }
        if count == 0 || count > 9 {
            return Err(BotError("count deve ser 1..9".to_string()));
        }
        if self.deployments.read().await.contains_key(table_id) {
            return Err(BotError(
                "mesa ja tem deploy de bots (pare antes)".to_string(),
            ));
        }
        let table_id_uuid = uuid::Uuid::parse_str(table_id)
            .map_err(|_| BotError("table_id invalido".to_string()))?;

        // Mesa cash aberta e pública, de Play Money ou de Jogo Real.
        let row: Option<(String, i64, i64, i16, String, String)> = sqlx::query_as(
            "SELECT name, big_blind, min_buy_in, max_players, \
             COALESCE(poker_variant, 'holdem'), COALESCE(money_mode, 'play') \
             FROM tables WHERE id = $1 AND visibility = 'public' AND status = 'OPEN' \
             AND game_type = 'cash'",
        )
        .bind(table_id_uuid)
        .fetch_optional(&self.env.db)
        .await
        .map_err(|e| BotError(format!("mesa: {e}")))?;
        let Some((table_name, bb, min_buy_in, max_players, variant, money_mode)) = row else {
            return Err(BotError("mesa cash indisponivel".to_string()));
        };
        let real = money_mode == "real";
        if real {
            check_real_table_bot_slot(count, self.bots_seated(table_id_uuid).await?)?;
        }
        if !SUPPORTED_VARIANTS.contains(&variant.as_str()) {
            return Err(BotError(format!(
                "variante sem suporte na frota: {variant}"
            )));
        }
        if bb <= 0 || min_buy_in <= 0 {
            return Err(BotError("config de blinds/buy-in invalida".to_string()));
        }

        let occupied: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM cash_game_seats WHERE table_id = $1 AND status = 'ACTIVE'",
        )
        .bind(table_id_uuid)
        .fetch_one(&self.env.db)
        .await
        .map_err(|e| BotError(format!("assentos: {e}")))?;
        let free_seats = (max_players as i64 - occupied).max(0) as usize;
        if count > free_seats {
            return Err(BotError(format!(
                "so ha {free_seats} assentos livres (ocupados: {occupied})"
            )));
        }

        // No Jogo Real o bot paga com a própria carteira: só sai quem tem saldo.
        let bots = self
            .free_bots(count as i64, real.then_some(min_buy_in))
            .await?;
        if bots.len() < count {
            return Err(BotError(if real {
                "nenhum bot livre tem saldo real para o buy-in; repasse saldo antes".to_string()
            } else {
                format!(
                    "so ha {} bots livres no elenco de {BOT_POOL_SIZE}",
                    bots.len()
                )
            }));
        }
        let profiles = expand_groups(groups, count)?;

        let handle = self.ensure_actor(table_id).await?;
        let buy_in = min_buy_in as u64;
        let mut seated = Vec::new();
        let mut personalities = HashMap::new();
        for (index, (bot_id, bot_name)) in bots.into_iter().enumerate() {
            let personality = profiles
                .get(index)
                .copied()
                .unwrap_or(BotStyle::from(Personality::Lag));
            // O assento é o gravado no banco: o ator não conhece quem reservou
            // lugar e ainda não abriu a mesa (31/12/2026).
            let seat = match self.seat_bot(table_id_uuid, &bot_id, buy_in, None).await? {
                Some(seat) => seat,
                None => sqlx::query_scalar(
                    "SELECT seat FROM cash_game_seats \
                     WHERE table_id = $1 AND user_id = $2::uuid AND status = 'ACTIVE'",
                )
                .bind(table_id_uuid)
                .bind(&bot_id)
                .fetch_one(&self.env.db)
                .await
                .map_err(|e| BotError(format!("assento do bot: {e}")))?,
            };
            let (tx, rx) = tokio::sync::oneshot::channel();
            handle
                .tx_cmd
                .send(PlayerCommand::Sit {
                    player_id: bot_id.clone(),
                    username: bot_name.clone(),
                    seat: usize::try_from(seat).ok(),
                    chips: buy_in,
                    respond_to: tx,
                })
                .await
                .map_err(|_| BotError("ator indisponivel (Sit)".to_string()))?;
            rx.await
                .map_err(|_| BotError("ator nao respondeu ao Sit".to_string()))?;
            // Task jogadora (perfil próprio por bot).
            let task = tokio::spawn(bot_loop(
                Arc::clone(self),
                handle.clone(),
                bot_id.clone(),
                bot_name.clone(),
                table_id.to_string(),
                variant.clone(),
                personality,
            ));
            self.tasks
                .write()
                .await
                .insert((table_id.to_string(), bot_id.clone()), task);
            personalities.insert(bot_id.clone(), personality.label());
            seated.push(bot_id);
        }

        let hands_at_start: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM hand_history WHERE table_id = $1")
                .bind(table_id_uuid)
                .fetch_one(&self.env.db)
                .await
                .unwrap_or(0);
        let dep = BotDeployment {
            table_id: table_id.to_string(),
            table_name,
            strategy: strategy.to_string(),
            variant: variant.clone(),
            started_at: Self::now_epoch(),
            hands_at_start,
            bot_ids: seated,
            personalities,
        };
        self.deployments
            .write()
            .await
            .insert(table_id.to_string(), dep.clone());
        Ok(dep)
    }

    /// Para o deploy da mesa: fold imediato (sitting=false), cashout e baixa.
    /// Retorna fichas devolvidas a wallets.
    pub async fn stop(&self, table_id: &str) -> Result<i64, BotError> {
        let dep = self
            .deployments
            .write()
            .await
            .remove(table_id)
            .ok_or_else(|| BotError("mesa sem deploy de bots".to_string()))?;
        let table_uuid = uuid::Uuid::parse_str(table_id)
            .map_err(|_| BotError("table_id invalido".to_string()))?;

        // 1. Aborta tasks + tira do jogo (fold imediato na proxima vez).
        {
            let mut tasks = self.tasks.write().await;
            for bot_id in &dep.bot_ids {
                if let Some(h) = tasks.remove(&(table_id.to_string(), bot_id.clone())) {
                    h.abort();
                }
            }
        }
        if let Some(handle) = self.env.active_tables.read().await.get(table_id).cloned() {
            for bot_id in &dep.bot_ids {
                let _ = handle
                    .tx_cmd
                    .send(PlayerCommand::SetSitting {
                        player_id: bot_id.clone(),
                        sitting: false,
                    })
                    .await;
            }
            // 2. Cashout com retry (falha enquanto a mao corre).
            for bot_id in &dep.bot_ids {
                for _ in 0..40 {
                    let (tx, rx) = tokio::sync::oneshot::channel();
                    let sent = handle
                        .tx_cmd
                        .send(PlayerCommand::CashOut {
                            player_id: bot_id.clone(),
                            respond_to: tx,
                        })
                        .await
                        .is_ok();
                    if !sent {
                        break; // ator morto: vai direto p/ baixa contabil
                    }
                    match rx.await {
                        // Entre maos: fichas (ou ausencia) confirmadas.
                        Ok(Ok(_)) | Err(_) => break,
                        // Mao em andamento: espera a proxima janela.
                        Ok(Err(_)) => tokio::time::sleep(Duration::from_secs(3)).await,
                    }
                }
                // 3. Baixa contabil: devolve ao wallet o que o ator (ou a mesa) tem.
                let actor_chips = None;
                let _ = crate::cash_seats::persist_cash_out_seat(
                    &self.env.db,
                    table_uuid,
                    bot_id,
                    actor_chips,
                )
                .await;
            }
        }
        // Soma devolvida nesta parada (assentos que acabaram de sair).
        let refunded: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(s.chips)::BIGINT, 0) FROM cash_game_seats s \
             JOIN users u ON u.id = s.user_id \
             WHERE s.table_id = $1 AND s.status = 'CASHED_OUT' AND u.is_bot",
        )
        .bind(table_uuid)
        .fetch_one(&self.env.db)
        .await
        .unwrap_or(0);
        Ok(refunded)
    }

    pub async fn status(&self) -> Vec<BotDeployment> {
        self.deployments.read().await.values().cloned().collect()
    }

    pub async fn tournament_status(&self) -> Vec<BotTournamentDeployment> {
        self.tournament_deployments
            .read()
            .await
            .values()
            .cloned()
            .collect()
    }

    // ─── Torneios ───

    /// Inscreve `count` bots no torneio e liga o supervisor que
    /// os coloca para jogar nas 3 mesas quando houver ator vivo.
    pub async fn start_tournament(
        self: &Arc<Self>,
        tournament_id: &str,
        count: usize,
        strategy: &str,
        groups: &[(BotStyle, usize)],
    ) -> Result<BotTournamentDeployment, BotError> {
        if strategy != STRATEGY_LAG_V2 {
            return Err(BotError(format!("estrategia desconhecida: {strategy}")));
        }
        if count == 0 || count > BOT_POOL_SIZE as usize {
            return Err(BotError("count deve ser 1..72".to_string()));
        }
        if strategy != STRATEGY_LAG_V2 {
            return Err(BotError(format!("estrategia desconhecida: {strategy}")));
        }
        if count == 0 || count > BOT_POOL_SIZE as usize {
            return Err(BotError("count deve ser 1..72".to_string()));
        }
        if self
            .tournament_deployments
            .read()
            .await
            .contains_key(tournament_id)
        {
            return Err(BotError(
                "torneio ja tem deploy de bots (pare antes)".to_string(),
            ));
        }
        let (tname, mode, buy_in) = {
            let t = self.env.tournaments.read().await;
            let store = t
                .get(tournament_id)
                .ok_or_else(|| BotError("torneio nao encontrado".to_string()))?;
            (
                store.state.config.name.clone(),
                store.money_mode.clone(),
                store.state.config.buy_in,
            )
        };
        if mode.eq_ignore_ascii_case("real") {
            check_real_tournament_bots(count, buy_in)?;
        }
        let free = {
            let deps = self.deployments.read().await;
            let tdeps = self.tournament_deployments.read().await;
            let mut busy = std::collections::HashSet::new();
            for d in deps.values() {
                busy.extend(d.bot_ids.iter().cloned());
            }
            for d in tdeps.values() {
                busy.extend(d.bot_ids.iter().cloned());
            }
            let rows: Vec<(String, String)> = sqlx::query_as(
                "SELECT id::TEXT, username FROM users WHERE is_bot AND status = 'active' \
                 ORDER BY username LIMIT $1",
            )
            .bind(count as i64 + busy.len() as i64 + 8)
            .fetch_all(&self.env.db)
            .await
            .map_err(|e| BotError(format!("free bots: {e}")))?;
            rows.into_iter()
                .filter(|(id, _)| !busy.contains(id))
                .take(count)
                .collect::<Vec<_>>()
        };
        if free.len() < count {
            return Err(BotError(format!(
                "so ha {} bots livres no elenco de {BOT_POOL_SIZE}",
                free.len()
            )));
        }
        let profiles = expand_groups(groups, count)?;
        let mut seated = Vec::new();
        let mut personalities = HashMap::new();
        let mut profile_iter = profiles.into_iter();
        for (bot_id, bot_name) in free {
            let Some(personality) = profile_iter.next() else {
                break;
            };
            match self
                .register_bot_in_tournament(tournament_id, &bot_id, &bot_name)
                .await
            {
                Ok(()) => {
                    personalities.insert(bot_id.clone(), personality.label());
                    seated.push(bot_id);
                }
                Err(e) => {
                    tracing::warn!(bot = %bot_name, "bot pulado no MTT: {e}");
                    continue;
                }
            }
            if seated.len() >= count {
                break;
            }
        }
        if seated.is_empty() {
            return Err(BotError("nenhum bot conseguiu se inscrever".to_string()));
        }
        let dep = BotTournamentDeployment {
            tournament_id: tournament_id.to_string(),
            tournament_name: tname,
            strategy: strategy.to_string(),
            money_mode: mode,
            started_at: Self::now_epoch(),
            bot_ids: seated,
            personalities,
        };
        self.tournament_deployments
            .write()
            .await
            .insert(tournament_id.to_string(), dep.clone());
        // Supervisor: mantém um loop de jogo por bot sentado.
        let fleet = Arc::clone(self);
        let tid = tournament_id.to_string();
        tokio::spawn(async move {
            fleet.supervise_tournament(tid).await;
        });
        Ok(dep)
    }

    /// Para o deploy do torneio: aborta tasks e coloca os bots em sit-out
    /// (fichas seguem no torneio até blindar/eliminar — MTT não tem cash-out).
    /// Retorna quantos bots foram desligados.
    pub async fn stop_tournament(&self, tournament_id: &str) -> Result<usize, BotError> {
        let dep = self
            .tournament_deployments
            .write()
            .await
            .remove(tournament_id)
            .ok_or_else(|| BotError("torneio sem deploy de bots".to_string()))?;
        {
            let mut tasks = self.tournament_tasks.write().await;
            for bot_id in &dep.bot_ids {
                if let Some(h) = tasks.remove(&(tournament_id.to_string(), bot_id.clone())) {
                    h.abort();
                }
            }
        }
        // Sit-out nas mesas vivas (best effort).
        let tables: Vec<String> = {
            let t = self.env.tournaments.read().await;
            t.get(tournament_id)
                .map(|s| s.live_table_ids.clone())
                .unwrap_or_default()
        };
        let active = self.env.active_tables.read().await;
        for table_id in tables {
            if let Some(handle) = active.get(&table_id) {
                for bot_id in &dep.bot_ids {
                    let _ = handle
                        .tx_cmd
                        .send(PlayerCommand::SetSitting {
                            player_id: bot_id.clone(),
                            sitting: false,
                        })
                        .await;
                }
            }
        }
        Ok(dep.bot_ids.len())
    }

    /// Inscreve um bot via fluxo interno (sem JWT): engine + débito buy-in e
    /// fee na banca PM + ledger de fee + linha em tournament_players.
    async fn register_bot_in_tournament(
        &self,
        tournament_id: &str,
        bot_id: &str,
        bot_name: &str,
    ) -> Result<(), BotError> {
        use poker_engine::tournament_engine as engine;
        // Snapshot p/ desfazer no motor se o banco falhar.
        let (buy_in, starting_stack, snapshot, real) = {
            let mut t = self.env.tournaments.write().await;
            let store = t
                .get_mut(tournament_id)
                .ok_or_else(|| BotError("torneio sumiu".to_string()))?;
            let real = store.money_mode.eq_ignore_ascii_case("real");
            let snapshot = (
                store.state.total_buyins,
                store.state.total_fees,
                store.state.prize_pool,
                store.state.players_remaining,
            );
            engine::register_player(&mut store.state, bot_id, bot_name)
                .map_err(|e| BotError(format!("inscricao: {e}")))?;
            (
                store.state.config.buy_in,
                store.state.config.starting_stack,
                snapshot,
                real,
            )
        };
        let fee = engine::entry_fee_cents(buy_in);
        let mut tx = self
            .env
            .db
            .begin()
            .await
            .map_err(|e| BotError(format!("tx: {e}")))?;
        if buy_in > 0 {
            let buy_in_i =
                i64::try_from(buy_in).map_err(|_| BotError("buy-in invalido".to_string()))?;
            if let Err(e) = debit_bot_entry(
                &mut tx,
                bot_id,
                buy_in_i,
                crate::wallet::LedgerReason::TournamentBuyIn,
                tournament_id,
                real,
            )
            .await
            {
                rollback_bot_registration(&self.env.tournaments, tournament_id, bot_id, snapshot)
                    .await;
                return Err(BotError(format!("debito buy-in: {e:?}")));
            }
        }
        if fee > 0 {
            let fee_i = i64::try_from(fee).map_err(|_| BotError("fee invalido".to_string()))?;
            if let Err(e) = debit_bot_entry(
                &mut tx,
                bot_id,
                fee_i,
                crate::wallet::LedgerReason::TournamentFee,
                tournament_id,
                real,
            )
            .await
            {
                rollback_bot_registration(&self.env.tournaments, tournament_id, bot_id, snapshot)
                    .await;
                return Err(BotError(format!("debito fee: {e:?}")));
            }
            let payer = uuid::Uuid::parse_str(bot_id)
                .map_err(|_| BotError("bot id invalido".to_string()))?;
            let source_reference_id = uuid::Uuid::parse_str(tournament_id)
                .map_err(|_| BotError("torneio invalido".to_string()))?;
            if let Err(e) = crate::estrutura::distribute_fee(
                &mut tx,
                payer,
                fee_i,
                source_reference_id,
                if real { "real" } else { "play" },
            )
            .await
            {
                rollback_bot_registration(&self.env.tournaments, tournament_id, bot_id, snapshot)
                    .await;
                return Err(BotError(format!("split fee: {e}")));
            }
        }
        if let Err(e) = sqlx::query(
            "INSERT INTO tournament_players (tournament_id, player_id, player_name, stack, registered_at) \
             VALUES ($1::uuid, $2, $3, $4, EXTRACT(EPOCH FROM NOW())::BIGINT) \
             ON CONFLICT (tournament_id, player_id) DO NOTHING",
        )
        .bind(tournament_id)
        .bind(bot_id)
        .bind(bot_name)
        .bind(starting_stack as i64)
        .execute(&mut *tx)
        .await
        {
            rollback_bot_registration(&self.env.tournaments, tournament_id, bot_id, snapshot).await;
            return Err(BotError(format!("tournament_players: {e}")));
        }
        // Espelha contadores do motor na linha do torneio.
        {
            let t = self.env.tournaments.read().await;
            if let Some(store) = t.get(tournament_id) {
                if let Err(e) = sqlx::query(
                    "UPDATE tournaments SET prize_pool = $2, players_remaining = $3, total_buyins = $4, total_fees = $5 WHERE id = $1::uuid",
                )
                .bind(tournament_id)
                .bind(store.state.prize_pool as i64)
                .bind(store.state.players_remaining as i32)
                .bind(store.state.players.len() as i32)
                .bind(store.state.total_fees as i64)
                .execute(&mut *tx)
                .await
                {
                    rollback_bot_registration(&self.env.tournaments, tournament_id, bot_id, snapshot).await;
                    return Err(BotError(format!("contadores: {e}")));
                }
            }
        }
        tx.commit()
            .await
            .map_err(|e| BotError(format!("commit: {e}")))?;
        Ok(())
    }

    async fn supervise_tournament(self: Arc<Self>, tournament_id: String) {
        let mut interval = tokio::time::interval(tokio::time::Duration::from_secs(5));
        loop {
            interval.tick().await;
            let bots = match self.tournament_deployments.read().await.get(&tournament_id) {
                Some(dep) => dep
                    .bot_ids
                    .iter()
                    .map(|bot_id| {
                        let personality = dep
                            .personalities
                            .get(bot_id)
                            .and_then(|s| BotStyle::parse(s))
                            .unwrap_or(BotStyle::from(Personality::Lag));
                        (bot_id.clone(), personality)
                    })
                    .collect::<Vec<_>>(),
                None => return, // deploy removido: encerra.
            };
            // Torneio fora do ar: encerra o supervisor (assentos viram blind-out).
            let alive = {
                let t = self.env.tournaments.read().await;
                t.get(&tournament_id).is_some_and(|s| {
                    matches!(
                        s.state.status,
                        poker_engine::tournament_engine::TournamentStatus::Registering
                            | poker_engine::tournament_engine::TournamentStatus::Running
                            | poker_engine::tournament_engine::TournamentStatus::Paused
                    )
                })
            };
            if !alive {
                let mut tasks = self.tournament_tasks.write().await;
                for (bot_id, _) in &bots {
                    if let Some(h) = tasks.remove(&(tournament_id.clone(), bot_id.clone())) {
                        h.abort();
                    }
                }
                return;
            }
            for (bot_id, personality) in bots {
                let key = (tournament_id.clone(), bot_id.clone());
                if self.tournament_tasks.read().await.contains_key(&key) {
                    continue;
                }
                // Só liga loop p/ bot com assento ACTIVE.
                let seated: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM tournament_seats WHERE tournament_id = $1::uuid AND player_id = $2 AND status = 'ACTIVE')",
                )
                .bind(&tournament_id)
                .bind(&bot_id)
                .fetch_one(&self.env.db)
                .await
                .unwrap_or(false);
                if !seated {
                    continue;
                }
                let fleet = Arc::clone(&self);
                let tid = tournament_id.clone();
                let handle = tokio::spawn(async move {
                    fleet.bot_tournament_loop(tid, bot_id, personality).await;
                });
                self.tournament_tasks.write().await.insert(key, handle);
            }
        }
    }

    /// Loop de jogo do bot no torneio: resolve a mesa viva atual a cada
    /// iteração (sobrevive a rebalance/consolidação) e joga lag_v2 com o
    /// perfil vivo da personalidade. Sai quando o deploy acaba, o bot
    /// elimina ou o torneio fecha.
    async fn bot_tournament_loop(
        self: Arc<Self>,
        tournament_id: String,
        bot_id: String,
        personality: BotStyle,
    ) {
        let seed = (std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0x9E3779B9)
            ^ bot_id.len() as u64
            ^ 0x85EBCA6B)
            .max(1);
        let mut profile = BotProfile::new(personality, seed);
        let mut rng = seed;
        let mut rnd = move || {
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            rng
        };
        let mut last_table = String::new();
        let mut rx_opt: Option<tokio::sync::broadcast::Receiver<serde_json::Value>> = None;
        let mut last_sig: Option<DecisionSig> = None;
        let mut reads_at: Option<std::time::Instant> = None;
        loop {
            // Deploy removido? Sai.
            let deployed = self
                .tournament_deployments
                .read()
                .await
                .get(&tournament_id)
                .is_some_and(|d| d.bot_ids.iter().any(|b| b == &bot_id));
            if !deployed {
                return;
            }
            // Mesa viva atual do bot + variante vigente.
            let table_id: Option<String> = sqlx::query_as(
                "SELECT s.table_id::text FROM tournament_seats s \
                 WHERE s.tournament_id = $1::uuid AND s.player_id = $2 AND s.status = 'ACTIVE'",
            )
            .bind(&tournament_id)
            .bind(&bot_id)
            .fetch_optional(&self.env.db)
            .await
            .unwrap_or(None)
            .map(|(table_id,)| table_id);
            let variant = {
                let t = self.env.tournaments.read().await;
                t.get(&tournament_id)
                    .map(|s| s.active_poker_variant().to_string())
                    .unwrap_or_else(|| "holdem".to_string())
            };
            let Some(table_id) = table_id else {
                // Sem assento: eliminado ou torneio fechado.
                return;
            };
            if table_id != last_table {
                let handle = self.env.active_tables.read().await.get(&table_id).cloned();
                match handle {
                    Some(h) => {
                        rx_opt = Some(h.tx_broadcast.subscribe());
                        last_table = table_id.clone();
                        last_sig = None;
                        reads_at = None;
                    }
                    None => {
                        tokio::time::sleep(tokio::time::Duration::from_secs(2)).await;
                        continue;
                    }
                }
            }
            let rx = match rx_opt.as_mut() {
                Some(rx) => rx,
                None => {
                    tokio::time::sleep(tokio::time::Duration::from_secs(2)).await;
                    continue;
                }
            };
            let msg = match rx.recv().await {
                Ok(m) => bot_view(m, &bot_id),
                Err(_) => {
                    last_table.clear();
                    rx_opt = None;
                    continue;
                }
            };
            if msg.get("type").and_then(|v| v.as_str()) != Some("table_state") {
                continue;
            }
            if reads_at.is_none_or(|at| at.elapsed() >= PANEL_REFRESH) {
                reads_at = Some(std::time::Instant::now());
                if let Some(reads) = self.panel_reads(&table_id, &bot_id).await {
                    profile.reads = reads;
                }
            }
            profile.tick_mood(&mut rnd);
            let Some((action, amount)) =
                decide_for(&msg, &bot_id, &variant, &mut profile, &mut rnd)
            else {
                continue;
            };
            let sig_src = decision_sig(&msg, &bot_id);
            if sig_src.is_some() && sig_src == last_sig {
                continue;
            }
            tokio::time::sleep(tokio::time::Duration::from_millis(400 + rnd() % 1100)).await;
            // Re-resolve o ator (pode ter mudado de mesa no intervalo).
            let goes: Option<tokio::sync::mpsc::Sender<PlayerCommand>> = self
                .env
                .active_tables
                .read()
                .await
                .get(&table_id)
                .map(|h| h.tx_cmd.clone());
            if let Some(tx) = goes {
                let _ = tx
                    .send(PlayerCommand::Action {
                        player_id: bot_id.clone(),
                        action,
                        amount,
                    })
                    .await;
            }
            last_sig = sig_src;
        }
    }

    // ─── Internos ───

    /// Replica o essencial do join (bots tem banca propria, sem reset diario).
    /// `preferred_seat`: assento que o bot quer de volta (recompra), se livre.
    /// Devolve o assento gravado; `None` quando o bot ja estava sentado.
    async fn seat_bot(
        &self,
        table_id: uuid::Uuid,
        bot_id: &str,
        buy_in: u64,
        preferred_seat: Option<i16>,
    ) -> Result<Option<i16>, BotError> {
        let mut tx = self
            .env
            .db
            .begin()
            .await
            .map_err(|e| BotError(format!("tx: {e}")))?;
        let t: Option<(i16, String, String, String)> = sqlx::query_as(
            "SELECT max_players, status, visibility, COALESCE(money_mode, 'play') \
             FROM tables WHERE id = $1 FOR UPDATE",
        )
        .bind(table_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| BotError(format!("lock mesa: {e}")))?;
        let Some((max_players, status, visibility, money_mode)) = t else {
            return Err(BotError("mesa sumiu".to_string()));
        };
        let real = money_mode == "real";
        if status != "OPEN" || visibility != "public" {
            return Err(BotError("mesa fechou no meio do deploy".to_string()));
        }
        // Idempotente: bot ja sentado volta sem novo debito.
        let existing: Option<(i16, i64)> = sqlx::query_as(
            "SELECT seat, chips FROM cash_game_seats \
             WHERE table_id = $1 AND user_id = $2::uuid AND status = 'ACTIVE' FOR UPDATE",
        )
        .bind(table_id)
        .bind(bot_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| BotError(format!("seat existente: {e}")))?;
        if existing.is_some() {
            tx.commit()
                .await
                .map_err(|e| BotError(format!("commit: {e}")))?;
            return Ok(None);
        }
        let occupied: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM cash_game_seats WHERE table_id = $1 AND status = 'ACTIVE'",
        )
        .bind(table_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| BotError(format!("conta assentos: {e}")))?;
        if occupied >= max_players as i64 {
            return Err(BotError("mesa lotou no meio do deploy".to_string()));
        }
        let seat: Option<i16> = sqlx::query_scalar(
            "SELECT s::INT2 FROM generate_series(0, $1) s WHERE NOT EXISTS ( \
                 SELECT 1 FROM cash_game_seats \
                 WHERE table_id = $2 AND seat = s AND status = 'ACTIVE') \
             ORDER BY (s = $3) DESC, s LIMIT 1",
        )
        .bind(max_players - 1)
        .bind(table_id)
        .bind(preferred_seat.unwrap_or(-1))
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| BotError(format!("assento livre: {e}")))?;
        let Some(seat) = seat else {
            return Err(BotError("sem assento livre".to_string()));
        };
        if real {
            // Jogo Real: no máximo 1 bot por mesa, conferido com a mesa travada.
            let others: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM cash_game_seats s JOIN users u ON u.id = s.user_id \
                 WHERE s.table_id = $1 AND s.status = 'ACTIVE' AND u.is_bot",
            )
            .bind(table_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| BotError(format!("bots na mesa: {e}")))?;
            check_real_table_bot_slot(1, others)?;
            // Paga com a carteira real dele, que só o admin abastece.
            crate::wallet::debit_house_bot_real(
                &mut *tx,
                bot_id,
                buy_in as i64,
                crate::wallet::LedgerReason::CashBuyIn,
                Some(&table_id.to_string()),
            )
            .await
            .map_err(|_| BotError("saldo real do bot nao cobre o buy-in".to_string()))?;
        } else {
            // Play Money: garante banca e debita.
            sqlx::query(
                "UPDATE users SET balance_pm_cash = GREATEST(balance_pm_cash, $2), \
                 ledger_reason = 'bot_top_up' WHERE id = $1::uuid",
            )
            .bind(bot_id)
            .bind(BOT_PM_BALANCE)
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError(format!("banca: {e}")))?;
            let debited = sqlx::query(
                "UPDATE users SET balance_pm_cash = balance_pm_cash - $2, \
                 ledger_reason = 'cash_buy_in' \
                 WHERE id = $1::uuid AND balance_pm_cash >= $2",
            )
            .bind(bot_id)
            .bind(buy_in as i64)
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError(format!("debito: {e}")))?;
            if debited.rows_affected() != 1 {
                return Err(BotError("saldo insuficiente do bot".to_string()));
            }
        }
        let wallet_kind = if real {
            crate::wallet::WalletKind::Real
        } else {
            crate::wallet::WalletKind::PmCash
        };
        let seat_id: uuid::Uuid = sqlx::query_scalar(
            "INSERT INTO cash_game_seats (table_id, user_id, seat, chips, buy_in, wallet_kind) \
             VALUES ($1, $2::uuid, $3, $4, $4, $5) RETURNING id",
        )
        .bind(table_id)
        .bind(bot_id)
        .bind(seat)
        .bind(buy_in as i64)
        .bind(wallet_kind.seat_label())
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| BotError(format!("insert seat: {e}")))?;
        sqlx::query(
            "INSERT INTO cash_game_ledger (user_id, table_id, seat_id, entry_type, amount) \
             VALUES ($1::uuid, $2, $3, 'BUY_IN', $4)",
        )
        .bind(bot_id)
        .bind(table_id)
        .bind(seat_id)
        .bind(buy_in as i64)
        .execute(&mut *tx)
        .await
        .map_err(|e| BotError(format!("ledger: {e}")))?;
        tx.commit()
            .await
            .map_err(|e| BotError(format!("commit: {e}")))?;
        Ok(Some(seat))
    }

    /// Bot sem fichas na mesa cash recompra como um jogador: sai do assento
    /// entre as maos (com 0 fichas nao ha credito), paga o buy-in minimo da
    /// mesa com a banca dele e senta de novo no mesmo lugar. Sem isso a mesa de
    /// bots esvaziava em minutos. `Ok(true)` = sentou de novo; `Ok(false)` =
    /// ainda nao dava (mao em andamento) ou nao precisava; `Err` = ficou fora.
    async fn rebuy_busted_bot(
        &self,
        handle: &TableActorHandle,
        table_id: &str,
        bot_id: &str,
        bot_name: &str,
        actor_seat: usize,
    ) -> Result<bool, BotError> {
        let table_uuid = uuid::Uuid::parse_str(table_id)
            .map_err(|_| BotError("table_id invalido".to_string()))?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        handle
            .tx_cmd
            .send(PlayerCommand::CashOut {
                player_id: bot_id.to_string(),
                respond_to: tx,
            })
            .await
            .map_err(|_| BotError("ator indisponivel (CashOut)".to_string()))?;
        let chips = match rx.await {
            Ok(Ok(Some(chips))) => chips,
            // Fora do ator: nada a recomprar.
            Ok(Ok(None)) => return Ok(false),
            // Mao em andamento (bot all-in): tenta no proximo estado.
            Ok(Err(_)) => return Ok(false),
            Err(_) => return Err(BotError("ator nao respondeu ao CashOut".to_string())),
        };
        if chips > 0 {
            // Ganhou o all-in entre o estado lido e a saida: volta com o que
            // tem; o assento no banco segue o mesmo.
            self.sit_back(handle, bot_id, bot_name, actor_seat, chips)
                .await?;
            return Ok(false);
        }
        crate::cash_seats::persist_cash_out_seat(&self.env.db, table_uuid, bot_id, Some(0))
            .await
            .map_err(|e| BotError(format!("baixa do assento: {e}")))?;
        // Recompra no Jogo Real sai da carteira do bot (`seat_bot`); sem saldo,
        // o bot sai da mesa como qualquer jogador.
        let buy_in: Option<i64> =
            sqlx::query_scalar("SELECT min_buy_in FROM tables WHERE id = $1 AND status = 'OPEN'")
                .bind(table_uuid)
                .fetch_optional(&self.env.db)
                .await
                .map_err(|e| BotError(format!("buy-in da mesa: {e}")))?;
        let Some(buy_in) = buy_in.filter(|value| *value > 0) else {
            return Err(BotError("mesa fechou ou sem buy-in".to_string()));
        };
        let buy_in = buy_in as u64;
        if self
            .seat_bot(table_uuid, bot_id, buy_in, i16::try_from(actor_seat).ok())
            .await?
            .is_none()
        {
            return Err(BotError("assento do bot seguiu ativo no banco".to_string()));
        }
        self.sit_back(handle, bot_id, bot_name, actor_seat, buy_in)
            .await?;
        Ok(true)
    }

    /// Senta o bot de volta no ator, no mesmo lugar.
    async fn sit_back(
        &self,
        handle: &TableActorHandle,
        bot_id: &str,
        bot_name: &str,
        actor_seat: usize,
        chips: u64,
    ) -> Result<(), BotError> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        handle
            .tx_cmd
            .send(PlayerCommand::Sit {
                player_id: bot_id.to_string(),
                username: bot_name.to_string(),
                seat: Some(actor_seat),
                chips,
                respond_to: tx,
            })
            .await
            .map_err(|_| BotError("ator indisponivel (Sit)".to_string()))?;
        rx.await
            .map_err(|_| BotError("ator nao respondeu ao Sit".to_string()))?;
        Ok(())
    }

    /// Mesa de Jogo Real?
    async fn table_is_real(&self, table_id: &str) -> bool {
        let Ok(id) = uuid::Uuid::parse_str(table_id) else {
            return false;
        };
        sqlx::query_scalar::<_, bool>(
            "SELECT COALESCE(money_mode, 'play') = 'real' FROM tables WHERE id = $1",
        )
        .bind(id)
        .fetch_optional(&self.env.db)
        .await
        .ok()
        .flatten()
        .unwrap_or(false)
    }

    /// A mesa está cheia e há um jogador humano na fila de espera?
    ///
    /// Com lugar livre, quem espera senta direto, e o bot não precisa sair.
    /// A fila não expira sozinha: sem a condição de mesa cheia, um pedido
    /// antigo tiraria o bot da mesa depois de cada mão.
    async fn human_waiting(&self, table_id: &str) -> bool {
        let Ok(id) = uuid::Uuid::parse_str(table_id) else {
            return false;
        };
        sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM table_waitlist w JOIN users u ON u.id = w.user_id \
             WHERE w.table_id = $1 AND NOT u.is_bot) \
             AND (SELECT COUNT(*) FROM cash_game_seats s WHERE s.table_id = $1 AND s.status = 'ACTIVE') \
                 >= (SELECT t.max_players FROM tables t WHERE t.id = $1)",
        )
        .bind(id)
        .fetch_one(&self.env.db)
        .await
        .unwrap_or(false)
    }

    /// Bots sentados agora numa mesa cash.
    async fn bots_seated(&self, table_id: uuid::Uuid) -> Result<i64, BotError> {
        sqlx::query_scalar(
            "SELECT COUNT(*) FROM cash_game_seats s JOIN users u ON u.id = s.user_id \
             WHERE s.table_id = $1 AND s.status = 'ACTIVE' AND u.is_bot",
        )
        .bind(table_id)
        .fetch_one(&self.env.db)
        .await
        .map_err(|e| BotError(format!("bots na mesa: {e}")))
    }

    /// Lê o painel da mesa como qualquer jogador sentado (`/profiles`): só os
    /// números que todos veem. `None` quando o bot não está sentado nela.
    async fn panel_reads(&self, table_id: &str, bot_id: &str) -> Option<strategy::PanelReads> {
        let table_uuid = uuid::Uuid::parse_str(table_id).ok()?;
        let panel = crate::player_profile::table_panel(&self.env.db, table_uuid)
            .await
            .ok()??;
        if !panel.seated.iter().any(|id| id == bot_id) {
            return None;
        }
        Some(strategy::reads_from_panel(&panel.view, bot_id))
    }

    /// Get-or-spawn do TableActor (mesmo fluxo do WS).
    async fn ensure_actor(&self, table_id: &str) -> Result<TableActorHandle, BotError> {
        if let Some(h) = self.env.active_tables.read().await.get(table_id).cloned() {
            return Ok(h);
        }
        let table_uuid = uuid::Uuid::parse_str(table_id)
            .map_err(|_| BotError("table_id invalido".to_string()))?;
        let row: Option<BotTableRow> = sqlx::query_as(
            "SELECT name, small_blind, big_blind, rake_basis_points, rake_cap, \
             rake_cap_heads_up, rake_cap_three_to_four, rake_cap_five_plus, \
             COALESCE(poker_variant, 'holdem'), rule_version \
             FROM tables WHERE id = $1",
        )
        .bind(table_uuid)
        .fetch_optional(&self.env.db)
        .await
        .map_err(|e| BotError(format!("config mesa: {e}")))?;
        let Some((
            table_name,
            small_blind,
            big_blind,
            rake_bp,
            rake_cap,
            cap_hu,
            cap_34,
            cap_5p,
            variant,
            rule_version,
        )) = row
        else {
            return Err(BotError("mesa nao encontrada".to_string()));
        };
        let mut active = self.env.active_tables.write().await;
        if let Some(h) = active.get(table_id) {
            return Ok(h.clone());
        }
        let mut config = poker_engine::types::TableConfig::new(
            big_blind as u64,
            rake_bp as u16,
            rake_cap as u64,
        )
        .with_small_blind(small_blind as u64)
        .with_poker_variant(poker_engine::types::PokerVariant::parse(&variant))
        // Mesma regra do fluxo do WS: sem isso, mesa aberta por bot ficava na v4.
        .with_pineapple_rule(poker_engine::types::PineappleRule::for_table(
            rule_version.as_deref(),
        ));
        if let (Some(hu), Some(t34), Some(f5p)) = (cap_hu, cap_34, cap_5p) {
            config = config.with_rake_cap_schedule(poker_engine::types::RakeCapSchedule {
                heads_up: hu as u64,
                three_to_four: t34 as u64,
                five_plus: f5p as u64,
            });
        }
        let (tx_cmd, rx_cmd) = tokio::sync::mpsc::channel(100);
        let (tx_broadcast, _) = tokio::sync::broadcast::channel(100);
        let mut actor = TableActor::new(
            table_id.to_string(),
            table_name,
            rx_cmd,
            tx_broadcast.clone(),
        )
        .with_db(self.env.db.clone())
        .with_audit_secret(self.env.jwt_secret.clone())
        .with_config(config);
        if let Some(ref redis) = self.env.redis {
            actor = actor.with_redis(redis.clone());
        }
        tokio::spawn(actor.run());
        let handle = TableActorHandle {
            tx_cmd,
            tx_broadcast,
        };
        active.insert(table_id.to_string(), handle.clone());
        Ok(handle)
    }
}

// ─── Loop do bot ───

/// Regra do proprietário (07/12/2026): no Jogo Real, no máximo 1 bot por mesa,
/// para ninguém desconfiar de bots jogando em equipe.
fn check_real_table_bot_slot(count: usize, bots_seated: i64) -> Result<(), BotError> {
    if count != 1 || bots_seated > 0 {
        return Err(BotError(
            "mesa de Jogo Real aceita no maximo 1 bot".to_string(),
        ));
    }
    Ok(())
}

/// No torneio de Jogo Real, por enquanto, 1 bot por torneio: o equilíbrio de
/// mesas do torneio ainda não sabe separar bots, e assim nunca há 2 na mesma mesa.
///
/// Freeroll de Jogo Real não aceita bot: ele não arrisca nada e tiraria prêmio
/// em dinheiro de jogadores (proprietário, 07/12/2026).
fn check_real_tournament_bots(count: usize, buy_in: u64) -> Result<(), BotError> {
    if buy_in == 0 {
        return Err(BotError(
            "bot nao entra em freeroll de Jogo Real".to_string(),
        ));
    }
    if count != 1 {
        return Err(BotError(
            "torneio de Jogo Real aceita 1 bot por enquanto".to_string(),
        ));
    }
    Ok(())
}

/// De quanto em quanto tempo o bot relê o painel da mesa (o mesmo intervalo
/// da tela do jogador, `PROFILE_REFRESH_MS` em `TablePage.tsx`).
const PANEL_REFRESH: Duration = Duration::from_secs(120);

/// O que o bot enxerga da mesa: exatamente o que o WebSocket manda a um
/// jogador humano sentado no lugar dele (`filter_table_state`). Cartas
/// fechadas dos outros, sementes do sorteio e ações liberadas de outros
/// assentos saem aqui; o baralho nunca vem no estado. Regra do dono (07/12):
/// o bot não tem nenhum acesso que um jogador não tenha.
fn bot_view(msg: serde_json::Value, bot_id: &str) -> serde_json::Value {
    crate::handlers::websocket::filter_table_state(msg, bot_id)
}

/// Ouve o broadcast da mesa e age quando tem a vez.
/// Momento da decisão do bot: rua, pote, aposta e fichas dele e as ações
/// liberadas. As ações entram porque a troca, o descarte e a aposta da mesma
/// rua do Brazilian Pineapple têm pote e fichas iguais: sem elas o bot achava
/// que já tinha agido e esperava o tempo acabar.
/// Mão, street, pote, aposta, fichas e ações legais. Sem a mão, dois folds
/// iguais em mãos seguidas (mesmo stack, mesmo pote) pareciam a mesma decisão
/// e o bot ficava parado até o tempo acabar (achado em 07/12/2026).
type DecisionSig = (String, String, u64, u64, u64, String);

fn decision_sig(msg: &serde_json::Value, bot_id: &str) -> Option<DecisionSig> {
    let me = msg
        .get("players")?
        .as_array()?
        .iter()
        .find(|p| p.get("id").and_then(|v| v.as_str()) == Some(bot_id))?;
    let actions = msg
        .get("available_actions")
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|a| a.as_str())
                .collect::<Vec<_>>()
                .join(",")
        })
        .unwrap_or_default();
    Some((
        msg.get("hand_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        msg.get("stage")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        msg.pointer("/pots/0/amount")
            .and_then(|v| v.as_u64())
            .unwrap_or(0),
        me.get("bet").and_then(|v| v.as_u64()).unwrap_or(0),
        me.get("chips").and_then(|v| v.as_u64()).unwrap_or(0),
        actions,
    ))
}

/// Assento do bot quando ele esta na mesa sem fichas (quebrou ou esta all-in).
fn busted_seat(msg: &serde_json::Value, bot_id: &str) -> Option<usize> {
    let me = msg
        .get("players")?
        .as_array()?
        .iter()
        .find(|p| p.get("id").and_then(|v| v.as_str()) == Some(bot_id))?;
    if me.get("chips").and_then(|v| v.as_u64()) != Some(0) {
        return None;
    }
    me.get("seat")
        .and_then(|v| v.as_u64())
        .map(|seat| seat as usize)
}

async fn bot_loop(
    fleet: Arc<BotFleet>,
    handle: TableActorHandle,
    bot_id: String,
    bot_name: String,
    table_id: String,
    variant: String,
    personality: BotStyle,
) {
    let mut rx = handle.tx_broadcast.subscribe();
    // Anti-loop: nao repete decisao no mesmo snapshot.
    let mut last_sig: Option<DecisionSig> = None;
    let mut last_rebuy: Option<std::time::Instant> = None;
    let mut reads_at: Option<std::time::Instant> = None;
    // Jogo Real: o bot só completa a mesa. No fim de cada mão confere a fila
    // de espera e cede o lugar a quem espera (proprietário, 07/12/2026).
    let real_table = fleet.table_is_real(&table_id).await;
    let mut last_hand_checked = String::new();
    // RNG proprio (xorshift, sem deps): pensa como gente, 0.4–1.5s.
    let seed = (std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x9E3779B9)
        ^ bot_id.len() as u64
        ^ 0x85EBCA6B)
        .max(1);
    let mut profile = BotProfile::new(personality, seed);
    let mut rng = seed;
    let mut rnd = move || {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        rng
    };

    loop {
        let msg = match rx.recv().await {
            Ok(m) => bot_view(m, &bot_id),
            Err(_) => {
                tracing::info!(bot = %bot_id, table = %table_id, "bot task saiu (broadcast fechou)");
                return; // broadcast fechou: mesa caiu.
            }
        };
        if msg.get("type").and_then(|v| v.as_str()) != Some("table_state") {
            continue;
        }
        if real_table && msg.get("is_finished").and_then(|v| v.as_bool()) == Some(true) {
            let hand = msg
                .get("hand_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if hand != last_hand_checked {
                last_hand_checked = hand;
                if fleet.human_waiting(&table_id).await {
                    tracing::info!(bot = %bot_id, table = %table_id, "bot cede o lugar a quem espera");
                    let fleet = Arc::clone(&fleet);
                    let table_id = table_id.clone();
                    tokio::spawn(async move {
                        let _ = fleet.stop(&table_id).await;
                    });
                    return;
                }
            }
        }
        if let Some(seat) = busted_seat(&msg, &bot_id) {
            // No maximo uma tentativa a cada 3 s (all-in tambem mostra 0).
            if last_rebuy.is_none_or(|at| at.elapsed() >= Duration::from_secs(3)) {
                last_rebuy = Some(std::time::Instant::now());
                // Pausa humana antes de recomprar.
                tokio::time::sleep(Duration::from_millis(1500 + rnd() % 2500)).await;
                match fleet
                    .rebuy_busted_bot(&handle, &table_id, &bot_id, &bot_name, seat)
                    .await
                {
                    Ok(true) => {
                        tracing::info!(bot = %bot_id, table = %table_id, "bot recomprou");
                        last_sig = None;
                    }
                    Ok(false) => {}
                    Err(e) => {
                        tracing::warn!(bot = %bot_id, table = %table_id, error = %e.0, "bot sem recompra saiu da mesa");
                        return;
                    }
                }
            }
            continue;
        }
        if reads_at.is_none_or(|at| at.elapsed() >= PANEL_REFRESH) {
            reads_at = Some(std::time::Instant::now());
            if let Some(reads) = fleet.panel_reads(&table_id, &bot_id).await {
                profile.reads = reads;
            }
        }
        profile.tick_mood(&mut rnd);
        let Some((action, amount)) = decide_for(&msg, &bot_id, &variant, &mut profile, &mut rnd)
        else {
            continue;
        };
        let sig_src = decision_sig(&msg, &bot_id);
        if sig_src.is_some() && sig_src == last_sig {
            continue;
        }
        // Pausa humana antes de agir.
        tokio::time::sleep(Duration::from_millis(400 + rnd() % 1100)).await;
        if handle
            .tx_cmd
            .send(PlayerCommand::Action {
                player_id: bot_id.clone(),
                action,
                amount,
            })
            .await
            .is_err()
        {
            return; // ator morto.
        }
        last_sig = sig_src;
    }
}

// ─── Cartas e avaliação com o próprio motor, por variante ───

#[derive(Debug, Clone, Copy, PartialEq)]
struct Card {
    rank: u8, // 2..14
    suit: u8, // 0..3
}

fn parse_card(s: &str) -> Option<Card> {
    let mut ch = s.chars();
    let r = ch.next()?;
    let su = ch.next()?;
    let rank = match r {
        '2' => 2,
        '3' => 3,
        '4' => 4,
        '5' => 5,
        '6' => 6,
        '7' => 7,
        '8' => 8,
        '9' => 9,
        'T' => 10,
        'J' => 11,
        'Q' => 12,
        'K' => 13,
        'A' => 14,
        _ => return None,
    };
    let suit = match su {
        'h' => 0,
        'd' => 1,
        'c' => 2,
        's' => 3,
        _ => return None,
    };
    Some(Card { rank, suit })
}

use poker_engine::deck::{
    evaluate_hand, evaluate_hand_omaha, evaluate_hand_pineapple_draw, evaluate_hand_short_deck,
    HandRank, Rank as EngineRank, Suit as EngineSuit,
};
use poker_engine::types::PokerVariant;

fn to_engine_card(c: Card) -> Option<poker_engine::deck::Card> {
    let rank = match c.rank {
        2 => EngineRank::Two,
        3 => EngineRank::Three,
        4 => EngineRank::Four,
        5 => EngineRank::Five,
        6 => EngineRank::Six,
        7 => EngineRank::Seven,
        8 => EngineRank::Eight,
        9 => EngineRank::Nine,
        10 => EngineRank::Ten,
        11 => EngineRank::Jack,
        12 => EngineRank::Queen,
        13 => EngineRank::King,
        14 => EngineRank::Ace,
        _ => return None,
    };
    let suit = match c.suit {
        0 => EngineSuit::Hearts,
        1 => EngineSuit::Diamonds,
        2 => EngineSuit::Clubs,
        3 => EngineSuit::Spades,
        _ => return None,
    };
    Some(poker_engine::deck::Card { rank, suit })
}

/// Categoria da melhor mao de 5 cartas, com as regras exatas da variante
/// (Omaha: 2 da mao + 3 do bordo; Brazilian Pineapple: no maximo 2 da mao; Short Deck: flush>FH, trips>straight).
fn evaluate_rank_for_variant(variant: &str, hole: &[Card], community: &[Card]) -> Option<HandRank> {
    let eh: Vec<poker_engine::deck::Card> =
        hole.iter().filter_map(|c| to_engine_card(*c)).collect();
    let ec: Vec<poker_engine::deck::Card> = community
        .iter()
        .filter_map(|c| to_engine_card(*c))
        .collect();
    if eh.len() != hole.len() || ec.len() != community.len() || community.len() < 3 {
        return None;
    }
    let res = match PokerVariant::parse(variant) {
        PokerVariant::Omaha => evaluate_hand_omaha(&eh, &ec),
        PokerVariant::PineappleDraw => evaluate_hand_pineapple_draw(&eh, &ec),
        PokerVariant::ShortDeck => evaluate_hand_short_deck(&eh, &ec),
        PokerVariant::Holdem => evaluate_hand(&eh, &ec),
    };
    Some(res.rank)
}

/// Draws simples, valendo p/ qualquer baralho. Com short_deck=true conta
/// tambem a roda A-6-7-8-9 (flush draw e OESD).
fn has_bot_draw(hole: &[Card], community: &[Card], short_deck: bool) -> bool {
    let mut suits = [0u8; 4];
    let mut present = [false; 15];
    for c in hole.iter().chain(community.iter()) {
        suits[c.suit as usize] += 1;
        present[c.rank as usize] = true;
    }
    if suits.contains(&4) {
        return true;
    }
    if short_deck {
        let wheel: [usize; 5] = [14, 9, 8, 7, 6];
        let have = wheel.iter().filter(|&&r| present[r]).count();
        if have >= 4 {
            return true;
        }
    } else {
        present[1] = present[14]; // A joga baixo
    }
    let mut best_run = 0;
    let mut run = 0;
    for &is_present in present.iter().skip(1) {
        if is_present {
            run += 1;
            best_run = best_run.max(run);
        } else {
            run = 0;
        }
    }
    best_run >= 4
}

/// Decide (acao, valor). None = nao e minha vez / sem fichas.
/// Lê todo estado da mesa (memória da mão e tilt) antes de ver se é a vez
/// do bot; a jogada vem de `strategy::choose` e passa pelas ações legais.
fn decide_for(
    state: &serde_json::Value,
    bot_id: &str,
    variant: &str,
    profile: &mut BotProfile,
    rnd: &mut dyn FnMut() -> u64,
) -> Option<(String, u64)> {
    use poker_engine::game_loop::{LegalActions, PlayerMove};
    use strategy::Choice;
    profile.observe(state, bot_id);
    let me = state["players"]
        .as_array()?
        .iter()
        .find(|p| p["id"].as_str() == Some(bot_id))?;
    let legal = LegalActions {
        available_actions: serde_json::from_value(state.get("available_actions")?.clone()).ok()?,
        call_amount: state
            .get("call_amount")
            .and_then(|v| v.as_u64())
            .unwrap_or(0),
        minimum_wager: state
            .get("minimum_wager")
            .and_then(|v| v.as_u64())
            .unwrap_or(0),
        maximum_wager: state
            .get("maximum_wager")
            .and_then(|v| v.as_u64())
            .unwrap_or(0),
    };
    if legal.available_actions.is_empty() {
        return None;
    }
    if legal.allows("keep") || legal.allows("discard") {
        // Passo de troca ou de descarte do river do Brazilian Pineapple:
        // heurística pública do motor, ajustada às características.
        return Some(draw_decision(
            state,
            me,
            legal.allows("discard"),
            profile.style.traits,
            rnd,
        ));
    }
    let choice = strategy::choose(
        state,
        bot_id,
        variant,
        profile.style,
        profile.looseness(),
        &profile.memory,
        &profile.reads,
        rnd,
    )?;
    let proposed = match choice {
        Choice::Fold => PlayerMove::Fold,
        Choice::Check => PlayerMove::Check,
        Choice::Call => PlayerMove::Call,
        Choice::Bet(amount) => PlayerMove::Bet(amount),
        Choice::Raise(amount) => PlayerMove::Raise(amount),
        Choice::AllIn => PlayerMove::AllIn,
    };
    let result = match legal.constrain_move(proposed) {
        PlayerMove::Fold => ("fold", 0),
        PlayerMove::Check => ("check", 0),
        PlayerMove::Call => ("call", 0),
        PlayerMove::Bet(n) => ("bet", n),
        PlayerMove::Raise(n) => ("raise", n),
        PlayerMove::AllIn => ("allin", 0),
        PlayerMove::Keep => ("keep", 0),
        PlayerMove::Swap(position) => ("swap", position as u64),
        PlayerMove::Discard(Some(position)) => ("discard", position as u64),
        PlayerMove::Discard(None) => ("auto_discard", 0),
    };
    Some((result.0.into(), result.1))
}

/// Troca sugerida pelo motor (`suggested_swap`) com as cartas do bot e da mesa,
/// ajustada por «quase não troca» e «troca muito»; na street do descarte, o
/// descarte automático do motor (no river da v4, as duas melhores cartas; no
/// turn da v5, a melhor média sobre os rivers possíveis).
fn draw_decision(
    state: &serde_json::Value,
    me: &serde_json::Value,
    discarding: bool,
    traits: BotTraits,
    rnd: &mut dyn FnMut() -> u64,
) -> (String, u64) {
    let engine_cards = |value: Option<&serde_json::Value>| -> Vec<poker_engine::deck::Card> {
        value
            .and_then(|v| v.as_array())
            .map(|cards| {
                cards
                    .iter()
                    .filter_map(|card| card.as_str())
                    .filter_map(parse_card)
                    .filter_map(to_engine_card)
                    .collect()
            })
            .unwrap_or_default()
    };
    let hole = engine_cards(me.get("cards"));
    let board = engine_cards(state.get("community_cards"));
    if discarding {
        return match poker_engine::deck::pineapple_draw_auto_discard(&hole, &board) {
            Some(position) => ("discard".into(), position as u64),
            None => ("auto_discard".into(), 0),
        };
    }
    let suggested = poker_engine::pineapple_draw::suggested_swap(&hole, &board);
    match strategy::adjust_swap(suggested, &hole, traits, rnd) {
        Some(position) => ("swap".into(), position as u64),
        None => ("keep".into(), 0),
    }
}

/// Desfaz a inscrição do bot no motor (o banco já deu rollback sozinho).
/// Débito da inscrição do bot: Play Money na banca PM dele; Jogo Real na
/// carteira real, que só o admin abastece.
async fn debit_bot_entry(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    bot_id: &str,
    amount: i64,
    reason: crate::wallet::LedgerReason,
    tournament_id: &str,
    real: bool,
) -> Result<(), crate::error::ApiError> {
    if real {
        crate::wallet::debit_house_bot_real(&mut **tx, bot_id, amount, reason, Some(tournament_id))
            .await
    } else {
        crate::wallet::debit_wallet(
            &mut **tx,
            bot_id,
            amount,
            crate::wallet::WalletKind::PmMtt,
            reason,
            Some(tournament_id),
        )
        .await
    }
}

async fn rollback_bot_registration(
    tournaments: &Arc<RwLock<HashMap<String, crate::tournament_store::TournamentStore>>>,
    tournament_id: &str,
    bot_id: &str,
    snapshot: (u64, u64, u64, u32),
) {
    let mut m = tournaments.write().await;
    if let Some(store) = m.get_mut(tournament_id) {
        store.state.players.remove(bot_id);
        store.state.total_buyins = snapshot.0;
        store.state.total_fees = snapshot.1;
        store.state.prize_pool = snapshot.2;
        store.state.players_remaining = snapshot.3;
    }
}

/// Simulador de mesas de bots para calibrar os estilos (só em teste).
#[cfg(test)]
mod calibration;

#[cfg(test)]
mod tests {
    use super::*;

    fn c(s: &str) -> Card {
        parse_card(s).unwrap()
    }

    #[test]
    fn v2_engine_ranks_short_deck() {
        use poker_engine::deck::HandRank;
        // Flush vale mais que full house no Short Deck.
        assert_eq!(
            evaluate_rank_for_variant(
                "short_deck",
                &[c("Ah"), c("Kh")],
                &[c("Qh"), c("Jh"), c("9h")]
            ),
            Some(HandRank::Flush)
        );
        // A-6-7-8-9 é a sequência baixa somente no Short Deck.
        assert_eq!(
            evaluate_rank_for_variant(
                "short_deck",
                &[c("Ah"), c("6d")],
                &[c("9c"), c("8d"), c("7h"), c("Ks"), c("Qc")]
            ),
            Some(HandRank::Straight)
        );
    }

    #[test]
    fn pineapple_draw_does_not_inherit_short_deck_wheel() {
        use poker_engine::deck::HandRank;
        assert_eq!(
            evaluate_rank_for_variant(
                "pineapple_draw",
                &[c("Ah"), c("6d"), c("2s")],
                &[c("9c"), c("8d"), c("7h"), c("Ks"), c("Qc")]
            ),
            Some(HandRank::HighCard)
        );
    }

    #[test]
    fn pineapple_draw_bot_swaps_only_in_the_draw_round() {
        // Estado cru do ator; o bot só decide sobre a visão filtrada.
        let view = |raw: &serde_json::Value| bot_view(raw.clone(), "bot");
        let state = serde_json::json!({
            "type": "table_state",
            "community_cards": ["As", "9h", "5d"],
            "players": [{
                "id": "bot",
                "is_active": true,
                "chips": 1000,
                "cards": ["Ah", "Kd", "2c"],
                "_legal_actions": {
                    "available_actions": ["keep", "swap"],
                    "call_amount": 0,
                    "minimum_wager": 0,
                    "maximum_wager": 0
                }
            }]
        });
        let mut rnd = seeded_rng(7);
        let mut profile = BotProfile::new(Personality::Tag, 7);
        assert_eq!(
            decide_for(
                &view(&state),
                "bot",
                "pineapple_draw",
                &mut profile,
                &mut rnd
            ),
            Some(("swap".to_string(), 2))
        );
        let mut keep = state.clone();
        keep["players"][0]["cards"] = serde_json::json!(["Ah", "Ad", "9c"]);
        keep["community_cards"] = serde_json::json!(["9h", "5s", "2d"]);
        assert_eq!(
            decide_for(
                &view(&keep),
                "bot",
                "pineapple_draw",
                &mut profile,
                &mut rnd
            ),
            Some(("keep".to_string(), 0))
        );
        // River: descarte obrigatório; o bot guarda K e A e descarta o 4.
        let mut discard = state.clone();
        discard["players"][0]["cards"] = serde_json::json!(["4c", "Ks", "Ad"]);
        discard["community_cards"] = serde_json::json!(["Kh", "9c", "7d", "5s", "2h"]);
        discard["players"][0]["_legal_actions"]["available_actions"] =
            serde_json::json!(["discard"]);
        assert_eq!(
            decide_for(
                &view(&discard),
                "bot",
                "pineapple_draw",
                &mut profile,
                &mut rnd
            ),
            Some(("discard".to_string(), 0))
        );
    }

    #[test]
    fn troca_descarte_e_aposta_da_mesma_rua_sao_decisoes_diferentes() {
        // Pote e fichas não mudam entre os passos do river do Pineapple:
        // só as ações liberadas separam um passo do outro.
        let step = |actions: serde_json::Value| {
            let state = serde_json::json!({
                "type": "table_state",
                "stage": "river",
                "pots": [{"amount": 400}],
                "players": [{
                    "id": "bot",
                    "bet": 0,
                    "chips": 1000,
                    "_legal_actions": {
                        "available_actions": actions,
                        "call_amount": 0,
                        "minimum_wager": 0,
                        "maximum_wager": 0
                    }
                }]
            });
            decision_sig(&bot_view(state, "bot"), "bot").expect("bot na mesa")
        };
        let swap = step(serde_json::json!(["keep", "swap"]));
        let discard = step(serde_json::json!(["discard"]));
        let bet = step(serde_json::json!(["check", "bet", "allin"]));
        assert_ne!(swap, discard);
        assert_ne!(discard, bet);
        assert_eq!(swap, step(serde_json::json!(["keep", "swap"])));
        assert!(decision_sig(&serde_json::json!({"players": []}), "bot").is_none());
    }

    #[test]
    fn o_mesmo_fold_em_maos_seguidas_nao_e_a_mesma_decisao() {
        let preflop = |hand: &str| {
            let state = serde_json::json!({
                "type": "table_state",
                "hand_id": hand,
                "stage": "preflop",
                "pots": [{"amount": 0}],
                "players": [{
                    "id": "bot",
                    "bet": 0,
                    "chips": 15000,
                    "_legal_actions": {
                        "available_actions": ["fold", "call", "raise", "allin"],
                        "call_amount": 100,
                        "minimum_wager": 200,
                        "maximum_wager": 15000
                    }
                }]
            });
            decision_sig(&bot_view(state, "bot"), "bot").expect("bot na mesa")
        };
        assert_ne!(preflop("mao-1"), preflop("mao-2"));
        assert_eq!(preflop("mao-1"), preflop("mao-1"));
    }

    #[test]
    fn jogo_real_aceita_um_bot_por_mesa_e_por_torneio() {
        assert!(check_real_table_bot_slot(1, 0).is_ok());
        assert!(check_real_table_bot_slot(2, 0).is_err());
        assert!(check_real_table_bot_slot(1, 1).is_err());
        assert!(check_real_tournament_bots(1, 1_500).is_ok());
        assert!(check_real_tournament_bots(3, 1_500).is_err());
        // Freeroll de Jogo Real: nem 1 bot.
        assert!(check_real_tournament_bots(1, 0).is_err());
    }

    #[test]
    fn nome_bot_e_reservado_aos_bots_da_casa() {
        assert!(is_reserved_bot_name("bot_007"));
        assert!(is_reserved_bot_name(" BOT_zé "));
        assert!(!is_reserved_bot_name("robot_ana"));
        assert!(!is_reserved_bot_name("botafogo"));
        assert!(
            crate::handlers::bots::validate_bot_transfer(0).is_err()
                && crate::handlers::bots::validate_bot_transfer(-5).is_err()
                && crate::handlers::bots::validate_bot_transfer(1_000_001).is_err()
                && crate::handlers::bots::validate_bot_transfer(50_000).is_ok()
        );
    }

    #[test]
    fn bot_ve_a_mesa_igual_a_um_jogador_humano() {
        // Regra do dono (07/12): nada de cartas alheias, sementes ou ações de
        // outro assento. O bot recebe o mesmo que o WebSocket manda a um humano.
        let raw = serde_json::json!({
            "type": "table_state",
            "is_finished": false,
            "community_cards": ["As", "9h", "5d"],
            "server_seed": "segredo-do-sorteio",
            "players": [
                {"id": "bot", "cards": ["Ah", "Kd"], "folded": false, "chips": 1000,
                 "_legal_actions": {"available_actions": ["fold", "call"],
                    "call_amount": 20, "minimum_wager": 40, "maximum_wager": 1000}},
                {"id": "humano", "cards": ["Qs", "Qd"], "folded": false, "chips": 1000,
                 "_legal_actions": {"available_actions": ["check"],
                    "call_amount": 0, "minimum_wager": 0, "maximum_wager": 0}}
            ]
        });
        let view = bot_view(raw.clone(), "bot");
        assert_eq!(
            view,
            crate::handlers::websocket::filter_table_state(raw, "bot")
        );
        assert_eq!(view["players"][0]["cards"], serde_json::json!(["Ah", "Kd"]));
        assert_eq!(view["players"][1]["cards"], serde_json::json!([]));
        let text = view.to_string();
        assert!(!text.contains("Qs") && !text.contains("Qd"));
        assert!(!text.contains("segredo-do-sorteio"));
        assert!(!text.contains("_legal_actions"));
        assert_eq!(
            view["available_actions"],
            serde_json::json!(["fold", "call"])
        );
        assert_eq!(view["call_amount"], 20);
    }

    #[test]
    fn bot_sem_fichas_pede_recompra_no_mesmo_assento() {
        let state = |chips: u64| {
            serde_json::json!({
                "players": [
                    {"id": "outro", "chips": 0, "seat": 1},
                    {"id": "bot", "chips": chips, "seat": 4}
                ]
            })
        };
        assert_eq!(busted_seat(&state(0), "bot"), Some(4));
        assert_eq!(busted_seat(&state(150), "bot"), None);
        assert_eq!(busted_seat(&state(0), "ausente"), None);
    }

    #[test]
    fn v2_omaha_needs_two_plus_three() {
        use poker_engine::deck::HandRank;
        // 4 do mesmo naipe na mao + 1 no bordo NAO e flush (precisa 2+3).
        assert_ne!(
            evaluate_rank_for_variant(
                "omaha",
                &[c("Ah"), c("Kh"), c("Qh"), c("Jh")],
                &[c("9h"), c("7c"), c("6d")]
            ),
            Some(HandRank::Flush)
        );
        // Com 2 do naipe na mao + 3 no bordo, flush existe.
        assert_eq!(
            evaluate_rank_for_variant(
                "omaha",
                &[c("Ah"), c("Kh"), c("7c"), c("6d")],
                &[c("Qh"), c("Jh"), c("9h")]
            ),
            Some(HandRank::Flush)
        );
    }

    // ─── Motor de personalidades ───

    fn seeded_rng(seed: u64) -> impl FnMut() -> u64 {
        let mut rng = seed.max(1);
        move || {
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            rng
        }
    }

    #[test]
    fn personalities_parse_and_list() {
        assert_eq!(Personality::parse("TAG"), Some(Personality::Tag));
        assert_eq!(
            Personality::parse("calling-station"),
            Some(Personality::Station)
        );
        assert_eq!(Personality::parse("rock"), Some(Personality::Nit));
        assert_eq!(Personality::parse("maniaco"), Some(Personality::Maniac));
        assert_eq!(Personality::parse("tubarão"), Some(Personality::Shark));
        assert_eq!(
            Personality::parse("solto_passivo"),
            Some(Personality::LoosePassive)
        );
        assert!(Personality::parse("voador").is_none());
        assert_eq!(Personality::all().len(), 7);
        for name in Personality::all() {
            assert_eq!(
                Personality::parse(&name).map(Personality::as_str),
                Some(name.as_str())
            );
        }
    }

    #[test]
    fn looseness_stays_near_the_style_and_differs_by_seed() {
        let mut seen = std::collections::HashSet::new();
        for seed in 1..=200u64 {
            let mut profile = BotProfile::new(Personality::Tag, seed);
            let mut rnd = seeded_rng(seed * 7919 + 13);
            for _ in 0..50 {
                profile.tick_mood(&mut rnd);
                let loose = profile.looseness();
                assert!((0.91..=1.09).contains(&loose), "seed {seed}: {loose}");
            }
            seen.insert(profile.jitter);
        }
        assert!(seen.len() > 1, "jitter não diferencia bots iguais");
    }

    #[test]
    fn mood_stays_bounded_and_labeled() {
        let mut profile = BotProfile::new(Personality::Tag, 42);
        let mut rnd = seeded_rng(9);
        for _ in 0..500 {
            profile.tick_mood(&mut rnd);
            assert!((-10..=10).contains(&profile.mood));
        }
        assert_eq!(BotProfile::new(Personality::Lag, 1).mood_label(), "steady");
    }

    #[test]
    fn tilt_only_after_a_big_loss_and_only_with_the_trait() {
        let state = |hand: &str, chips: u64| {
            serde_json::json!({
                "hand_id": hand,
                "big_blind": 10,
                "current_bet_to_match": 10,
                "community_cards": [],
                "players": [{"id": "bot", "chips": chips, "bet": 0}]
            })
        };
        let tilter = BotStyle::parse("tag+tilt").unwrap();
        let mut profile = BotProfile::new(tilter, 3);
        profile.observe(&state("h1", 1000), "bot");
        profile.observe(&state("h2", 700), "bot");
        assert_eq!(profile.mood_label(), "steady", "perdeu 30 bb: sem tilt");
        profile.observe(&state("h3", 250), "bot");
        assert_eq!(profile.mood_label(), "tilt");
        assert!(profile.looseness() > 1.3);
        for hand in 4..=15 {
            profile.observe(&state(&format!("h{hand}"), 250), "bot");
        }
        assert_ne!(profile.mood_label(), "tilt", "o tilt passa");
        let mut calm = BotProfile::new(Personality::Tag, 3);
        calm.observe(&state("h1", 1000), "bot");
        calm.observe(&state("h2", 100), "bot");
        assert_ne!(calm.mood_label(), "tilt");
    }

    #[test]
    fn groups_expand_and_validate() {
        let lag = BotStyle::from(Personality::Lag);
        let tag = BotStyle::from(Personality::Tag);
        let nit = BotStyle::from(Personality::Nit);
        let g = expand_groups(&[], 6).unwrap();
        assert!(g.iter().all(|p| *p == lag));
        let g = expand_groups(&[(tag, 2), (nit, 1)], 3).unwrap();
        assert_eq!(g, vec![tag, tag, nit]);
        assert!(expand_groups(&[(tag, 2)], 3).is_err());
        let limper = BotStyle::parse("lag+limp").unwrap();
        assert_eq!(
            parse_groups("tag:2,lag+limp:4").unwrap(),
            vec![(tag, 2), (limper, 4)]
        );
        assert!(parse_groups("voador:2").is_err());
        assert!(parse_groups("tag+voa:2").is_err());
        assert!(parse_groups("tag:0").is_err());
        assert!(parse_groups("").unwrap().is_empty());
    }
}
