import { describe, expect, it } from "vitest";
import { esc, tasksHtml } from "./esc";

describe("Texto que viene de un link, escapado antes de llegar al HTML", () => {
  it("tasksHtml escapa cada consigna y las deja como <li>", () => {
    expect(tasksHtml(["<script>alert(1)</script>", "a & b"])).toBe("<li>&lt;script&gt;alert(1)&lt;/script&gt;</li><li>a &amp; b</li>");
  });

  it("tasksHtml sin consignas no da nada", () => {
    expect(tasksHtml([])).toBe("");
  });

  it("esc escapa las comillas dobles y simples, por si el texto cae dentro de un atributo", () => {
    expect(esc(`" onmouseover="x`)).toBe("&quot; onmouseover=&quot;x");
    expect(esc("' onmouseover='x")).toBe("&#39; onmouseover=&#39;x");
  });

  it("esc escapa el & primero: el texto ya escapado no se desescapa ni se escapa a medias", () => {
    expect(esc("&lt;")).toBe("&amp;lt;");
    expect(esc("<img src=x onerror=alert(1)>")).toBe("&lt;img src=x onerror=alert(1)&gt;");
  });
});
