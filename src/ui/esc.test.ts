import { describe, expect, it } from "vitest";
import { esc, parseTasks, tasksHtml, titleOr } from "./esc";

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

describe("Consignas escritas en un campo de texto y títulos vacíos", () => {
  it("parseTasks: una consigna por renglón, sin espacios de más y sin renglones vacíos", () => {
    expect(parseTasks("Medí R1.\nMedí R2.")).toEqual(["Medí R1.", "Medí R2."]);
    expect(parseTasks("  Medí R1.  \n\n   \nMedí R2.\n")).toEqual(["Medí R1.", "Medí R2."]);
    expect(parseTasks("a\r\nb")).toEqual(["a", "b"]);
    expect(parseTasks("")).toEqual([]);
    expect(parseTasks("  \n \n")).toEqual([]);
  });

  it("parseTasks nunca pasa de lo que se escribió: lo que entra en el tope del campo entra en el del circuito", () => {
    const texto = "x".repeat(1990) + "\n\n\n" + " y ".repeat(2);
    expect(parseTasks(texto).join("\n").length).toBeLessThanOrEqual(texto.length);
  });

  it("titleOr usa el nombre de reemplazo con un título vacío o de puros espacios", () => {
    expect(titleOr("Divisor", "Mi circuito")).toBe("Divisor");
    expect(titleOr("", "Mi circuito")).toBe("Mi circuito");
    expect(titleOr("   ", "Práctico compartido")).toBe("Práctico compartido");
    // el título que sí tiene texto se deja como está (espacios incluidos)
    expect(titleOr(" Divisor ", "Mi circuito")).toBe(" Divisor ");
  });
});
