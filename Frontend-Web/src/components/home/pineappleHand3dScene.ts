/**
 * Cena em three.js da mão do Brazilian Pineapple na home (13/12/2026).
 * Carregada sob demanda por `PineappleHand3D`, para o three.js não pesar no resto do site.
 * Desenha só quando algo se move (cartas, fichas ou o giro da mesa): parada, não gasta bateria.
 * Layout da mesa real (14/12/2026): placa em HTML na borda (avatar, nome e fichas), cartas dos
 * adversários pequenas atrás da placa, as do herói em leque e as comunitárias em pé, em destaque.
 */
import * as THREE from "three";
import {
  BOARD,
  cardsInPlay,
  CHIP_VALUES,
  chipBreakdown,
  DISCARD_OPEN_MS,
  SEATS,
  STEPS,
  timeline,
  type Action,
  type HandStep,
  type Seat,
  type TableState,
} from "./pineappleHand3dScript";

/** Elementos em HTML presos a um ponto da mesa: a placa de cada jogador, o valor da aposta e o «Pote total». */
export type PinId = Seat | "pot" | `bet-${Seat}`;

export interface HandScene {
  /** Mostra o passo `index` do roteiro; -1 recolhe as cartas ao baralho. */
  show(index: number): void;
  /** Põe as fichas como na mesa `table`; com `action`, as fichas andam (aposta, pote, prêmio). */
  chips(table: TableState, action?: Action): void;
  dispose(): void;
}

const CARD_W = 0.62;
const CARD_H = 0.87;
const DECK = new THREE.Vector3(2.95, 0, -0.85);
const MUCK = new THREE.Vector3(-2.0, 0, -1.6);
const POT = new THREE.Vector3(0, 0, 1.45);
/** Onde fica a aposta de cada jogador, entre a placa e as comunitárias, como na mesa real. */
const BET_AT: Record<Seat, THREE.Vector3> = {
  ana: new THREE.Vector3(-1.95, 0, 1.95),
  beto: new THREE.Vector3(-2.45, 0, 1.05),
  caio: new THREE.Vector3(1.25, 0, -2.0),
  duda: new THREE.Vector3(2.45, 0, 1.05),
};
/** Inclinação das cartas em pé, quase de frente para a câmera. */
const STAND = 0.62;
/** Borda de baixo das comunitárias e o tamanho delas (também o do descarte aberto). */
const BOARD_Z = 0.8;
const BOARD_SCALE = 1.28;

/**
 * Lugar de cada jogador, na borda da mesa: as cartas nascem dali para cima e o avatar cobre
 * só a borda de baixo delas, como na mesa real. E o ponto do «Pote total», acima das comunitárias.
 */
const PIN_AT: Record<PinId, THREE.Vector3> = {
  ana: new THREE.Vector3(0, 0.012, 3.1),
  beto: new THREE.Vector3(-4.05, 0.012, 0.3),
  caio: new THREE.Vector3(0, 0.012, -4.05),
  duda: new THREE.Vector3(4.05, 0.012, 0.3),
  // Alto das comunitárias: a etiqueta se apoia ali, 6 px acima, sem cobrir as cartas.
  pot: new THREE.Vector3(0, 0.012 + CARD_H * BOARD_SCALE * Math.sin(STAND), BOARD_Z - CARD_H * BOARD_SCALE * Math.cos(STAND)),
  // O valor da aposta, logo abaixo das fichas.
  "bet-ana": BET_AT.ana.clone().setZ(BET_AT.ana.z + 0.42),
  "bet-beto": BET_AT.beto.clone().setZ(BET_AT.beto.z + 0.42),
  // Caio: o valor vai à direita das fichas, longe do «Pote total».
  "bet-caio": BET_AT.caio.clone().setX(BET_AT.caio.x + 0.62),
  "bet-duda": BET_AT.duda.clone().setZ(BET_AT.duda.z + 0.42),
};
/** Pontos da mesa que precisam caber na moldura (a borda e o alto das cartas de Caio abertas). */
const FRAME_POINTS = [
  new THREE.Vector3(-4.25, 0, 0),
  new THREE.Vector3(4.25, 0, 0),
  new THREE.Vector3(0, 0, 3.15),
  new THREE.Vector3(0, 0.55, -5.05),
];
const PIN_IDS = Object.keys(PIN_AT) as PinId[];
const isSeat = (id: PinId): id is Seat => (SEATS as readonly string[]).includes(id);
/** Altura reservada embaixo de cada placa para o rótulo da última ação («Troca 1», «Descarta»). */
const ACTION_LABEL_SPACE = 20;

interface Pose {
  pos: THREE.Vector3;
  /** Inclinação para a câmera (eixo x), giro do lugar (eixo y) e virada da carta (eixo z). */
  rx: number;
  ry: number;
  rz: number;
  scale: number;
  glow: number;
  dim: number;
}

interface Tween {
  from: Pose;
  to: Pose;
  start: number;
  duration: number;
  arc: number;
}

interface CardObj {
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

function faceTexture(card: string, renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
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

function backTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const w = 256, h = 358;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  roundedCard(ctx, w, h, 24);
  ctx.fillStyle = "#21503e";
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.lineWidth = 2;
  for (let i = -h; i < w + h; i += 22) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h, h);
    ctx.moveTo(i, h);
    ctx.lineTo(i + h, 0);
    ctx.stroke();
  }
  ctx.restore();
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#c9a54a";
  ctx.beginPath();
  ctx.roundRect(16, 16, w - 32, h - 32, 14);
  ctx.stroke();
  ctx.fillStyle = "#c9a54a";
  ctx.font = '700 66px Georgia, "Times New Roman", serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("ZT", w / 2, h / 2 + 4);
  return texture(canvas, renderer);
}

/** Moldura da carta em destaque: dourado com brilho suave em volta (fica atrás da carta). */
function frameTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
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

function feltTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(256, 256, 30, 256, 256, 256);
  g.addColorStop(0, "#2f7a5c");
  g.addColorStop(0.7, "#22604a");
  g.addColorStop(1, "#174535");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  // Trama leve do feltro.
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.025})`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
  }
  return texture(canvas, renderer);
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Onde cai a carta descartada no turn: aberta, ao lado da placa, para todos verem. */
// Todos no feltro, ao lado das cartas do jogador, na direção do centro (o de Caio ficava fora da mesa).
const DISCARD_AT: Record<Seat, THREE.Vector3> = {
  ana: new THREE.Vector3(1.95, 0, 2.75),
  beto: new THREE.Vector3(-3.0, 0, 0.15),
  caio: new THREE.Vector3(1.6, 0, -1.35),
  duda: new THREE.Vector3(3.0, 0, 0.15),
};
/**
 * Do outro lado da mesa não cabe carta grande acima do avatar: a mão aberta no showdown vai
 * à direita da placa. O ponto é a borda esquerda e de baixo dessas cartas.
 */
const RIGHT_OF_PLATE: Partial<Record<Seat, THREE.Vector3>> = {
  caio: new THREE.Vector3(1.2, 0, -3.0),
};

/** Pequeno giro fixo por carta, para o monte e os descartes parecerem de verdade. */
function jitter(card: string, amount: number): number {
  let h = 0;
  for (const ch of card) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return ((h / 997) * 2 - 1) * amount;
}

/**
 * Onde fica cada carta no passo. O descarte feito neste passo aparece aberto ao lado da placa;
 * com `settled`, ele já foi fechado para o monte (o que acontece uns 2 s depois).
 */
/**
 * `grow(ponto)` diz quanto a carta aberta precisa crescer ali para parecer, na tela, do tamanho
 * das comunitárias: do outro lado da mesa a perspectiva a deixaria menor (14/12/2026).
 */
type PlacedPose = Pose & { place: string };
const pose = (place: string, pos: THREE.Vector3, rx: number, ry: number, rz: number, scale = 1): PlacedPose =>
  ({ place, pos, rx, ry, rz, scale, glow: 0, dim: 0 });
/** Carta em pé: a borda de baixo fica em (x, z) e a de cima se ergue na direção da câmera. */
function standing(place: string, x: number, z: number, rx: number, ry: number, rz: number, scale: number): PlacedPose {
  const half = (CARD_H * scale) / 2;
  return pose(place, new THREE.Vector3(x, 0.012 + half * Math.sin(rx), z - half * Math.cos(rx)), rx, ry, rz, scale);
}
/** Carta `i` de `n` na mão: a Ana vê as suas em leque; dos outros, só o verso, pequeno, atrás do avatar. */
function handPose(seat: Seat, i: number, n: number): PlacedPose {
  const k = i - (n - 1) / 2;
  const at = PIN_AT[seat];
  // A carta da direita fica na frente, como um leque na mão.
  return seat === "ana"
    ? standing("hand", k * 0.58, at.z + i * 0.05, STAND, -k * 0.1, 0, 1.3)
    : standing("hand", at.x + k * 0.24, at.z + i * 0.02, STAND, -k * 0.16, Math.PI, 0.75);
}

function cardPoses(
  step: HandStep | null,
  order: string[],
  settled = false,
  grow: (at: THREE.Vector3) => number = () => 1,
): Map<string, Pose & { place: string }> {
  const poses = new Map<string, PlacedPose>();
  // Cartas que já passaram pela mão até este passo; as que saíram vão para o monte de descarte.
  const seenUntil = new Set<string>();
  if (step) {
    const last = STEPS.indexOf(step);
    for (const s of STEPS.slice(0, last + 1)) {
      BOARD.slice(0, s.board).forEach(c => seenUntil.add(c));
      for (const seat of SEATS) s.hands[seat].forEach(c => seenUntil.add(c));
      Object.values(s.discards).forEach(c => c && seenUntil.add(c));
    }
  }
  const before = step ? STEPS[STEPS.indexOf(step) - 1] : undefined;
  let deck = 0;
  for (const card of order) {
    let p: (Pose & { place: string }) | null = null;
    if (step) {
      const b = BOARD.indexOf(card);
      // Comunitárias em pé e maiores, no centro, com o «Pote total» acima.
      if (b >= 0 && b < step.board) p = standing("board", (b - 2) * 0.84, BOARD_Z, STAND, 0, 0, BOARD_SCALE);
      for (const seat of SEATS) {
        const i = step.hands[seat].indexOf(card);
        if (i < 0 || p) continue;
        const k = i - (step.hands[seat].length - 1) / 2;
        const at = PIN_AT[seat];
        // A carta da direita fica na frente, como um leque na mão.
        if (step.reveal.includes(seat)) {
          // Mão aberta no showdown: do tamanho das comunitárias na tela, ao lado da placa se for preciso.
          const side = RIGHT_OF_PLATE[seat];
          const spot = side ?? at;
          const scale = BOARD_SCALE * grow(spot);
          const w = CARD_W * scale;
          p = side
            ? standing("hand", side.x + w / 2 + i * w * 0.92, side.z + i * 0.05, STAND, 0, 0, scale)
            : standing("hand", at.x + k * w * 0.92, at.z - 0.25 + i * 0.05, STAND, 0, 0, scale);
        } else {
          p = handPose(seat, i, step.hands[seat].length);
        }
      }
      for (const seat of SEATS) {
        const fresh = step.discards[seat] === card && before?.discards[seat] !== card;
        if (p || !fresh || settled) continue;
        const at = DISCARD_AT[seat];
        p = standing("discard", at.x, at.z, STAND, jitter(card, 0.12), 0, BOARD_SCALE * grow(at));
      }
      // No monte, a altura vem da ordem da carta: duas cartas nunca ficam no mesmo plano.
      if (!p && seenUntil.has(card)) {
        p = pose("muck", MUCK.clone().setY(0.012 + order.indexOf(card) * 0.003), 0, jitter(card, 0.9), Math.PI, 0.95);
      }
    }
    if (!p) p = pose("deck", DECK.clone().setY(0.012 + deck++ * 0.006), 0, 0.3, Math.PI, 0.95);
    // Destaque: a carta sobe no próprio plano, sem passar à frente da vizinha no leque.
    if (step?.focus.includes(card) && p.place !== "muck" && p.place !== "deck") {
      const lift = step.hands.ana.includes(card) ? 0.2 : 0.1;
      p.glow = 1;
      p.scale *= 1.06;
      p.pos.y += lift * Math.sin(p.rx);
      p.pos.z -= lift * Math.cos(p.rx);
    }
    // No showdown, o que não forma a mão vencedora escurece; a mão aberta do perdedor só um pouco, para ser lida.
    if (step?.winner && !step.focus.includes(card)) {
      const revealed = step.reveal.some(seat => step.hands[seat].includes(card));
      p.dim = revealed ? 0.3 : 1;
    }
    poses.set(card, p);
  }
  return poses;
}

export function createHandScene(
  canvas: HTMLCanvasElement,
  opts: { reducedMotion: boolean; pins: Partial<Record<PinId, HTMLElement>> },
): HandScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 16 / 10, 0.1, 60);
  const target = new THREE.Vector3(0, 0.2, 0.05);

  scene.add(new THREE.HemisphereLight("#fff8e8", "#0b2219", 1.6));
  const key = new THREE.DirectionalLight("#ffffff", 2.4);
  key.position.set(2.5, 7, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -5;
  key.shadow.camera.right = 5;
  key.shadow.camera.top = 4;
  key.shadow.camera.bottom = -4;
  key.shadow.bias = -0.0005;
  key.shadow.radius = 4;
  scene.add(key);

  // Mesa: feltro oval e borda.
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);
  const feltMat = keep(new THREE.MeshStandardMaterial({ map: keep(feltTexture(renderer)), roughness: 0.95 }));
  const felt = new THREE.Mesh(keep(new THREE.CylinderGeometry(1, 1, 0.2, 96)), [
    keep(new THREE.MeshStandardMaterial({ color: "#123a2b", roughness: 0.9 })),
    feltMat,
    keep(new THREE.MeshStandardMaterial({ color: "#0c261c" })),
  ]);
  felt.scale.set(4.1, 1, 3.0);
  felt.position.y = -0.1;
  felt.receiveShadow = true;
  scene.add(felt);
  const rail = new THREE.Mesh(
    keep(new THREE.TorusGeometry(1, 0.05, 20, 128)),
    keep(new THREE.MeshStandardMaterial({ color: "#2b1d14", roughness: 0.45, metalness: 0.1 })),
  );
  rail.rotation.x = Math.PI / 2;
  rail.scale.set(4.18, 3.07, 1.6);
  rail.position.y = 0.02;
  rail.castShadow = true;
  scene.add(rail);

  // Cartas.
  const order = cardsInPlay();
  const back = keep(backTexture(renderer));
  const cardGeo = keep(new THREE.PlaneGeometry(CARD_W, CARD_H));
  const cards = new Map<string, CardObj>();
  // O retângulo dourado da moldura (276 × 396 px na textura) fica 7% mais largo e 5% mais alto que a carta.
  const frameTex = keep(frameTexture(renderer));
  const frameGeo = keep(new THREE.PlaneGeometry(CARD_W * 1.07 * (320 / 276), CARD_H * 1.05 * (440 / 396)));
  for (const card of order) {
    const faceTex = keep(faceTexture(card, renderer));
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
    scene.add(group);
    cards.set(card, { group, materials: [faceMat, backMat], frame: frameMat, pose: { pos: DECK.clone(), rx: 0, ry: 0.3, rz: Math.PI, scale: 0.95, glow: 0, dim: 0 } });
  }

  // Fichas de torneio (14/12/2026): cada cor tem o seu valor, escrito na face, como nas grandes plataformas.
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
    const face = keep(new THREE.MeshStandardMaterial({ map: chipFace(v.color, v.ink, v.label), roughness: 0.45 }));
    const side = keep(new THREE.MeshStandardMaterial({ map: chipSide(v.color), roughness: 0.45 }));
    return [v.value as number, [side, face, face]];
  }));
  interface Chip {
    mesh: THREE.Mesh;
    from: THREE.Vector3;
    to: THREE.Vector3;
    fromS: number;
    toS: number;
    start: number;
    duration: number;
    arc: number;
    group: string | null;
  }
  const chipPool: Chip[] = Array.from({ length: 48 }, () => {
    const mesh = new THREE.Mesh(chipGeo, chipLooks.get(100)!);
    mesh.castShadow = true;
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, from: new THREE.Vector3(), to: new THREE.Vector3(), fromS: 1, toS: 1, start: 0, duration: 1, arc: 0, group: null };
  });

  // Câmera e giro com o mouse ou o dedo (só na horizontal; na vertical a página rola).
  let yaw = 0;
  let yawTarget = 0;
  // A câmera se afasta até a mesa e as placas caberem na moldura, e o conjunto fica centrado.
  let dist = 9;
  // Quanto uma carta aberta precisa crescer num ponto para ter, na tela, o tamanho das comunitárias.
  // Só cresce: perto da câmera (as cartas da Ana) fica como está.
  const eye = new THREE.Vector3();
  const look = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const boardMiddle = new THREE.Vector3(0, 0.35, BOARD_Z - 0.45);
  const grow = (at: THREE.Vector3) => {
    eye.set(0, dist * 0.82, dist * 0.57 + target.z);
    look.copy(target).sub(eye).normalize();
    const depth = (v: THREE.Vector3) => tmp.copy(v).sub(eye).dot(look);
    return Math.max(1, depth(at) / depth(boardMiddle));
  };
  const aim = (d: number, angle: number) => {
    camera.position.set(Math.sin(angle) * d * 0.57, d * 0.82, Math.cos(angle) * d * 0.57 + target.z);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
  };
  const placeCamera = () => aim(dist, yaw);
  const fit = () => {
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    if (!W || !H) return;
    camera.aspect = W / H;
    camera.clearViewOffset();
    let box = { l: 0, t: 0, r: W, b: H };
    for (let k = 0; k < 14; k++) {
      aim(dist, 0);
      box = contentBox(W, H);
      const s = Math.max((box.r - box.l) / (W - 12), (box.b - box.t) / (H - 12));
      dist = Math.min(30, Math.max(5, dist * (1 + (s - 1) * 0.8)));
    }
    aim(dist, 0);
    box = contentBox(W, H);
    camera.setViewOffset(W, H, (box.l + box.r - W) / 2, (box.t + box.b - H) / 2, W, H);
    placeCamera();
  };
  let dragging: { x: number; yaw: number; id: number } | null = null;
  const onDown = (e: PointerEvent) => {
    dragging = { x: e.clientX, yaw: yawTarget, id: e.pointerId };
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging || dragging.id !== e.pointerId) return;
    const dx = e.clientX - dragging.x;
    if (Math.abs(dx) > 4 && !canvas.hasPointerCapture(e.pointerId)) canvas.setPointerCapture(e.pointerId);
    yawTarget = Math.max(-0.4, Math.min(0.4, dragging.yaw + dx * 0.004));
    kick();
  };
  const onUp = (e: PointerEvent) => {
    if (dragging?.id === e.pointerId) dragging = null;
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);

  // Laço de desenho sob demanda.
  let frame = 0;
  let disposed = false;
  const kick = () => {
    if (!frame && !disposed) frame = requestAnimationFrame(tick);
  };
  // Cada placa em HTML segue o seu ponto da mesa; se o ponto sai da moldura, a placa para na beira.
  const px = new THREE.Vector3();
  const toScreen = (v: THREE.Vector3, W: number, H: number) => {
    px.copy(v).project(camera);
    return { x: ((px.x + 1) / 2) * W, y: ((1 - px.y) / 2) * H };
  };
  // O ponto do lugar fica 14 px abaixo do alto do avatar: ele cobre só a borda de baixo das cartas.
  const pinRects = (W: number, H: number) => PIN_IDS.flatMap(id => {
    const el = opts.pins[id];
    if (!el) return [];
    const anchor = el.querySelector<HTMLElement>("[data-pin-anchor]");
    // O «Pote total» se apoia pela borda de baixo, 6 px acima do ponto; a placa, pelo avatar.
    const ref = id === "pot" ? el.offsetHeight + 6
      : anchor ? anchor.offsetTop + Math.min(14, anchor.offsetHeight * 0.3) : el.offsetHeight / 2;
    const at = toScreen(PIN_AT[id], W, H);
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    return [{ id, el, w, h, l: at.x - w / 2, t: at.y - ref }];
  });
  const contentBox = (W: number, H: number) => {
    const box = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
    const add = (x: number, y: number) => {
      box.l = Math.min(box.l, x);
      box.r = Math.max(box.r, x);
      box.t = Math.min(box.t, y);
      box.b = Math.max(box.b, y);
    };
    for (const p of FRAME_POINTS) {
      const at = toScreen(p, W, H);
      add(at.x, at.y);
    }
    // Só as placas: o «Pote total» e os valores das apostas ficam dentro da mesa. Embaixo da placa,
    // o espaço do rótulo da ação, que fica logo abaixo dela.
    for (const r of pinRects(W, H)) if (isSeat(r.id)) {
      add(r.l, r.t);
      add(r.l + r.w, r.t + r.h + ACTION_LABEL_SPACE);
    }
    return box;
  };
  const layoutPins = () => {
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    if (!W || !H) return;
    const placed = pinRects(W, H).map(({ id, el, w, h, l, t }) => {
      // Embaixo da placa sobra espaço para o rótulo da ação.
      const below = isSeat(id) ? ACTION_LABEL_SPACE : 0;
      const left = Math.max(4, Math.min(W - w - 4, l));
      const top = Math.max(4, Math.min(H - h - 4 - below, t));
      el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
      return { id, el, l: left, r: left + w, t: top, b: top + h };
    });
    // Se o rótulo embaixo da placa cair em cima do «Pote total» (Caio, o lugar logo acima do pote), ele vai para o lado do avatar.
    const pot = placed.find(p => p.id === "pot");
    for (const p of placed) {
      if (!isSeat(p.id)) continue;
      const hitsPot = !!pot && p.l < pot.r && p.r > pot.l && p.b < pot.b && p.b + ACTION_LABEL_SPACE > pot.t;
      p.el.classList.toggle("label-side", hitsPot);
    }
  };
  const applyPose = (obj: CardObj, p: Pose, lift: number) => {
    obj.group.position.set(p.pos.x, p.pos.y + lift, p.pos.z);
    obj.group.rotation.set(p.rx, p.ry, p.rz);
    obj.group.scale.setScalar(p.scale);
    const shade = 1 - 0.58 * p.dim;
    for (const m of obj.materials) m.color.setScalar(shade);
    obj.materials[0].emissiveIntensity = 0.6 * p.glow;
    obj.frame.opacity = p.glow;
    obj.frame.visible = p.glow > 0.01;
  };
  const lerpPose = (a: Pose, b: Pose, t: number): Pose => ({
    pos: a.pos.clone().lerp(b.pos, t),
    rx: a.rx + (b.rx - a.rx) * t,
    ry: a.ry + (b.ry - a.ry) * t,
    rz: a.rz + (b.rz - a.rz) * t,
    scale: a.scale + (b.scale - a.scale) * t,
    glow: a.glow + (b.glow - a.glow) * t,
    dim: a.dim + (b.dim - a.dim) * t,
  });
  function tick(now: number) {
    frame = 0;
    let busy = false;
    for (const obj of cards.values()) {
      const tw = obj.tween;
      if (!tw) continue;
      const t = Math.min(1, Math.max(0, (now - tw.start) / tw.duration));
      const k = ease(t);
      obj.pose = lerpPose(tw.from, tw.to, k);
      applyPose(obj, obj.pose, Math.sin(Math.PI * k) * tw.arc);
      if (t < 1) busy = true;
      else obj.tween = undefined;
    }
    for (const chip of chipPool) {
      if (!chip.mesh.visible) continue;
      const t = Math.min(1, Math.max(0, (now - chip.start) / chip.duration));
      const k = ease(t);
      chip.mesh.position.lerpVectors(chip.from, chip.to, k);
      chip.mesh.position.y += Math.sin(Math.PI * k) * chip.arc;
      chip.mesh.scale.setScalar(Math.max(0.001, chip.fromS + (chip.toS - chip.fromS) * k));
      if (t < 1) busy = true;
    }
    if (Math.abs(yawTarget - yaw) > 0.0005) {
      yaw += (yawTarget - yaw) * 0.18;
      busy = true;
    }
    placeCamera();
    renderer.render(scene, camera);
    layoutPins();
    if (busy) kick();
  }

  const resize = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    fit();
    kick();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  for (const obj of cards.values()) applyPose(obj, obj.pose, 0);

  // Fichas: cada grupo (a aposta de cada um e o pote) é uma pilha por cor, a maior primeiro.
  const groupAmount = new Map<string, number>();
  const release = (group: string) => {
    for (const c of chipPool) if (c.group === group) {
      c.group = null;
      c.mesh.visible = false;
    }
    groupAmount.delete(group);
  };
  const flyGroup = (group: string, to: THREE.Vector3, toS: number, delay: number) => {
    const now = performance.now();
    chipPool.filter(c => c.group === group).forEach((c, i) => {
      c.from.copy(c.mesh.position);
      c.fromS = c.mesh.scale.x;
      c.to.copy(to).setY(to.y + 0.03 + i * 0.012);
      c.toS = toS;
      c.start = now + delay + i * 25;
      c.duration = opts.reducedMotion ? 1 : 650;
      c.arc = opts.reducedMotion ? 0 : 0.25;
    });
  };
  const place = (group: string, amount: number, at: THREE.Vector3, from?: THREE.Vector3) => {
    release(group);
    if (amount <= 0) return;
    const s = Math.min(1.6, grow(at));
    const values = chipBreakdown(amount);
    const columns = [...new Set(values)];
    const now = performance.now();
    const free = chipPool.filter(c => !c.group);
    values.forEach((value, i) => {
      const c = free[i];
      if (!c) return;
      const col = columns.indexOf(value);
      const row = values.slice(0, i).filter(v => v === value).length;
      c.group = group;
      c.mesh.material = chipLooks.get(value)!;
      c.mesh.visible = true;
      c.to.set(at.x + (col - (columns.length - 1) / 2) * CHIP_R * 2.3 * s, CHIP_T * s * (0.5 + row) + 0.012, at.z);
      c.toS = s;
      const moving = from && !opts.reducedMotion;
      c.from.copy(moving ? from : c.to);
      c.fromS = moving ? s * 0.7 : s;
      c.start = now + (moving ? i * 35 : -1000);
      c.duration = 650;
      c.arc = moving ? 0.3 : 0;
      c.mesh.position.copy(c.from);
      c.mesh.scale.setScalar(c.fromS);
    });
    groupAmount.set(group, amount);
  };
  const chipTimers: number[] = [];
  function chips(table: TableState | null, action?: Action) {
    if (!table) {
      chipTimers.forEach(t => window.clearTimeout(t));
      chipTimers.length = 0;
      for (const c of chipPool) {
        c.group = null;
        c.mesh.visible = false;
      }
      groupAmount.clear();
      kick();
      return;
    }
    const seat = action?.seat;
    if (seat && action?.amount) {
      // A aposta sai da placa e para na frente do jogador.
      place(`bet:${seat}`, table.bets[seat], BET_AT[seat], PIN_AT[seat].clone().setY(0.3));
    } else if (action?.kind === "collect") {
      // As apostas vão para o pote e lá viram uma pilha só.
      for (const s of SEATS) flyGroup(`bet:${s}`, POT, Math.min(1.6, grow(POT)), 0);
      chipTimers.push(window.setTimeout(() => {
        for (const s of SEATS) release(`bet:${s}`);
        place("pot", table.pot, POT);
        kick();
      }, opts.reducedMotion ? 1 : 750));
    } else if (action?.kind === "award" && table.winner) {
      // O pote vai para quem ganhou e entra nas fichas da placa.
      flyGroup("pot", PIN_AT[table.winner].clone().setY(0.3), 0.001, 150);
      groupAmount.delete("pot");
    } else {
      // Sem ação: a mesa fica igual à do passo, sem animação (ao voltar ou pular um passo).
      chipTimers.forEach(t => window.clearTimeout(t));
      chipTimers.length = 0;
      for (const s of SEATS) if (groupAmount.get(`bet:${s}`) !== table.bets[s]) place(`bet:${s}`, table.bets[s], BET_AT[s]);
      if (table.winner) release("pot");
      else if (groupAmount.get("pot") !== table.pot) place("pot", table.pot, POT);
    }
    kick();
  }

  let current = -1;
  const timers: number[] = [];
  function show(index: number) {
    timers.forEach(t => window.clearTimeout(t));
    timers.length = 0;
    // Na primeira vez as placas já têm tamanho: enquadra de novo com elas.
    if (current < 0 && index >= 0) fit();
    const step = index >= 0 ? STEPS[Math.min(index, STEPS.length - 1)] : null;
    const poses = cardPoses(step, order, false, grow);
    const now = performance.now();
    const dealing = current < 0 && step !== null;
    // Uma ação por vez (`timeline`): a troca, o descarte e a desistência de cada um esperam a vez dele,
    // e o descarte de quem vem depois espera o anterior ir para o monte.
    const before = index > 0 ? STEPS[index - 1] : undefined;
    const moveMs = opts.reducedMotion ? 1 : 750;
    const beats = step ? timeline(index, opts.reducedMotion).beats : [];
    const beatOf = (seat: Seat | undefined, kind: Action["kind"]) => beats.find(b => b.action.seat === seat && b.action.kind === kind);
    const seatOf = (card: string) => {
      if (!step || !before) return undefined;
      return SEATS.find(s => step.discards[s] === card || step.hands[s].includes(card) !== before.hands[s].includes(card));
    };
    const turnOf = (card: string, place: string) => {
      const seat = seatOf(card);
      if (place === "discard") return beatOf(seat, "discard");
      return beatOf(seat, "swap") ?? beatOf(seat, "fold") ?? beatOf(seat, "discard");
    };
    let arrivals = 0;
    order.forEach(card => {
      const obj = cards.get(card)!;
      const to = poses.get(card)!;
      const was = obj.tween ? obj.tween.to : obj.pose;
      const moved = was.pos.distanceTo(to.pos) > 0.001 || Math.abs(was.rz - to.rz) > 0.01 || Math.abs(was.rx - to.rx) > 0.01
        || Math.abs(was.glow - to.glow) > 0.01 || Math.abs(was.dim - to.dim) > 0.01 || Math.abs(was.ry - to.ry) > 0.01;
      if (!moved) return;
      const fromDeck = obj.pose.pos.distanceTo(DECK) < 0.6 && to.place !== "deck";
      let delay = 0;
      const turn = turnOf(card, to.place);
      if (dealing) delay = order.indexOf(card) * 70;
      else if (turn) delay = turn.act;
      else if (fromDeck) delay = 320 + arrivals++ * 110;
      const far = obj.pose.pos.distanceTo(to.pos) > 0.5 || Math.abs(obj.pose.rz - to.rz) > 0.1;
      obj.tween = {
        from: { ...obj.pose, pos: obj.pose.pos.clone() },
        to,
        start: now + (opts.reducedMotion && !turn ? 0 : delay),
        duration: moveMs,
        arc: far ? 0.35 : 0,
      };
      // Carta comprada e descartada na mesma vez: antes de abrir, ela chega fechada à mão,
      // no lugar da que saiu na troca (como o dois da Ana, que chegou no turn).
      const seat = seatOf(card);
      const swap = beatOf(seat, "swap");
      if (seat && swap && turn && to.place === "discard" && before && step && !before.hands[seat].includes(card)) {
        const swapped = before.hands[seat].findIndex(c => !step.hands[seat].includes(c));
        const held = handPose(seat, Math.max(0, swapped), before.hands[seat].length);
        obj.tween = { from: { ...obj.pose, pos: obj.pose.pos.clone() }, to: held, start: now + swap.act, duration: moveMs, arc: 0.35 };
        timers.push(window.setTimeout(() => {
          obj.tween = { from: { ...obj.pose, pos: obj.pose.pos.clone() }, to, start: performance.now(), duration: moveMs, arc: 0.35 };
          kick();
        }, turn.act));
      }
    });
    // O descarte fica aberto ao lado da placa e, uns 2 s depois, vira e vai fechado para o monte.
    const later = cardPoses(step, order, true, grow);
    for (const card of order) {
      if (poses.get(card)!.place !== "discard") continue;
      const obj = cards.get(card)!;
      const turn = turnOf(card, "discard");
      const opened = turn ? now + turn.act + moveMs : obj.tween ? obj.tween.start + obj.tween.duration : now;
      timers.push(window.setTimeout(() => {
        obj.tween = {
          from: { ...obj.pose, pos: obj.pose.pos.clone() },
          to: later.get(card)!,
          start: performance.now(),
          duration: opts.reducedMotion ? 1 : 750,
          arc: opts.reducedMotion ? 0 : 0.35,
        };
        kick();
      }, opened - now + DISCARD_OPEN_MS));
    }
    if (!step) chips(null);
    current = index;
    kick();
  }

  return {
    show,
    chips,
    dispose() {
      disposed = true;
      timers.forEach(t => window.clearTimeout(t));
      chipTimers.forEach(t => window.clearTimeout(t));
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      for (const d of disposables) d.dispose();
      renderer.dispose();
    },
  };
}
