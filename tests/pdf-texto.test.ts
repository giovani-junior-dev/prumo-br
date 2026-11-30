// As fontes padrão do PDF (StandardFonts do pdf-lib) só codificam WinAnsi. paraWinAnsi troca o que
// fica fora por um equivalente, sem mexer em acento português nem em €.
import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { paraWinAnsi } from "@/lib/pdf-texto";

describe("paraWinAnsi", () => {
  it("mantém acentos do português e o €", () => {
    const t = "Ação, coração, pé, à, você, órgão, Ü, ç, º, ª · € 1.234,56";
    expect(paraWinAnsi(t)).toBe(t);
  });

  it("mantém aspas, travessões e reticências que existem no WinAnsi", () => {
    const t = "“Fatura” ‘paga’ — 01–05 … • ™";
    expect(paraWinAnsi(t)).toBe(t);
  });

  it("troca o sinal de menos − (U+2212) por hífen", () => {
    expect(paraWinAnsi("(−) Depreciação acumulada")).toBe("(-) Depreciação acumulada");
    expect(paraWinAnsi("−R$ 10,00")).toBe("-R$ 10,00");
  });

  it("troca hífens, travessões, aspas e espaços tipográficos fora do WinAnsi", () => {
    expect(paraWinAnsi("a‐b a‑b a‒b")).toBe("a-b a-b a-b");
    expect(paraWinAnsi("a―b")).toBe("a—b");
    expect(paraWinAnsi("‛x‟ 5′ 6″")).toBe("'x\" 5' 6\"");
    expect(paraWinAnsi("R$\u202f1,00 e\u2009x R$\u00a02")).toBe("R$ 1,00 e x R$ 2");
    expect(paraWinAnsi("a\u200bb")).toBe("ab");
    expect(paraWinAnsi("≤ 10 → ≥ 5")).toBe("<= 10 -> >= 5");
  });

  it("junta acento combinante e tira o acento de letra fora do WinAnsi", () => {
    expect(paraWinAnsi("ac\u0327a\u0303o")).toBe("ação");
    expect(paraWinAnsi("Łódź Ő")).toBe("?ódz O");
  });

  it("caractere sem equivalente vira ?", () => {
    expect(paraWinAnsi("中")).toBe("?");
    expect(paraWinAnsi("ok 😀")).toBe("ok ?");
  });

  it("quebra de linha e tabulação viram espaço", () => {
    expect(paraWinAnsi("a\nb\tc\r\nd")).toBe("a b c  d");
  });

  it("o resultado sempre codifica nas fontes padrão do pdf-lib", async () => {
    const doc = await PDFDocument.create();
    const amostra = "(−) Depreciação ‐‑‒― ‛‟′″ \u202f\u2009\u00a0 ≤≥→← 中 😀 Łódź € “—” ação\u0301 \n\t";
    for (const nome of [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.TimesRoman, StandardFonts.Courier]) {
      const f = await doc.embedFont(nome);
      expect(() => f.encodeText(paraWinAnsi(amostra))).not.toThrow();
    }
  });
});
