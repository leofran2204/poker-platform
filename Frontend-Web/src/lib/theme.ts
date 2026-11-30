// Tema por rota (decisão do dono em 28/11/2026: "claro + mesa escura").
// Todo o site é claro, menos as telas de jogo: lobby, mesa, torneio e treino da Academy.
// O admin passou a ser claro em 29/11/2026 (etapa 4: tabelas e formulários leem melhor no claro).
// Mudou a lista? Atualize também public/theme-boot.js (fundo antes do React carregar);
// o teste theme.test.ts confere que os dois concordam.
const DARK_ROUTE = /^\/(lobby|table|tournament|curso\/mesa)(\/|$)/;

export function isDarkRoute(pathname: string): boolean {
  return DARK_ROUTE.test(pathname);
}
