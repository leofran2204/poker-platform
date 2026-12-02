import { describe, expect, it } from "vitest";
import { railPath, railShape, seatRing, tuftPoints } from "./tableRail";

describe("borda estofada da mesa", () => {
  it("reduz o raio gigante do computador a um estádio e lê o oval do celular em %", () => {
    const desktop = railShape(960, 480, 22, "9999px");
    expect(desktop.rx).toBeCloseTo(240, 6);
    expect(desktop.ry).toBeCloseTo(240, 6);
    const mobile = railShape(390, 468, 14, "46% 30%");
    expect(mobile.rx).toBeCloseTo(179.4, 6);
    expect(mobile.ry).toBeCloseTo(140.4, 6);
  });

  it("distribui os botões pela linha do meio da borda, sem sair dela", () => {
    const shape = railShape(960, 480, 22, "9999px");
    const points = tuftPoints(shape, 75);
    expect(points.length).toBeGreaterThan(25);
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(10);
      expect(p.x).toBeLessThanOrEqual(950);
      expect(p.y).toBeGreaterThanOrEqual(10);
      expect(p.y).toBeLessThanOrEqual(470);
    }
    // O primeiro botão fica no lado reto de cima, alinhado com a borda.
    expect(points[0].y).toBeCloseTo(11, 0);
    expect(points[0].angle).toBeCloseTo(0, 0);
  });

  it("põe o herói embaixo no centro e os outros em sentido horário, sobre a borda", () => {
    const shape = railShape(960, 480, 22, "9999px");
    const ring = seatRing(shape, 9);
    expect(ring).toHaveLength(9);
    expect(ring[0].x).toBeCloseTo(480, 0);
    expect(ring[0].y).toBeCloseTo(469, 0);
    expect(ring[0].ny).toBeCloseTo(1, 5);
    // O seguinte fica à esquerda do herói, e o do meio da lista, em cima.
    expect(ring[1].x).toBeLessThan(480);
    expect(ring[4].y).toBeLessThan(240);
    expect(ring[8].x).toBeGreaterThan(480);
    for (let i = 1; i < 9; i++) {
      const d = Math.hypot(ring[i].x - ring[i - 1].x, ring[i].y - ring[i - 1].y);
      expect(d).toBeGreaterThan(150);
    }
  });

  it("deixa a mesma distância entre vizinhos e espelha os lados, no PC e no celular", () => {
    const shapes = [railShape(900, 450, 22, "9999px"), railShape(326, 424, 14, "46% 30%"), railShape(264, 343, 14, "46% 30%")];
    for (const shape of shapes) {
      for (let n = 2; n <= 9; n++) {
        const ring = seatRing(shape, n);
        const gaps = ring.map((p, i) => Math.hypot(p.x - ring[(i + 1) % n].x, p.y - ring[(i + 1) % n].y));
        // Critério de pronto: no máximo 10% de diferença entre o maior e o menor espaço.
        expect(Math.max(...gaps) / Math.min(...gaps)).toBeLessThan(1.1);
        for (let v = 1; v < n; v++) {
          expect(ring[v].x).toBeCloseTo(shape.width - ring[n - v].x, 3);
          expect(ring[v].y).toBeCloseTo(ring[n - v].y, 3);
        }
      }
    }
  });

  it("não desenha nada numa mesa sem tamanho", () => {
    expect(tuftPoints(railShape(0, 0, 22, "9999px"), 75)).toEqual([]);
    expect(railPath(railShape(960, 480, 22, "9999px"), 11)).toMatch(/^M .* Z$/);
  });
});
