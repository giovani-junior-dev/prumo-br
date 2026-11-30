import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CalculadoraFora,
  buscarDadosAbertos,
  calcularRegular,
  calcularSimples,
  urlsCalculadora,
  versaoCalculadora,
  type Operacao,
} from "../src/lib/fiscal/calculadora";
import { ufDoMunicipio, municipioValido } from "../src/lib/fiscal/ibge";

type Chamada = { url: string; init?: RequestInit };

function fetchDe(respostas: { corpo: unknown; status?: number }[], chamadas: Chamada[], cabecalho?: Record<string, string>): typeof fetch {
  let i = 0;
  return (async (url: string | URL, init?: RequestInit) => {
    chamadas.push({ url: String(url), init });
    const r = respostas[Math.min(i, respostas.length - 1)];
    i++;
    return new Response(typeof r.corpo === "string" ? r.corpo : JSON.stringify(r.corpo), {
      status: r.status ?? 200,
      headers: cabecalho,
    });
  }) as typeof fetch;
}

const fixture = (nome: string) =>
  JSON.parse(readFileSync(path.resolve(__dirname, "fixtures", "calculadora", nome), "utf8"));

const opExemplo: Operacao = {
  id: "doc-1",
  data: new Date("2027-03-10T12:00:00Z"),
  municipio: 4314902,
  uf: "RS",
  itens: [{ numero: 1, nbs: "122011200", cst: "200", cClassTrib: "200028", baseCalculo: 1200 }],
};

describe("fiscal-reforma: calculadoras oficiais (A1)", () => {
  it("exemplo oficial: NBS 122011200 / 200028 / 1.200,00 / RS-4314902 / 2027 dá vCBS 42,24 e vIBS 0,48 como CALCULO_SIMULADO", async () => {
    const chamadas: Chamada[] = [];
    const f = fetchDe([{ corpo: fixture("regular-exemplo-oficial.json") }], chamadas);
    const r = await calcularRegular("http://localhost:8080/api", opExemplo, { cbs: 8.8, ibsUf: 0.05, ibsMun: 0.05 }, { fetch: f });
    expect(r.simulado).toBe(true);
    expect(r.itens[0].numero).toBe(1);
    expect(r.itens[0].estado).toBe("CALCULO_SIMULADO");
    expect(r.itens[0].vCBS).toBeCloseTo(42.24, 6);
    expect(r.itens[0].vIBS).toBeCloseTo(0.48, 6);
    expect(r.itens[0].vIS).toBe(0);
    expect(r.itens[1].numero).toBe(2);
    expect(r.itens[1].estado).toBe("INCONSISTENCIA_ENTRADA");
    expect(r.itens[1].erro).toContain("NCM de código 02013000 não vinculada");
    expect(r.versao).toBe("desconhecida");

    const corpo = JSON.parse(String(chamadas[0].init?.body));
    expect(chamadas[0].url).toBe("http://localhost:8080/api/calculadora/observabilidade/regime-geral");
    expect(corpo.itens[0].nbs).toBe("122011200");
    expect(corpo.itens[0].cst).toBe("200");
    expect(corpo.itens[0].cClassTrib).toBe("200028");
    expect(corpo.itens[0].baseCalculo).toBe(1200);
    expect(corpo.municipio).toBe(4314902);
    expect(corpo.uf).toBe("RS");
    expect(corpo.dhFatoGerador.endsWith("-03:00")).toBe(true);
    expect(corpo.itens[0].aliquotasNominais).toEqual({ cbs: 8.8, ibsEstadual: 0.05, ibsMunicipal: 0.05 });
  });

  it("fato gerador em 2026 não envia aliquotasNominais", async () => {
    const chamadas: Chamada[] = [];
    const f = fetchDe([{ corpo: fixture("regular-exemplo-oficial.json") }], chamadas);
    await calcularRegular("http://localhost:8080/api", { ...opExemplo, data: new Date("2026-06-10T12:00:00Z") }, { cbs: 8.8, ibsUf: 0.05, ibsMun: 0.05 }, { fetch: f });
    const corpo = JSON.parse(String(chamadas[0].init?.body));
    expect(corpo.itens[0].aliquotasNominais).toBeUndefined();
  });

  it("Simples: corpo OperacaoSimplesInput 1.0.2 (data, tpDoc '55', CRT '1', strings 2 casas) e extrai vCBSSN/vIBSSN/IS.valor", async () => {
    const chamadas: Chamada[] = [];
    const respComIS = fixture("simples-resposta.json");
    respComIS.objetos[0].tribCalc.IS.valor = "0.25";
    const f = fetchDe([{ corpo: respComIS }], chamadas);
    const op: Operacao = {
      id: "doc-2",
      data: new Date("2026-06-10T12:00:00Z"),
      municipio: 3550308,
      uf: "SP",
      itens: [{ numero: 1, ncm: "22030000", cst: "200", cClassTrib: "200028", baseCalculo: 100, cAtivSN: "01" }],
    };
    const r = await calcularSimples("http://localhost:8082/api", op, { pCBSSN: 1.5, pIBSSN: 1.0 }, { fetch: f });
    expect(chamadas[0].url).toBe("http://localhost:8082/api/calculadora/observabilidade/simples-nacional");
    const corpo = JSON.parse(String(chamadas[0].init?.body));
    expect(corpo.data).toBe("2026-06-10");
    expect(corpo.dhFatoGerador).toBeUndefined();
    expect(corpo.tpDoc).toBe("55");
    expect(corpo.CRT).toBe("1");
    expect(corpo.tpRegimeIBSCBS).toBeUndefined();
    expect(corpo.itens[0].cAtivSN).toBe("01");
    expect(corpo.itens[0].baseCalculo).toBe("100.00");
    expect(corpo.itens[0].valorImpostoSeletivo).toBe("0.00");
    expect(corpo.itens[0].pCBSSN).toBe("1.50");
    expect(corpo.itens[0].pIBSSN).toBe("1.00");
    expect(r.itens[0].numero).toBe(1);
    expect(r.itens[0].estado).toBe("CALCULADO");
    expect(r.itens[0].vCBS).toBeCloseTo(1.5, 6);
    expect(r.itens[0].vIBS).toBeCloseTo(1.0, 6);
    expect(r.itens[0].vIS).toBeCloseTo(0.25, 6);
  });

  it("versão: regular usa /calculadora/dados-abertos/versao e simples usa /versao lendo versaoApp; sem campo, 'desconhecida'", async () => {
    const chamadas: Chamada[] = [];
    const f = fetchDe([{ corpo: fixture("regular-versao.json") }, { corpo: fixture("simples-versao.json") }, { corpo: {} }], chamadas);
    expect(await versaoCalculadora("http://localhost:8080/api", "REGULAR", { fetch: f })).toBe("1.7.2");
    expect(chamadas[0].url).toBe("http://localhost:8080/api/calculadora/dados-abertos/versao");
    expect(await versaoCalculadora("http://localhost:8082/api", "SIMPLES", { fetch: f })).toBe("1.0.2");
    expect(chamadas[1].url).toBe("http://localhost:8082/api/versao");
    expect(await versaoCalculadora("http://localhost:8082/api", "SIMPLES", { fetch: f })).toBe("desconhecida");
  });

  it("rede, HTTP fora de 200 e resposta sem JSON viram CalculadoraFora", async () => {
    const fora = async () => {
      throw new Error("ECONNREFUSED");
    };
    await expect(versaoCalculadora("http://localhost:8080/api", "REGULAR", { fetch: fora as typeof fetch })).rejects.toThrow(CalculadoraFora);
    const erro = fetchDe([{ corpo: { mensagem: "x" }, status: 500 }], []);
    await expect(versaoCalculadora("http://localhost:8080/api", "REGULAR", { fetch: erro })).rejects.toThrow("HTTP 500");
    await expect(versaoCalculadora("http://localhost:8080/api", "REGULAR", { fetch: erro })).rejects.toThrow(/^Calculadora da reforma fora do ar/);
    const semJson = async () => new Response("texto", { status: 200 });
    await expect(versaoCalculadora("http://localhost:8080/api", "REGULAR", { fetch: semJson as typeof fetch })).rejects.toThrow(CalculadoraFora);
  });

  it("simulado também por cabeçalho x-warning-dados-simulados", async () => {
    const chamadas: Chamada[] = [];
    const f = fetchDe([{ corpo: { versao: "1.7.2", objetos: [{ numero: 1, estadoItem: "CALCULADO", tribCalc: { IBSCBS: { gIBSCBS: { gCBS: { vCBS: 10 } }, vIBS: 1 } } }] } }], chamadas, { "x-warning-dados-simulados": "1" });
    const r = await calcularRegular("http://localhost:8080/api", opExemplo, null, { fetch: f });
    expect(r.simulado).toBe(true);
  });

  it("item com erro: erros[0].detail vira o erro do resultado", async () => {
    const chamadas: Chamada[] = [];
    const f = fetchDe([{ corpo: { versao: "1.0.0", objetos: [{ numero: 1, estadoItem: "INCONSISTENCIA_ENTRADA", erros: [{ detail: "CST inválido" }], tribCalc: null }] } }], chamadas);
    const r = await calcularRegular("http://localhost:8080/api", opExemplo, null, { fetch: f });
    expect(r.itens[0].estado).toBe("INCONSISTENCIA_ENTRADA");
    expect(r.itens[0].erro).toBe("CST inválido");
    expect(r.itens[0].vCBS).toBe(0);
  });

  it("URLs: env vale mais que os campos da empresa", () => {
    const empresa = { calculadoraUrl: "http://a:8080/api", calculadoraSnUrl: "http://b:8082/api" };
    expect(urlsCalculadora(empresa)).toEqual({ regular: "http://a:8080/api", simples: "http://b:8082/api" });
    expect(urlsCalculadora(empresa, { CALCULADORA_URL: "http://c:9000/api" })).toEqual({ regular: "http://c:9000/api", simples: "http://b:8082/api" });
    expect(urlsCalculadora(empresa, { CALCULADORA_SN_URL: "http://d:9002/api" })).toEqual({ regular: "http://a:8080/api", simples: "http://d:9002/api" });
    expect(urlsCalculadora({ calculadoraUrl: "", calculadoraSnUrl: "" })).toEqual({ regular: "", simples: "" });
  });

  it("dados abertos: ncm/nbs por código exato (0 ou 1, subitem/item); cst/classtrib listam com filtro e limite de 50", async () => {
    const chamadas: Chamada[] = [];
    const f = fetchDe(
      [
        { corpo: fixture("dados-abertos-nbs.json") },
        { corpo: fixture("dados-abertos-ncm.json") },
        { corpo: {} },
        { corpo: [{ codigo: "200", descricao: "Alíquota zero / reduzida" }] },
        { corpo: fixture("dados-abertos-classtrib.json") },
      ],
      chamadas,
    );
    const nbs = await buscarDadosAbertos("http://localhost:8080/api", "nbs", "122011200", new Date("2027-03-10"), { fetch: f });
    expect(chamadas[0].url).toBe("http://localhost:8080/api/calculadora/dados-abertos/nbs?nbs=122011200&data=2027-03-10");
    expect(nbs).toEqual([{ codigo: "122011200", descricao: "Serviços de pré-escola" }]);

    const ncm = await buscarDadosAbertos("http://localhost:8080/api", "ncm", "22030000", new Date("2027-03-10"), { fetch: f });
    expect(chamadas[1].url).toBe("http://localhost:8080/api/calculadora/dados-abertos/ncm?ncm=22030000&data=2027-03-10");
    expect(ncm).toEqual([{ codigo: "22030000", descricao: "Cervejas de malte." }]);

    expect(await buscarDadosAbertos("http://localhost:8080/api", "nbs", "000000001", new Date("2027-03-10"), { fetch: f })).toEqual([]);

    const cst = await buscarDadosAbertos("http://localhost:8080/api", "cst", "200", new Date("2027-03-10"), { fetch: f });
    expect(chamadas[3].url).toBe("http://localhost:8080/api/calculadora/dados-abertos/situacoes-tributarias/cbs-ibs?data=2027-03-10");
    expect(cst).toEqual([{ codigo: "200", descricao: "Alíquota zero / reduzida" }]);

    const lista = await buscarDadosAbertos("http://localhost:8080/api", "classtrib", "reduzida", new Date("2027-03-10"), { fetch: f });
    expect(chamadas[4].url).toBe("http://localhost:8080/api/calculadora/dados-abertos/classificacoes-tributarias/cbs-ibs?data=2027-03-10");
    expect(lista).toEqual([{ codigo: "200029", descricao: "Tributação integral de CBS e IBS com alíquota reduzida" }]);

    const muitos = Array.from({ length: 60 }, (_, i) => ({ codigo: String(i), descricao: `Item ${i} reduzida` }));
    const f2 = fetchDe([{ corpo: muitos }], []);
    expect((await buscarDadosAbertos("http://localhost:8080/api", "classtrib", "", new Date("2027-03-10"), { fetch: f2 })).length).toBe(50);
  });
});

describe("fiscal-reforma: município IBGE", () => {
  it("4314902 → RS; inválido → null", () => {
    expect(ufDoMunicipio("4314902")).toBe("RS");
    expect(ufDoMunicipio("3550308")).toBe("SP");
    expect(ufDoMunicipio("5300108")).toBe("DF");
    expect(ufDoMunicipio("123456")).toBeNull();
    expect(ufDoMunicipio("12345678")).toBeNull();
    expect(ufDoMunicipio("12a4567")).toBeNull();
    expect(ufDoMunicipio("9999999")).toBeNull();
    expect(municipioValido("4314902")).toBe(true);
    expect(municipioValido("9999999")).toBe(false);
  });
});
