import type { ReactNode } from "react";
import { parseCard, suitSymbol, type Suit } from "@/lib/cards";

interface Props {
  code?: string;
  faceDown?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
  /** Inline no texto de tips — mesmo visual da mesa, menor. */
  inline?: boolean;
  /** Realce dourado (carta usada no jogo vencedor do showdown). */
  highlight?: boolean;
}

const SUIT_PT: Record<"s" | "h" | "d" | "c", string> = {
  s: "espadas",
  h: "copas",
  d: "ouros",
  c: "paus",
};

// Naipe desenhado (03/12/2026): a fonte das cartas não tem naipes, e o navegador pegava o naipe de
// outra fonte e o engrossava à força. O desenho próprio sai fino e igual em todo aparelho.
// O tamanho segue a letra (em), então as regras de tamanho da mesa continuam valendo.
const SUIT_SHAPE: Record<Suit, ReactNode> = {
  h: <path d="M12 21.4 10.6 20C5.4 15.4 2 12.3 2 8.5 2 5.4 4.4 3 7.5 3c1.7 0 3.4.8 4.5 2.1C13.1 3.8 14.8 3 16.5 3 19.6 3 22 5.4 22 8.5c0 3.8-3.4 6.9-8.6 11.5L12 21.4z" />,
  d: <path d="M12 1.5c2.5 4 5 7.3 8.5 10.5-3.5 3.2-6 6.5-8.5 10.5-2.5-4-5-7.3-8.5-10.5C7 8.8 9.5 5.5 12 1.5z" />,
  s: <path d="M12 2C9 6.5 3 9.6 3 14c0 2.8 2.2 4.6 4.6 4.6 1.5 0 2.7-.6 3.5-1.6-.3 1.9-1.1 3.4-2.6 4.5v.5h7v-.5c-1.5-1.1-2.3-2.6-2.6-4.5.8 1 2 1.6 3.5 1.6 2.4 0 4.6-1.8 4.6-4.6C21 9.6 15 6.5 12 2z" />,
  c: (
    <>
      <circle cx="12" cy="7" r="4.4" />
      <circle cx="6.9" cy="13.3" r="4.4" />
      <circle cx="17.1" cy="13.3" r="4.4" />
      <circle cx="12" cy="12" r="3" />
      <path d="M11 12.5h2c0 3.8.9 7 3.3 9H7.7c2.4-2 3.3-5.2 3.3-9z" />
    </>
  ),
};

// Baralho de 4 cores (decisão do proprietário em 07/12/2026): ouros azul e paus verde, como nos
// sites de poker. Assim 7♣ e 7♠ não se confundem e duas cartas do mesmo naipe saltam aos olhos.
// Cores fixas (03/12/2026): a face da carta é sempre clara, então o naipe não segue o tema.
// O tema claro troca o red-700 por um rosa-claro de aviso, e as cartas ficavam rosadas.
const SUIT_COLOR: Record<Suit, string> = {
  s: "text-[#1f2328]",
  h: "text-[#c62828]",
  d: "text-[#1565c0]",
  c: "text-[#2e7d32]",
};

function SuitIcon({ suit }: { suit: Suit }) {
  return (
    <svg className="zt-suit" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {SUIT_SHAPE[suit]}
    </svg>
  );
}

const SIZE_CLASS: Record<NonNullable<Props["size"]>, string> = {
  xs: "h-7 w-5 text-[9px] p-0.5",
  sm: "h-[52px] w-[36px] text-[11px]",
  md: "h-[72px] w-[50px] text-sm",
  /** Comunitárias em destaque no centro da mesa. */
  lg: "h-[94px] w-[66px] text-lg",
};

export function PlayingCard({ code, faceDown, size = "md", inline = false, highlight = false }: Props) {
  const dim = SIZE_CLASS[size];
  const wrap = inline ? "inline-flex align-middle mx-0.5 shrink-0" : "";
  const glow = highlight ? "zt-card-winner" : "";

  if (faceDown || !code) {
    return (
      <span className={`zt-playing-card back ${dim} ${wrap}`} aria-label="Carta fechada" />
    );
  }

  const card = parseCard(code);
  if (!card) {
    return (
      <span className={`zt-playing-card ${dim} ${wrap} items-center justify-center text-xs text-ink`}>
        {code}
      </span>
    );
  }

  const color = SUIT_COLOR[card.suit];
  const big = size === "lg" ? "zt-card-pip text-[40px]" : size === "md" ? "text-[30px]" : "text-[21px]";

  return (
    <span
      className={`zt-playing-card ${dim} ${wrap} ${glow} ${color}`}
      role="img"
      title={`${card.rank}${suitSymbol(card.suit)}`}
      aria-label={`${card.rank} de ${SUIT_PT[card.suit]}`}
    >
      {size === "xs" ? (
        <>
          <span className="leading-none">{card.rank}</span>
          <span className="text-[14px] leading-none"><SuitIcon suit={card.suit} /></span>
        </>
      ) : (
        <>
          <span className="flex flex-col items-start leading-none">
            <span>{card.rank}</span>
            <span className="zt-corner-suit leading-none"><SuitIcon suit={card.suit} /></span>
          </span>
          <span className={`${big} self-end leading-none`} aria-hidden="true">
            <SuitIcon suit={card.suit} />
          </span>
        </>
      )}
    </span>
  );
}
