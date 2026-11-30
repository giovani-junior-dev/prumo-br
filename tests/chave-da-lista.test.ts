import { describe, expect, it } from "vitest";
import { chaveDaLista } from "@/components/listas/chave-da-lista";

// Spec 14 (R31): chave da tabela com seleção em massa, pela consulta da URL.
describe("chaveDaLista", () => {
  it("muda com página, aba, filtro e ordem", () => {
    const chaves = [{}, { pagina: "2" }, { aba: "clientes" }, { q: "ana" }, { ordem: "nome", dir: "asc" }].map(chaveDaLista);
    expect(new Set(chaves).size).toBe(chaves.length);
  });

  it("não depende da ordem dos parâmetros nem de parâmetro vazio", () => {
    expect(chaveDaLista({ aba: "clientes", pagina: "2", q: "" })).toBe(chaveDaLista({ pagina: "2", aba: "clientes" }));
  });

  it("aceita parâmetro repetido", () => {
    expect(chaveDaLista({ tipo: ["a", "b"] })).not.toBe(chaveDaLista({ tipo: "a" }));
  });
});
