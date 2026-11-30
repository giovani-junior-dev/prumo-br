import { describe, expect, it } from "vitest";
import { LIMITES_ARQUIVO, passaDoLimiteArquivo } from "@/components/arquivos/limites";

// Revisão da spec 14: limite por envio de arquivo, conferido na tela e na action (soma dos arquivos).
describe("passaDoLimiteArquivo", () => {
  it("soma os arquivos do envio", () => {
    expect(passaDoLimiteArquivo([{ size: 3 * 1024 * 1024 }, { size: 3 * 1024 * 1024 }], LIMITES_ARQUIVO.envioCaixa)).toBe(true);
  });

  it("aceita exatamente o limite", () => {
    expect(passaDoLimiteArquivo([{ size: LIMITES_ARQUIVO.extrato.bytes }], LIMITES_ARQUIVO.extrato)).toBe(false);
  });
});
