// Tema por rota (decisão do dono em 28/11/2026: "claro + mesa escura").
// Todo o site é claro, menos as telas de jogo: lobby, mesa, torneio, treino da Academy e admin.
// Mudou a lista? Atualize também public/theme-boot.js (fundo antes do React carregar);
// o teste theme.test.ts confere que os dois concordam.
const DARK_ROUTE = /^\/(lobby|table|tournament|admin|curso\/mesa)(\/|$)/;

export function isDarkRoute(pathname: string): boolean {
  return DARK_ROUTE.test(pathname);
}
