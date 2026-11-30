// Unitário das correções da spec seguranca-dados: contentDisposition, protegerFormula,
// TIPOS_DE_DONO e paginação da API v1.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-token", () => ({
  autenticarApi: async () => ({ id: "t1", name: "API", scope: "READ" }),
}));

const estado = vi.hoisted(() => ({ skip: 0, take: 0 }));

vi.mock("@/lib/db", () => ({
  prisma: {
    contact: {
      findMany: async ({ skip, take }: { skip: number; take: number }) => {
        estado.skip = skip;
        estado.take = take;
        return [];
      },
      count: async () => 0,
    },
  },
}));

import { contentDisposition, toCsv } from "@/lib/exportar";
import { campoCsv, protegerFormula } from "@/lib/contabil/csv";
import { TIPOS_DE_DONO } from "@/lib/anexos";
import { GET as v1Get } from "@/app/api/v1/[recurso]/route";

describe("contentDisposition", () => {
  it("filename ASCII seguro e filename* com o nome original", () => {
    expect(contentDisposition("inline", "NF 2026.pdf")).toBe(`inline; filename="NF 2026.pdf"; filename*=UTF-8''NF%202026.pdf`);
    expect(contentDisposition("attachment", 'Fatura "A"/B.pdf')).toBe(`attachment; filename="Fatura _A_B.pdf"; filename*=UTF-8''Fatura%20%22A%22%2FB.pdf`);
    // A5 (gate): aspas, ponto e vírgula, barra e acento geram cabeçalho válido.
    expect(contentDisposition("attachment", 'FAT-"AÇÃO";v2.pdf')).toBe(`attachment; filename="FAT-_A_O_;v2.pdf"; filename*=UTF-8''FAT-%22A%C3%87%C3%83O%22%3Bv2.pdf`);
    const h = contentDisposition("inline", 'Nº "X"; 1/2.pdf');
    expect(h).toBe(`inline; filename="N_ _X_; 1_2.pdf"; filename*=UTF-8''N%C2%BA%20%22X%22%3B%201%2F2.pdf`);
  });

  it("até 150 caracteres no filename ASCII, sem aspas nem barra nem controle", () => {
    const nome = "a".repeat(200) + '".pdf';
    const h = contentDisposition("attachment", nome);
    const m = /filename="([^"]*)"/.exec(h)!;
    expect(m[1].length).toBeLessThanOrEqual(150);
    expect(m[1]).not.toMatch(/["\\]|\u0000-\u001f/);
  });
});

describe("protegerFormula (regra única de CSV)", () => {
  it("apóstrofo antes de =, +, -, @, tab e CR; número puro passa sem apóstrofo", () => {
    expect(protegerFormula("=cmd")).toBe("'=cmd");
    expect(protegerFormula("+cmd")).toBe("'+cmd");
    expect(protegerFormula("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(protegerFormula("\tx")).toBe("'\tx");
    expect(protegerFormula("\rx")).toBe("'\rx");
    expect(protegerFormula("-2+3")).toBe("'-2+3");
    expect(protegerFormula("-5")).toBe("-5");
    expect(protegerFormula("1.234,56")).toBe("1.234,56");
    expect(protegerFormula("-1.234,56")).toBe("-1.234,56");
    expect(protegerFormula("texto comum")).toBe("texto comum");
  });

  it("brancos antes do sinal, sinais de largura total, | e LF também são neutralizados", () => {
    expect(protegerFormula(" =1+1")).toBe("' =1+1");
    expect(protegerFormula("  @SUM(A1)")).toBe("'  @SUM(A1)");
    expect(protegerFormula("\n=1+1")).toBe("'\n=1+1");
    expect(protegerFormula("＝1+1")).toBe("'＝1+1");
    expect(protegerFormula("＋cmd")).toBe("'＋cmd");
    expect(protegerFormula("－2")).toBe("'－2");
    expect(protegerFormula("|calc")).toBe("'|calc");
  });

  it("campoCsv usa a mesma regra", () => {
    expect(campoCsv("@ruim@exemplo.com")).toBe("'@ruim@exemplo.com");
    expect(campoCsv("-2+3")).toBe("'-2+3");
  });

  it("toCsv (exportar) usa protegerFormula e número continua número", () => {
    const celulas = (csv: string) => csv.replace(/^﻿/, "").split("\r\n")[1].split(";");
    expect(celulas(toCsv(["a", "b"], [["=HYPERLINK(\"http://x\")", -15_050]]))).toEqual(["\"'=HYPERLINK(\"\"http://x\"\")\"", "-150,50"]);
  });
});

describe("TIPOS_DE_DONO", () => {
  it("cobre os ownerType usados hoje", () => {
    expect([...TIPOS_DE_DONO]).toEqual(["COMPANY", "Document", "ExpenseClaim", "Item", "Inbox", "Contact", "ReportSchedule"]);
  });
});

describe("API v1: paginação inteira com teto", () => {
  const get = (q: string) => v1Get(new Request(`http://localhost/api/v1/contatos${q}`), { params: Promise.resolve({ recurso: "contatos" }) });

  it("padrão: página 1 e tamanho 50", async () => {
    const r = await get("");
    await r.json();
    expect(estado.skip).toBe(0);
    expect(estado.take).toBe(50);
  });

  it("página e tamanho válidos viram inteiros", async () => {
    await get("?pagina=3&tamanho=10");
    expect(estado.skip).toBe(20);
    expect(estado.take).toBe(10);
  });

  it("inválido, decimal, exponencial ou fora do teto cai no padrão/teto, sem 500", async () => {
    await get("?pagina=abc&tamanho=2.5");
    expect(estado.skip).toBe(0);
    expect(estado.take).toBe(50);
    await get("?pagina=1e3&tamanho=1e3");
    expect(estado.skip).toBe(0);
    expect(estado.take).toBe(50);
    await get("?pagina=0&tamanho=0");
    expect(estado.skip).toBe(0);
    expect(estado.take).toBe(50);
    await get("?tamanho=500");
    expect(estado.skip).toBe(0);
    expect(estado.take).toBe(200);
    await get("?pagina=200000");
    expect(estado.skip).toBe((100000 - 1) * 50);
  });
});
