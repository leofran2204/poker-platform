/**
 * Geometria da borda estofada da mesa (capitonê dourado, 01/12/2026).
 * A mesa é um retângulo com cantos elípticos: no computador vira um estádio
 * (`border-radius: 9999px`) e no celular um oval alto (`46% / 30%`).
 */

export interface RailShape {
  width: number;
  height: number;
  rail: number;
  rx: number;
  ry: number;
}

export interface RailPoint {
  x: number;
  y: number;
  /** Direção da borda no ponto, em graus. */
  angle: number;
}

function radiusPart(value: string, size: number): number {
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return 0;
  return value.trim().endsWith("%") ? (n / 100) * size : n;
}

/** Raios reais dos cantos, com a mesma redução que o navegador aplica a raios grandes demais. */
export function railShape(width: number, height: number, rail: number, radiusCss: string): RailShape {
  const [h, v = h] = radiusCss.trim().split(/\s+/);
  let rx = radiusPart(h ?? "0", width);
  let ry = radiusPart(v ?? h ?? "0", height);
  const f = Math.min(1, rx > 0 ? width / (2 * rx) : 1, ry > 0 ? height / (2 * ry) : 1);
  rx *= f;
  ry *= f;
  return { width, height, rail, rx, ry };
}

/** Contorno a `offset` px da borda externa, como caminho SVG. */
export function railPath(shape: RailShape, offset: number): string {
  const x = offset;
  const y = offset;
  const w = shape.width - 2 * offset;
  const h = shape.height - 2 * offset;
  const rx = Math.max(0, shape.rx - offset);
  const ry = Math.max(0, shape.ry - offset);
  return [
    `M ${x + rx} ${y}`,
    `H ${x + w - rx}`,
    `A ${rx} ${ry} 0 0 1 ${x + w} ${y + ry}`,
    `V ${y + h - ry}`,
    `A ${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}`,
    `H ${x + rx}`,
    `A ${rx} ${ry} 0 0 1 ${x} ${y + h - ry}`,
    `V ${y + ry}`,
    `A ${rx} ${ry} 0 0 1 ${x + rx} ${y}`,
    "Z",
  ].join(" ");
}

interface Contour {
  line: { x: number; y: number }[];
  cumulative: number[];
  total: number;
}

/** Polilinha fina do contorno a `offset` px da borda externa, com o comprimento acumulado. */
function contour(shape: RailShape, offset: number): Contour | null {
  const x0 = offset;
  const y0 = offset;
  const x1 = shape.width - offset;
  const y1 = shape.height - offset;
  const rx = Math.max(0, shape.rx - offset);
  const ry = Math.max(0, shape.ry - offset);
  if (x1 <= x0 || y1 <= y0) return null;
  const line: { x: number; y: number }[] = [];
  const corner = (cx: number, cy: number, from: number) => {
    for (let i = 0; i <= 24; i++) {
      const t = from + (i / 24) * (Math.PI / 2);
      line.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) });
    }
  };
  // Sentido horário na tela: lado de cima, canto direito, lado direito, baixo, esquerdo.
  line.push({ x: x0 + rx, y: y0 });
  corner(x1 - rx, y0 + ry, -Math.PI / 2);
  corner(x1 - rx, y1 - ry, 0);
  corner(x0 + rx, y1 - ry, Math.PI / 2);
  corner(x0 + rx, y0 + ry, Math.PI);
  const cumulative = [0];
  for (let i = 1; i < line.length; i++) {
    cumulative.push(cumulative[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y));
  }
  const total = cumulative[cumulative.length - 1];
  return total > 0 ? { line, cumulative, total } : null;
}

/** Ponto do contorno a `s` px do início, com a direção e a normal para fora. */
function pointAt(c: Contour, s: number): RingPoint {
  const d = ((s % c.total) + c.total) % c.total;
  let seg = 1;
  while (seg < c.line.length - 1 && c.cumulative[seg] < d) seg++;
  const a = c.line[seg - 1];
  const b = c.line[seg];
  const len = c.cumulative[seg] - c.cumulative[seg - 1] || 1;
  const t = (d - c.cumulative[seg - 1]) / len;
  const tx = (b.x - a.x) / len;
  const ty = (b.y - a.y) / len;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: (Math.atan2(ty, tx) * 180) / Math.PI, nx: ty, ny: -tx };
}

/** Onde no contorno (em px desde o início) fica o ponto mais perto de `target`. */
function arcOf(c: Contour, target: { x: number; y: number }): number {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 1; i < c.line.length; i++) {
    const a = c.line[i - 1];
    const b = c.line[i];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((target.x - a.x) * vx + (target.y - a.y) * vy) / len2));
    const dist = Math.hypot(a.x + vx * t - target.x, a.y + vy * t - target.y);
    if (dist < bestDist) {
      bestDist = dist;
      best = c.cumulative[i - 1] + t * (c.cumulative[i] - c.cumulative[i - 1]);
    }
  }
  return best;
}

export interface RingPoint extends RailPoint {
  /** Normal para fora da mesa (vetor unitário). */
  nx: number;
  ny: number;
}

/**
 * Lugares dos jogadores na linha do meio da borda, como numa mesa de clube (02/12/2026):
 * índice 0 embaixo no centro (o herói) e os outros em sentido horário (esquerda, cima, direita).
 * Vizinhos ficam à mesma distância em linha reta, e não só ao longo da borda: nas pontas
 * arredondadas a borda faz curva, e o espaço medido nela engana o olho. O lado direito espelha
 * o esquerdo.
 */
export function seatRing(shape: RailShape, count: number): RingPoint[] {
  const c = contour(shape, shape.rail / 2);
  if (!c || count <= 0) return [];
  const bottom = arcOf(c, { x: shape.width / 2, y: shape.height });
  const at = (s: number) => pointAt(c, bottom + s);
  const mirror = (m: RingPoint): RingPoint => ({ x: shape.width - m.x, y: m.y, angle: 180 - m.angle, nx: -m.nx, ny: m.ny });
  const gap = (a: RingPoint, b: RingPoint) => Math.hypot(a.x - b.x, a.y - b.y);
  // Começa com espaço igual na borda. Só a metade da esquerda se mexe, e a da direita é o
  // espelho dela: o herói fica parado embaixo e, com número par, o lugar de cima no meio.
  const arc = Array.from({ length: count }, (_, v) => (v * c.total) / count);
  const seat = (v: number) => (v * 2 <= count ? at(arc[v]) : mirror(at(arc[count - v])));
  for (let round = 0; round < 800; round++) {
    let moved = 0;
    // Cada lugar desliza para o lado do vizinho mais longe, até as distâncias em linha reta empatarem.
    for (let v = 1; v * 2 < count; v++) {
      const here = at(arc[v]);
      const delta = 0.25 * (gap(here, seat(v + 1)) - gap(here, seat(v - 1)));
      const hi = (v + 1) * 2 <= count ? arc[v + 1] - 1 : c.total / 2 - 1;
      arc[v] = Math.min(hi, Math.max(arc[v - 1] + 1, arc[v] + delta));
      moved = Math.max(moved, Math.abs(delta));
    }
    if (moved < 0.02) break;
  }
  return Array.from({ length: count }, (_, v) => seat(v));
}

/** Pontos igualmente espaçados na linha do meio da borda, onde ficam os botões. */
export function tuftPoints(shape: RailShape, spacing: number): RailPoint[] {
  const c = contour(shape, shape.rail / 2);
  if (!c || spacing <= 0) return [];
  const count = Math.max(4, Math.round(c.total / spacing));
  const step = c.total / count;
  const points: RailPoint[] = [];
  for (let k = 0; k < count; k++) {
    const p = pointAt(c, (k + 0.5) * step);
    points.push({ x: p.x, y: p.y, angle: p.angle });
  }
  return points;
}
