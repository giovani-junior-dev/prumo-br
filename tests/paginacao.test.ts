import { describe, expect, it } from "vitest";
import { Paginacao } from "@/components/listas/paginacao";
import { lerLista } from "@/lib/listas";
import { textoDe } from "./integracao/arvore";

// Revisão da spec 14 (F3): página além da última não mostra "26–2 de 2 | Página 2 de 1".
const lista = (pagina: number) => lerLista({ pagina: String(pagina) }, { ordens: ["x"], padrao: "x" });
const destino = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return String((e as { digest?: string }).digest).split(";")[2];
  }
  return null;
};

describe("Paginacao", () => {
  it("página além da última vai para a última, mantendo os outros parâmetros", () => {
    expect(destino(() => Paginacao({ base: "/lista", sp: { pagina: "5", q: "ana" }, lista: lista(5), total: 30 }))).toBe("/lista?q=ana&pagina=2");
  });

  it("lista vazia numa página além da primeira volta para a primeira", () => {
    expect(destino(() => Paginacao({ base: "/lista", sp: { pagina: "2" }, lista: lista(2), total: 0 }))).toBe("/lista");
  });

  it("dentro do total mostra a faixa e a página certas", () => {
    expect(textoDe(Paginacao({ base: "/lista", sp: { pagina: "2" }, lista: lista(2), total: 30 }))).toContain("Mostrando 26–30 de 30");
  });
});
