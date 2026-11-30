import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isDarkRoute } from "./theme";

const ROUTES: Array<[string, boolean]> = [
  ["/", false],
  ["/login", false],
  ["/register", false],
  ["/recuperar-senha", false],
  ["/verify-email", false],
  ["/wallet", false],
  ["/verificacao", false],
  ["/suporte", false],
  ["/termos", false],
  ["/rede", false],
  ["/jogo-responsavel", false],
  ["/estrutura", false],
  ["/noticias", false],
  ["/dicas", false],
  ["/curso", false],
  ["/curso/m0l1", false],
  ["/curso/certificado", false],
  ["/certificado/ZT-ABCD", false],
  ["/lobby", true],
  ["/table/abc", true],
  ["/tournament/abc", true],
  ["/admin", false],
  ["/admin/users", false],
  ["/curso/mesa/m1", true],
  ["/lobbyx", false],
];

// Roda public/theme-boot.js com location/document falsos e diz se marcou o tema claro.
function bootMarksLight(pathname: string): boolean {
  const source = readFileSync(resolve(__dirname, "../../public/theme-boot.js"), "utf8");
  const classes = new Set<string>();
  const document = { documentElement: { classList: { add: (c: string) => classes.add(c) } } };
  new Function("location", "document", source)({ pathname }, document);
  return classes.has("zt-boot-light");
}

describe("tema por rota", () => {
  it.each(ROUTES)("%s escuro=%s", (path, dark) => {
    expect(isDarkRoute(path)).toBe(dark);
  });

  it("theme-boot.js usa a mesma regra do Layout", () => {
    for (const [path, dark] of ROUTES) expect(bootMarksLight(path), path).toBe(!dark);
  });
});
