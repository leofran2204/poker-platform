import { useId, useLayoutEffect, useRef, useState } from "react";
import { railPath, railShape, tuftPoints, type RailShape } from "@/lib/tableRail";

/**
 * Borda estofada da mesa: volume do couro, capitonê (botões com pregas em losango) e
 * pesponto duplo, iguais aos dos vídeos da Academy. A cor do couro e o feltro ficam no CSS
 * de `.zt-felt-table`; esta camada só desenha o relevo, por cima da borda e sem receber cliques.
 */
export function TableRail() {
  const ref = useRef<SVGSVGElement>(null);
  const [shape, setShape] = useState<RailShape | null>(null);
  const id = useId().replace(/:/g, "");

  useLayoutEffect(() => {
    const table = ref.current?.parentElement;
    if (!table) return;
    const measure = () => {
      const style = getComputedStyle(table);
      const rail = parseFloat(style.borderTopWidth) || 0;
      const width = table.offsetWidth;
      const height = table.offsetHeight;
      if (!rail || !width || !height) return setShape(null);
      setShape(railShape(width, height, rail, style.borderTopLeftRadius || "0"));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);

  const rail = shape?.rail ?? 0;
  const k = rail / 40; // os tamanhos abaixo foram desenhados para a borda de 40 px dos vídeos
  const spacing = Math.max(36, rail * 3.4);
  const points = shape ? tuftPoints(shape, spacing) : [];
  const half = spacing / 2;
  const reach = Math.max(3, rail / 2 - 4);

  return (
    <svg
      ref={ref}
      aria-hidden="true"
      className="zt-table-rail"
      width={shape?.width ?? 0}
      height={shape?.height ?? 0}
      style={{ left: -rail, top: -rail }}
    >
      {shape && (
        <>
          <defs>
            <filter id={`${id}-soft`} x="-10%" y="-10%" width="120%" height="120%">
              <feGaussianBlur stdDeviation={Math.max(1.5, 5 * k)} />
            </filter>
            <radialGradient id={`${id}-dimple`}>
              <stop offset="0%" stopColor="rgba(58,36,4,0.7)" />
              <stop offset="100%" stopColor="rgba(58,36,4,0)" />
            </radialGradient>
            <radialGradient id={`${id}-button`} cx="38%" cy="32%" r="70%">
              <stop offset="0%" stopColor="#fbeab4" />
              <stop offset="55%" stopColor="#c99b3c" />
              <stop offset="100%" stopColor="#7a5614" />
            </radialGradient>
          </defs>
          {/* Volume do estofado: faixa clara e difusa no meio da borda. */}
          <path d={railPath(shape, rail / 2)} fill="none" stroke="rgba(255,238,190,0.25)" strokeWidth={rail * 0.42} filter={`url(#${id}-soft)`} />
          {points.map((p, i) => (
            <g key={i} transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${p.angle.toFixed(1)})`}>
              <ellipse cx={half} rx={spacing * 0.3} ry={Math.max(2, 7 * k)} fill="rgba(255,242,205,0.42)" filter={`url(#${id}-soft)`} />
              {[[half, reach], [half, -reach], [-half, reach], [-half, -reach]].map(([dx, dy]) => (
                <line key={`${dx}:${dy}`} x2={dx} y2={dy} stroke="rgba(66,42,5,0.42)" strokeWidth={Math.max(0.8, 1.7 * k)} strokeLinecap="round" />
              ))}
              <ellipse rx={Math.max(4, 15 * k)} ry={Math.max(3, 11 * k)} fill={`url(#${id}-dimple)`} />
              <circle r={Math.max(2.2, 6.5 * k)} fill={`url(#${id}-button)`} stroke="rgba(66,42,5,0.75)" strokeWidth={0.8} />
            </g>
          ))}
          {/* Pesponto duplo: ponto claro com a sombra do furo logo abaixo. */}
          {[Math.max(3, 9 * k), rail - Math.max(3, 10 * k)].map((offset) => (
            <g key={offset} fill="none" strokeLinecap="round" strokeDasharray={`${Math.max(4, 10 * k)} ${Math.max(3, 7 * k)}`}>
              <path d={railPath(shape, offset)} transform="translate(0 1)" stroke="rgba(70,46,6,0.55)" strokeWidth={Math.max(1.2, 2.6 * k)} />
              <path d={railPath(shape, offset)} stroke="rgba(255,244,214,0.9)" strokeWidth={Math.max(1, 2.2 * k)} />
            </g>
          ))}
        </>
      )}
    </svg>
  );
}
