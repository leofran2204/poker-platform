import { cancelRender, continueRender, delayRender, staticFile } from "remotion";
import faces from "./fonts.json";

// Fontes abertas (OFL, licenças em public/fonts) copiadas por tools/vendor-fonts.mjs: os mesmos
// arquivos do Google Fonts, carregados do projeto para o render não depender de rede.
// Fraunces inclui o itálico verdadeiro (600 e 700) usado nos destaques dos títulos.
const waiting = delayRender("Carregando fontes locais");
Promise.all(
  faces.map(async (face) => {
    const font = new FontFace(face.family, `url(${staticFile(face.file)}) format("woff2")`, {
      weight: face.weight,
      style: face.style,
      unicodeRange: face.unicodeRange,
    });
    // FontFaceSet.add falta na lib DOM desta versão do TypeScript.
    (document.fonts as unknown as { add(face: FontFace): void }).add(await font.load());
  }),
)
  .then(() => continueRender(waiting))
  .catch((error) => cancelRender(error));

export const UI = "Manrope";
export const DISPLAY = "Fraunces";

// Paleta escura original, derivada do tema do site (felt/gold em Frontend-Web/src/index.css) e da marca.
// O feltro e a borda da mesa têm cores próprias em components/Table.tsx.
const DARK = {
  bg0: "#050e09",
  bg1: "#0b2116",
  gold: "#d4a843",
  goldSoft: "#ecd99a",
  goldDim: "#8b6914",
  ivory: "#f7f1e3",
  paper: "#fbf8f0",
  ink: "#101010",
  muted: "#a9bfb2",
  faint: "rgba(233, 240, 235, 0.55)",
  mint: "#6fd0ae",
  red: "#c8102e",
  danger: "#ef6a5f",
  ok: "#5fd394",
  sky: "#86b4f0",
  panel: "rgba(7, 20, 13, 0.82)",
  line: "rgba(236, 217, 154, 0.22)",
  glow: "rgba(111,208,174,0.10)",
  vignette: "rgba(0,0,0,0.55)",
};

// Fundo verde médio (escolha do dono em 01/12/2026): bem mais claro que o verde quase preto anterior;
// os textos coloridos foram clareados para manter a leitura sobre o fundo mais claro.
export const C: typeof DARK = {
  ...DARK,
  bg0: "#285a45",
  bg1: "#3f7e61",
  gold: "#f0c75a",
  goldSoft: "#f6e7b4",
  muted: "#dbe8e0",
  faint: "rgba(240, 246, 242, 0.80)",
  mint: "#a6f0d2",
  panel: "rgba(10, 32, 22, 0.80)",
  vignette: "rgba(0,0,0,0.20)",
  glow: "rgba(220,250,235,0.10)",
};

// Mesa e peças dela (assentos, fichas, botões, cartas): sempre as cores escuras do feltro,
// como a `zt-dark-island` do site, para o texto continuar claro sobre caixa escura.
export const T = DARK;

export const W = 1920;
export const H = 1080;
