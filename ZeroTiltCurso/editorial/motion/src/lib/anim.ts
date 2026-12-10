import { Easing, interpolate, spring } from "remotion";

export const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
export const EASE_OUT = Easing.bezier(0.16, 1, 0.3, 1);
export const EASE_IN_OUT = Easing.bezier(0.65, 0, 0.35, 1);

/*
 * Curvas com nome para os próximos vídeos (10/12/2026), do repositório 99phx/documentary-collage-motion (MIT).
 * As duas de cima continuam nos vídeos já gravados. Uso: ramp(frame, início, duração, CURVES.EXPO_OUT_SNAP).
 * Duração sugerida em segundos; em frames, a 30 fps, multiplique por 30. A tela «Curvas» do Studio mostra todas.
 */
export const CURVES = {
  /** Entrada de carta, ficha e recorte: arranca forte e assenta devagar (0,35 a 0,75 s). */
  EXPO_OUT_SNAP: Easing.bezier(0.12, 0.88, 0.16, 1),
  /** Passagem rápida entre cenas, com o pico no meio (0,5 a 0,9 s). */
  WHIP_BELL_INOUT: Easing.bezier(0.76, 0, 0.24, 1),
  /** Saída que acelera logo antes do corte (0,2 a 0,3 s). */
  ANTICIPATE_EXIT_IN: Easing.bezier(0.7, 0, 0.9, 0.2),
  /**
   * Carimbo, selo e «all-in»: passa 10% do ponto e volta (0,24 a 0,42 s).
   * O cubic-bezier do repositório passava só 2,6%; este é o back.out(1.7) do GSAP que ele mesmo indica.
   */
  BACK_OVERSHOOT_POP: Easing.out(Easing.back(1.7)),
  /** Movimento de câmera pela mesa, sem tranco (1,1 a 1,8 s). */
  SMOOTH_PAN_SINE: Easing.bezier(0.42, 0, 0.18, 1),
  /** Velocidade constante, para o plano nunca ficar parado (o plano inteiro). */
  NEVER_DEAD_DRIFT: Easing.linear,
} as const;

export type CurveName = keyof typeof CURVES;

/** Plano nunca parado: zoom lento e constante enquanto a cena espera (escala de 1,00 a 1,06). */
export const drift = (frame: number, start: number, length: number, from = 1, to = 1.06) =>
  interpolate(frame, [start, start + length], [from, to], { ...CLAMP, easing: CURVES.NEVER_DEAD_DRIFT });

/** 0→1 suave entre `start` e `start + length`. */
export const ramp = (frame: number, start: number, length = 18, easing = EASE_OUT) =>
  interpolate(frame, [start, start + length], [0, 1], { ...CLAMP, easing });

/** Mola com leve ultrapassagem, para entradas com peso físico. */
export const pop = (frame: number, start: number, fps: number, damping = 14) =>
  spring({ frame: frame - start, fps, config: { damping, stiffness: 140, mass: 0.7 } });

/** Mola sem ultrapassagem, para movimentos de câmera e deslocamentos longos. */
export const glide = (frame: number, start: number, fps: number, duration = 30) =>
  spring({ frame: frame - start, fps, durationInFrames: duration, config: { damping: 200 } });

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Fichas como a mesa mostra: o número, sem «R$» (decisão do dono em 10/12/2026). */
export const fichas = (value: number) =>
  value.toFixed(2).replace(".", ",");

/** Entrada padrão de elementos: sobe e aparece. */
export const rise = (frame: number, start: number, distance = 34, length = 22) => {
  const t = ramp(frame, start, length);
  return { opacity: t, transform: `translateY(${(1 - t) * distance}px)` };
};
