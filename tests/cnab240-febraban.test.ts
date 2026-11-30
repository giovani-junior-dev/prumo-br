// Spec 13 (Z3): remessa de pagamentos conferida contra o "Layout Padrão FEBRABAN 240 posições,
// versão 11.0" (11/09/2026, a vigente; antes era a 10.11), item 2.2 (header e trailer do arquivo) e 3.1.2
// (pagamento através de crédito em conta, TED ou Pix: header de lote, segmentos A e B, trailer de lote).
// A 11.0 manteve posições e versões (arquivo 103, lote 046) e passou o número de inscrição (G006) a
// alfanumérico, para o CNPJ alfanumérico.
// Cada registro é conferido campo a campo, com as posições do manual cobrindo de 1 a 240 sem buraco.
import { describe, expect, it } from "vitest";
import { cnab240, type EmpresaRemessa, type FavorecidoRemessa } from "@/lib/contabil/cnab240";

const D = (s: string) => new Date(`${s}T12:00:00Z`);
const sp = (n: number) => " ".repeat(n);
const z = (n: number) => "0".repeat(n);
const pad = (s: string, n: number) => s.padEnd(n, " ");

/** [campo do manual, de, até, conteúdo esperado] */
type Campo = [string, number, number, string];

/** Erros de um registro: posições que não cobrem 1..240 e campos com conteúdo diferente. */
function conferir(linha: string, campos: Campo[]): string[] {
  const erros: string[] = [];
  if (linha.length !== 240) erros.push(`registro com ${linha.length} posições`);
  let proxima = 1;
  for (const [nome, de, ate, esperado] of campos) {
    if (de !== proxima) erros.push(`${nome}: começa em ${de}, esperado ${proxima}`);
    if (esperado.length !== ate - de + 1) erros.push(`${nome}: esperado com ${esperado.length} posições para ${de}-${ate}`);
    const real = linha.slice(de - 1, ate);
    if (real !== esperado) erros.push(`${nome} (${de}-${ate}): "${real}" ≠ "${esperado}"`);
    proxima = ate + 1;
  }
  if (proxima !== 241) erros.push(`campos terminam em ${proxima - 1}`);
  return erros;
}

const empresa: EmpresaRemessa = {
  nome: "Aurora Comércio de Serviços Ltda",
  cnpj: "12.345.678/0001-90",
  bancoCodigo: "341",
  bancoNome: "Banco Teste",
  agencia: "1234-5",
  conta: "67890-1",
  convenio: "CONV123",
  codigoEmpresa: "EMP9",
  endereco: { logradouro: "Rua São João", numero: "100", complemento: "Sala 2", cidade: "São Paulo", cep: "01010-000", uf: "SP" },
};
const fornecedores: Record<string, FavorecidoRemessa> = {
  ted: {
    nome: "Gráfica Ação & Cia",
    documento: "11.222.333/0001-44",
    bancoCodigo: "001",
    agencia: "0567-8",
    conta: "123456-7",
    tipoConta: "CC",
    pixTipo: "",
    pixChave: "",
    endereco: { logradouro: "Avenida Brasil", numero: "1500", complemento: "Bloco B", cidade: "Rio de Janeiro", cep: "20040-002", uf: "RJ" },
  },
  email: { nome: "José Conceição", documento: "123.456.789-09", bancoCodigo: "", agencia: "", conta: "", tipoConta: "", pixTipo: "EMAIL", pixChave: "jose@exemplo.com" },
  cpf: { nome: "Maria Souza", documento: "987.654.321-00", bancoCodigo: "", agencia: "", conta: "", tipoConta: "", pixTipo: "CPF", pixChave: "987.654.321-00" },
};
const lote = {
  numero: 7,
  geradoEm: new Date("2026-11-15T13:45:30Z"),
  pagamentos: [
    { fornecedorId: "ted", valor: 123_456, data: D("2026-11-16"), seuNumero: "CP-0010" },
    { fornecedorId: "email", valor: 5_000, data: D("2026-11-16"), seuNumero: "CP-0011" },
    { fornecedorId: "cpf", valor: 7_550, data: D("2026-11-17"), seuNumero: "CP-0012" },
  ],
};
const linhas = cnab240(lote, empresa, fornecedores).split("\r\n").filter(Boolean);

const CNPJ = "12345678000190";
const NOME = "AURORA COMERCIO DE SERVICOS LT";

/** Campos 05 a 17 do header de lote: empresa, convênio, agência e conta, nome e endereço. */
const empresaNoLote: Campo[] = [
  ["09.1 tipo de inscrição da empresa", 18, 18, "2"],
  ["10.1 número de inscrição da empresa", 19, 32, CNPJ],
  ["11.1 código do convênio no banco", 33, 52, pad("CONV123", 20)],
  ["12.1 agência mantenedora", 53, 57, "01234"],
  ["13.1 DV da agência", 58, 58, "5"],
  ["14.1 número da conta corrente", 59, 70, "000000067890"],
  ["15.1 DV da conta", 71, 71, "1"],
  ["16.1 DV da agência/conta", 72, 72, " "],
  ["17.1 nome da empresa", 73, 102, NOME],
  ["18.1 mensagem", 103, 142, sp(40)],
  ["19.1 logradouro", 143, 172, pad("RUA SAO JOAO", 30)],
  ["20.1 número do local", 173, 177, "00100"],
  ["21.1 complemento", 178, 192, pad("SALA 2", 15)],
  ["22.1 cidade", 193, 212, pad("SAO PAULO", 20)],
  ["23.1 CEP", 213, 217, "01010"],
  ["24.1 complemento do CEP", 218, 220, "000"],
  ["25.1 estado", 221, 222, "SP"],
  ["26.1 indicativo de forma de pagamento (01 débito em conta)", 223, 224, "01"],
  ["27.1 CNAB", 225, 230, sp(6)],
  ["28.1 ocorrências (só no retorno)", 231, 240, sp(10)],
];

const headerDeLote = (n: string, forma: string): Campo[] => [
  ["01.1 banco", 1, 3, "341"],
  ["02.1 lote", 4, 7, n],
  ["03.1 tipo de registro", 8, 8, "1"],
  ["04.1 tipo da operação", 9, 9, "C"],
  ["05.1 tipo do serviço (20 pagamento fornecedor)", 10, 11, "20"],
  ["06.1 forma de lançamento", 12, 13, forma],
  ["07.1 versão do layout do lote", 14, 16, "046"],
  ["08.1 CNAB", 17, 17, " "],
  ...empresaNoLote,
];

const trailerDeLote = (n: string, registros: string, soma: string): Campo[] => [
  ["01.5 banco", 1, 3, "341"],
  ["02.5 lote", 4, 7, n],
  ["03.5 tipo de registro", 8, 8, "5"],
  ["04.5 CNAB", 9, 17, sp(9)],
  ["05.5 quantidade de registros do lote", 18, 23, registros],
  ["06.5 somatória dos valores", 24, 41, soma],
  ["07.5 somatória de quantidade de moedas", 42, 59, z(18)],
  ["08.5 número aviso de débito", 60, 65, z(6)],
  ["09.5 CNAB", 66, 230, sp(165)],
  ["10.5 ocorrências", 231, 240, sp(10)],
];

/** Segmento A de Pix por chave: banco, agência e conta do favorecido zerados, câmara 009 (SPI). */
const segmentoAPix = (seq: string, nome: string, seu: string, data: string, valor: string): Campo[] => [
  ["01.3A banco", 1, 3, "341"],
  ["02.3A lote", 4, 7, "0002"],
  ["03.3A tipo de registro", 8, 8, "3"],
  ["04.3A nº do registro", 9, 13, seq],
  ["05.3A segmento", 14, 14, "A"],
  ["06.3A tipo de movimento (0 inclusão)", 15, 15, "0"],
  ["07.3A instrução (00 inclusão)", 16, 17, "00"],
  ["08.3A câmara centralizadora (009 SPI)", 18, 20, "009"],
  ["09.3A banco do favorecido", 21, 23, "000"],
  ["10.3A agência do favorecido", 24, 28, "00000"],
  ["11.3A DV da agência", 29, 29, " "],
  ["12.3A conta do favorecido", 30, 41, z(12)],
  ["13.3A DV da conta", 42, 42, " "],
  ["14.3A DV da agência/conta", 43, 43, " "],
  ["15.3A nome do favorecido", 44, 73, pad(nome, 30)],
  ["16.3A seu número", 74, 93, pad(seu, 20)],
  ["17.3A data do pagamento", 94, 101, data],
  ["18.3A tipo da moeda", 102, 104, "BRL"],
  ["19.3A quantidade da moeda", 105, 119, z(15)],
  ["20.3A valor do pagamento", 120, 134, valor],
  ["21.3A nosso número (só no retorno)", 135, 154, sp(20)],
  ["22.3A data real (só no retorno)", 155, 162, z(8)],
  ["23.3A valor real (só no retorno)", 163, 177, z(15)],
  ["24.3A informação 2", 178, 217, sp(40)],
  ["25.3A complemento tipo de serviço (DOC)", 218, 219, sp(2)],
  ["26.3A finalidade da TED", 220, 224, sp(5)],
  ["27.3A finalidade complementar", 225, 226, sp(2)],
  ["28.3A CNAB", 227, 229, sp(3)],
  ["29.3A aviso ao favorecido", 230, 230, "0"],
  ["29.3A ocorrências", 231, 240, sp(10)],
];

describe("remessa de pagamentos no layout FEBRABAN 240 v11.0 [X06]", () => {
  it("ordem dos registros: header, lote TED, lote Pix, trailer", () => {
    expect(linhas.map((l) => l[7] + (l[7] === "3" ? l[13] : ""))).toEqual(["0", "1", "3A", "3B", "5", "1", "3A", "3B", "3A", "3B", "5", "9"]);
  });

  it("header de arquivo (2.2), campo a campo", () => {
    expect(
      conferir(linhas[0], [
        ["01.0 banco", 1, 3, "341"],
        ["02.0 lote", 4, 7, "0000"],
        ["03.0 tipo de registro", 8, 8, "0"],
        ["04.0 CNAB", 9, 17, sp(9)],
        ["05.0 tipo de inscrição", 18, 18, "2"],
        ["06.0 número de inscrição", 19, 32, CNPJ],
        ["07.0 convênio", 33, 52, pad("CONV123", 20)],
        ["08.0 agência", 53, 57, "01234"],
        ["09.0 DV da agência", 58, 58, "5"],
        ["10.0 conta", 59, 70, "000000067890"],
        ["11.0 DV da conta", 71, 71, "1"],
        ["12.0 DV da agência/conta", 72, 72, " "],
        ["13.0 nome da empresa", 73, 102, NOME],
        ["14.0 nome do banco", 103, 132, pad("BANCO TESTE", 30)],
        ["15.0 CNAB", 133, 142, sp(10)],
        ["16.0 código remessa", 143, 143, "1"],
        ["17.0 data de geração", 144, 151, "15112026"],
        // spec 14 (R10): 13h45min30s UTC = 10h45min30s em Brasília
        ["18.0 hora de geração", 152, 157, "104530"],
        ["19.0 NSA", 158, 163, "000007"],
        ["20.0 versão do layout do arquivo", 164, 166, "103"],
        ["21.0 densidade (1600 BPI)", 167, 171, "01600"],
        ["22.0 reservado banco", 172, 191, sp(20)],
        ["23.0 reservado empresa", 192, 211, pad("EMP9", 20)],
        ["24.0 CNAB", 212, 240, sp(29)],
      ]),
    ).toEqual([]);
  });

  it("header de lote (3.1.2), TED e Pix, campo a campo", () => {
    expect(conferir(linhas[1], headerDeLote("0001", "03"))).toEqual([]);
    expect(conferir(linhas[5], headerDeLote("0002", "45"))).toEqual([]);
  });

  it("segmento A de TED, campo a campo", () => {
    expect(
      conferir(linhas[2], [
        ["01.3A banco", 1, 3, "341"],
        ["02.3A lote", 4, 7, "0001"],
        ["03.3A tipo de registro", 8, 8, "3"],
        ["04.3A nº do registro", 9, 13, "00001"],
        ["05.3A segmento", 14, 14, "A"],
        ["06.3A tipo de movimento", 15, 15, "0"],
        ["07.3A instrução", 16, 17, "00"],
        ["08.3A câmara centralizadora (018 TED)", 18, 20, "018"],
        ["09.3A banco do favorecido", 21, 23, "001"],
        ["10.3A agência do favorecido", 24, 28, "00567"],
        ["11.3A DV da agência", 29, 29, "8"],
        ["12.3A conta do favorecido", 30, 41, "000000123456"],
        ["13.3A DV da conta", 42, 42, "7"],
        ["14.3A DV da agência/conta", 43, 43, " "],
        ["15.3A nome do favorecido", 44, 73, pad("GRAFICA ACAO & CIA", 30)],
        ["16.3A seu número", 74, 93, pad("CP-0010", 20)],
        ["17.3A data do pagamento", 94, 101, "16112026"],
        ["18.3A tipo da moeda", 102, 104, "BRL"],
        ["19.3A quantidade da moeda", 105, 119, z(15)],
        ["20.3A valor do pagamento", 120, 134, "000000000123456"],
        ["21.3A nosso número", 135, 154, sp(20)],
        ["22.3A data real", 155, 162, z(8)],
        ["23.3A valor real", 163, 177, z(15)],
        ["24.3A informação 2", 178, 217, sp(40)],
        ["25.3A complemento tipo de serviço (DOC)", 218, 219, sp(2)],
        ["26.3A finalidade da TED (00005 pagamento de fornecedores)", 220, 224, "00005"],
        ["27.3A finalidade complementar", 225, 226, sp(2)],
        ["28.3A CNAB", 227, 229, sp(3)],
        ["29.3A aviso ao favorecido", 230, 230, "0"],
        ["29.3A ocorrências", 231, 240, sp(10)],
      ]),
    ).toEqual([]);
  });

  it("segmento B de TED (endereço do favorecido, G101), campo a campo", () => {
    expect(
      conferir(linhas[3], [
        ["01.3B banco", 1, 3, "341"],
        ["02.3B lote", 4, 7, "0001"],
        ["03.3B tipo de registro", 8, 8, "3"],
        ["04.3B nº do registro", 9, 13, "00002"],
        ["05.3B segmento", 14, 14, "B"],
        ["06.3B forma de iniciação (só Pix)", 15, 17, sp(3)],
        ["07.3B tipo de inscrição do favorecido", 18, 18, "2"],
        ["08.3B número de inscrição do favorecido", 19, 32, "11222333000144"],
        ["09.3B informação 10: logradouro", 33, 67, pad("AVENIDA BRASIL", 35)],
        ["10.3B informação 11: número", 68, 72, "01500"],
        ["10.3B informação 11: complemento", 73, 87, pad("BLOCO B", 15)],
        ["10.3B informação 11: bairro", 88, 102, sp(15)],
        ["10.3B informação 11: cidade", 103, 117, pad("RIO DE JANEIRO", 15)],
        ["10.3B informação 11: CEP", 118, 122, "20040"],
        ["10.3B informação 11: complemento do CEP", 123, 125, "002"],
        ["10.3B informação 11: estado", 126, 127, "RJ"],
        ["11.3B informação 12: vencimento", 128, 135, z(8)],
        ["11.3B informação 12: valor do documento", 136, 150, z(15)],
        ["11.3B informação 12: abatimento", 151, 165, z(15)],
        ["11.3B informação 12: desconto", 166, 180, z(15)],
        ["11.3B informação 12: mora", 181, 195, z(15)],
        ["11.3B informação 12: multa", 196, 210, z(15)],
        ["11.3B informação 12: código/documento do favorecido", 211, 225, sp(15)],
        ["11.3B informação 12: aviso", 226, 226, "0"],
        ["12.3B UG centralizadora (SIAPE)", 227, 232, sp(6)],
        ["13.3B ISPB", 233, 240, z(8)],
      ]),
    ).toEqual([]);
  });

  it("trailer do lote TED: 4 registros e a soma", () => {
    expect(conferir(linhas[4], trailerDeLote("0001", "000004", "000000000000123456"))).toEqual([]);
  });

  it("segmentos A e B de Pix por e-mail (G100 = 02, chave na informação 12)", () => {
    expect(conferir(linhas[6], segmentoAPix("00001", "JOSE CONCEICAO", "CP-0011", "16112026", "000000000005000"))).toEqual([]);
    expect(
      conferir(linhas[7], [
        ["01.3B banco", 1, 3, "341"],
        ["02.3B lote", 4, 7, "0002"],
        ["03.3B tipo de registro", 8, 8, "3"],
        ["04.3B nº do registro", 9, 13, "00002"],
        ["05.3B segmento", 14, 14, "B"],
        ["06.3B forma de iniciação (02 e-mail)", 15, 17, "02 "],
        ["07.3B tipo de inscrição", 18, 18, "1"],
        ["08.3B número de inscrição", 19, 32, "00012345678909"],
        ["09.3B informação 10: TX ID", 33, 67, sp(35)],
        ["10.3B informação 11", 68, 127, sp(60)],
        ["11.3B informação 12: chave Pix", 128, 226, pad("jose@exemplo.com", 99)],
        ["12.3B UG centralizadora", 227, 232, sp(6)],
        ["13.3B ISPB", 233, 240, z(8)],
      ]),
    ).toEqual([]);
  });

  it("Pix por CPF (G100 = 03): a chave vai na inscrição do favorecido e a informação 12 fica em branco", () => {
    expect(conferir(linhas[8], segmentoAPix("00003", "MARIA SOUZA", "CP-0012", "17112026", "000000000007550"))).toEqual([]);
    expect(
      conferir(linhas[9], [
        ["01.3B banco", 1, 3, "341"],
        ["02.3B lote", 4, 7, "0002"],
        ["03.3B tipo de registro", 8, 8, "3"],
        ["04.3B nº do registro", 9, 13, "00004"],
        ["05.3B segmento", 14, 14, "B"],
        ["06.3B forma de iniciação (03 CPF/CNPJ)", 15, 17, "03 "],
        ["07.3B tipo de inscrição", 18, 18, "1"],
        ["08.3B número de inscrição (a chave)", 19, 32, "00098765432100"],
        ["09.3B informação 10: TX ID", 33, 67, sp(35)],
        ["10.3B informação 11", 68, 127, sp(60)],
        ["11.3B informação 12", 128, 226, sp(99)],
        ["12.3B UG centralizadora", 227, 232, sp(6)],
        ["13.3B ISPB", 233, 240, z(8)],
      ]),
    ).toEqual([]);
  });

  it("trailer do lote Pix e trailer de arquivo (2.2), campo a campo", () => {
    expect(conferir(linhas[10], trailerDeLote("0002", "000006", "000000000000012550"))).toEqual([]);
    expect(
      conferir(linhas[11], [
        ["01.9 banco", 1, 3, "341"],
        ["02.9 lote", 4, 7, "9999"],
        ["03.9 tipo de registro", 8, 8, "9"],
        ["04.9 CNAB", 9, 17, sp(9)],
        ["05.9 quantidade de lotes", 18, 23, "000002"],
        ["06.9 quantidade de registros", 24, 29, "000012"],
        ["07.9 quantidade de contas para conciliação", 30, 35, z(6)],
        ["08.9 CNAB", 36, 240, sp(205)],
      ]),
    ).toEqual([]);
  });
});

describe("v11.0: CNPJ alfanumérico no número de inscrição (G006) [X06]", () => {
  const alfa: EmpresaRemessa = { ...empresa, cnpj: "12.ABC.345/01DE-35" };
  const favorecidos: Record<string, FavorecidoRemessa> = {
    ted: { ...fornecedores.ted, documento: "AB.CDE.FGH/0001-95" },
    pix: { nome: "Loja Alfa", documento: "AB.CDE.FGH/0001-95", bancoCodigo: "", agencia: "", conta: "", tipoConta: "", pixTipo: "CNPJ", pixChave: "AB.CDE.FGH/0001-95" },
  };
  // gerado dentro de cada teste: na versão antiga a remessa recusava o CNPJ alfanumérico
  const gerar = () => cnab240(
    {
      numero: 8,
      geradoEm: new Date("2026-11-15T13:45:30Z"),
      pagamentos: [
        { fornecedorId: "ted", valor: 1_000, data: D("2026-11-16"), seuNumero: "CP-0020" },
        { fornecedorId: "pix", valor: 2_000, data: D("2026-11-16"), seuNumero: "CP-0021" },
      ],
    },
    alfa,
    favorecidos,
  )
    .split("\r\n")
    .filter(Boolean);
  const campo = (linha: string, de: number, ate: number) => linha.slice(de - 1, ate);

  it("empresa com CNPJ alfanumérico: tipo 2 e as 14 posições com letras, no header de arquivo e nos headers de lote", () => {
    const l = gerar();
    for (const i of [0, 1, 5]) {
      expect(campo(l[i], 18, 18), `linha ${i + 1}`).toBe("2");
      expect(campo(l[i], 19, 32), `linha ${i + 1}`).toBe("12ABC34501DE35");
    }
  });

  it("favorecido com CNPJ alfanumérico no segmento B de TED e chave Pix CNPJ alfanumérica (G100 = 03)", () => {
    const l = gerar();
    expect(campo(l[3], 18, 32)).toBe("2ABCDEFGH000195");
    expect(campo(l[7], 15, 32)).toBe("03 2ABCDEFGH000195");
  });

  it("CPF continua numérico, com zeros à esquerda", () => {
    expect(campo(linhas[7], 18, 32)).toBe("100012345678909");
  });
});
