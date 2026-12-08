import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlayingCard } from "./PlayingCard";

const html = (code: string) => renderToStaticMarkup(createElement(PlayingCard, { code, size: "lg" }));

describe("carta", () => {
  it("desenha o naipe e usa cores fixas, que não mudam com o tema claro", () => {
    const heart = html("Ah");
    expect(heart.match(/class="zt-suit"/g)).toHaveLength(2);
    expect(heart).toContain("text-[#c62828]");
    expect(heart).not.toContain("text-red-700");
    expect(heart).toContain('aria-label="A de copas"');
    expect(html("Qs")).toContain("text-[#1f2328]");
  });

  it("usa 4 cores: ouros azul e paus verde, para não confundir com copas e espadas", () => {
    expect(html("7d")).toContain("text-[#1565c0]");
    expect(html("7c")).toContain("text-[#2e7d32]");
    expect(html("7c")).not.toContain("text-[#1f2328]");
    expect(html("7d")).not.toContain("text-[#c62828]");
  });

  it("naipe do canto segue o tamanho do número", () => {
    expect(html("7c")).toContain("zt-corner-suit");
  });
});
