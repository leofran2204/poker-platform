import React from "react";
import { AbsoluteFill, Img, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { Som } from "./Som";
import logoStacked from "../../../../../Frontend-Web/public/brand/logomarca-empilhada.svg";
import logoWide from "../../../../../Frontend-Web/public/brand/logomarca.svg";
import { ramp } from "../lib/anim";
import { C, UI } from "../theme";

/**
 * Logomarca oficial (Escudo do nível + «Zero Tilt», padrão de 15/12/2026), do arquivo único do site:
 * `Frontend-Web/public/brand/logomarca-empilhada.svg`. `size` é a largura do escudo; `draw` faz a entrada.
 */
export const BrandMark: React.FC<{ size?: number; draw?: number }> = ({ size = 220, draw = 1 }) => (
  <Img
    src={logoStacked}
    style={{
      display: "block",
      height: size * 1.4,
      opacity: Math.min(1, draw * 1.3),
      transform: `scale(${0.9 + 0.1 * draw})`,
    }}
  />
);

/** Selo da marca no canto, em todos os quadros dos vídeos sem a moldura `Chrome` (padrão de 15/12/2026). */
export const CornerMark: React.FC = () => (
  <AbsoluteFill style={{ pointerEvents: "none" }}>
    <Img src={logoWide} style={{ position: "absolute", left: 64, bottom: 40, height: 46, opacity: 0.92 }} />
  </AbsoluteFill>
);

/** Fundo: gradiente profundo, luz lenta e vinheta. */
export const Background: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const x = 50 + 18 * Math.sin(t * 0.13);
  const y = 40 + 10 * Math.cos(t * 0.11);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 45%, ${C.bg1} 0%, ${C.bg0} 75%)` }} />
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at ${x}% ${y}%, ${C.glow} 0%, rgba(111,208,174,0) 38%)`,
        }}
      />
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) 55%, ${C.vignette} 100%)` }} />
    </AbsoluteFill>
  );
};

/** Moldura persistente: marca, capítulo e barra de progresso. */
export const Chrome: React.FC<{ chapter: string; chapterStart: number; label: string; progress: number }> = ({
  chapter,
  chapterStart,
  label,
  progress,
}) => {
  const frame = useCurrentFrame();
  const t = ramp(frame, chapterStart, 24);
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div style={{ position: "absolute", left: 72, top: 52, display: "flex", alignItems: "center", gap: 14 }}>
        <Img src={logoWide} style={{ height: 48, display: "block" }} />
        <div style={{ width: 1, height: 26, background: C.faint, opacity: 0.6 }} />
        <div style={{ fontFamily: UI, fontWeight: 800, letterSpacing: 5, fontSize: 20, color: C.goldSoft }}>{label}</div>
      </div>
      <div
        style={{
          position: "absolute",
          left: 72,
          bottom: 50,
          fontFamily: UI,
          fontWeight: 700,
          fontSize: 20,
          letterSpacing: 3,
          color: C.faint,
          textTransform: "uppercase",
          opacity: t,
          transform: `translateX(${(1 - t) * -20}px)`,
        }}
      >
        {chapter}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 5, background: "rgba(255,255,255,0.06)" }}>
        <div style={{ width: `${progress * 100}%`, height: "100%", background: `linear-gradient(90deg, ${C.goldDim}, ${C.gold})` }} />
      </div>
    </AbsoluteFill>
  );
};

/** Efeito sonoro posicionado num quadro local da cena. */
export const Sfx: React.FC<{ at: number; name: "deal" | "flip" | "chips" | "chip" | "whoosh" | "pop" | "stamp" | "alert"; volume?: number }> = ({
  at,
  name,
  volume = 0.45,
}) => (
  <Sequence from={Math.max(0, Math.round(at))} durationInFrames={90} layout="none">
    <Som src={staticFile(`sfx/${name}.wav`)} volume={volume} />
  </Sequence>
);
