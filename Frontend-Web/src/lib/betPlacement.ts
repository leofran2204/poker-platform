/**
 * Onde pôr as fichas apostadas (02/12/2026), como numa mesa de clube: o jogador fica na
 * borda e a aposta logo depois da linha dourada, na frente dele. Se ali já houver algo
 * (cartas, pote, outra ficha), a aposta entra um pouco mais no feltro, na mesma direção.
 * Medidas em px, relativas à área interna da mesa.
 */

export interface Box { x: number; y: number; w: number; h: number }
export interface Spot { x: number; y: number }
/** Obstáculo com peso: encostar numa placa (nome) custa mais que encostar em outra ficha. */
export interface Obstacle extends Box { weight?: number }

/** Área em comum entre dois retângulos. */
export function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Centro da ficha no raio que sai de `origin` na direção `dir` (unitária, para dentro da mesa).
 * A borda de fora da ficha começa a `start` px da origem; se ali estiver ocupado, ela desliza
 * um pouco para o lado e, se ainda assim não couber, entra `step` px por vez, até `max`.
 * Fica no primeiro lugar sem tocar em nada; sem lugar livre, no de menor sobreposição,
 * pesada pelo `weight` de cada obstáculo.
 */
export function placeOnRay(
  origin: Spot,
  dir: Spot,
  size: { w: number; h: number },
  obstacles: Obstacle[],
  start: number,
  max: number,
  step = 4,
  margin = 3,
): Spot {
  // Meia medida da ficha na direção do raio: assim a borda dela, e não o centro, encosta na linha.
  const half = (Math.abs(dir.x) * size.w + Math.abs(dir.y) * size.h) / 2;
  let best: Spot | null = null;
  let bestCost = Infinity;
  // Ocupado na frente do dono: tenta deslizar um pouco para o lado antes de entrar mais no feltro.
  const side = { x: -dir.y, y: dir.x };
  const slide = Math.min(size.w, size.h * 1.2);
  for (let d = start; d <= Math.max(start, max); d += step) {
    for (const k of [0, 1, -1, 2, -2]) {
      const c = { x: origin.x + dir.x * (d + half) + side.x * slide * k, y: origin.y + dir.y * (d + half) + side.y * slide * k };
      const box = { x: c.x - size.w / 2 - margin, y: c.y - size.h / 2 - margin, w: size.w + 2 * margin, h: size.h + 2 * margin };
      const overlap = obstacles.reduce((sum, o) => sum + overlapArea(box, o) * (o.weight ?? 1), 0);
      if (overlap === 0) return c;
      const cost = overlap + Math.abs(k) * 0.01;
      if (cost < bestCost) {
        bestCost = cost;
        best = c;
      }
    }
  }
  return best ?? { x: origin.x + dir.x * (start + half), y: origin.y + dir.y * (start + half) };
}
