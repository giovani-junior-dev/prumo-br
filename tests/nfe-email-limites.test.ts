// Spec 14, revisão F7: NF-e com nome do emitente acima do limite do XSD é recusada; o e-mail recebido não
// pode ser recusado, então remetente e assunto são cortados no limite com "…" na descrição do anexo.
import { describe, expect, it } from "vitest";
import { lerNFe } from "@/lib/contabil/nfe";
import { mensagemParaAnexos } from "@/lib/documentos/email-entrada";
import { LIMITES } from "@/lib/limites";
import { NFE_COM_IMPOSTOS } from "./fixtures/nfe";

const NOME = "<xNome>Distribuidora Fictícia de Alimentos Ltda</xNome>";

describe("F7 NF-e e e-mail recebido", () => {
  it("NF-e: xNome do emitente acima de 60 é recusado; com 60 a nota entra", () => {
    const com = (n: number) => NFE_COM_IMPOSTOS.replace(NOME, `<xNome>${"N".repeat(n)}</xNome>`);
    expect(() => lerNFe(com(LIMITES.nomeNFe + 1))).toThrow(`nome do emitente (xNome) com mais de ${LIMITES.nomeNFe} caracteres`);
    expect(lerNFe(com(LIMITES.nomeNFe)).emitente.nome).toHaveLength(LIMITES.nomeNFe);
  });

  it("e-mail recebido: remetente e assunto longos são cortados no limite com reticências", () => {
    const r = mensagemParaAnexos({ de: "d".repeat(5000), assunto: "a".repeat(5000), anexos: [{ nome: "nota.pdf", bytes: new Uint8Array(10) }] });
    expect(r.arquivos[0].descricao).toBe(`De: ${"d".repeat(LIMITES.email - 1)}… · Assunto: ${"a".repeat(LIMITES.assunto - 1)}…`);
    expect(r.arquivos[0].descricao.length).toBeLessThanOrEqual(LIMITES.descricao);
  });
});
