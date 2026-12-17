import React from "react";
import { T, UI } from "../theme";
import { SuitIcon } from "./Card";
import { TableSlot, useStage } from "./Stage3D";

// Grão do couro: ruído fractal do próprio navegador do render, sem imagem externa.
const LEATHER_GRAIN = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'><filter id='g'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.32 0 0 0 0 0.22 0 0 0 0 0.04 0 0 0 0.6 0'/></filter><rect width='100%' height='100%' filter='url(%23g)'/></svg>")`;
const RAIL = 40;

// Feltro de luxo (01/12/2026): fibras finas, trama em sarja, brilho de veludo e adamascado de naipes.
const FELT_FIBERS = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='f'><feTurbulence type='fractalNoise' baseFrequency='1.2' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 1'/></filter><rect width='100%' height='100%' filter='url(%23f)'/></svg>")`;
const FELT_DAMASK = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'><g fill='white' font-family='serif' font-size='30' text-anchor='middle'><text x='30' y='42'>%E2%99%A0</text><text x='90' y='42'>%E2%99%A5</text><text x='30' y='102'>%E2%99%A6</text><text x='90' y='102'>%E2%99%A3</text></g></svg>")`;
const FELT_LAYERS = [
  "radial-gradient(ellipse at 50% 34%, rgba(220,255,235,0.06) 0%, rgba(220,255,235,0.02) 32%, rgba(220,255,235,0) 55%)",
  FELT_FIBERS,
  "repeating-linear-gradient(45deg, rgba(255,255,255,0.02) 0 1px, rgba(255,255,255,0) 1px 5px)",
  "repeating-linear-gradient(-45deg, rgba(0,0,0,0.06) 0 1px, rgba(0,0,0,0) 1px 5px)",
  "radial-gradient(ellipse at 50% 42%, #1f8a55 0%, #12603a 50%, #08371f 100%)",
].join(", ");

/** Costura: pontos claros com a sombra do furo logo abaixo. */
const Stitch: React.FC<{ width: number; height: number; offset: number }> = ({ width, height, offset }) => {
  const shape = { x: offset, width: width - 2 * offset, height: height - 2 * offset, rx: height / 2 - offset, ry: height / 2 - offset, fill: "none", strokeDasharray: "10 7", strokeLinecap: "round" as const };
  return (
    <>
      <rect {...shape} y={offset + 1.5} stroke="rgba(70,46,6,0.55)" strokeWidth={2.6} />
      <rect {...shape} y={offset} stroke="rgba(255,244,214,0.9)" strokeWidth={2.2} />
    </>
  );
};

/** Ponto e direção a uma distância `d` ao longo da linha do meio da borda (forma de estádio). */
function railPoint(width: number, height: number, d: number): { x: number; y: number; angle: number } {
  const r = height / 2 - RAIL / 2;
  const straight = width - height;
  const arc = Math.PI * r;
  const cxL = height / 2;
  const cxR = width - height / 2;
  const cy = height / 2;
  if (d < straight) return { x: cxL + d, y: RAIL / 2, angle: 0 };
  d -= straight;
  if (d < arc) { const t = -Math.PI / 2 + d / r; return { x: cxR + r * Math.cos(t), y: cy + r * Math.sin(t), angle: t + Math.PI / 2 }; }
  d -= arc;
  if (d < straight) return { x: cxR - d, y: height - RAIL / 2, angle: Math.PI };
  d -= straight;
  const t = Math.PI / 2 + d / r;
  return { x: cxL + r * Math.cos(t), y: cy + r * Math.sin(t), angle: t + Math.PI / 2 };
}

/** Capitonê: botões afundados no couro, com a sombra da cova e as pregas em X. */
const Tufts: React.FC<{ width: number; height: number }> = ({ width, height }) => {
  const perimeter = 2 * (width - height) + 2 * Math.PI * (height / 2 - RAIL / 2);
  const count = Math.round(perimeter / 78);
  const gap = perimeter / count;
  const points = Array.from({ length: count }, (_, i) => railPoint(width, height, (i + 0.5) * gap));
  return (
    <>
      <defs>
        <filter id="zt-tuft-puff" x="-50%" y="-100%" width="200%" height="300%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <radialGradient id="zt-tuft-dimple">
          <stop offset="0%" stopColor="rgba(58,36,4,0.7)" />
          <stop offset="100%" stopColor="rgba(58,36,4,0)" />
        </radialGradient>
        <radialGradient id="zt-tuft-button" cx="38%" cy="32%" r="70%">
          <stop offset="0%" stopColor="#fbeab4" />
          <stop offset="55%" stopColor="#c99b3c" />
          <stop offset="100%" stopColor="#7a5614" />
        </radialGradient>
      </defs>
      {points.map((p, i) => {
        const half = gap / 2;
        return (
          <g key={i} transform={`translate(${p.x} ${p.y}) rotate(${(p.angle * 180) / Math.PI})`}>
            {/* Almofada entre este botão e o próximo: o couro estufa entre as covas. */}
            <ellipse cx={half} rx={gap * 0.3} ry={7} fill="rgba(255,242,205,0.42)" filter="url(#zt-tuft-puff)" />
            {/* Pregas em losango: do botão até a costura, no meio do caminho para o vizinho. */}
            {[[half, 11], [half, -11], [-half, 11], [-half, -11]].map(([dx, dy]) => (
              <line key={`${dx}:${dy}`} x1={0} y1={0} x2={dx} y2={dy} stroke="rgba(66,42,5,0.42)" strokeWidth={1.7} strokeLinecap="round" />
            ))}
            <ellipse rx={15} ry={11} fill="url(#zt-tuft-dimple)" />
            <circle r={6.5} fill="url(#zt-tuft-button)" stroke="rgba(66,42,5,0.75)" strokeWidth={1} />
          </g>
        );
      })}
    </>
  );
};

/** Mesa oval de cassino: borda estofada de couro dourado com capitonê e pesponto duplo (pedido do dono em 01/12/2026), feltro e linha dourada interna. */
export const Table: React.FC<{ x: number; y: number; width: number; height: number; opacity?: number }> = (props) =>
  useStage() ? <TableSlot x={props.x} y={props.y} width={props.width} height={props.height} /> : <FlatTable {...props} />;

const FlatTable: React.FC<{ x: number; y: number; width: number; height: number; opacity?: number }> = ({
  x,
  y,
  width,
  height,
  opacity = 1,
}) => (
  <div
    style={{
      position: "absolute",
      left: x - width / 2,
      top: y - height / 2,
      width,
      height,
      borderRadius: height / 2,
      opacity,
      background: "linear-gradient(180deg, #f0d27e 0%, #d6a947 35%, #b3842b 68%, #7f5a17 100%)",
      boxShadow: "0 40px 90px rgba(0,0,0,0.55), 0 0 0 2px rgba(88,60,10,0.85), inset 0 5px 8px rgba(255,246,214,0.55), inset 0 -7px 12px rgba(70,46,6,0.55)",
    }}
  >
    <div style={{ position: "absolute", inset: 0, borderRadius: height / 2, backgroundImage: LEATHER_GRAIN, mixBlendMode: "multiply", opacity: 0.55 }} />
    <svg width={width} height={height} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
      <defs>
        <filter id="zt-rail-soft" x="-5%" y="-5%" width="110%" height="110%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>
      {/* Volume do estofado: faixa clara e difusa no meio da borda. */}
      <rect
        x={RAIL / 2}
        y={RAIL / 2 - 3}
        width={width - RAIL}
        height={height - RAIL}
        rx={height / 2 - RAIL / 2}
        ry={height / 2 - RAIL / 2}
        fill="none"
        stroke="rgba(255,238,190,0.25)"
        strokeWidth={RAIL * 0.42}
        filter="url(#zt-rail-soft)"
      />
      <Tufts width={width} height={height} />
      <Stitch width={width} height={height} offset={9} />
      <Stitch width={width} height={height} offset={RAIL - 10} />
    </svg>
    <div
      style={{
        position: "absolute",
        inset: RAIL,
        borderRadius: height / 2,
        backgroundImage: FELT_LAYERS,
        // Fibras em cinza neutro com soft-light: escurecem e clareiam por igual, sem lavar o verde.
        backgroundBlendMode: "normal, soft-light, normal, normal, normal",
        // Friso dourado entre o couro e o feltro, com a sombra do couro caindo sobre o pano.
        boxShadow: "inset 0 0 70px rgba(0,0,0,0.55), inset 0 10px 16px rgba(0,0,0,0.35), 0 0 0 3px #e7c769, 0 0 0 4px rgba(88,60,10,0.9)",
      }}
    />
    {/* Adamascado: naipes em tom sobre tom, só percebidos de perto. */}
    <div style={{ position: "absolute", inset: RAIL, borderRadius: height / 2, backgroundImage: FELT_DAMASK, backgroundSize: "120px 120px", opacity: 0.045 }} />
    {/* Friso dourado duplo, como a linha de apostas das mesas de cassino. */}
    <div style={{ position: "absolute", inset: RAIL + 40, borderRadius: height / 2, border: "2px solid rgba(236,205,120,0.55)" }} />
    <div style={{ position: "absolute", inset: RAIL + 48, borderRadius: height / 2, border: "1px solid rgba(236,205,120,0.35)" }} />
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
        opacity: 0.34,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 6,
      }}
    >
      <SuitIcon suit="s" size={120} color={T.goldSoft} />
      <div style={{ fontFamily: UI, fontWeight: 800, letterSpacing: 10, color: T.goldSoft, fontSize: 32, textShadow: "0 2px 3px rgba(0,0,0,0.45)" }}>
        ZERO TILT
      </div>
    </div>
  </div>
);

type SeatProps = {
  x: number;
  y: number;
  name: string;
  stack?: string;
  active?: number;
  hero?: boolean;
  folded?: number;
  badge?: string;
  badgeColor?: string;
  badgeOpacity?: number;
  dealer?: boolean;
  opacity?: number;
  scale?: number;
};

/** Assento: avatar, nome e stack, com realce de vez e selo de ação. */
export const Seat: React.FC<SeatProps> = ({
  x,
  y,
  name,
  stack,
  active = 0,
  hero = false,
  folded = 0,
  badge,
  badgeColor = T.gold,
  badgeOpacity = 1,
  dealer = false,
  opacity = 1,
  scale = 1,
}) => (
  <div
    style={{
      position: "absolute",
      left: x,
      top: y,
      transform: `translate(-50%, -50%) scale(${scale})`,
      opacity: opacity * (1 - 0.55 * folded),
      display: "flex",
      alignItems: "center",
      gap: 14,
      padding: "12px 22px 12px 12px",
      borderRadius: 999,
      background: "linear-gradient(180deg, rgba(14,30,21,0.96), rgba(6,15,10,0.96))",
      border: `2px solid ${active > 0 ? `rgba(236,200,95,${0.4 + 0.6 * active})` : "rgba(255,255,255,0.08)"}`,
      boxShadow: `0 14px 30px rgba(0,0,0,0.5)${active > 0 ? `, 0 0 ${28 * active}px rgba(236,200,95,${0.45 * active})` : ""}`,
      filter: folded > 0 ? `grayscale(${folded})` : undefined,
      whiteSpace: "nowrap",
    }}
  >
    <div
      style={{
        width: 52,
        height: 52,
        borderRadius: 999,
        display: "grid",
        placeItems: "center",
        fontFamily: UI,
        fontWeight: 800,
        fontSize: 24,
        color: hero ? T.ink : T.goldSoft,
        background: hero ? `linear-gradient(160deg, ${T.goldSoft}, ${T.gold})` : "rgba(236,217,154,0.12)",
        border: hero ? "none" : "1px solid rgba(236,217,154,0.3)",
      }}
    >
      {name.slice(0, 1)}
    </div>
    <div style={{ fontFamily: UI, lineHeight: 1.15 }}>
      <div style={{ color: T.ivory, fontWeight: 700, fontSize: 28 }}>{name}</div>
      {stack && <div style={{ color: T.goldSoft, fontWeight: 700, fontSize: 24 }}>{stack}</div>}
    </div>
    {dealer && (
      <div
        style={{
          position: "absolute",
          right: -18,
          bottom: -14,
          width: 38,
          height: 38,
          borderRadius: 999,
          background: T.paper,
          color: T.ink,
          display: "grid",
          placeItems: "center",
          fontFamily: UI,
          fontWeight: 800,
          fontSize: 18,
          boxShadow: "0 6px 14px rgba(0,0,0,0.45)",
        }}
      >
        D
      </div>
    )}
    {badge && (
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: -26,
          transform: `translateX(-50%) scale(${0.8 + 0.2 * badgeOpacity})`,
          opacity: badgeOpacity,
          padding: "6px 16px",
          borderRadius: 999,
          background: badgeColor,
          color: T.ink,
          fontFamily: UI,
          fontWeight: 800,
          fontSize: 18,
          letterSpacing: 1.5,
          boxShadow: "0 8px 18px rgba(0,0,0,0.4)",
        }}
      >
        {badge}
      </div>
    )}
  </div>
);
