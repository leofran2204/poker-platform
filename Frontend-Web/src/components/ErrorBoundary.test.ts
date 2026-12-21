import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

describe("tela de erro do site", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sem erro, mostra o conteúdo", () => {
    expect(renderToStaticMarkup(createElement(ErrorBoundary, null, "conteúdo"))).toBe("conteúdo");
  });

  it("com erro, mostra o aviso e o botão «Recarregar»", () => {
    vi.stubGlobal("window", { location: { pathname: "/termos" } });
    const boundary = new ErrorBoundary({ children: "conteúdo" });
    boundary.state = ErrorBoundary.getDerivedStateFromError();
    const html = renderToStaticMarkup(createElement("div", null, boundary.render()));
    expect(html).toContain("Esta tela parou de funcionar");
    expect(html).toContain("Recarregar");
    expect(html).toContain("zt-shell--light");
    expect(html).not.toContain("conteúdo");
  });
});
