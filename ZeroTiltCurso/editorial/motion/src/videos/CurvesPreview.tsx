import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { CURVES, CurveName, ramp } from "../lib/anim";
import { C, DISPLAY, UI } from "../theme";

/* Tela de conferência das curvas de lib/anim.ts: só no Studio, não vira vídeo publicado. */

const START = 15;
const TRACK = 1100;
const ROWS: { name: CurveName; seconds: number; use: string }[] = [
  { name: "EXPO_OUT_SNAP", seconds: 0.55, use: "Entrada de carta e ficha" },
  { name: "WHIP_BELL_INOUT", seconds: 0.7, use: "Passagem entre cenas" },
  { name: "ANTICIPATE_EXIT_IN", seconds: 0.25, use: "Saída antes do corte" },
  { name: "BACK_OVERSHOOT_POP", seconds: 0.33, use: "Carimbo, selo, all-in" },
  { name: "SMOOTH_PAN_SINE", seconds: 1.4, use: "Câmera pela mesa" },
  { name: "NEVER_DEAD_DRIFT", seconds: 2, use: "Plano nunca parado" },
];

export const CURVES_PREVIEW_FRAMES = 90;

export const CurvesPreview: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: C.bg0, color: C.ivory, fontFamily: UI, padding: "70px 110px" }}>
      <div style={{ fontFamily: DISPLAY, fontSize: 64, fontWeight: 700, color: C.gold }}>Curvas</div>
      <div style={{ fontSize: 28, color: C.muted, marginBottom: 40 }}>Cada bolinha anda na duração sugerida da curva.</div>
      {ROWS.map(({ name, seconds, use }) => {
        const t = ramp(frame, START, Math.round(seconds * 30), CURVES[name]);
        return (
          <div key={name} style={{ display: "flex", alignItems: "center", height: 130 }}>
            <div style={{ width: 520 }}>
              <div style={{ fontSize: 30, fontWeight: 700 }}>{name}</div>
              <div style={{ fontSize: 24, color: C.faint }}>
                {use} · {seconds.toFixed(2).replace(".", ",")} s
              </div>
            </div>
            <div style={{ position: "relative", width: TRACK, height: 4, background: C.line }}>
              <div
                style={{
                  position: "absolute",
                  top: -20,
                  left: -22,
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  background: C.gold,
                  transform: `translateX(${t * TRACK}px)`,
                }}
              />
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
