import { useLayoutEffect, useRef, useState } from "react";
import type { PlayerProfileView, SeloId } from "@/api/types";
import { formatBrlFromCents } from "@/lib/money";

/** Nome curto do selo para caber embaixo do assento no celular. */
export const SELO_SHORT: Record<SeloId, string> = {
  nit: "Nit",
  apertado_agressivo: "Apertado-agr.",
  solto_agressivo: "Solto-agr.",
  maniaco: "Maníaco",
  pagador: "Pagador",
  solto_passivo: "Solto-pass.",
  tubarao: "Tubarão",
};

/** Abaixo disso o 3-barril aparece com o aviso «poucos dados». */
const MIN_TRIPLE_BARREL_CHANCES = 30;
/** O mesmo mínimo de mãos da API (`MIN_HANDS_NUMBERS`). */
const MIN_HANDS_NUMBERS = 50;
const PANEL_GAP = 6;
const VIEWPORT_MARGIN = 8;

const pct = (value: number | null) => (value === null ? "—" : `${value}%`);

/** Lucro/Prejuízo do bot da casa com sinal sempre visível: «+ R$ 30,00» ou «− R$ 50,00». */
export function formatProfitLoss(cents: number): string {
  const sign = cents > 0 ? "+" : cents < 0 ? "−" : "";
  const value = formatBrlFromCents(Math.abs(cents));
  return sign ? `${sign} ${value}` : value;
}

interface Props {
  name: string;
  profile: PlayerProfileView;
  tournament: boolean;
  /** Assento clicado: o painel abre embaixo dele (ou em cima, se não couber). */
  anchor: DOMRect;
  onPointerEnter: () => void;
  onPointerLeave: (event: React.PointerEvent) => void;
}

/** Painel do perfil de um oponente (decisão do proprietário em 07/12/2026):
 *  abre com um clique no assento e fecha quando o mouse sai do assento e do painel. */
export function PlayerProfilePanel({ name, profile, tournament, anchor, onPointerEnter, onPointerLeave }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const { width, height } = panel.getBoundingClientRect();
    const left = Math.min(
      Math.max(anchor.left + anchor.width / 2 - width / 2, VIEWPORT_MARGIN),
      window.innerWidth - width - VIEWPORT_MARGIN,
    );
    const below = anchor.bottom + PANEL_GAP;
    const top =
      below + height <= window.innerHeight - VIEWPORT_MARGIN
        ? below
        : Math.max(VIEWPORT_MARGIN, anchor.top - height - PANEL_GAP);
    setPlace({ top, left });
  }, [anchor, profile]);

  const rows: { label: string; value: string; help: string }[] = [
    { label: "VPIP", value: pct(profile.vpip), help: "Entra no pote por vontade própria" },
    { label: "PFR", value: pct(profile.pfr), help: "Aumenta antes do flop" },
    { label: "3-bet", value: pct(profile.three_bet), help: "Aumenta de novo quando alguém já aumentou" },
    { label: "C-bet", value: pct(profile.cbet), help: "Aposta no flop depois de aumentar antes dele" },
    { label: "Folda para c-bet", value: pct(profile.fold_to_cbet), help: "Desiste quando apostam no flop contra ele" },
    {
      label: "3-barril",
      value: `${pct(profile.triple_barrel)} · ${profile.triple_barrel_chances} ${profile.triple_barrel_chances === 1 ? "vez" : "vezes"}${
        profile.triple_barrel_chances < MIN_TRIPLE_BARREL_CHANCES ? " · poucos dados" : ""
      }`,
      help: "Aposta no flop, no turn e no river",
    },
  ];

  return (
    <div
      ref={ref}
      className="zt-profile-panel"
      role="dialog"
      aria-label={`Perfil de ${name}`}
      style={place ? { top: place.top, left: place.left } : { top: anchor.bottom + PANEL_GAP, left: anchor.left, visibility: "hidden" }}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <p className="zt-profile-name">{profile.is_bot ? `🤖 ${name}` : name}</p>
      {profile.is_bot && (
        <div className="zt-profile-bot">
          <p>
            <strong>Bot da casa.</strong> Vê só as próprias cartas e as mesmas estatísticas que você. No fim de cada mão, as
            cartas dele abrem para a mesa.
          </p>
          {typeof profile.profit_loss_cents === "number" && (
            <p className="zt-profile-pl">
              Lucro/Prejuízo:{" "}
              <strong className={profile.profit_loss_cents < 0 ? "is-loss" : profile.profit_loss_cents > 0 ? "is-profit" : ""}>
                {formatProfitLoss(profile.profit_loss_cents)}
              </strong>
            </p>
          )}
          <a href="/bots" target="_blank" rel="noopener">
            Como funcionam os bots
          </a>
        </div>
      )}
      {profile.selo ? (
        <>
          <p className="zt-profile-selo">
            {profile.selo.label}
            {profile.selo_provisional && <span className="zt-profile-provisional"> · provisório</span>}
          </p>
          <p className="zt-profile-help">{profile.selo.explanation}</p>
        </>
      ) : (
        profile.enough_data && <p className="zt-profile-help">Ainda sem selo: o jeito de jogar não se encaixa em nenhum.</p>
      )}
      {typeof profile.total_hands === "number" && (
        <p className="zt-profile-hands">
          {profile.total_hands.toLocaleString("pt-BR")} {profile.total_hands === 1 ? "mão" : "mãos"} no total (cash e
          torneio)
        </p>
      )}
      <p className={typeof profile.total_hands === "number" ? "zt-profile-help" : "zt-profile-hands"}>
        {profile.hands.toLocaleString("pt-BR")} {profile.hands === 1 ? "mão" : "mãos"} nesta modalidade
        {tournament ? " em torneio" : " no cash"}
      </p>
      {profile.enough_data ? (
        <dl className="zt-profile-stats">
          {rows.map((row) => (
            <div key={row.label}>
              <dt>
                {row.label} <strong>{row.value}</strong>
              </dt>
              <dd>{row.help}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="zt-profile-help">Poucos dados: os números aparecem a partir de {MIN_HANDS_NUMBERS} mãos.</p>
      )}
      {profile.traits.length > 0 && (
        <ul className="zt-profile-traits" aria-label="Marcas">
          {profile.traits.map((trait) => (
            <li key={trait}>{trait}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
