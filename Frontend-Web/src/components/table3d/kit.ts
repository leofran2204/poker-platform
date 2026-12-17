/**
 * Peças da mesa 3D da Zero Tilt (15/12/2026): sala, luz, feltro com a logomarca, borda, cartas e fichas.
 * A mão 3D da home (`home/pineappleHand3dScene.ts`) e a mesa dos vídeos (`table3d/stage.ts`, usada pelo
 * Remotion em `ZeroTiltCurso/editorial/motion`) montam a mesa com estas peças: uma mesa só para tudo.
 */
import * as THREE from "three";
import { CHIP_VALUES } from "../home/pineappleHand3dScript";

export const CARD_W = 0.62;
export const CARD_H = 0.87;
/** Inclinação das cartas em pé, quase de frente para a câmera. */
export const STAND = 0.62;
/** Meio-eixos do feltro oval da home (8,2 × 6,0). */
export const FELT_HOME = { x: 4.1, z: 3.0 };
/** Onde a logomarca fica estampada no feltro da home: atrás das comunitárias e do «Pote total», de frente para quem olha. */
export const LOGO_SPOT = { x: 0, z: -1.5, width: 2.2 };

export interface Pose {
  pos: THREE.Vector3;
  /** Inclinação para a câmera (eixo x), giro do lugar (eixo y) e virada da carta (eixo z). */
  rx: number;
  ry: number;
  rz: number;
  scale: number;
  glow: number;
  dim: number;
}

export interface Tween {
  from: Pose;
  to: Pose;
  start: number;
  duration: number;
  arc: number;
}

export interface CardObj {
  group: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  /** Moldura dourada atrás da carta em destaque. */
  frame: THREE.MeshBasicMaterial;
  pose: Pose;
  tween?: Tween;
}

const SUIT_COLORS: Record<string, string> = { s: "#1b1b1b", c: "#1b1b1b", h: "#c8102e", d: "#c8102e" };
const RANKS: Record<string, string> = { T: "10" };

function suitPath(ctx: CanvasRenderingContext2D, suit: string, x: number, y: number, s: number) {
  ctx.beginPath();
  if (suit === "h") {
    ctx.moveTo(x, y + s);
    ctx.bezierCurveTo(x - s * 1.3, y + s * 0.1, x - s * 0.9, y - s * 1.15, x, y - s * 0.45);
    ctx.bezierCurveTo(x + s * 0.9, y - s * 1.15, x + s * 1.3, y + s * 0.1, x, y + s);
  } else if (suit === "d") {
    ctx.moveTo(x, y - s);
    ctx.lineTo(x + s * 0.72, y);
    ctx.lineTo(x, y + s);
    ctx.lineTo(x - s * 0.72, y);
    ctx.closePath();
  } else if (suit === "s") {
    ctx.moveTo(x, y - s * 0.95);
    ctx.bezierCurveTo(x - s * 1.04, y - s * 0.23, x - s * 0.72, y + s * 0.77, x, y + s * 0.21);
    ctx.bezierCurveTo(x + s * 0.72, y + s * 0.77, x + s * 1.04, y - s * 0.23, x, y - s * 0.95);
    ctx.moveTo(x, y + s * 0.1);
    ctx.quadraticCurveTo(x - s * 0.05, y + s * 0.8, x - s * 0.38, y + s);
    ctx.lineTo(x + s * 0.38, y + s);
    ctx.quadraticCurveTo(x + s * 0.05, y + s * 0.8, x, y + s * 0.1);
  } else {
    const r = s * 0.4;
    ctx.arc(x, y - s * 0.5, r, 0, Math.PI * 2);
    ctx.moveTo(x - s * 0.45 + r, y + s * 0.08);
    ctx.arc(x - s * 0.45, y + s * 0.08, r, 0, Math.PI * 2);
    ctx.moveTo(x + s * 0.45 + r, y + s * 0.08);
    ctx.arc(x + s * 0.45, y + s * 0.08, r, 0, Math.PI * 2);
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x - s * 0.05, y + s * 0.8, x - s * 0.38, y + s);
    ctx.lineTo(x + s * 0.38, y + s);
    ctx.quadraticCurveTo(x + s * 0.05, y + s * 0.8, x, y);
  }
  ctx.fill();
}

function roundedCard(ctx: CanvasRenderingContext2D, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(2, 2, w - 4, h - 4, r);
}

function texture(canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

export function faceTexture(card: string, renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const w = 256, h = 358;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const rank = RANKS[card[0]] ?? card[0];
  const suit = card[1];
  roundedCard(ctx, w, h, 24);
  ctx.fillStyle = "#fbf8f1";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#d9d2c3";
  ctx.stroke();
  ctx.fillStyle = SUIT_COLORS[suit];
  const corner = (flip: boolean) => {
    ctx.save();
    if (flip) {
      ctx.translate(w, h);
      ctx.rotate(Math.PI);
    }
    ctx.font = `700 ${rank.length > 1 ? 64 : 78}px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(rank, 50, 84);
    suitPath(ctx, suit, 50, 122, 22);
    ctx.restore();
  };
  corner(false);
  corner(true);
  suitPath(ctx, suit, w / 2 + 14, h / 2 + 18, 62);
  return texture(canvas, renderer);
}

/**
 * Verso das cartas (decisão do dono em 16/12/2026): azul-marinho, que se destaca do feltro verde
 * (inclusive para quem não distingue vermelho de verde), com borda clara, friso dourado e o brasão no meio.
 * Sem `logoUrl`, ou se o brasão não carregar, fica o «ZT» dourado.
 */
export function backTexture(renderer: THREE.WebGLRenderer, logoUrl?: string): { tex: THREE.CanvasTexture; ready: Promise<void> } {
  const w = 512, h = 716;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  roundedCard(ctx, w, h, 48);
  ctx.fillStyle = "#f4ecd8";
  ctx.fill();
  const inner = () => {
    ctx.beginPath();
    ctx.roundRect(16, 16, w - 32, h - 32, 36);
  };
  inner();
  const navy = ctx.createRadialGradient(w / 2, h * 0.42, 20, w / 2, h * 0.42, h * 0.62);
  navy.addColorStop(0, "#25407a");
  navy.addColorStop(0.6, "#16284f");
  navy.addColorStop(1, "#0d1a36");
  ctx.fillStyle = navy;
  ctx.fill();
  ctx.save();
  inner();
  ctx.clip();
  ctx.strokeStyle = "rgba(236,217,154,0.13)";
  ctx.lineWidth = 3;
  for (let i = -h; i < w + h; i += 40) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h, h);
    ctx.moveTo(i, h);
    ctx.lineTo(i + h, 0);
    ctx.stroke();
  }
  ctx.restore();
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#c9a54a";
  ctx.beginPath();
  ctx.roundRect(40, 40, w - 80, h - 80, 24);
  ctx.stroke();
  const tex = texture(canvas, renderer);
  const zt = () => {
    ctx.fillStyle = "#c9a54a";
    ctx.font = '700 132px Georgia, "Times New Roman", serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ZT", w / 2, h / 2 + 8);
    tex.needsUpdate = true;
  };
  if (!logoUrl) {
    zt();
    return { tex, ready: Promise.resolve() };
  }
  const ready = new Promise<void>(resolve => {
    const img = new Image();
    img.onload = () => {
      // Um halo azul atrás do brasão separa o escudo das linhas cruzadas.
      const size = w * 0.6;
      const glow = ctx.createRadialGradient(w / 2, h / 2, size * 0.2, w / 2, h / 2, size * 0.62);
      glow.addColorStop(0, "rgba(13,26,54,0.9)");
      glow.addColorStop(1, "rgba(13,26,54,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      const dh = (size * img.naturalHeight) / img.naturalWidth;
      ctx.drawImage(img, (w - size) / 2, (h - dh) / 2, size, dh);
      tex.needsUpdate = true;
      resolve();
    };
    img.onerror = () => {
      zt();
      resolve();
    };
    img.src = logoUrl;
  });
  return { tex, ready };
}

/** Moldura da carta em destaque: dourado com brilho suave em volta (fica atrás da carta). */
export function frameTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 440;
  const ctx = canvas.getContext("2d")!;
  ctx.shadowColor = "rgba(255, 214, 110, 0.95)";
  ctx.shadowBlur = 24;
  ctx.fillStyle = "#f4d374";
  ctx.beginPath();
  ctx.roundRect(22, 22, 276, 396, 30);
  ctx.fill();
  return texture(canvas, renderer);
}

/** Sorteio com semente: o feltro sai igual em toda renderização (os vídeos não podem tremer). */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Largura da borda estofada, por fora do feltro, e a altura do alto do couro. */
export const RAIL_W = 0.3;
export const RAIL_TOP = 0.14;

/** O ponto (x, z) cai no feltro? Fora dele, a carta na mão de quem está na borda fica acima do couro. */
export function onFeltArea(felt: { x: number; z: number }, x: number, z: number): boolean {
  const dx = Math.max(0, Math.abs(x) - (felt.x - felt.z));
  return dx * dx + z * z <= felt.z * felt.z;
}

/** Contorno de estádio (lados retos e pontas em meia-lua), como a mesa do site e dos vídeos (01/12/2026). */
function stadiumPoint(hw: number, hd: number, t: number): THREE.Vector3 {
  // t em [0, 1): percorre o contorno no sentido anti-horário visto de cima, começando no meio do lado de perto.
  const r = hd;
  const straight = 2 * (hw - hd);
  const arc = Math.PI * r;
  const total = 2 * straight + 2 * arc;
  let d = t * total;
  if (d < straight / 2) return new THREE.Vector3(d, 0, r);
  d -= straight / 2;
  if (d < arc) {
    const a = d / r;
    return new THREE.Vector3(hw - hd + r * Math.sin(a), 0, r * Math.cos(a));
  }
  d -= arc;
  if (d < straight) return new THREE.Vector3(hw - hd - d, 0, -r);
  d -= straight;
  if (d < arc) {
    const a = d / r;
    return new THREE.Vector3(-(hw - hd) - r * Math.sin(a), 0, -r * Math.cos(a));
  }
  d -= arc;
  return new THREE.Vector3(-(hw - hd) + d, 0, r);
}
const stadiumLength = (hw: number, hd: number) => 4 * (hw - hd) + 2 * Math.PI * hd;

function stadiumShape(hw: number, hd: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-(hw - hd), -hd);
  s.lineTo(hw - hd, -hd);
  s.absarc(hw - hd, 0, hd, -Math.PI / 2, Math.PI / 2, false);
  s.lineTo(-(hw - hd), hd);
  s.absarc(-(hw - hd), 0, hd, Math.PI / 2, (3 * Math.PI) / 2, false);
  return s;
}

/** Desenha o estádio no canvas do feltro (x para a direita, z para baixo). */
function stadiumPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, hw: number, hd: number) {
  ctx.beginPath();
  ctx.moveTo(cx - (hw - hd), cy - hd);
  ctx.lineTo(cx + (hw - hd), cy - hd);
  ctx.arc(cx + (hw - hd), cy, hd, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(cx - (hw - hd), cy + hd);
  ctx.arc(cx - (hw - hd), cy, hd, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.closePath();
}

/**
 * Feltro de tecido, igual ao das mesas do site e dos vídeos: verde com luz no centro, fibras, trama em
 * diagonal, naipes adamascados quase invisíveis, sombra da borda e o friso duplo da linha de apostas.
 * O canvas tem a proporção do feltro: 1 unidade da mesa vale o mesmo em x e em z.
 */
export function feltTexture(renderer: THREE.WebGLRenderer, felt = FELT_HOME, width = 1024): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((width * felt.z) / felt.x);
  const W = canvas.width;
  const H = canvas.height;
  const u = W / (2 * felt.x);
  const ctx = canvas.getContext("2d")!;
  const rand = seeded(7);
  // Luz no centro, um pouco acima, e as bordas mais escuras.
  ctx.save();
  ctx.translate(W / 2, H * 0.42);
  ctx.scale(1, H / W);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, W * 0.62);
  g.addColorStop(0, "#1f8a55");
  g.addColorStop(0.5, "#12603a");
  g.addColorStop(1, "#08371f");
  ctx.fillStyle = g;
  ctx.fillRect(-W, -W, 2 * W, 2 * W);
  ctx.restore();
  // Trama em diagonal (um ladrilho repetido).
  const tile = document.createElement("canvas");
  tile.width = tile.height = 10;
  const t = tile.getContext("2d")!;
  t.strokeStyle = "rgba(255,255,255,0.035)";
  t.beginPath();
  t.moveTo(0, 10);
  t.lineTo(10, 0);
  t.stroke();
  t.strokeStyle = "rgba(0,0,0,0.08)";
  t.beginPath();
  t.moveTo(0, 0);
  t.lineTo(10, 10);
  t.stroke();
  ctx.fillStyle = ctx.createPattern(tile, "repeat")!;
  ctx.fillRect(0, 0, W, H);
  // Fibras.
  const k = W / 512;
  for (let i = 0; i < 9000 * k * k * (H / W); i++) {
    ctx.fillStyle = rand() < 0.5 ? `rgba(255,255,255,${rand() * 0.04})` : `rgba(0,0,0,${rand() * 0.06})`;
    ctx.fillRect(rand() * W, rand() * H, 1.4 * k, 1.4 * k);
  }
  // Naipes adamascados, tom sobre tom.
  const damask = document.createElement("canvas");
  damask.width = damask.height = Math.round(0.55 * u);
  const dctx = damask.getContext("2d")!;
  const ds = damask.width;
  dctx.fillStyle = "rgba(255,255,255,0.05)";
  (["s", "h", "d", "c"] as const).forEach((suit, i) => {
    suitPath(dctx, suit, ds * (i % 2 ? 0.75 : 0.25), ds * (i < 2 ? 0.3 : 0.8), ds * 0.11);
  });
  ctx.fillStyle = ctx.createPattern(damask, "repeat")!;
  ctx.fillRect(0, 0, W, H);
  // Sombra do couro caindo sobre o pano, perto da borda.
  ctx.save();
  stadiumPath(ctx, W / 2, H / 2, W / 2, H / 2);
  ctx.clip();
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 0.35 * u;
  ctx.lineWidth = 0.3 * u;
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  stadiumPath(ctx, W / 2, H / 2, W / 2 + 0.1 * u, H / 2 + 0.1 * u);
  ctx.stroke();
  ctx.restore();
  // Friso duplo dourado: a linha de apostas.
  const line = (inset: number, alpha: number, lw: number) => {
    ctx.strokeStyle = `rgba(236,205,120,${alpha})`;
    ctx.lineWidth = lw * u;
    stadiumPath(ctx, W / 2, H / 2, W / 2 - inset * u, H / 2 - inset * u);
    ctx.stroke();
  };
  line(0.3, 0.55, 0.016);
  line(0.36, 0.35, 0.009);
  return texture(canvas, renderer);
}

/** Estampa a logomarca no feltro, apagada, como nas salas grandes. `at` em unidades da mesa. */
export function stampLogo(
  tex: THREE.CanvasTexture,
  url: string,
  felt: { x: number; z: number },
  at = LOGO_SPOT,
  alpha = 0.24,
): Promise<void> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const canvas = tex.image as HTMLCanvasElement;
      const u = canvas.width / (2 * felt.x);
      const ctx = canvas.getContext("2d")!;
      const dw = at.width * u;
      const dh = (dw * img.naturalHeight) / img.naturalWidth;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.drawImage(img, canvas.width / 2 + at.x * u - dw / 2, canvas.height / 2 + at.z * u - dh / 2, dw, dh);
      ctx.restore();
      tex.needsUpdate = true;
      resolve();
    };
    img.onerror = () => resolve();
    img.src = url;
  });
}

/**
 * Borda estofada de couro dourado (pedido do dono em 01/12/2026), igual à do site e dos vídeos:
 * volume do couro, capitonê (botão afundado, cova e pregas em X), almofada entre os botões e
 * pesponto duplo. Duas texturas: a cor e o relevo (bumpMap), ao longo do tubo da borda.
 */
function railTextures(
  renderer: THREE.WebGLRenderer,
  length: number,
  radius: number,
  topV: number,
  outerSide: 1 | -1,
): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const W = 4096;
  const H = 512;
  const pu = W / length;
  const pv = H / (2 * Math.PI * radius);
  const rowOf = (v: number) => (1 - v) * H;
  const make = () => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    return [c, c.getContext("2d")!] as const;
  };
  const [colorCanvas, cc] = make();
  const [bumpCanvas, bc] = make();
  // Cor do couro pela altura: claro em cima, dourado nos lados, escuro embaixo.
  const grad = cc.createLinearGradient(0, 0, 0, H);
  for (let i = 0; i <= 32; i++) {
    const v = 1 - i / 32;
    const up = Math.cos(2 * Math.PI * (v - topV));
    const color = up > 0
      ? new THREE.Color("#d6a947").lerp(new THREE.Color("#f0d27e"), up)
      : new THREE.Color("#d6a947").lerp(new THREE.Color("#7f5a17"), -up);
    grad.addColorStop(i / 32, `#${color.getHexString()}`);
  }
  cc.fillStyle = grad;
  cc.fillRect(0, 0, W, H);
  bc.fillStyle = "#808080";
  bc.fillRect(0, 0, W, H);
  // Grão do couro.
  const rand = seeded(11);
  for (let i = 0; i < 60000; i++) {
    const x = rand() * W;
    const y = rand() * H;
    cc.fillStyle = rand() < 0.5 ? `rgba(82,56,10,${rand() * 0.18})` : `rgba(255,240,200,${rand() * 0.1})`;
    cc.fillRect(x, y, 2, 2);
    if (i % 3 === 0) {
      bc.fillStyle = `rgba(0,0,0,${rand() * 0.12})`;
      bc.fillRect(x, y, 2, 2);
    }
  }
  const top = rowOf(topV);
  const outerRow = rowOf(topV - outerSide * 0.12);
  const innerRow = rowOf(topV + outerSide * 0.12);
  // Capitonê: um botão a cada ~0,42 da mesa, sem emenda na volta.
  const count = Math.max(8, Math.round(length / 0.42));
  const gap = W / count;
  for (let i = 0; i < count; i++) {
    for (const shift of [-W, 0, W]) {
      const x = (i + 0.5) * gap + shift;
      if (x < -gap || x > W + gap) continue;
      // Almofada entre este botão e o próximo.
      const puff = cc.createRadialGradient(x + gap / 2, top, 0, x + gap / 2, top, gap * 0.45);
      puff.addColorStop(0, "rgba(255,242,205,0.35)");
      puff.addColorStop(1, "rgba(255,242,205,0)");
      cc.fillStyle = puff;
      cc.fillRect(x, top - gap / 2, gap, gap);
      const bumpPuff = bc.createRadialGradient(x + gap / 2, top, 0, x + gap / 2, top, gap * 0.45);
      bumpPuff.addColorStop(0, "rgba(255,255,255,0.45)");
      bumpPuff.addColorStop(1, "rgba(255,255,255,0)");
      bc.fillStyle = bumpPuff;
      bc.fillRect(x, top - gap / 2, gap, gap);
      // Pregas em X: do botão até as costuras, no meio do caminho para o vizinho.
      for (const ctx of [cc, bc]) {
        ctx.strokeStyle = ctx === cc ? "rgba(66,42,5,0.45)" : "rgba(0,0,0,0.5)";
        ctx.lineWidth = 0.012 * pu;
        ctx.lineCap = "round";
        for (const [dx, row] of [[gap / 2, outerRow], [-gap / 2, outerRow], [gap / 2, innerRow], [-gap / 2, innerRow]] as const) {
          ctx.beginPath();
          ctx.moveTo(x, top);
          ctx.lineTo(x + dx, row);
          ctx.stroke();
        }
      }
      // Cova e botão.
      const rx = 0.055 * pu;
      const ry = 0.045 * pv;
      const dimple = cc.createRadialGradient(x, top, 0, x, top, rx * 1.6);
      dimple.addColorStop(0, "rgba(58,36,4,0.7)");
      dimple.addColorStop(1, "rgba(58,36,4,0)");
      cc.fillStyle = dimple;
      cc.fillRect(x - rx * 2, top - ry * 2, rx * 4, ry * 4);
      const bumpDimple = bc.createRadialGradient(x, top, 0, x, top, rx * 1.6);
      bumpDimple.addColorStop(0, "rgba(0,0,0,0.85)");
      bumpDimple.addColorStop(1, "rgba(0,0,0,0)");
      bc.fillStyle = bumpDimple;
      bc.fillRect(x - rx * 2, top - ry * 2, rx * 4, ry * 4);
      const button = cc.createRadialGradient(x - rx * 0.25, top - ry * 0.3, 0, x, top, rx * 0.55);
      button.addColorStop(0, "#fbeab4");
      button.addColorStop(0.55, "#c99b3c");
      button.addColorStop(1, "#7a5614");
      cc.fillStyle = button;
      cc.beginPath();
      cc.ellipse(x, top, rx * 0.5, ry * 0.5, 0, 0, Math.PI * 2);
      cc.fill();
      cc.strokeStyle = "rgba(66,42,5,0.75)";
      cc.lineWidth = 2;
      cc.stroke();
    }
  }
  // Pesponto duplo: ponto claro com a sombra do furo logo abaixo.
  for (const row of [outerRow, innerRow]) {
    for (const [ctx, color, dy, lw] of [
      [cc, "rgba(70,46,6,0.55)", 3, 0.0075 * pv],
      [cc, "rgba(255,244,214,0.9)", 0, 0.0065 * pv],
      [bc, "rgba(0,0,0,0.35)", 0, 0.008 * pv],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.lineCap = "round";
      ctx.setLineDash([0.03 * pu, 0.02 * pu]);
      ctx.beginPath();
      ctx.moveTo(0, row + dy);
      ctx.lineTo(W, row + dy);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  const map = texture(colorCanvas, renderer);
  const bump = new THREE.CanvasTexture(bumpCanvas);
  for (const tx of [map, bump]) tx.wrapS = THREE.RepeatWrapping;
  return { map, bump };
}

export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

type Keep = <T extends { dispose(): void }>(x: T) => T;

/**
 * Sala e mesa: luz, feltro de tecido em forma de estádio (com a logomarca, se vier `logoUrl`),
 * friso dourado, borda estofada de couro dourado com capitonê e pesponto duplo, e o corpo da mesa.
 * `felt` são os meios-eixos do feltro; a borda fica por fora, com largura `RAIL_W`.
 */
export function buildRoom(
  renderer: THREE.WebGLRenderer,
  keep: Keep,
  opts: { felt?: { x: number; z: number }; textureSize?: number; logoUrl?: string; logoAt?: typeof LOGO_SPOT } = {},
) {
  const size = opts.felt ?? FELT_HOME;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight("#fff8e8", "#0b2219", 1.6));
  const key = new THREE.DirectionalLight("#ffffff", 2.4);
  key.position.set(2.5, 7, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -6;
  key.shadow.camera.right = 6;
  key.shadow.camera.top = 5;
  key.shadow.camera.bottom = -5;
  key.shadow.bias = -0.0005;
  key.shadow.radius = 4;
  scene.add(key);

  // Feltro: o estádio com UV de 0 a 1 na caixa do feltro (o canvas tem a mesma proporção).
  const feltTex = keep(feltTexture(renderer, size, opts.textureSize));
  const feltGeo = keep(new THREE.ShapeGeometry(stadiumShape(size.x, size.z), 64));
  const uv = feltGeo.attributes.uv as THREE.BufferAttribute;
  const pos = feltGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + size.x) / (2 * size.x), (pos.getY(i) + size.z) / (2 * size.z));
  const felt = new THREE.Mesh(feltGeo, keep(new THREE.MeshStandardMaterial({ map: feltTex, roughness: 0.95 })));
  felt.rotation.x = -Math.PI / 2;
  felt.receiveShadow = true;
  scene.add(felt);

  // Corpo da mesa, por baixo do feltro e da borda.
  const body = new THREE.Mesh(
    keep(new THREE.ExtrudeGeometry(stadiumShape(size.x + RAIL_W, size.z + RAIL_W), { depth: 0.3, bevelEnabled: false, curveSegments: 48 })),
    keep(new THREE.MeshStandardMaterial({ color: "#3a2a12", roughness: 0.7 })),
  );
  body.rotation.x = Math.PI / 2;
  body.position.y = -0.006;
  scene.add(body);

  // Borda estofada: um tubo achatado na linha do meio da borda.
  const mid = { x: size.x + RAIL_W / 2, z: size.z + RAIL_W / 2 };
  const radius = RAIL_W / 2 + 0.02;
  const curve = new THREE.CatmullRomCurve3(
    Array.from({ length: 480 }, (_, i) => stadiumPoint(mid.x, mid.z, i / 480)),
    true,
    "centripetal",
  );
  const railGeo = keep(new THREE.TubeGeometry(curve, 720, radius, 32, true));
  // Para a textura: em que altura do tubo (v) fica o topo e para que lado fica a parte de fora.
  const topV = railGeo.binormals[0].y >= 0 ? 0.25 : 0.75;
  const at = (v: number) =>
    railGeo.normals[0].clone().multiplyScalar(-Math.cos(2 * Math.PI * v)).add(railGeo.binormals[0].clone().multiplyScalar(Math.sin(2 * Math.PI * v)));
  const outward = curve.getPointAt(0).clone().setY(0).normalize();
  const outerSide: 1 | -1 = at(topV - 0.1).dot(outward) > 0 ? 1 : -1;
  const { map, bump } = railTextures(renderer, stadiumLength(mid.x, mid.z), radius, topV, outerSide);
  keep(map);
  keep(bump);
  const rail = new THREE.Mesh(railGeo, keep(new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 3, roughness: 0.55, metalness: 0.05 })));
  rail.scale.y = 0.55;
  rail.position.y = 0.035;
  rail.castShadow = true;
  rail.receiveShadow = true;
  scene.add(rail);

  // Friso dourado entre o couro e o feltro.
  const trimCurve = new THREE.CatmullRomCurve3(
    Array.from({ length: 480 }, (_, i) => stadiumPoint(size.x + 0.01, size.z + 0.01, i / 480).setY(0.012)),
    true,
    "centripetal",
  );
  const trim = new THREE.Mesh(
    keep(new THREE.TubeGeometry(trimCurve, 720, 0.022, 10, true)),
    keep(new THREE.MeshStandardMaterial({ color: "#e7c769", metalness: 0.85, roughness: 0.3 })),
  );
  scene.add(trim);

  const stamped = opts.logoUrl ? stampLogo(feltTex, opts.logoUrl, size, opts.logoAt) : Promise.resolve();
  return { scene, stamped };
}

/** Cartas: cada uma com frente, verso e a moldura dourada do destaque. Sem código, as duas faces são o verso. */
export function makeCardKit(renderer: THREE.WebGLRenderer, keep: Keep, opts: { backLogoUrl?: string } = {}) {
  const { tex: back, ready } = backTexture(renderer, opts.backLogoUrl);
  keep(back);
  const cardGeo = keep(new THREE.PlaneGeometry(CARD_W, CARD_H));
  // O retângulo dourado da moldura (276 × 396 px na textura) fica 7% mais largo e 5% mais alto que a carta.
  const frameTex = keep(frameTexture(renderer));
  const frameGeo = keep(new THREE.PlaneGeometry(CARD_W * 1.07 * (320 / 276), CARD_H * 1.05 * (440 / 396)));
  return {
    /** Resolve quando o brasão do verso já está desenhado. */
    ready,
    create(card: string | null, pose: Pose): CardObj {
      const faceTex = card ? keep(faceTexture(card, renderer)) : back;
      // Em destaque, a própria carta acende (emissiveMap): branco limpo e naipes fortes, sem tingir de dourado.
      const faceMat = keep(new THREE.MeshStandardMaterial({
        map: faceTex, emissiveMap: faceTex, emissive: "#ffffff", emissiveIntensity: 0, roughness: 0.55, alphaTest: 0.5,
      }));
      const backMat = keep(new THREE.MeshStandardMaterial({ map: back, roughness: 0.6, alphaTest: 0.5 }));
      const face = new THREE.Mesh(cardGeo, faceMat);
      face.rotation.x = -Math.PI / 2;
      face.position.y = 0.0015;
      const rear = new THREE.Mesh(cardGeo, backMat);
      rear.rotation.x = Math.PI / 2;
      rear.rotation.z = Math.PI;
      rear.position.y = -0.0015;
      face.castShadow = rear.castShadow = true;
      const frameMat = keep(new THREE.MeshBasicMaterial({
        map: frameTex, transparent: true, opacity: 0, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2,
      }));
      const frame = new THREE.Mesh(frameGeo, frameMat);
      frame.rotation.x = -Math.PI / 2;
      frame.position.y = 0.0006;
      const group = new THREE.Group();
      group.add(face, rear, frame);
      // Vira a carta (z), abre o leque no plano dela (y) e só então a inclina para a câmera (x).
      group.rotation.order = "XYZ";
      const obj: CardObj = { group, materials: [faceMat, backMat], frame: frameMat, pose };
      applyPose(obj, pose, 0);
      return obj;
    },
  };
}

/**
 * Fichas de torneio (14/12/2026): cada cor tem o seu valor, escrito na face, como nas grandes plataformas.
 * `labelOf` troca o texto da face quando a mesa conta em outra unidade (nos vídeos, centésimos de ficha).
 */
export function makeChipKit(keep: Keep, labelOf?: (value: number) => string) {
  const chipFace = (color: string, ink: string, label: string) => {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    g.fillStyle = color;
    g.beginPath();
    g.arc(64, 64, 64, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#f6f1e4";
    for (let k = 0; k < 6; k++) {
      g.save();
      g.translate(64, 64);
      g.rotate((k * Math.PI) / 3);
      g.fillRect(-9, -64, 18, 16);
      g.restore();
    }
    g.strokeStyle = "rgba(246,241,228,0.75)";
    g.lineWidth = 4;
    g.beginPath();
    g.arc(64, 64, 40, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = ink;
    g.font = `800 ${label.length > 2 ? 34 : 42}px system-ui, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(label, 64, 66);
    const tex = keep(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  };
  const chipSide = (color: string) => {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 8;
    const g = c.getContext("2d")!;
    g.fillStyle = color;
    g.fillRect(0, 0, 128, 8);
    g.fillStyle = "#f6f1e4";
    for (let k = 0; k < 6; k++) g.fillRect(k * 21.3 + 4, 0, 8, 8);
    const tex = keep(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const CHIP_R = 0.2;
  const CHIP_T = 0.05;
  const chipGeo = keep(new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_T, 40));
  const chipLooks = new Map(CHIP_VALUES.map(v => {
    const face = keep(new THREE.MeshStandardMaterial({ map: chipFace(v.color, v.ink, labelOf ? labelOf(v.value) : v.label), roughness: 0.45 }));
    const side = keep(new THREE.MeshStandardMaterial({ map: chipSide(v.color), roughness: 0.45 }));
    return [v.value as number, [side, face, face]];
  }));
  return { chipGeo, chipLooks, CHIP_R, CHIP_T };
}

export const applyPose = (obj: CardObj, p: Pose, lift: number) => {
  obj.group.position.set(p.pos.x, p.pos.y + lift, p.pos.z);
  obj.group.rotation.set(p.rx, p.ry, p.rz);
  obj.group.scale.setScalar(p.scale);
  const shade = 1 - 0.58 * p.dim;
  for (const m of obj.materials) m.color.setScalar(shade);
  obj.materials[0].emissiveIntensity = 0.6 * p.glow;
  obj.frame.opacity = p.glow;
  obj.frame.visible = p.glow > 0.01;
};
export const lerpPose = (a: Pose, b: Pose, t: number): Pose => ({
  pos: a.pos.clone().lerp(b.pos, t),
  rx: a.rx + (b.rx - a.rx) * t,
  ry: a.ry + (b.ry - a.ry) * t,
  rz: a.rz + (b.rz - a.rz) * t,
  scale: a.scale + (b.scale - a.scale) * t,
  glow: a.glow + (b.glow - a.glow) * t,
  dim: a.dim + (b.dim - a.dim) * t,
});
