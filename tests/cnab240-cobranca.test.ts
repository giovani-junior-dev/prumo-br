// Spec 13, frente A (Z2): remessa e retorno de cobrança CNAB 240, campo a campo, no layout de cada
// banco aceito (manuais oficiais na rubrica: BB ago/2017, Itaú jan/2017, Bradesco v04 dez/2024,
// Santander H7817 v2.7 set/2017, Caixa SIGCB fev/2024).
import { describe, expect, it } from "vitest";
import { decodificarRetorno, faltasPagador, faltasPagadorNoBanco, faltasRemessa, inscricaoCnab, lerRetornoCobranca, remessaCobranca, tipoInscricaoCnab, type BeneficiarioCobranca, type TituloRemessa } from "@/lib/contabil/cnab240-cobranca";

const dia = (a: number, m: number, d: number) => new Date(Date.UTC(a, m - 1, d, 12));
const pagador = { nome: "Clube Baía Azul", documento: "45.987.321/0001-60", endereco: "Av. Beira-Mar, 3354", bairro: "Centro", cep: "11010-010", cidade: "Santos", uf: "SP" };
/** Campo pela posição do manual (1-based, inclusiva). */
const pos = (l: string, de: number, ate: number) => l.slice(de - 1, ate);
const base = { nome: "Aurora Serviços Digitais Ltda.", cnpj: "12.345.678/0001-95", variacao: "" };
const ITAU: BeneficiarioCobranca = { ...base, banco: "341", agencia: "0057", conta: "72192-1", convenio: "", carteira: "198" };
const BB: BeneficiarioCobranca = { ...base, banco: "001", agencia: "1234-X", conta: "98765-4", convenio: "1234567", carteira: "17", variacao: "019" };
const BRADESCO: BeneficiarioCobranca = { ...base, banco: "237", agencia: "1234-5", conta: "98765-4", convenio: "4321", carteira: "09" };
const SANTANDER: BeneficiarioCobranca = { ...base, banco: "033", agencia: "1234", conta: "13000123-4", convenio: "1234567", carteira: "101" };
const CAIXA: BeneficiarioCobranca = { ...base, banco: "104", agencia: "1234-5", conta: "", convenio: "123456", carteira: "" };

function titulo(extra: Partial<TituloRemessa> = {}): TituloRemessa {
  return { movimento: "ENTRADA", nossoNumero: "98712345", dvNossoNumero: "1", seuNumero: "FAT-0029", vencimento: dia(2026, 12, 4), emissao: dia(2026, 11, 4), valor: 44_840, pagador, ...extra };
}
const linhasDe = (arquivo: string) => arquivo.split("\r\n").filter(Boolean);
const gerado = new Date(Date.UTC(2026, 10, 16, 14, 30, 5)); // 11h30m05 em Brasília

describe("Z2: remessa de cobrança CNAB 240, estrutura", () => {
  const gerar = () => remessaCobranca({ numero: 7, geradoEm: gerado, titulos: [titulo(), titulo({ movimento: "BAIXA", nossoNumero: "00000022", dvNossoNumero: "5", seuNumero: "FAT-0031", valor: 1_000 })] }, ITAU);

  it("cada linha tem 240 bytes e o arquivo termina em CRLF", () => {
    const arquivo = gerar();
    const linhas = linhasDe(arquivo);
    expect(arquivo.endsWith("\r\n")).toBe(true);
    expect(linhas.map((l) => new TextEncoder().encode(l).length)).toEqual(Array(linhas.length).fill(240));
  });

  it("header de arquivo, header de lote, P e Q por título, trailer de lote e de arquivo, com as contagens", () => {
    const linhas = linhasDe(gerar());
    expect(linhas.map((l) => pos(l, 8, 8) + (pos(l, 8, 8) === "3" ? pos(l, 14, 14) : ""))).toEqual(["0", "1", "3P", "3Q", "3P", "3Q", "5", "9"]);
    expect(pos(linhas[6], 18, 23)).toBe("000006");
    expect(pos(linhas[7], 18, 23)).toBe("000001");
    expect(pos(linhas[7], 24, 29)).toBe("000008");
    expect(pos(linhas[4], 16, 17)).toBe("02"); // pedido de baixa
  });

  it("C5: data e hora do header no fuso de São Paulo (22h de Brasília ainda é o mesmo dia)", () => {
    const linhas = linhasDe(gerar());
    expect(pos(linhas[0], 144, 151)).toBe("16112026");
    expect(pos(linhas[0], 152, 157)).toBe("113005");
    const noite = linhasDe(remessaCobranca({ numero: 1, geradoEm: new Date(Date.UTC(2026, 10, 17, 1, 0, 0)), titulos: [titulo()] }, ITAU));
    expect(pos(noite[0], 144, 151)).toBe("16112026");
    expect(pos(noite[0], 152, 157)).toBe("220000");
    expect(pos(noite[1], 192, 199)).toBe("16112026");
  });

  it("segmento Q: CNPJ, nome, endereço, bairro, CEP, cidade e UF do pagador", () => {
    const q = linhasDe(remessaCobranca({ numero: 1, geradoEm: gerado, titulos: [titulo()] }, BRADESCO))[3];
    expect(pos(q, 18, 18)).toBe("2");
    expect(pos(q, 19, 33)).toBe("045987321000160");
    expect(pos(q, 34, 73).trim()).toBe("CLUBE BAIA AZUL");
    expect(pos(q, 74, 113).trim()).toBe("AV. BEIRA-MAR, 3354");
    expect(pos(q, 114, 128).trim()).toBe("CENTRO");
    expect(pos(q, 129, 136)).toBe("11010010");
    expect(pos(q, 137, 151).trim()).toBe("SANTOS");
    expect(pos(q, 152, 153)).toBe("SP");
  });

  it("F3: CPF ou CNPJ com dígito verificador errado é falta do pagador e da empresa, antes do envio", () => {
    expect(faltasPagador({ ...pagador, documento: "45.987.321/0001-55" })).toEqual(["CPF ou CNPJ do pagador"]);
    expect(faltasPagador({ ...pagador, documento: "123.456.789-00" })).toEqual(["CPF ou CNPJ do pagador"]);
    expect(faltasPagador({ ...pagador, documento: "12.ABC.345/01DE-36" })).toEqual(["CPF ou CNPJ do pagador"]);
    expect(faltasPagador({ ...pagador, documento: "123.456.789-09" })).toEqual([]);
    expect(faltasRemessa({ ...ITAU, cnpj: "12.345.678/0001-90" })).toContain("Empresa: informe o CNPJ em Configurações › Empresa.");
    expect(faltasRemessa(ITAU)).toEqual([]);
  });

  it("C2: pedido de baixa não exige o pagador completo; entrada exige", () => {
    expect(faltasPagador({ ...pagador, documento: "", cep: "1101" })).toEqual(["CPF ou CNPJ do pagador", "CEP do pagador"]);
    const semDados = { ...pagador, documento: "", endereco: "", cep: "" };
    expect(() => remessaCobranca({ numero: 1, geradoEm: gerado, titulos: [titulo({ movimento: "BAIXA", pagador: semDados })] }, ITAU)).not.toThrow();
    expect(() => remessaCobranca({ numero: 1, geradoEm: gerado, titulos: [titulo({ pagador: semDados })] }, ITAU)).toThrow("FAT-0029: falta CPF ou CNPJ do pagador");
    expect(() => remessaCobranca({ numero: 1, geradoEm: gerado, titulos: [] }, ITAU)).toThrow("não tem boletos");
  });

  it("banco sem layout de remessa e dados que o banco exige", () => {
    expect(faltasRemessa({ ...ITAU, banco: "999" })[0]).toContain("999");
    expect(faltasRemessa({ ...BRADESCO, convenio: "" })).toContain("Bradesco: informe o código do convênio de cobrança.");
    expect(faltasRemessa({ ...BB, variacao: "" })).toContain("Banco do Brasil: informe a variação da carteira.");
    expect(faltasRemessa(ITAU)).toEqual([]);
  });
});

describe("Z2 (B6): Itaú, manual 'Cobrança Bancária – Layout de Arquivos FEBRABAN 240' (jan/2017)", () => {
  const arquivo = () => linhasDe(remessaCobranca({ numero: 7, geradoEm: gerado, titulos: [titulo()] }, ITAU));
  it("header de arquivo: sem convênio, agência 54-57, conta 66-70, DAC 72, layout 040", () => {
    const [h, lote, p, q] = arquivo();
    expect(pos(h, 33, 52)).toBe(" ".repeat(20));
    expect(pos(h, 53, 72)).toBe("00057 000000072192 0");
    expect(pos(h, 54, 57)).toBe("0057");
    expect(pos(h, 66, 70)).toBe("72192");
    expect(pos(h, 72, 72)).toBe("0"); // DAC agência/conta: módulo 10 de 005772192
    expect(pos(h, 164, 166)).toBe("040");
  });
  it("header de lote: layout 030, sem convênio, agência 55-58, conta 67-71, DAC 73", () => {
    const [h, lote, p, q] = arquivo();
    expect(pos(lote, 14, 16)).toBe("030");
    expect(pos(lote, 34, 53)).toBe(" ".repeat(20));
    expect(pos(lote, 55, 58)).toBe("0057");
    expect(pos(lote, 67, 71)).toBe("72192");
    expect(pos(lote, 73, 73)).toBe("0");
  });
  it("segmento P: carteira 38-40, nosso número 41-48, DAC 49, zeros em 58-62, seu número 63-72", () => {
    const [h, lote, p, q] = arquivo();
    expect(pos(p, 19, 22)).toBe("0057");
    expect(pos(p, 31, 35)).toBe("72192");
    expect(pos(p, 37, 37)).toBe("0");
    expect(pos(p, 38, 40)).toBe("198");
    expect(pos(p, 41, 48)).toBe("98712345");
    expect(pos(p, 49, 49)).toBe("1");
    expect(pos(p, 50, 57)).toBe(" ".repeat(8));
    expect(pos(p, 58, 62)).toBe("00000");
    expect(pos(p, 63, 72)).toBe("FAT-0029  ");
    expect(pos(p, 78, 85)).toBe("04122026");
    expect(pos(p, 86, 100)).toBe("000000000044840");
    expect(pos(p, 227, 239)).toBe("0".repeat(13));
  });
  it("R2 e R4: espécie 08 (duplicata de serviço; 04 é mensalidade escolar no Itaú) e agência cobradora com DAC zerado (101-106)", () => {
    const [, , p] = arquivo();
    expect(pos(p, 107, 108)).toBe("08");
    expect(pos(p, 101, 106)).toBe("000000");
  });
  it("segmento Q: nome do pagador com 30 posições", () => {
    const [h, lote, p, q] = arquivo();
    expect(pos(q, 34, 63).trim()).toBe("CLUBE BAIA AZUL");
    expect(pos(q, 64, 73)).toBe(" ".repeat(10));
  });
});

describe("Z2 (B6): Banco do Brasil, 'Particularidades BB Leiaute CNAB 240' (ago/2017)", () => {
  const arquivo = () => linhasDe(remessaCobranca({ numero: 7, geradoEm: gerado, titulos: [titulo({ nossoNumero: "12345670000000042", dvNossoNumero: "" })] }, BB));
  it("convênio 9 + 0014 + carteira 2 + variação 3 no header de arquivo (33-52) e no de lote (34-53); layouts 083/042", () => {
    const [h, lote, p] = arquivo();
    expect(pos(h, 33, 52)).toBe("001234567001417019  ");
    expect(pos(lote, 34, 53)).toBe("001234567001417019  ");
    expect(pos(h, 164, 166)).toBe("083");
    expect(pos(lote, 14, 16)).toBe("042");
    expect(pos(h, 58, 58)).toBe("X");
  });
  it("segmento P: nosso número de 17 (convênio 7 + sequencial 10) à esquerda, carteira 17 = 7, emissão e distribuição do cliente", () => {
    const [h, lote, p] = arquivo();
    expect(pos(p, 38, 57)).toBe("12345670000000042   ");
    expect(pos(p, 58, 62)).toBe("71122");
    expect(pos(p, 101, 106)).toBe("00000 ");
    expect(pos(p, 224, 227)).toBe("0000");
    expect(pos(p, 240, 240)).toBe("1");
  });
});

describe("Z2 (B6): Bradesco, 'Manual de Procedimentos Operacionais para Troca de Arquivos 240 Posições' v04 (dez/2024)", () => {
  const arquivo = () => linhasDe(remessaCobranca({ numero: 7, geradoEm: gerado, titulos: [titulo({ nossoNumero: "00000000042", dvNossoNumero: "P" })] }, BRADESCO));
  it("convênio numérico de 20 nos headers; layouts 084/042; sequencial da remessa no lote (184-191)", () => {
    const [h, lote, p] = arquivo();
    expect(pos(h, 33, 52)).toBe("00000000000000004321");
    expect(pos(lote, 34, 53)).toBe("00000000000000004321");
    expect(pos(h, 164, 166)).toBe("084");
    expect(pos(lote, 14, 16)).toBe("042");
    expect(pos(lote, 184, 191)).toBe("00000007");
  });
  it("segmento P: produto (carteira) 38-40, zeros 41-45, nosso número 46-56, DV 57", () => {
    const [h, lote, p] = arquivo();
    expect(pos(p, 38, 57)).toBe("009" + "00000" + "00000000042" + "P");
    expect(pos(p, 58, 62)).toBe("11122");
  });
});

describe("Z2 (B6): Santander, 'Layout FEBRABAN 240 Posições – Cobrança' H7817 v2.7 (set/2017)", () => {
  const arquivo = () => linhasDe(remessaCobranca({ numero: 7, geradoEm: gerado, titulos: [titulo({ nossoNumero: "000000000042", dvNossoNumero: "6" })] }, SANTANDER));
  it("convênio alfanumérico de 20 nos headers; layouts 030/030", () => {
    const [h, lote, p] = arquivo();
    expect(pos(h, 33, 52)).toBe("1234567" + " ".repeat(13));
    expect(pos(lote, 34, 53)).toBe("1234567" + " ".repeat(13));
    expect(pos(h, 164, 166)).toBe("030");
    expect(pos(lote, 14, 16)).toBe("030");
  });
  it("segmento P: nosso número com 13 algarismos (12 + DV), carteira simples, 62 em branco", () => {
    const [h, lote, p] = arquivo();
    expect(pos(p, 38, 57)).toBe("0000000000426" + " ".repeat(7));
    expect(pos(p, 58, 62)).toBe("1112 ");
  });
});

describe("Z2 (B6): Caixa, 'Leiaute de Arquivo Eletrônico Padrão CNAB 240 – SIGCB' (fev/2024)", () => {
  const arquivo = () => linhasDe(remessaCobranca({ numero: 7, geradoEm: gerado, titulos: [titulo({ nossoNumero: "14000000000000042", dvNossoNumero: "" })] }, CAIXA));
  it("header de arquivo: zeros em 33-52, código do beneficiário em 59-65, layout 101; lote 060", () => {
    const [h, lote, p] = arquivo();
    expect(pos(h, 33, 52)).toBe("0".repeat(20));
    expect(pos(h, 53, 58)).toBe("012345");
    expect(pos(h, 59, 65)).toBe("1234560");
    expect(pos(h, 66, 72)).toBe("0000000");
    expect(pos(h, 164, 166)).toBe("101");
    expect(pos(lote, 14, 16)).toBe("060");
    expect(pos(lote, 60, 65)).toBe("123456");
  });
  it("segmento P: código do beneficiário 24-30, modalidade 14 em 41-42, número 43-57, seu número 63-73", () => {
    const [h, lote, p] = arquivo();
    expect(pos(p, 18, 23)).toBe("012345");
    expect(pos(p, 24, 30)).toBe("1234560");
    expect(pos(p, 31, 40)).toBe("0".repeat(10));
    expect(pos(p, 41, 57)).toBe("14000000000000042");
    expect(pos(p, 58, 61)).toBe("1122");
    expect(pos(p, 63, 73)).toBe("FAT-0029   ");
    expect(pos(p, 101, 106)).toBe("000000");
  });
  it("R1: não protestar (221 = 3), baixar/devolver (224 = 1) em 60 dias (225-227), conforme C026, C028 e C029", () => {
    const [, , p] = arquivo();
    expect(pos(p, 221, 227)).toBe("3001060");
  });
  it("R3: header de lote com zeros em 12-13 (campo 06.1)", () => {
    const [, lote] = arquivo();
    expect(pos(lote, 12, 13)).toBe("00");
  });
});

/** Linha de 240 posições montada no teste, campo a campo, sem usar o código da remessa. */
function linha(campos: [number, string][]): string {
  const l = Array.from({ length: 240 }, () => " ");
  for (const [de, v] of campos) for (let i = 0; i < v.length; i++) l[de - 1 + i] = v[i];
  return l.join("");
}
type Oc = { codigo: string; t: [number, string][]; u?: [number, string][] | null };
/** Retorno com header de arquivo e de lote, T e U de cada ocorrência e os trailers com as contagens. */
function retorno(banco: string, header: [number, string][], ocorrencias: Oc[], opcoes: { semTrailerLote?: boolean; semTrailerArquivo?: boolean; contagemErrada?: boolean } = {}) {
  const ls = [linha([[1, banco], [4, "0000"], [8, "0"], [143, "2"], [144, "17112026"], [158, "000042"], ...header]), linha([[1, banco], [4, "0001"], [8, "1"], [9, "T"], [10, "01"]])];
  let s = 0;
  for (const o of ocorrencias) {
    ls.push(linha([[1, banco], [4, "0001"], [8, "3"], [9, String(++s).padStart(5, "0")], [14, "T"], [16, o.codigo], ...o.t]));
    if (o.u !== null) ls.push(linha([[1, banco], [4, "0001"], [8, "3"], [9, String(++s).padStart(5, "0")], [14, "U"], [16, o.codigo], ...(o.u ?? [])]));
  }
  if (!opcoes.semTrailerLote) ls.push(linha([[1, banco], [4, "0001"], [8, "5"], [18, String(s + 2).padStart(6, "0")]]));
  if (!opcoes.semTrailerArquivo) ls.push(linha([[1, banco], [4, "9999"], [8, "9"], [18, "000001"], [24, String(ls.length + 1 + (opcoes.contagemErrada ? 1 : 0)).padStart(6, "0")]]));
  return ls.join("\r\n") + "\r\n";
}
const H_PADRAO: [number, string][] = [[53, "01234"], [58, "5"], [59, "000000098765"], [71, "4"]];
const liquidacao: Oc = { codigo: "06", t: [[38, "12345670000000042"], [59, "FAT-0029"], [74, "04122026"], [82, "000000000044840"], [199, "000000000000250"]], u: [[18, "000000000000300"], [33, "000000000000100"], [48, "000000000000050"], [78, "000000000044990"], [93, "000000000044740"], [138, "17112026"], [146, "18112026"]] };

describe("Z2: retorno de cobrança CNAB 240", () => {
  it("lê a liquidação (T + U): nosso número, valores, juros, desconto, abatimento, tarifa e datas; agência e conta do header", () => {
    const r = lerRetornoCobranca(retorno("001", H_PADRAO, [liquidacao]));
    expect(r).toMatchObject({ banco: "001", nsa: 42, agencia: "1234", conta: "98765" });
    expect(r.ocorrencias).toEqual([
      expect.objectContaining({ codigo: "06", descricao: "Liquidação", nossoNumero: "12345670000000042", seuNumero: "FAT-0029", valor: 44_840, tarifa: 250, juros: 300, desconto: 100, abatimento: 50, valorPago: 44_990, valorLiquido: 44_740, dataOcorrencia: dia(2026, 11, 17), dataCredito: dia(2026, 11, 18), sequencia: 1, motivos: [] }),
    ]);
  });

  it("rejeição traz os motivos descritos (posições 214 a 223)", () => {
    const [o] = lerRetornoCobranca(retorno("237", H_PADRAO, [{ codigo: "03", t: [[38, "00900000000000042P"], [214, "4548"]] }])).ocorrencias;
    expect(o.descricao).toBe("Entrada rejeitada");
    expect(o.motivos).toEqual(["45 Nome do pagador não informado", "48 CEP inválido"]);
  });

  it("B6 Itaú: nosso número e DAC em 41-49, seu número 59-68, erros 214-221; agência 54-57 e conta 66-70 no header", () => {
    const r = lerRetornoCobranca(retorno("341", [[54, "0057"], [66, "72192"], [72, "3"]], [{ codigo: "03", t: [[38, "198"], [41, "98712345"], [49, "1"], [59, "FAT-0029"], [214, "46480000"], [222, "AB"]] }]));
    expect(r).toMatchObject({ agencia: "57", conta: "72192" });
    expect(r.ocorrencias[0]).toMatchObject({ nossoNumero: "987123451", seuNumero: "FAT-0029", motivos: ["46 Tipo/número de inscrição do pagador inválidos", "48 CEP inválido"] });
  });

  it("B6 Caixa: modalidade e nosso número em 40-56, seu número 59-69; código do beneficiário 59-65 no header", () => {
    const r = lerRetornoCobranca(retorno("104", [[53, "01234"], [58, "5"], [59, "1234560"]], [{ codigo: "02", t: [[40, "14000000000000042"], [57, "7"], [59, "FAT-0029"]] }]));
    expect(r).toMatchObject({ agencia: "1234", codigoBeneficiario: "123456" });
    expect(r.ocorrencias[0]).toMatchObject({ nossoNumero: "14000000000000042", seuNumero: "FAT-0029" });
  });

  it("B2: retorno truncado é recusado inteiro: sem trailer de lote, sem trailer de arquivo, contagem que não fecha, liquidação sem U", () => {
    expect(() => lerRetornoCobranca(retorno("001", H_PADRAO, [liquidacao], { semTrailerLote: true }))).toThrow("trailer de lote");
    expect(() => lerRetornoCobranca(retorno("001", H_PADRAO, [liquidacao], { semTrailerArquivo: true }))).toThrow("trailer de arquivo");
    expect(() => lerRetornoCobranca(retorno("001", H_PADRAO, [liquidacao], { contagemErrada: true }))).toThrow("registros");
    expect(() => lerRetornoCobranca(retorno("001", H_PADRAO, [{ ...liquidacao, u: null }]))).toThrow("sem o segmento U");
  });

  it("recusa arquivo que não é retorno de cobrança: vazio, linha fora de 240, remessa, lote de pagamentos", () => {
    expect(() => lerRetornoCobranca("")).toThrow("vazio");
    expect(() => lerRetornoCobranca("341" + " ".repeat(100))).toThrow("CNAB 240");
    expect(() => lerRetornoCobranca(linha([[1, "341"], [8, "0"], [143, "1"]]))).toThrow("não é de retorno");
    expect(() => lerRetornoCobranca([linha([[1, "341"], [8, "0"], [143, "2"]]), linha([[1, "341"], [8, "1"], [9, "C"], [10, "20"]])].join("\n"))).toThrow("Pagamentos em lote");
  });

  it("S1: o BOM UTF-8 sai antes de decodificar o arquivo", () => {
    const texto = retorno("001", H_PADRAO, [liquidacao]);
    const comBom = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from(texto, "latin1")]);
    expect(decodificarRetorno(comBom)).toBe(texto);
    expect(lerRetornoCobranca(decodificarRetorno(comBom)).ocorrencias).toHaveLength(1);
  });
});

describe("Z2 (v11.0 FEBRABAN): CNPJ alfanumérico", () => {
  const ALFA = "12.ABC.345/01DE-35";
  it("inscrição: CNPJ alfanumérico como a G006 da v11.0 manda (maiúsculas, da esquerda para a direita, brancos à direita); CPF e CNPJ numéricos com zeros à esquerda", () => {
    expect(inscricaoCnab(ALFA, 15)).toBe("12ABC34501DE35 ");
    expect(inscricaoCnab("12abc34501de35", 14)).toBe("12ABC34501DE35");
    expect(inscricaoCnab("123.456.789-09", 15)).toBe("000012345678909");
    expect(inscricaoCnab("45.987.321/0001-60", 15)).toBe("045987321000160");
    expect(tipoInscricaoCnab(ALFA)).toBe("2");
    expect(tipoInscricaoCnab("123.456.789-09")).toBe("1");
    expect(faltasPagador({ ...pagador, documento: ALFA })).toEqual([]);
  });

  it("pagador com CNPJ alfanumérico vai no Q (19-33) no formato da v11.0, em todos os bancos; o numérico sai como antes", () => {
    const comAlfa = titulo({ pagador: { ...pagador, documento: ALFA } });
    for (const b of [ITAU, BB, BRADESCO, SANTANDER, CAIXA]) {
      expect(faltasPagadorNoBanco(comAlfa.pagador, b.banco)).toEqual([]);
      const nn = b === CAIXA ? "14000000000000042" : b === BB ? "12345670000000042" : "00000042";
      const [, , , q] = linhasDe(remessaCobranca({ numero: 1, geradoEm: gerado, titulos: [titulo({ nossoNumero: nn, dvNossoNumero: b === CAIXA || b === BB ? "" : "1", pagador: comAlfa.pagador })] }, b));
      expect(pos(q, 18, 33)).toBe("2" + "12ABC34501DE35 ");
    }
    const [, , , q] = linhasDe(remessaCobranca({ numero: 1, geradoEm: gerado, titulos: [titulo()] }, ITAU));
    expect(pos(q, 18, 33)).toBe("2" + "045987321000160");
  });

  it("empresa com CNPJ alfanumérico: headers de arquivo (19-32) e de lote (19-33) no formato da v11.0", () => {
    expect(faltasRemessa({ ...ITAU, cnpj: ALFA })).toEqual([]);
    const [h, lote] = linhasDe(remessaCobranca({ numero: 1, geradoEm: gerado, titulos: [titulo()] }, { ...BRADESCO, cnpj: ALFA }));
    expect(pos(h, 18, 32)).toBe("2" + "12ABC34501DE35");
    expect(pos(lote, 18, 33)).toBe("2" + "12ABC34501DE35 ");
  });

  it("retorno: lê a inscrição do pagador no T (133-148) nos dois formatos: alfanumérico à esquerda (v11.0) e numérico com zeros", () => {
    const r = lerRetornoCobranca(
      retorno("001", H_PADRAO, [
        { codigo: "02", t: [[38, "12345670000000042"], [133, "2"], [134, "12ABC34501DE35 "]] },
        { codigo: "02", t: [[38, "12345670000000043"], [133, "1"], [134, "000012345678909"]] },
        { codigo: "02", t: [[38, "12345670000000044"], [133, "2"], [134, "045987321000160"]] },
      ]),
    );
    expect(r.ocorrencias.map((o) => o.inscricaoPagador)).toEqual(["12ABC34501DE35", "12345678909", "45987321000160"]);
  });

  it("retorno: tolera os domínios novos de C044/C047 e ignora os segmentos que não usa (Y, X)", () => {
    const texto = retorno("001", H_PADRAO, [
      { codigo: "45", t: [[38, "12345670000000042"], [214, "ZZA9"]] },
      { codigo: "06", t: [[38, "12345670000000043"]], u: [[78, "000000000001000"], [138, "17112026"], [146, "18112026"]] },
    ]);
    // segmentos Y e X depois dos pares T/U, com o trailer de lote e o de arquivo recontados
    const linhas = texto.split("\r\n").filter(Boolean);
    const extra = [linha([[1, "001"], [4, "0001"], [8, "3"], [9, "00005"], [14, "Y"], [16, "06"], [18, "01"]]), linha([[1, "001"], [4, "0001"], [8, "3"], [9, "00006"], [14, "X"], [16, "06"]])];
    const corpo = [...linhas.slice(0, -2), ...extra];
    const trailerLote = linha([[1, "001"], [4, "0001"], [8, "5"], [18, String(corpo.length).padStart(6, "0")]]);
    const final = [...corpo, trailerLote, linha([[1, "001"], [4, "9999"], [8, "9"], [18, "000001"], [24, String(corpo.length + 2).padStart(6, "0")]])];
    const r = lerRetornoCobranca(final.join("\r\n") + "\r\n");
    expect(r.ocorrencias.map((o) => [o.codigo, o.descricao])).toEqual([
      ["45", "Ocorrência 45"],
      ["06", "Liquidação"],
    ]);
    expect(r.ocorrencias[0].motivos).toEqual(["ZZ", "A9"]);
    expect(r.ocorrencias[1]).toMatchObject({ valorPago: 1_000, dataCredito: dia(2026, 11, 18) });
  });
});
