// Spec 14, revisão F6: a busca por GET (?q=) é cortada no limite da tabela no servidor (nada é gravado).
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { busca, LIMITES } from "@/lib/limites";
import { filtroDocumentos } from "@/lib/documentos/filtro";
import { lerFiltrosContatos } from "@/lib/contatos/filtro";
import { lerFiltroMovimento } from "@/lib/contabil/movimento";
import { filtroLancamentos } from "@/lib/contabil/lancamentos";

const longa = "a".repeat(10_000);

describe("F6 busca por GET limitada no servidor", () => {
  it("busca() corta no limite, apara espaços e pega o primeiro valor repetido", () => {
    expect(busca(longa)).toHaveLength(LIMITES.busca);
    expect(busca(["  Ana  ", "Bia"])).toBe("Ana");
    expect(busca(undefined)).toBe("");
  });

  it("filtros de documentos, contatos, movimento e lançamentos usam a busca limitada", () => {
    expect(filtroDocumentos("INVOICE", { q: longa }).q).toHaveLength(LIMITES.busca);
    expect(lerFiltrosContatos({ q: longa }).q).toHaveLength(LIMITES.busca);
    expect(lerFiltroMovimento({ q: longa }).q).toHaveLength(LIMITES.busca);
    const w = filtroLancamentos({ q: longa }, undefined) as { OR: { narration?: { contains: string } }[] };
    expect(w.OR.find((o) => o.narration)!.narration!.contains).toHaveLength(LIMITES.busca);
  });

  it("filtros de texto da lista de contatos (cidade e os demais) passam pelo mesmo corte", () => {
    const f = lerFiltrosContatos({ cidade: longa, grupo: longa, tipo: longa });
    expect(f.cidade).toHaveLength(LIMITES.busca);
    expect(f.grupo).toHaveLength(LIMITES.busca);
  });

  it("todo filtro `contains` vem de valor já cortado por busca() (lista fechada: um novo precisa entrar aqui)", () => {
    const src = path.resolve(__dirname, "..", "src");
    const arqs = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(path.join(d, n)).isDirectory() ? arqs(path.join(d, n)) : /\.tsx?$/.test(n) ? [path.join(d, n)] : []));
    const CORTADOS = new Set(["q", "f.q", "f.cidade"]);
    const fora = arqs(src).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/(?:contains|startsWith|endsWith):\s*([\w.]+)/g)].filter((m) => !CORTADOS.has(m[1])).map((m) => `${path.relative(src, f).split(path.sep).join("/")}: ${m[0]}`),
    );
    expect(fora).toEqual([]);
  });

  it("toda leitura de ?q= em src passa por busca()", () => {
    const src = path.resolve(__dirname, "..", "src");
    const arqs = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(path.join(d, n)).isDirectory() ? arqs(path.join(d, n)) : /\.tsx?$/.test(n) ? [path.join(d, n)] : []));
    const leitura = /\b(?:param|um)\(\s*sp\s*,\s*"q"\s*\)|\bum\(\s*sp\.q\s*\)|\(sp\.q \?\?|\bt\("q"\)/;
    const sem = arqs(src).flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .map((l, i) => ({ l, i }))
        .filter(({ l }) => leitura.test(l) && !l.includes("busca("))
        .map(({ i }) => `${path.relative(src, f).split(path.sep).join("/")}:${i + 1}`),
    );
    expect(sem, `?q= sem limite:\n${sem.join("\n")}`).toEqual([]);
  });
});
