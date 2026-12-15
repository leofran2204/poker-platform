import { describe, expect, it } from "vitest";
import { BOT_MIX_PRESETS, BOT_STYLES, EMPTY_MIX, mixTotal } from "./botMix";

describe("atalhos do mix de bots", () => {
  it("Mesa 1-1-1-1 põe um de cada estilo clássico e soma 4", () => {
    const preset = BOT_MIX_PRESETS.find((p) => p.label === "Mesa 1-1-1-1");
    expect(preset?.mix).toEqual({ ...EMPTY_MIX, nit: 1, tag: 1, lag: 1, station: 1 });
    expect(mixTotal(preset!.mix)).toBe(4);
  });

  it("Mesa 2-2-2-2 soma 8", () => {
    const preset = BOT_MIX_PRESETS.find((p) => p.label === "Mesa 2-2-2-2");
    expect(mixTotal(preset!.mix)).toBe(8);
  });

  it("todo atalho só usa estilos que o painel conhece", () => {
    const ids = BOT_STYLES.map((s) => s.id as string);
    for (const { mix } of BOT_MIX_PRESETS) {
      expect(Object.keys(mix).sort()).toEqual([...ids].sort());
    }
  });
});
