/**
 * Mesa 3D dos vídeos (15/12/2026), usada pelo Remotion (`ZeroTiltCurso/editorial/motion`, `Stage3D`).
 * A cena do vídeo continua a mesma: placas, rótulos e barras em HTML. Cartas e fichas viram 3D:
 * o vídeo mede onde cada uma está na tela e chama `render`, que as põe sobre a mesa da home
 * (table3d/kit), com o mesmo feltro, a mesma borda, a mesma luz e a logomarca no feltro.
 * Nada anda sozinho: cada quadro é desenhado do zero a partir do que foi medido (regra do Remotion).
 * Não entra no pacote do site: só o vídeo importa este arquivo.
 */
import * as THREE from "three";
import { chipBreakdown } from "../home/pineappleHand3dScript";
import { applyPose, buildRoom, CARD_H, CARD_W, makeCardKit, makeChipKit, onFeltArea, RAIL_TOP, RAIL_W, STAND, type CardObj, type Pose } from "./kit";

export interface StageCard {
  /** Identidade estável entre quadros (o código da carta, ou `verso-N`). */
  key: string;
  /** Código da carta ("As"); sem código, é um verso deitado na mesa (baralho e descarte). */
  code?: string;
  /** Meio da borda de baixo da carta na tela, em pixels do vídeo. */
  x: number;
  y: number;
  /** Centro da carta na tela (o verso deitado se apoia por ele). */
  cx: number;
  cy: number;
  /** Largura na tela, em pixels do vídeo, e giro em graus, como o `rotate` do CSS. */
  width: number;
  angle: number;
  /** 1 = de frente, 0 = de costas. */
  face: number;
  glow: number;
  dim: number;
}

export interface StageChips {
  /** Centro da pilha na tela, em pixels do vídeo, e o diâmetro de uma ficha. */
  x: number;
  y: number;
  size: number;
  /** Valor da pilha, na unidade da mesa: as fichas saem por cor, como na home. */
  amount?: number;
  /** Sem valor: `count` fichas da cor `color`. */
  count?: number;
  color?: string;
}

export interface TableRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Cores das fichas dos vídeos antigos → ficha de valor da home com a cor mais próxima. */
const COLOR_VALUE: Record<string, number> = { gold: 1000, red: 5000, blue: 500, black: 100, green: 25 };
const MAX_CHIPS = 160;

export interface Stage {
  /** Resolve quando o feltro já tem a logomarca. */
  ready: Promise<void>;
  render(cards: StageCard[], stacks: StageChips[]): void;
  dispose(): void;
}

export function createStage(
  canvas: HTMLCanvasElement,
  opts: { width: number; height: number; table: TableRect; logoUrl?: string; backLogoUrl?: string },
): Stage {
  const { width: W, height: H, table } = opts;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // Câmera com a mesma inclinação da home; o feltro se estica para caber na mesa da cena.
  const camera = new THREE.PerspectiveCamera(36, W / H, 0.1, 80);
  const aim = (d: number) => {
    camera.clearViewOffset();
    camera.position.set(0, d * 0.82, d * 0.57);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
  };
  const tmp = new THREE.Vector3();
  const toScreen = (x: number, y: number, z: number) => {
    tmp.set(x, y, z).project(camera);
    return { x: ((tmp.x + 1) / 2) * W, y: ((1 - tmp.y) / 2) * H };
  };
  // A mesa da cena (`table`) é o contorno de fora da borda estofada; o feltro fica `RAIL_W` para dentro.
  const outer = { x: 4.1 + RAIL_W, z: 3.0 + RAIL_W };
  let dist = 12;
  for (let k = 0; k < 40; k++) {
    aim(dist);
    dist *= (toScreen(outer.x, 0, 0).x - toScreen(-outer.x, 0, 0).x) / table.width;
    aim(dist);
    outer.z *= table.height / (toScreen(0, 0, outer.z).y - toScreen(0, 0, -outer.z).y);
  }
  aim(dist);
  const felt = { x: outer.x - RAIL_W, z: outer.z - RAIL_W };
  const middle = {
    x: (toScreen(outer.x, 0, 0).x + toScreen(-outer.x, 0, 0).x) / 2,
    y: (toScreen(0, 0, outer.z).y + toScreen(0, 0, -outer.z).y) / 2,
  };
  camera.setViewOffset(W, H, middle.x - table.x, middle.y - table.y, W, H);
  camera.updateProjectionMatrix();

  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);
  // No vídeo, o «Pote total» fica logo acima das comunitárias: a logomarca vai para o meio do feltro,
  // à vista antes do flop e embaixo das comunitárias depois, como nas mesas de cassino.
  const { scene, stamped } = buildRoom(renderer, keep, {
    felt,
    textureSize: 2048,
    logoUrl: opts.logoUrl,
    logoAt: { x: 0, z: 0.1, width: 2.6 },
  });
  const cardKit = makeCardKit(renderer, keep, { backLogoUrl: opts.backLogoUrl });
  // Nos vídeos a mesa conta em centésimos de ficha (15000 = 150 fichas): a face mostra o valor em fichas.
  const { chipGeo, chipLooks, CHIP_R, CHIP_T } = makeChipKit(keep, v => (v / 100).toLocaleString("pt-BR"));

  // Da tela para o feltro.
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const onFelt = (x: number, y: number, height = 0) => {
    ndc.set((x / W) * 2 - 1, 1 - (y / H) * 2);
    ray.setFromCamera(ndc, camera);
    floor.constant = -height;
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(floor, hit) ?? hit.set(0, height, 0);
  };
  const inside = (p: THREE.Vector3) => onFeltArea(felt, p.x, p.z);
  const pxPerUnit = (p: THREE.Vector3) => {
    const a = toScreen(p.x, p.y, p.z);
    const b = toScreen(p.x + 0.1, p.y, p.z);
    return Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) / 0.1);
  };

  const cardPose = (c: StageCard): Pose => {
    const rz = Math.PI * (1 - Math.min(1, Math.max(0, c.face)));
    const ry = -(c.angle * Math.PI) / 180;
    if (!c.code) {
      // Verso deitado: baralho e descarte.
      const p = onFelt(c.cx, c.cy);
      const scale = c.width / (CARD_W * pxPerUnit(p));
      return { pos: p.setY(0.012), rx: 0, ry, rz: Math.PI, scale, glow: 0, dim: c.dim };
    }
    // Em pé, quase de frente para a câmera, apoiada pela borda de baixo (como na home).
    // Na mão de quem está na borda, a carta fica acima do couro, sem atravessar o estofado.
    let p = onFelt(c.x, c.y);
    if (!inside(p)) p = onFelt(c.x, c.y, RAIL_TOP);
    const scale = c.width / (CARD_W * pxPerUnit(p));
    const half = (CARD_H * scale) / 2;
    return {
      pos: new THREE.Vector3(p.x, p.y + 0.012 + half * Math.sin(STAND), p.z - half * Math.cos(STAND)),
      rx: STAND,
      ry,
      rz,
      scale,
      glow: c.glow,
      dim: c.dim,
    };
  };

  const cards = new Map<string, CardObj>();
  const chips: THREE.Mesh[] = [];
  const chipAt = (i: number) => {
    while (chips.length <= i) {
      const mesh = new THREE.Mesh(chipGeo, chipLooks.get(100)!);
      mesh.castShadow = true;
      scene.add(mesh);
      chips.push(mesh);
    }
    return chips[i];
  };

  return {
    ready: Promise.all([stamped, cardKit.ready]).then(() => undefined),
    render(list, stacks) {
      const seen = new Set<string>();
      const toEye = new THREE.Vector3();
      // Cartas em pé que se cobrem na tela (o leque da mão), na ordem do desenho 2D, e a distância de cada uma à câmera.
      const standing: { c: StageCard; dist: number }[] = [];
      const overlap = (a: StageCard, b: StageCard) => {
        const w = (a.width + b.width) / 2;
        return Math.abs(a.cx - b.cx) < w && Math.abs(a.cy - b.cy) < w * 1.42;
      };
      list.forEach((c, order) => {
        let obj = cards.get(c.key);
        if (!obj) {
          obj = cardKit.create(c.code ?? null, cardPose(c));
          scene.add(obj.group);
          cards.set(c.key, obj);
        }
        // Cartas sobrepostas ficariam no mesmo plano e se misturariam: cada uma chega um pouco mais perto
        // da câmera, na ordem do desenho 2D, sem sair do lugar nem mudar de tamanho na tela.
        // A altura na tela também muda a profundidade (o arco do leque, a carta destacada que sobe): por isso
        // a carta em pé chega à frente de toda carta que ela cobre, e não só um passo fixo (defeito de 16/12/2026,
        // em que as pontas da mão de 3 cartas tapavam a do meio).
        const pose = cardPose(c);
        toEye.copy(camera.position).sub(pose.pos);
        const away = toEye.length();
        let dist = away - order * 0.008;
        if (c.code) {
          for (const s of standing) if (overlap(s.c, c)) dist = Math.min(dist, s.dist - 0.04);
          standing.push({ c, dist });
        }
        pose.pos.addScaledVector(toEye.normalize(), away - dist);
        pose.scale *= dist / away;
        obj.pose = pose;
        applyPose(obj, obj.pose, 0);
        obj.group.visible = true;
        seen.add(c.key);
      });
      for (const [key, obj] of cards) if (!seen.has(key)) obj.group.visible = false;

      // Fichas: uma coluna por cor, a maior primeiro, como a pilha da home.
      let used = 0;
      for (const s of stacks) {
        const at = onFelt(s.x, s.y);
        const scale = s.size / (2 * CHIP_R * pxPerUnit(at));
        const values = s.amount !== undefined
          ? chipBreakdown(s.amount)
          : Array.from({ length: s.count ?? 1 }, () => COLOR_VALUE[s.color ?? "black"] ?? 100);
        const columns = [...new Set(values)];
        values.forEach((value, i) => {
          if (used >= MAX_CHIPS) return;
          const col = columns.indexOf(value);
          const row = values.slice(0, i).filter(v => v === value).length;
          const mesh = chipAt(used++);
          mesh.material = chipLooks.get(value)!;
          mesh.position.set(at.x + (col - (columns.length - 1) / 2) * CHIP_R * 2.3 * scale, CHIP_T * scale * (0.5 + row) + 0.012, at.z);
          mesh.scale.setScalar(scale);
          mesh.visible = true;
        });
      }
      for (let i = used; i < chips.length; i++) chips[i].visible = false;

      renderer.render(scene, camera);
    },
    dispose() {
      disposables.forEach(d => d.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
