// Fundo claro antes do React carregar, para a página clara não piscar escura.
// Mesma regra de src/lib/theme.ts: tudo claro, menos lobby, mesa, torneio, treino e admin.
// Arquivo separado porque a CSP do Caddy bloqueia script inline.
(function () {
  var dark = /^\/(lobby|table|tournament|admin|curso\/mesa)(\/|$)/.test(location.pathname);
  if (!dark) document.documentElement.classList.add("zt-boot-light");
})();
