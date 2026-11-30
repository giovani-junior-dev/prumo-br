// Spec 07 (compras): correções puras pedidas na revisão (leitor de XML, remessa CNAB, CSV).
import { describe, expect, it } from "vitest";
import { lerNFe, lerXml } from "@/lib/contabil/nfe";
import { cnab240, csvPixLote, faltasRemessa, type EmpresaRemessa, type FavorecidoRemessa } from "@/lib/contabil/cnab240";
import { agruparDespesas, csvAnalise } from "@/lib/contabil/despesas";
import { NFE_SIMPLES } from "./fixtures/nfe";

describe("B9: leitor de XML sem custo quadrático e com limite de tamanho", () => {
  it("tag com corpo enorme e atributo malformado termina rápido com erro", () => {
    const xml = `<a ${"x".repeat(20_000)}></a>`;
    const t = performance.now();
    expect(() => lerXml(xml)).toThrow("XML inválido");
    expect(performance.now() - t).toBeLessThan(100);
  });

  it("XML acima de 1 MB é recusado antes da leitura; a nota normal continua lida", () => {
    expect(() => lerNFe(`<a>${" ".repeat(1_100_000)}</a>`)).toThrow("1 MB");
    expect(lerNFe(NFE_SIMPLES).numero).toBe("1234");
  });
});

describe("B12: remessa CNAB exige documento do favorecido e chave Pix em ASCII", () => {
  const empresa: EmpresaRemessa = { nome: "Aurora Serviços Ltda", cnpj: "12.345.678/0001-95", bancoCodigo: "341", agencia: "1234-5", conta: "67890-1", convenio: "CONV123", codigoEmpresa: "EMP9" };
  const pix: FavorecidoRemessa = { nome: "José Conceição", documento: "123.456.789-09", bancoCodigo: "", agencia: "", conta: "", tipoConta: "", pixTipo: "EMAIL", pixChave: "jose@exemplo.com" };
  const lote = (f: FavorecidoRemessa) => ({ numero: 1, geradoEm: new Date("2026-11-15T12:00:00Z"), pagamentos: [{ fornecedorId: "f", valor: 1_000, data: new Date("2026-11-16T12:00:00Z"), seuNumero: "CP-1" }], f });

  it("favorecido sem CPF ou CNPJ bloqueia a remessa", () => {
    const l = lote({ ...pix, documento: "" });
    expect(faltasRemessa(empresa, l.pagamentos, { f: l.f })).toEqual(["José Conceição: informe o CPF ou CNPJ do favorecido."]);
  });

  it("chave Pix com acento é recusada; cada linha tem 240 bytes", () => {
    const l = lote({ ...pix, pixChave: "joão@exemplo.com" });
    expect(() => cnab240(l, empresa, { f: l.f })).toThrow("José Conceição: a chave Pix tem caracteres fora do padrão do arquivo (acentos ou símbolos).");
    const ok = lote(pix);
    const linhas = cnab240(ok, empresa, { f: ok.f }).split(String.fromCharCode(13, 10)).filter(Boolean);
    expect(linhas.every((x) => new TextEncoder().encode(x).length === 240)).toBe(true);
  });
});

describe("B15: CSV sem fórmula no início do campo", () => {
  it("CSV de Pix: nome e identificação com =, +, -, @ viram texto; telefone fica +55 e dígitos", () => {
    const lote = { numero: 1, geradoEm: new Date("2026-11-15T12:00:00Z"), pagamentos: [{ fornecedorId: "a", valor: 1_000, data: new Date("2026-11-16T12:00:00Z"), seuNumero: "-2+3" }, { fornecedorId: "b", valor: 2_000, data: new Date("2026-11-16T12:00:00Z"), seuNumero: "CP-2" }] };
    const base = { documento: "123.456.789-09", bancoCodigo: "", agencia: "", conta: "", tipoConta: "" };
    const csv = csvPixLote(lote, {
      a: { ...base, nome: '=HYPERLINK("http://x")', pixTipo: "EMAIL", pixChave: "@ruim@exemplo.com" },
      b: { ...base, nome: "Telefone Ltda", pixTipo: "TELEFONE", pixChave: "+55 (11) 99999-8888" },
    }).split(String.fromCharCode(13, 10));
    expect(csv[1]).toBe(`EMAIL;'@ruim@exemplo.com;"'=HYPERLINK(""http://x"")";12345678909;10,00;16/11/2026;'-2+3`);
    expect(csv[2]).toBe("TELEFONE;+5511999998888;Telefone Ltda;12345678909;20,00;16/11/2026;CP-2");
  });

  it("CSV da análise: chave do grupo com fórmula vira texto", () => {
    const r = agruparDespesas([{ amount: 1_000, conta: "+SUM(A1:A2)", pessoa: "Ana", data: new Date("2026-11-01T12:00:00Z"), projeto: "" }], ["conta"]);
    expect(csvAnalise(r, ["conta"]).split(String.fromCharCode(13, 10))[1]).toBe("'+SUM(A1:A2);1;10,00");
  });
});
