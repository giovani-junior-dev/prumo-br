// Spec 13 (Z3): leitura do retorno CNAB 240 de pagamentos e situação pelas ocorrências FEBRABAN (G059).
import { describe, expect, it } from "vitest";
import { cnab240, lerRetornoPagamentos, situacaoDasOcorrencias, type EmpresaRemessa, type FavorecidoRemessa } from "@/lib/contabil/cnab240";
import { retornoDaRemessa } from "./fixtures/cnab-retorno";

const D = (s: string) => new Date(`${s}T12:00:00Z`);
const empresa: EmpresaRemessa = { nome: "Empresa Teste Ltda", cnpj: "12.345.678/0001-90", bancoCodigo: "341", agencia: "1234-5", conta: "67890-1", convenio: "CONV1", codigoEmpresa: "" };
const fornecedores: Record<string, FavorecidoRemessa> = {
  ted: { nome: "Fornecedor TED", documento: "11.222.333/0001-44", bancoCodigo: "001", agencia: "0567-8", conta: "123456-7", tipoConta: "CC", pixTipo: "", pixChave: "" },
  pix: { nome: "Fornecedor Pix", documento: "123.456.789-09", bancoCodigo: "", agencia: "", conta: "", tipoConta: "", pixTipo: "EMAIL", pixChave: "pix@exemplo.com" },
};
const remessa = cnab240(
  {
    numero: 3,
    geradoEm: new Date("2026-11-15T10:00:00Z"),
    pagamentos: [
      { fornecedorId: "ted", valor: 10_000, data: D("2026-11-16"), seuNumero: "CP-0001" },
      { fornecedorId: "pix", valor: 2_500, data: D("2026-11-16"), seuNumero: "CP-0002" },
      { fornecedorId: "pix", valor: 3_750, data: D("2026-11-16"), seuNumero: "CP-0003" },
    ],
  },
  empresa,
  fornecedores,
);

describe("situacaoDasOcorrencias [X06]", () => {
  it("00 e 03 confirmam; ocorrência informativa (Z*) não atrapalha", () => {
    expect(situacaoDasOcorrencias(["00"])).toEqual({ situacao: "CONFIRMADO", motivo: "" });
    expect(situacaoDasOcorrencias(["03"]).situacao).toBe("CONFIRMADO");
    expect(situacaoDasOcorrencias(["ZA", "00"])).toEqual({ situacao: "CONFIRMADO", motivo: "ZA — Agência / Conta do Favorecido Substituída" });
  });

  it("BD (inclusão efetuada) fica agendado, sem efeito", () => {
    expect(situacaoDasOcorrencias(["BD"])).toEqual({ situacao: "PENDENTE", motivo: "BD — Inclusão Efetuada com Sucesso" });
  });

  it("rejeição traz o motivo do banco pelos códigos FEBRABAN", () => {
    expect(situacaoDasOcorrencias(["AN"])).toEqual({ situacao: "REJEITADO", motivo: "AN — Conta Corrente/DV/Conta de Pagamento do Favorecido Inválido" });
    expect(situacaoDasOcorrencias(["AM", "AN"]).motivo).toBe("AM — Agência Mantenedora da Conta Corrente do Favorecido Inválida; AN — Conta Corrente/DV/Conta de Pagamento do Favorecido Inválido");
    expect(situacaoDasOcorrencias(["PJ"])).toEqual({ situacao: "REJEITADO", motivo: "PJ — Chave não cadastrada no DICT" });
    expect(situacaoDasOcorrencias(["01"])).toEqual({ situacao: "REJEITADO", motivo: "01 — Insuficiência de Fundos - Débito Não Efetuado" });
    expect(situacaoDasOcorrencias(["BF"]).situacao).toBe("REJEITADO");
  });

  it("v11.0: ocorrências novas de duplicata e de Split Payment rejeitam com o texto do manual", () => {
    expect(situacaoDasOcorrencias(["X6"])).toEqual({ situacao: "REJEITADO", motivo: "X6 — Split Payment: TED/Pix Estático com Split pode ser emitido somente por CNPJ." });
    expect(situacaoDasOcorrencias(["PQ"])).toEqual({ situacao: "REJEITADO", motivo: "PQ — Duplicata rejeitada pela Escrituradora" });
  });

  it("v11.0: retorno com CNPJ alfanumérico da empresa", () => {
    const alfa = cnab240(
      { numero: 4, geradoEm: new Date("2026-11-15T10:00:00Z"), pagamentos: [{ fornecedorId: "ted", valor: 10_000, data: D("2026-11-16"), seuNumero: "CP-0001" }] },
      { ...empresa, cnpj: "12.ABC.345/01DE-35" },
      fornecedores,
    );
    expect(lerRetornoPagamentos(retornoDaRemessa(alfa, { "CP-0001": { ocorrencias: "00" } })).inscricao).toBe("12ABC34501DE35");
  });

  it("sem ocorrência ou com código fora da tabela: pendente, sem estornar nada", () => {
    expect(situacaoDasOcorrencias([])).toEqual({ situacao: "PENDENTE", motivo: "Sem ocorrência do banco." });
    expect(situacaoDasOcorrencias(["Q9"])).toEqual({ situacao: "PENDENTE", motivo: "Q9 — ocorrência fora da tabela FEBRABAN; confira com o banco" });
  });
});

describe("lerRetornoPagamentos [X06]", () => {
  it("lê header, segmentos A e ocorrências de cada pagamento", () => {
    const texto = retornoDaRemessa(remessa, {
      "CP-0001": { ocorrencias: "00", nossoNumero: "BANCO123", dataReal: "17/11/2026" },
      "CP-0002": { ocorrencias: "AMAN" },
      "CP-0003": { ocorrencias: "BD" },
    }, { nsa: 45 });
    const r = lerRetornoPagamentos(texto);
    expect(r).toMatchObject({ banco: "341", inscricao: "12345678000190", nsa: 45 });
    expect(r.geradoEm?.toISOString().slice(0, 10)).toBe("2026-11-15");
    expect(r.pagamentos.map((p) => [p.lote, p.seuNumero, p.valor, p.ocorrencias, p.situacao])).toEqual([
      [1, "CP-0001", 10_000, ["00"], "CONFIRMADO"],
      [2, "CP-0002", 2_500, ["AM", "AN"], "REJEITADO"],
      [2, "CP-0003", 3_750, ["BD"], "PENDENTE"],
    ]);
    expect(r.pagamentos[0]).toMatchObject({ nossoNumero: "BANCO123", valorReal: 10_000 });
    expect(r.pagamentos[0].dataReal?.toISOString().slice(0, 10)).toBe("2026-11-17");
    expect(r.pagamentos[1].motivo).toContain("AN — Conta Corrente/DV/Conta de Pagamento do Favorecido Inválido");
  });

  it("lote não aceito (HA no header de lote) rejeita os pagamentos daquele lote", () => {
    const r = lerRetornoPagamentos(retornoDaRemessa(remessa, { "CP-0001": { ocorrencias: "00" } }, { lotes: { 2: "HA" } }));
    expect(r.pagamentos.map((p) => [p.seuNumero, p.situacao, p.motivo])).toEqual([
      ["CP-0001", "CONFIRMADO", ""],
      ["CP-0002", "REJEITADO", "HA — Lote Não Aceito"],
      ["CP-0003", "REJEITADO", "HA — Lote Não Aceito"],
    ]);
  });

  it("aceita fim de linha LF e linhas em branco no fim", () => {
    const r = lerRetornoPagamentos(retornoDaRemessa(remessa, { "CP-0001": { ocorrencias: "00" } }, { fim: "\n" }) + "\n\n");
    expect(r.pagamentos).toHaveLength(3);
  });

  it("ignora linha final só com ^Z (fim de arquivo do DOS) ou espaços", () => {
    const base = retornoDaRemessa(remessa, { "CP-0001": { ocorrencias: "00" } });
    expect(lerRetornoPagamentos(base + String.fromCharCode(26)).pagamentos).toHaveLength(3);
    expect(lerRetornoPagamentos(base + "   " + String.fromCharCode(13, 10) + String.fromCharCode(26) + String.fromCharCode(13, 10)).pagamentos).toHaveLength(3);
  });

  it("recusa remessa, linha fora de 240 posições e arquivo sem trailer ou com contagem errada", () => {
    expect(() => lerRetornoPagamentos(remessa)).toThrow("não é um retorno");
    const linhas = retornoDaRemessa(remessa, {}).split("\r\n").filter(Boolean);
    expect(() => lerRetornoPagamentos([...linhas.slice(0, 2), linhas[2].slice(0, 239), ...linhas.slice(3)].join("\r\n"))).toThrow("A linha 3 tem 239 posições");
    expect(() => lerRetornoPagamentos(linhas.slice(0, -1).join("\r\n"))).toThrow("incompleto");
    const semUmB = linhas.filter((_, i) => i !== 3);
    expect(() => lerRetornoPagamentos(semUmB.join("\r\n"))).toThrow("incompleto");
    expect(() => lerRetornoPagamentos("")).toThrow("vazio");
  });
});
