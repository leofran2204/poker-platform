export interface TokenResponse {
  /** Só para scripts; o site recebe a sessão em cookie (`session: "cookie"`). */
  token?: string;
  refresh_token?: string;
  expires_in?: number;
  session?: string;
}

export type WalletMode = "play" | "real";

export interface MeResponse {
  user_id: string;
  username: string;
  role: string;
  status: string;
  balance: number;
  balance_pm_cash: number;
  balance_pm_mtt: number;
  balance_real: number;
  preferred_wallet_mode: string;
  last_pm_reset_date?: string | null;
  pm_cash_rebuy_available: boolean;
  pm_mtt_rebuy_available: boolean;
  email: string;
  referral_code?: string | null;
}

export interface ResponsibleLimits {
  deposit_limit_daily_cents: number | null;
  deposit_limit_weekly_cents: number | null;
  deposit_limit_monthly_cents: number | null;
  loss_limit_daily_cents: number | null;
  loss_limit_weekly_cents: number | null;
  loss_limit_monthly_cents: number | null;
  play_time_limit_daily_minutes: number | null;
}

export interface ResponsibleGamingStatus extends ResponsibleLimits {
  pending_limits: ResponsibleLimits | null;
  pending_limits_effective_at: string | null;
  self_excluded_until: string | null;
  self_excluded_permanently: boolean;
  self_exclusion_started_at: string | null;
  kyc_status: "not_submitted" | "pending" | "verified" | "rejected";
  date_of_birth: string | null;
  over_18_declared: boolean;
  deposited_today_cents: number;
  deposited_week_cents: number;
  deposited_month_cents: number;
  loss_today_cents: number;
  loss_week_cents: number;
  loss_month_cents: number;
  real_play_seconds_today: number;
}

export interface KycStatusResponse {
  status: "not_submitted" | "pending" | "verified" | "rejected";
  legal_name: string | null;
  tax_id_last4: string | null;
  date_of_birth: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
}

export interface AdminKycItem {
  user_id: string;
  username: string;
  email: string;
  status: string;
  legal_name: string | null;
  tax_id_last4: string | null;
  date_of_birth: string | null;
  submitted_at: string | null;
}

export interface AdminKycDuplicateAttempt {
  user_id: string;
  username: string | null;
  email: string | null;
  owner_user_id: string;
  owner_username: string | null;
  owner_email: string | null;
  owner_kyc_status: string | null;
  tax_id_last4: string | null;
  attempts: number;
  last_attempt_at: string;
}

export interface SupportTicketResponse {
  id: string;
  category: string;
  subject: string;
  message: string;
  status: string;
  admin_response: string | null;
  created_at: string;
  updated_at: string;
  username?: string | null;
}

export interface PlayHeartbeatResponse {
  real_play_seconds_today: number;
  play_time_limit_daily_minutes: number | null;
  limit_reached: boolean;
}

export interface AgentDirectPlayer {
  username: string;
  play_gross_revenue_cents: number;
  play_cash_rake_cents: number;
  play_tournament_fees_cents: number;
  real_gross_revenue_cents: number;
  real_cash_rake_cents: number;
  real_tournament_fees_cents: number;
  active: boolean;
}

export interface AgentModeSummary {
  money_mode: "play" | "real";
  active_players_count: number;
  gross_revenue_cents: number;
  deductions_cents: number;
  ngr_cents: number;
  target_ngr_cents: number;
  target_reached: boolean;
  commission_percent: number;
  projected_commission_cents: number;
  adjustments: {
    id: string;
    category: string;
    amount_cents: number;
    note: string;
    created_at: string;
  }[];
}

export interface AgentCycleSummary {
  cycle_start: string;
  money_mode: "play" | "real";
  target_ngr_cents: number;
  status: "open" | "closed";
  gross_revenue_cents: number;
  deductions_cents: number;
  ngr_cents: number;
  commission_percent: number | null;
  commission_cents: number;
}

export interface EstruturaResponse {
  referral_code?: string | null;
  agent_status: "inactive" | "active" | "suspended";
  cycle_start: string;
  base_percent: number;
  bonus_percent: number;
  estrutura_points: number;
  agent_commission_balance_cents: number;
  direct_players_count: number;
  active_players_count: number;
  play: AgentModeSummary;
  real: AgentModeSummary;
  direct_players: AgentDirectPlayer[];
  recent_cycles: AgentCycleSummary[];
}

export interface EstruturaBackfillPreview {
  root_user_id: string;
  root_username: string;
  unlinked_accounts: number;
  root_has_sponsor: boolean;
}

export interface EstruturaBackfillResult {
  root_user_id: string;
  root_username: string;
  updated_accounts: number;
}

/** GET /api/admin/liabilities — passivo com jogadores no Jogo Real, em centavos. */
export interface AdminLiabilitiesResponse {
  wallet_balances_cents: number;
  cash_table_chips_cents: number;
  open_tournament_prizes_cents: number;
  pending_withdrawals_cents: number;
  total_owed_to_players_cents: number;
  provisional_deposits_cents: number;
  generated_at: string;
}

export interface AdminStatsResponse {
  users_total: number;
  users_by_status: Record<string, number>;
  users_verified: number;
  tables_open: number;
  tables_paused: number;
  tables_closed: number;
  tournaments_open: number;
  tournament_registrations: number;
  online_count: number;
  wallet_balance_sum: number;
}

export interface AdminUserResponse {
  id: string;
  username: string;
  email: string;
  role: string;
  status: string;
  balance: number;
  email_verified: boolean;
  created_at: number;
  last_login: number | null;
  mfa_enabled: boolean;
  agent_status: "inactive" | "active" | "suspended";
  agent_commission_balance_cents: number;
  agent_play_target_cents: number;
  agent_real_target_cents: number;
}

export interface AgentConfigResponse {
  user_id: string;
  agent_status: "inactive" | "active" | "suspended";
  cycle_start: string;
  money_mode: "play" | "real";
  target_ngr_cents: number;
}

export interface AgentCloseResponse {
  user_id: string;
  cycle_start: string;
  money_mode: "play" | "real";
  target_ngr_cents: number;
  gross_revenue_cents: number;
  deductions_cents: number;
  ngr_cents: number;
  commission_percent: number;
  commission_cents: number;
  already_closed: boolean;
}

export interface AdminTableSeat {
  seat: number;
  user_id: string;
  username: string;
  email: string;
  chips: number;
}

export interface AdminTableListItem {
  id: string;
  name: string;
  status: string;
  visibility: string;
  small_blind: number;
  big_blind: number;
  min_buy_in: number;
  max_buy_in: number;
  max_players: number;
  current_players: number;
  seats?: AdminTableSeat[];
}

export interface AdminTournamentItem {
  id: string;
  name: string;
  buy_in: number;
  guaranteed_prize: number;
  prize_pool: number;
  status: string;
  is_freeroll: boolean;
  registered_players: number;
  max_players: number;
  table_max_players: number;
  scheduled_start_at: number | null;
  current_level: number;
  allow_rebuy: boolean;
  rebuy_cost: number;
  rebuy_chips: number;
  /** 0 = sem limite de quantidade. */
  rebuy_max_count: number;
  rebuy_max_level: number;
  rebuy_stack_threshold: number;
  allow_addon: boolean;
  addon_cost: number;
  addon_chips: number;
  addon_max_level: number;
  total_rebuys: number;
  total_addons: number;
}

export interface AdminTournamentPlayer {
  player_id: string;
  player_name: string;
  stack: number;
  rebuys: number;
  registered_at: number;
  email?: string | null;
}

export interface AdminPresenceResponse {
  online_count: number;
  users: { user_id: string; username: string; last_seen: number }[];
}

export interface AuditLogItem {
  id: string;
  user_id: string;
  action: string;
  metadata: unknown;
  created_at: string;
}

export interface DepositInfoResponse {
  available: boolean;
  pix_key: string;
  receiver_name: string;
  max_cents: number;
  max_pending: number;
  presets_cents: number[];
  instructions: string;
  automated_available: boolean;
  automated_provider?: string | null;
  automated_mode?: string | null;
}

export interface PixDepositResponse {
  tx_id: string;
  amount: number;
  pix_copy_paste: string;
  qr_code_base64: string;
  expires_at: string;
  payment_url?: string | null;
}

export interface PixDepositStatusResponse {
  tx_id: string;
  amount: number;
  status: string;
  provider_status: string;
  credited_amount_cents?: number | null;
}

export interface WalletTransactionItem {
  tx_id: string;
  kind: string;
  amount_cents: number;
  credited_amount_cents?: number | null;
  status: string;
  provider_status?: string | null;
  provider: string;
  created_at: string;
  settled_at?: string | null;
}

export interface DepositRequestResponse {
  id: string;
  user_id: string;
  username?: string | null;
  amount_cents: number;
  status: string;
  player_note?: string | null;
  proof_text: string;
  admin_note?: string | null;
  reviewed_by?: string | null;
  created_at: string;
  reviewed_at?: string | null;
}

export interface AntifraudChipPair {
  player_a_id: string;
  player_a_name: string;
  player_b_id: string;
  player_b_name: string;
  hands_together: number;
  gross_cents: number;
  net_cents: number;
  receiver_id: string;
  one_way_percent: number;
  alert: boolean;
}

export interface AntifraudNetworkPair {
  player_a_id: string;
  player_a_name: string;
  player_b_id: string;
  player_b_name: string;
  shared_networks: number;
  last_seen_at: string;
  hands_together: number;
}

/** GET /api/admin/payouts/held — saques retidos para revisão manual. */
export interface HeldPayout {
  tx_id: string;
  user_id: string;
  username: string;
  amount_cents: number;
  created_at: string;
  /** Retido depois de esgotar as tentativas de envio: pode ter saído no DePix. */
  send_failed: boolean;
}

export interface AntifraudHeldWithdrawal {
  tx_id: string;
  user_id: string;
  username: string;
  amount_cents: number;
  created_at: string;
  flags: ("CHIP_PAIR_RECEIVER" | "DEFLATOR_PAIR" | "SAME_NETWORK")[];
}

/** Par com cashback cruzado do Loss Deflator (regra de 04/12/2026). */
export interface AntifraudDeflatorPair {
  player_a_id: string;
  player_a_name: string;
  player_b_id: string;
  player_b_name: string;
  /** Mãos em que um dos dois recebeu o cashback jogando contra o outro. */
  deflator_hands: number;
  cashback_cents: number;
  /** Volume trocado entre os dois em todas as mãos da janela. */
  gross_cents: number;
  net_cents: number;
  one_way_percent: number;
  same_network: boolean;
  alert: boolean;
  severity: "HIGH" | "MEDIUM" | "NONE";
}

/** GET /api/admin/antifraud/holds — trava preventiva de integridade (regra de 04/12/2026). */
export interface IntegrityHold {
  id: string;
  user_id: string;
  username: string;
  partner_user_id: string | null;
  partner_username: string | null;
  reason: "DEFLATOR_PAIR" | string;
  evidence: {
    deflator_hands?: number;
    /** Mãos de Jogo Real que os dois jogaram juntos (base da frequência da trava). */
    hands_together?: number;
    cashback_cents?: number;
    gross_cents?: number;
    net_cents?: number;
    window_days?: number;
  };
  status: "OPEN" | "RELEASED" | "BANNED";
  opened_at: string;
  review_due_at: string;
  /** Aberta e com o prazo de 48 horas vencido. */
  overdue: boolean;
  decided_at: string | null;
  decision_note: string | null;
}

/** GET /api/me/integrity-hold — o jogador vê se a conta está em análise. */
export interface MyIntegrityHold {
  on_hold: boolean;
  review_due_at: string | null;
  message: string | null;
}

/** GET /api/admin/antifraud/alerts — relatório real do Jogo Real (E-01). */
export interface AntifraudAlertSummary {
  window_days: number;
  network_retention_days: number;
  bot_detection_active: boolean;
  system_status: "REVIEW" | "NO_ALERTS";
  chip_alerts_count: number;
  same_network_pairs_count: number;
  flagged_held_withdrawals_count: number;
  deflator_alerts_count: number;
  chip_pairs: AntifraudChipPair[];
  network_pairs: AntifraudNetworkPair[];
  held_withdrawals: AntifraudHeldWithdrawal[];
  deflator_pairs: AntifraudDeflatorPair[];
}

export interface TableResponse {
  id: string;
  name: string;
  players: number;
  max_players: number;
  small_blind: number;
  big_blind: number;
  min_buy_in: number;
  max_buy_in: number;
  game_type: string;
  money_mode: string;
  /** `holdem` | `short_deck` | `omaha` | `pineapple_draw` */
  poker_variant: string;
  /** Bots da casa sentados (já contados em `players`). */
  bots?: number;
}

export interface BlindLevelDto {
  level: number;
  small_blind: number;
  big_blind: number;
  ante: number;
  duration_minutes: number;
}

export interface TournamentInfoResponse {
  id: string;
  name: string;
  buy_in: number;
  /** Taxa 15% por cima do buy-in (0 em freeroll). */
  fee_cents: number;
  starting_stack: number;
  max_players: number;
  table_max_players: number;
  registered_players: number;
  status: string;
  players_remaining: number;
  prize_pool: number;
  guaranteed_prize: number;
  is_freeroll: boolean;
  allow_rebuy: boolean;
  rebuy_cost: number;
  rebuy_chips: number;
  rebuy_max_count: number;
  rebuy_stack_threshold: number;
  rebuy_max_level: number;
  allow_addon: boolean;
  addon_cost: number;
  addon_chips: number;
  /** Último nível (inclusive) para comprar o add-on. */
  addon_max_level: number;
  /** Nível de blinds em jogo (0 antes do início). */
  current_level: number;
  blind_levels: BlindLevelDto[];
  gameplay_ready: boolean;
  money_mode: string;
  /** `holdem` | `short_deck` | `omaha` | `pineapple_draw` */
  poker_variant: string;
  final_table_variant?: string | null;
  final_table_max_players?: number | null;
  scheduled_start_at?: number | null;
  auto_start_min_players?: number | null;
  live_table_id?: string | null;
  live_table_ids?: string[];
}

export interface JoinResponse {
  seat: number;
  chips: number;
}

export interface WebSocketTicketResponse {
  ticket: string;
  expires_in: number;
}

export interface ClubResponse {
  id?: string;
  name: string;
  subdomain: string;
  custom_theme_json?: unknown;
  status: string;
}

export interface ClubFinancialsResponse {
  club_id: string;
  name: string;
  balance: number;
  total_rake_generated: number;
  net_club_rake: number;
  platform_fee_paid: number;
}

export interface ClubAgentResponse {
  agent_id: string;
  name: string;
  rakeback_percentage: number;
  total_players_referred: number;
  total_commission_earned: number;
}

export interface PlayerWsData {
  id: string;
  name: string;
  chips: number;
  bet: number;
  cards: string[];
  /** true quando foldou (visível p/ marcar showdown). Ausente = mesa antiga. */
  folded?: boolean;
  is_active: boolean;
  is_dealer: boolean;
  seat: number;
  is_sitting?: boolean;
  /** Brazilian Pineapple: cartas trocadas na street atual (0 ou 1); ausente/null = ainda não decidiu. */
  draw_count?: number | null;
  /** Brazilian Pineapple (v4): carta descartada no river, pública para toda a mesa. */
  river_discard?: string | null;
  /** Bot da casa (conta `is_bot` no servidor); ausente = servidor antigo. */
  is_bot?: boolean;
}

/** Selo de estilo do jogador (decisão do proprietário em 06/12/2026). */
export type SeloId =
  | "nit"
  | "apertado_agressivo"
  | "solto_agressivo"
  | "maniaco"
  | "pagador"
  | "solto_passivo"
  | "tubarao";

/** Perfil de um jogador sentado: últimas 1.000 mãos na mesma modalidade, cash ou torneio. */
export interface PlayerProfileView {
  hands: number;
  /** Total geral de mãos no modo da mesa: cash + torneio, todas as modalidades. */
  total_hands?: number;
  /** Bot da casa. */
  is_bot?: boolean;
  /** Só bot em mesa de Jogo Real: resultado em centavos, depois do rake. */
  profit_loss_cents?: number | null;
  /** Falso abaixo de 50 mãos: só o total de mãos. */
  enough_data: boolean;
  vpip: number | null;
  pfr: number | null;
  three_bet: number | null;
  cbet: number | null;
  fold_to_cbet: number | null;
  triple_barrel: number | null;
  triple_barrel_chances: number;
  selo: { id: SeloId; label: string; explanation: string } | null;
  selo_provisional: boolean;
  traits: string[];
}

export interface TableProfilesResponse {
  poker_variant: string;
  game_type: "cash" | "tournament";
  money_mode?: "play" | "real";
  /** Por id do jogador. */
  players: Record<string, PlayerProfileView>;
}

export interface PotWsData {
  name: string;
  amount: number;
  eligible_players: string[];
}

export interface ShowdownEntry {
  player_id: string;
  player_name: string;
  hand_name: string | null;
  cards: string[];
}

export type ServerMessage =
  | {
      type: "welcome";
      /** `null` para quem só assiste. */
      player_id: string | null;
      seat: number | null;
      spectator?: boolean;
      /** Quantas pessoas assistem à mesa agora. */
      spectators?: number;
    }
  | { type: "spectators"; count: number }
  | {
      type: "table_state";
      /** Presente nas mesas de torneio. */
      tournament_id?: string;
      players: PlayerWsData[];
      community_cards: string[];
      stage: string;
      pots: PotWsData[];
      betting_structure?: string | null;
      /** Brazilian Pineapple: o jogador da vez troca ou mantém antes de apostar (v6: rodada de troca de todos antes das apostas). */
      drawing?: boolean;
      /** Brazilian Pineapple: descarte obrigatório em andamento, antes das apostas (no turn desde a v5; v6: rodada de descarte de todos). */
      discarding?: boolean;
      ante?: number;
      ante_paid?: number;
      ante_player_id?: string | null;
      hand_id?: string | null;
      available_actions: string[];
      call_amount: number;
      minimum_wager: number;
      maximum_wager: number;
      /** ids dos vencedores quando a mão termina (showdown). */
      winners?: string[];
      /** jogos revelados no showdown (vazio fora dele). */
      showdown?: ShowdownEntry[];
      is_finished?: boolean;
      /** Segundos restantes do tempo normal do turno (servidor). */
      time_bank?: number;
      /** Tempo extra (5 s por jogada) que o jogador da vez ainda tem. */
      time_bank_reserve?: number;
      table_id?: string;
      current_bet_to_match?: number;
      min_raise?: number;
      /** Embaralhamento verificável: lacre da mão, lacre da próxima e revelação no fim. */
      fair?: FairState;
    }
  | { type: "pong" }
  | {
      type: "table_info";
      name: string;
      small_blind: number;
      big_blind: number;
      game_type: string;
    }
  | { type: "error"; message: string }
  | {
      type: "deflator_triggered";
      loser_name: string;
      winner_name: string;
      cashback_amount: number;
      deflator_percent?: number;
      loser_equity_percent?: number;
      odds_broken?: number;
      prevented_elimination: boolean;
      is_tournament: boolean;
    };

export type ClientMessage =
  | { type: "action"; action: string; amount?: number }
  | { type: "ping" }
  | { type: "get_table_info" }
  | { type: "sit_out" }
  | { type: "sit_in" }
  | { type: "fair_seed"; commit: string; seed: string };

/** Revelação do embaralhamento, enviada só com a mão encerrada. */
export interface FairReveal {
  /** Semente do servidor, em hexadecimal (32 bytes). */
  seed: string;
  /** Mistura `id:semente|id:semente` de quem recebeu cartas. */
  client_seed: string;
  nonce: number;
  deck: "full" | "short";
  /** Destino de cada carta tirada do topo: `h:<id>`, `b`, `c` ou `d:<id>`. */
  deal_log: string[];
}

export interface FairState {
  /** Lacre (SHA-256 da semente) da mão em jogo ou recém-encerrada. */
  hash?: string | null;
  /** Lacre da próxima mão, publicado antes de ela começar. */
  next_hash?: string;
  reveal?: FairReveal;
}

/** Linha do livro único do dinheiro (`GET /api/wallet/ledger`). */
export interface WalletLedgerEntry {
  id: number;
  wallet: "pm_cash" | "pm_mtt" | "real";
  amount_cents: number;
  balance_after_cents: number;
  reason: string;
  reference?: string | null;
  created_at: string;
}
