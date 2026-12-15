/** Estilos de bot e o selo que cada um ganha no perfil público. */
export const BOT_STYLES = [
  { id: "nit", label: "Nit" },
  { id: "tag", label: "Apertado-agr." },
  { id: "lag", label: "Solto-agr." },
  { id: "station", label: "Pagador" },
  { id: "maniac", label: "Maníaco" },
  { id: "loose_passive", label: "Solto-passivo" },
  { id: "shark", label: "Tubarão" },
] as const;

export type BotMix = Record<string, number>;

export const EMPTY_MIX: BotMix = Object.fromEntries(BOT_STYLES.map((style) => [style.id, 0]));

/** Atalhos do painel: os 4 estilos clássicos em partes iguais. */
export const BOT_MIX_PRESETS: { label: string; mix: BotMix }[] = [
  { label: "Mesa 1-1-1-1", mix: { ...EMPTY_MIX, nit: 1, tag: 1, lag: 1, station: 1 } },
  { label: "Mesa 2-2-2-2", mix: { ...EMPTY_MIX, nit: 2, tag: 2, lag: 2, station: 2 } },
];

/** Quantos bots o mix pede. */
export function mixTotal(mix: BotMix): number {
  return Object.values(mix).reduce((sum, n) => sum + n, 0);
}
