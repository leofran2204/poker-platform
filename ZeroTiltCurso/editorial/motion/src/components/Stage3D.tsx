import React, { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { AbsoluteFill, continueRender, delayRender, useCurrentFrame, useVideoConfig } from "remotion";
import logoUrl from "../../../../../Frontend-Web/public/brand/logomarca.svg";
import backLogoUrl from "../../../../../Frontend-Web/public/brand/escudo.svg";
import {
  createStage,
  type Stage,
  type StageCard,
  type StageChips,
  type TableRect,
} from "../../../../../Frontend-Web/src/components/table3d/stage";

// Padrão visual de 15/12/2026: toda mesa dos vídeos é a mesa 3D da home (Frontend-Web/src/components/table3d).
// Dentro de <Stage3D>, `Table`, `Card`, `Chip` e `ChipStack` não se desenham em HTML: deixam na tela
// marcadores invisíveis no lugar de sempre, e a mesa 3D mede esses marcadores e desenha o quadro.
// A cena (roteiro, tempos, placas, rótulos e barras) continua igual.

export type CardEntry = {
  left: HTMLElement | null;
  right: HTMLElement | null;
  center: HTMLElement | null;
  code?: string;
  face: number;
  glow: number;
  dim: number;
};
export type ChipEntry = { center: HTMLElement | null; size: number; amount?: number; count?: number; color?: string };
/** `tableNow`: a mesa deste quadro, marcada durante o desenho (a `Table` vem antes das cartas na cena). */
type Registry = { cards: Set<CardEntry>; chips: Set<ChipEntry>; table: TableRect | null; tableNow: TableRect | null };

/** Só o som (nuvem.py): a cena roda, porque os efeitos sonoros ficam nela, mas a mesa 3D não é desenhada. */
const AUDIO_ONLY = process.env.REMOTION_SO_SOM === "1";

const StageContext = createContext<Registry | null>(null);
export const useStage = () => useContext(StageContext);
/** Só há mesa 3D quando a cena desenhou uma `Table` antes: sem ela, a carta e a ficha ficam em HTML. */
export const useTable3D = () => !!useContext(StageContext)?.tableNow;

export const Stage3D: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const [registry] = useState<Registry>(() => ({ cards: new Set(), chips: new Set(), table: null, tableNow: null }));
  // Cena sem mesa: cartas e fichas continuam em HTML.
  registry.tableNow = null;
  const [handle] = useState(() => delayRender("Mesa 3D"));
  const released = useRef(false);
  const release = () => {
    if (released.current) return;
    released.current = true;
    continueRender(handle);
  };

  const draw = () => {
    if (!stage.current || !root.current) return;
    const box = root.current.getBoundingClientRect();
    const k = width / box.width;
    const at = (el: HTMLElement | null) => {
      const r = el?.getBoundingClientRect();
      return r ? { x: (r.left + r.width / 2 - box.left) * k, y: (r.top + r.height / 2 - box.top) * k } : { x: 0, y: 0 };
    };
    // A ordem de empilhamento do 2D: o z-index de quem posiciona a carta, depois a ordem no documento.
    // A ordem de registro não serve: a carta que chega na troca se registra por último, mesmo no meio do leque.
    const zOf = (el: HTMLElement | null) => {
      for (let n = el; n && n !== root.current; n = n.parentElement) if (n.style.zIndex) return Number(n.style.zIndex) || 0;
      return 0;
    };
    const stacked = [...registry.cards].sort((a, b) => {
      const dz = zOf(a.center) - zOf(b.center);
      if (dz || !a.center || !b.center) return dz;
      return a.center.compareDocumentPosition(b.center) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
    let backs = 0;
    const cards: StageCard[] = stacked.map((e) => {
      const l = at(e.left);
      const r = at(e.right);
      const c = at(e.center);
      return {
        key: e.code ?? `verso-${backs++}`,
        code: e.code,
        x: (l.x + r.x) / 2,
        y: (l.y + r.y) / 2,
        cx: c.x,
        cy: c.y,
        width: Math.hypot(r.x - l.x, r.y - l.y),
        angle: (Math.atan2(r.y - l.y, r.x - l.x) * 180) / Math.PI,
        face: e.face,
        glow: e.glow,
        dim: e.dim,
      };
    });
    const chips: StageChips[] = [...registry.chips].map((e) => ({
      ...at(e.center),
      size: e.size * k,
      amount: e.amount,
      count: e.count,
      color: e.color,
    }));
    stage.current.render(cards, chips);
  };

  // Os efeitos dos filhos rodam antes deste: quando ele roda, a mesa e as cartas já se registraram.
  useLayoutEffect(() => {
    if (!stage.current) {
      if (AUDIO_ONLY || !registry.table || !canvas.current) {
        release();
        return;
      }
      const created = createStage(canvas.current, { width, height, table: registry.table, logoUrl, backLogoUrl });
      stage.current = created;
      created.ready.then(() => {
        draw();
        release();
      });
    }
    draw();
  });

  useLayoutEffect(
    () => () => {
      stage.current?.dispose();
      stage.current = null;
    },
    [],
  );

  return (
    <StageContext.Provider value={registry}>
      <AbsoluteFill ref={root} data-frame={frame}>
        <canvas ref={canvas} width={width} height={height} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
        {children}
      </AbsoluteFill>
    </StageContext.Provider>
  );
};

/** Marcador da carta: as bordas de baixo dão o lugar, o tamanho e o giro; o centro apoia o verso deitado. */
export const CardSlot: React.FC<{
  code?: string;
  face: number;
  width: number;
  glow: number;
  dim: number;
  style?: React.CSSProperties;
}> = ({ code, face, width, glow, dim, style }) => {
  const registry = useStage();
  const entry = useRef<CardEntry>({ left: null, right: null, center: null, face, glow, dim });
  Object.assign(entry.current, { code, face, glow, dim });
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const center = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const e = entry.current;
    Object.assign(e, { left: left.current, right: right.current, center: center.current });
    registry?.cards.add(e);
    return () => {
      registry?.cards.delete(e);
    };
  }, [registry]);
  const dot: React.CSSProperties = { position: "absolute", width: 0, height: 0 };
  return (
    <div style={{ position: "relative", width, height: width * 1.42, ...style }}>
      <div ref={left} style={{ ...dot, left: 0, bottom: 0 }} />
      <div ref={right} style={{ ...dot, right: 0, bottom: 0 }} />
      <div ref={center} style={{ ...dot, left: "50%", top: "50%" }} />
    </div>
  );
};

/** Marcador de fichas: o centro da ficha de baixo, onde a pilha 3D se apoia no feltro. */
export const ChipSlot: React.FC<{ size: number; height: number; amount?: number; count?: number; color?: string }> = ({
  size,
  height,
  amount,
  count,
  color,
}) => {
  const registry = useStage();
  const entry = useRef<ChipEntry>({ center: null, size });
  Object.assign(entry.current, { size, amount, count, color });
  const center = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const e = entry.current;
    e.center = center.current;
    registry?.chips.add(e);
    return () => {
      registry?.chips.delete(e);
    };
  }, [registry]);
  return (
    <div style={{ position: "relative", width: size, height }}>
      <div ref={center} style={{ position: "absolute", width: 0, height: 0, left: "50%", bottom: size / 2 }} />
    </div>
  );
};

/** A mesa da cena: o retângulo do feltro, que a câmera 3D enquadra. */
export const TableSlot: React.FC<TableRect> = ({ x, y, width, height }) => {
  const registry = useStage();
  if (registry) registry.tableNow = { x, y, width, height };
  useLayoutEffect(() => {
    if (registry) registry.table = { x, y, width, height };
  }, [registry, x, y, width, height]);
  return null;
};
