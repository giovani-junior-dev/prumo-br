// Spec 14, R41: na importação CSV, campo de texto acima do limite é erro na linha, com o campo e o limite.
import { describe, expect, it } from "vitest";
import { importar, type CampoCsv } from "@/lib/importar/csv";
import { LIMITES } from "@/lib/limites";
import { CAMPOS_CONTATO } from "@/lib/servicos/importar-contatos";
import { CAMPOS_PRODUTO } from "@/lib/servicos/produtos";
import { CAMPOS_FATURA } from "@/lib/vendas/importar";
import { CAMPOS_LANCAMENTOS } from "@/lib/contabil/lancamentos";
import { CAMPOS_PLANO } from "@/lib/contabil/plano-de-contas";
import { CAMPOS_CONTAGEM } from "@/lib/contabil/estoque";
import { CAMPOS_IMPORTACAO as CAMPOS_ATIVO } from "@/lib/servicos/ativos";

const a = (n: number) => "a".repeat(n);

describe("R41 limite de texto na importação CSV", () => {
  it("texto acima do limite do campo é erro na linha, com o campo e o limite; no limite passa", () => {
    const campos: CampoCsv[] = [{ chave: "nome", obrigatorio: true, limite: 5 }, { chave: "obs" }];
    const r = importar<{ nome: string }>(`nome;obs\nabcde;x\nabcdef;y\n`, { campos });
    expect(r.validas).toEqual([{ nome: "abcde", obs: "x" }]);
    expect(r.erros).toEqual([{ linha: 3, campo: "nome", mensagem: "No máximo 5 caracteres (o texto tem 6)." }]);
  });

  it("campo de texto sem limite próprio fica com o teto de observação", () => {
    const r = importar(`obs\n${a(LIMITES.observacao + 1)}\n`, { campos: [{ chave: "obs" }] });
    expect(r.erros).toEqual([{ linha: 2, campo: "obs", mensagem: `No máximo ${LIMITES.observacao} caracteres (o texto tem ${LIMITES.observacao + 1}).` }]);
  });

  it("todo campo de texto dos importadores tem limite da tabela", () => {
    const todos = { CAMPOS_CONTATO, CAMPOS_PRODUTO, CAMPOS_FATURA, CAMPOS_LANCAMENTOS, CAMPOS_PLANO, CAMPOS_CONTAGEM, CAMPOS_ATIVO };
    const valores = new Set<number>(Object.values(LIMITES));
    const sem = Object.entries(todos).flatMap(([nome, campos]) =>
      campos.filter((c) => (c.tipo ?? "texto") === "texto" && !(c.limite && valores.has(c.limite))).map((c) => `${nome}.${c.chave}`),
    );
    expect(sem).toEqual([]);
  });

  it("contato com nome longo e chave Pix longa: erro na linha certa", () => {
    const r = importar(`nome;chave_pix\nAna;\n${a(LIMITES.nome + 1)};\nBia;${a(LIMITES.chavePix + 1)}\n`, { campos: CAMPOS_CONTATO });
    expect(r.erros).toEqual([
      { linha: 3, campo: "nome", mensagem: `No máximo ${LIMITES.nome} caracteres (o texto tem ${LIMITES.nome + 1}).` },
      { linha: 4, campo: "chave_pix", mensagem: `No máximo ${LIMITES.chavePix} caracteres (o texto tem ${LIMITES.chavePix + 1}).` },
    ]);
  });

  it("fatura com descrição da linha longa", () => {
    const r = importar(`contato;emissao;descricao\nAna;01/11/2026;${a(LIMITES.descricao + 1)}\n`, { campos: CAMPOS_FATURA });
    expect(r.erros).toContainEqual({ linha: 2, campo: "descricao", mensagem: `No máximo ${LIMITES.descricao} caracteres (o texto tem ${LIMITES.descricao + 1}).` });
  });
});
