import { describe, expect, it } from "vitest";
import { overlapArea, placeOnRay, type Box } from "./betPlacement";

const bet = { w: 70, h: 22 };
const boxOf = (c: { x: number; y: number }): Box => ({ x: c.x - bet.w / 2, y: c.y - bet.h / 2, w: bet.w, h: bet.h });

describe("fichas apostadas na frente do jogador", () => {
  it("encosta a borda da ficha logo depois da linha, na frente do dono", () => {
    // Jogador embaixo (y = 400), olhando para cima: a ficha começa 20 px para dentro.
    const spot = placeOnRay({ x: 160, y: 400 }, { x: 0, y: -1 }, bet, [], 20, 200);
    expect(spot.x).toBeCloseTo(160, 5);
    expect(spot.y).toBeCloseTo(400 - 20 - 11, 5);
  });

  it("entra um pouco mais no feltro quando ali já há cartas ou outra ficha", () => {
    const cards: Box = { x: 120, y: 340, w: 80, h: 40 };
    const spot = placeOnRay({ x: 160, y: 400 }, { x: 0, y: -1 }, bet, [cards], 20, 200);
    expect(overlapArea(boxOf(spot), cards)).toBe(0);
    expect(spot.x).toBeCloseTo(160, 5);
    expect(spot.y).toBeLessThan(340);
  });

  it("na lateral usa a largura da ficha para não passar da linha", () => {
    const spot = placeOnRay({ x: 0, y: 200 }, { x: 1, y: 0 }, bet, [], 16, 200);
    expect(spot.x - bet.w / 2).toBeCloseTo(16, 5);
  });

  it("sem lugar livre, prefere encostar em outra ficha a encostar no nome de um jogador", () => {
    const plate = { x: 0, y: 360, w: 320, h: 30, weight: 4 };
    const chip = { x: 0, y: 300, w: 320, h: 60, weight: 1 };
    const spot = placeOnRay({ x: 160, y: 400 }, { x: 0, y: -1 }, bet, [plate, chip], 0, 60);
    expect(overlapArea(boxOf(spot), plate)).toBe(0);
  });
});
