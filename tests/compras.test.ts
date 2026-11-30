// Spec 07 (compras): regras puras — leitura de NF-e, avisos de conta duplicada ou fora do padrão,
// regras de aprovação, remessa CNAB 240, créditos e análise de despesas.
import { describe, expect, it } from "vitest";
import { lerNFe, linhasDaNFe } from "@/lib/contabil/nfe";
import { avisosConta } from "@/lib/contabil/compras";
import { NFE_PARCELADA, NFE_SIMPLES } from "./fixtures/nfe";

const D = (s: string) => new Date(`${s}T12:00:00Z`);

describe("X11: lerNFe", () => {
  it("lê emitente, número, série, emissão, chave, itens, totais e duplicatas da nota processada", () => {
    const n = lerNFe(NFE_SIMPLES);
    expect(n.chave).toBe("35261100000000000191550010000012341000012345");
    expect(n.emitente).toEqual({ documento: "00000000000191", tipo: "CNPJ", nome: "Papelaria Teste & Cia Ltda" });
    expect(n.numero).toBe("1234");
    expect(n.serie).toBe("1");
    expect(n.emissao).toEqual(D("2026-11-03"));
    expect(n.itens).toEqual([{ descricao: "Papel sulfite A4 (caixa)", ncm: "48025610", quantidade: 10, valorUnitario: 2550, valor: 25500, desconto: 0, frete: 0, seguro: 0, outros: 0, impostos: { icms: 4590, icmsDestacado: 4590, pis: 0, cofins: 0, ipi: 0 } }]);
    expect(n.totais).toEqual({ nota: 25500, produtos: 25500, desconto: 0, icms: 4590, ipi: 0, pis: 0, cofins: 0, frete: 0, seguro: 0, outros: 0, st: 0, fcpSt: 0, ii: 0, ipiDevol: 0, icmsDesonerado: 0 });
    expect(n.duplicatas).toEqual([{ numero: "001", vencimento: D("2026-12-03"), valor: 25500 }]);
  });

  it("aceita NFe sem protocolo, com prefixo de namespace, CDATA, CPF, desconto e várias duplicatas", () => {
    const n = lerNFe(NFE_PARCELADA);
    expect(n.chave).toBe("41261000012345678909550020000098761000098765");
    expect(n.emitente).toEqual({ documento: "12345678909", tipo: "CPF", nome: "Produtor Rural João <Teste>" });
    expect(n.numero).toBe("9876");
    expect(n.serie).toBe("2");
    expect(n.itens.map((i) => [i.descricao, i.quantidade, i.valorUnitario, i.valor, i.desconto])).toEqual([
      ["Milho em grão", 100, 1234, 123400, 3400],
      ["Frete do milho", 1.5, 20000, 30000, 0],
    ]);
    expect(n.totais).toEqual({ nota: 151500, produtos: 153400, desconto: 3400, icms: 0, ipi: 1500, pis: 975, cofins: 4500, frete: 0, seguro: 0, outros: 0, st: 0, fcpSt: 0, ii: 0, ipiDevol: 0, icmsDesonerado: 0 });
    expect(n.duplicatas.map((d) => [d.numero, d.vencimento.toISOString().slice(0, 10), d.valor])).toEqual([
      ["001", "2026-11-20", 50500],
      ["002", "2026-12-20", 50500],
      ["003", "2027-01-20", 50500],
    ]);
  });

  it("recusa o que não é NF-e", () => {
    expect(() => lerNFe("<html><body>oi</body></html>")).toThrow("O arquivo não é uma NF-e");
    expect(() => lerNFe("texto qualquer")).toThrow("O arquivo não é uma NF-e");
    expect(() => lerNFe("<NFe><infNFe><ide></ide>")).toThrow();
  });

  it("linhasDaNFe: valor líquido por item e uma linha com IPI e acréscimos até fechar o total da nota", () => {
    const linhas = linhasDaNFe(lerNFe(NFE_PARCELADA));
    expect(linhas).toEqual([
      { descricao: "Milho em grão", quantidade: 100, precoUnitario: 1200 },
      { descricao: "Frete do milho", quantidade: 1.5, precoUnitario: 20000 },
      { descricao: "IPI, frete e outros acréscimos da nota", quantidade: 1, precoUnitario: 1500 },
    ]);
    expect(linhas.reduce((s, l) => s + Math.round(l.quantidade * l.precoUnitario), 0)).toBe(151500);
    expect(linhasDaNFe(lerNFe(NFE_SIMPLES))).toEqual([{ descricao: "Papel sulfite A4 (caixa)", quantidade: 10, precoUnitario: 2550 }]);
  });

  it("linhasDaNFe: item que não divide em centavos exatos vira quantidade 1 com o valor do item", () => {
    const xml = NFE_SIMPLES.replace("<qCom>10.0000</qCom>", "<qCom>3</qCom>").replace("<vUnCom>25.5000000000</vUnCom>", "<vUnCom>85.0000</vUnCom>").replaceAll("255.00", "255.01");
    expect(linhasDaNFe(lerNFe(xml))).toEqual([{ descricao: "Papel sulfite A4 (caixa) (3 × R$ 85,00)", quantidade: 1, precoUnitario: 25501 }]);
  });
});

describe("X12: avisosConta", () => {
  const forn = "f1";
  const historico = [
    { id: "a", number: "CP-0001", contactId: forn, reference: "NF 100", total: 10_000, issueDate: D("2026-10-01") },
    { id: "b", number: "CP-0002", contactId: forn, reference: "NF 101", total: 12_000, issueDate: D("2026-10-10") },
    { id: "c", number: "CP-0003", contactId: forn, reference: "NF 102", total: 11_000, issueDate: D("2026-10-20") },
    { id: "d", number: "CP-0004", contactId: "outro", reference: "NF 999", total: 50_000, issueDate: D("2026-10-22") },
  ];

  it("sem nada parecido, sem aviso", () => {
    expect(avisosConta({ contactId: forn, reference: "NF 103", total: 11_500, issueDate: D("2026-11-15") }, historico)).toEqual([]);
  });

  it("mesma referência do mesmo fornecedor (sem diferença de maiúsculas e espaços)", () => {
    expect(avisosConta({ contactId: forn, reference: " nf 101 ", total: 1, issueDate: D("2026-11-15") }, historico)).toEqual(["Já existe a conta CP-0002 deste fornecedor com a referência NF 101."]);
  });

  it("referência igual de outro fornecedor não conta", () => {
    expect(avisosConta({ contactId: forn, reference: "NF 999", total: 1, issueDate: D("2026-11-15") }, historico)).toEqual([]);
  });

  it("mesmo total do mesmo fornecedor em até 7 dias, para os dois lados", () => {
    expect(avisosConta({ contactId: forn, reference: "", total: 11_000, issueDate: D("2026-10-27") }, historico)).toEqual(["A conta CP-0003 deste fornecedor tem o mesmo total (R$ 110,00) em 20/10/2026."]);
    expect(avisosConta({ contactId: forn, reference: "", total: 11_000, issueDate: D("2026-10-13") }, historico)).toHaveLength(1);
    expect(avisosConta({ contactId: forn, reference: "", total: 11_000, issueDate: D("2026-10-28") }, historico)).toEqual([]);
  });

  it("total acima de 3× a média das últimas 6 contas do fornecedor", () => {
    expect(avisosConta({ contactId: forn, reference: "", total: 33_001, issueDate: D("2026-11-15") }, historico)).toEqual(["O total (R$ 330,01) passa de 3 vezes a média das últimas 3 contas deste fornecedor (R$ 110,00)."]);
    expect(avisosConta({ contactId: forn, reference: "", total: 33_000, issueDate: D("2026-11-15") }, historico)).toEqual([]);
  });

  it("a média usa só as 6 mais recentes e a própria conta (na edição) fica de fora", () => {
    const muitas = Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, number: `CP-1${i}`, contactId: forn, reference: "", total: i < 2 ? 1_000_000 : 1_000, issueDate: D(`2026-0${i + 1}-05`) }));
    expect(avisosConta({ contactId: forn, reference: "", total: 3_001, issueDate: D("2026-11-15") }, muitas)).toHaveLength(1);
    expect(avisosConta({ id: "c", contactId: forn, reference: "NF 102", total: 11_000, issueDate: D("2026-10-20") }, historico)).toEqual([]);
  });

  it("sem histórico do fornecedor não há média", () => {
    expect(avisosConta({ contactId: "novo", reference: "X", total: 999_999, issueDate: D("2026-11-15") }, historico)).toEqual([]);
  });
});

// ---------- Fase 2 ----------
import { aprovadorExigido, podeAprovar, type RegraAprovacao } from "@/lib/contabil/compras";
import { cnab240, csvPixLote, faltasRemessa, formaDoPagamento, type EmpresaRemessa, type FavorecidoRemessa } from "@/lib/contabil/cnab240";

describe("X07: aprovadorExigido", () => {
  const regras: RegraAprovacao[] = [
    { id: "r1", docType: "BILL", minAmount: 0, approverId: null, approverRole: "FINANCEIRO", position: 0 },
    { id: "r2", docType: "BILL", minAmount: 100_000, approverId: "u-diretor", approverRole: null, position: 1 },
    { id: "r3", docType: "BILL", minAmount: 500_000, approverId: null, approverRole: "ADMIN", position: 2 },
    { id: "r4", docType: "EXPENSE", minAmount: 20_000, approverId: "u-gerente", approverRole: null, position: 0 },
  ];

  it("a regra de maior valor mínimo que o total alcança decide", () => {
    expect(aprovadorExigido(regras, { docType: "BILL", total: 99_999 })?.id).toBe("r1");
    expect(aprovadorExigido(regras, { docType: "BILL", total: 100_000 })?.id).toBe("r2");
    expect(aprovadorExigido(regras, { docType: "BILL", total: 900_000 })?.id).toBe("r3");
    expect(aprovadorExigido(regras, { docType: "EXPENSE", total: 20_000 })?.id).toBe("r4");
  });

  it("sem regra que alcance, nenhuma exigência (qualquer ADMIN ou FINANCEIRO)", () => {
    expect(aprovadorExigido(regras, { docType: "EXPENSE", total: 19_999 })).toBeNull();
    expect(aprovadorExigido(regras, { docType: "PURCHASE_ORDER", total: 1 })).toBeNull();
    expect(podeAprovar(null, { id: "x", role: "FINANCEIRO" })).toBe(true);
    expect(podeAprovar(null, { id: "x", role: "ADMIN" })).toBe(true);
    expect(podeAprovar(null, { id: "x", role: "LEITURA" })).toBe(false);
  });

  it("aprovador por pessoa ou por papel (ADMIN vale para regra de FINANCEIRO)", () => {
    const [r1, r2, r3] = regras;
    expect(podeAprovar(r2, { id: "u-diretor", role: "FINANCEIRO" })).toBe(true);
    expect(podeAprovar(r2, { id: "outro", role: "ADMIN" })).toBe(false);
    expect(podeAprovar(r1, { id: "a", role: "ADMIN" })).toBe(true);
    expect(podeAprovar(r3, { id: "f", role: "FINANCEIRO" })).toBe(false);
    expect(podeAprovar(r1, { id: "l", role: "LEITURA" })).toBe(false);
  });

  it("empate no valor mínimo: vale a primeira pela posição", () => {
    const empate: RegraAprovacao[] = [
      { id: "b", docType: "BILL", minAmount: 10, approverId: "u2", approverRole: null, position: 2 },
      { id: "a", docType: "BILL", minAmount: 10, approverId: "u1", approverRole: null, position: 1 },
    ];
    expect(aprovadorExigido(empate, { docType: "BILL", total: 50 })?.id).toBe("a");
  });
});

describe("X06: remessa CNAB 240 e CSV de Pix", () => {
  const empresa: EmpresaRemessa = {
    nome: "Aurora Comércio de Serviços Ltda",
    cnpj: "12.345.678/0001-95",
    bancoCodigo: "341",
    agencia: "1234-5",
    conta: "67890-1",
    convenio: "CONV123",
    codigoEmpresa: "EMP9",
    endereco: { logradouro: "Rua São João", numero: "100", complemento: "Sala 2", cidade: "São Paulo", cep: "01010-000", uf: "SP" },
  };
  const fornecedores: Record<string, FavorecidoRemessa> = {
    ted: { nome: "Gráfica Ação & Cia", documento: "11.222.333/0001-44", bancoCodigo: "001", agencia: "0567-8", conta: "123456-7", tipoConta: "CC", pixTipo: "", pixChave: "" },
    pix: { nome: "José Conceição", documento: "123.456.789-09", bancoCodigo: "", agencia: "", conta: "", tipoConta: "", pixTipo: "EMAIL", pixChave: "jose@exemplo.com" },
  };
  const lote = {
    numero: 7,
    geradoEm: new Date("2026-11-15T13:45:30Z"),
    pagamentos: [
      { fornecedorId: "ted", valor: 123_456, data: D("2026-11-16"), seuNumero: "CP-0010" },
      { fornecedorId: "pix", valor: 5_000, data: D("2026-11-16"), seuNumero: "CP-0011" },
      { fornecedorId: "pix", valor: 7_550, data: D("2026-11-17"), seuNumero: "CP-0012" },
    ],
  };
  const FIM = String.fromCharCode(13, 10);
  const linhas = cnab240(lote, empresa, fornecedores).split(FIM).filter(Boolean);
  const campo = (l: string, de: number, ate: number) => l.slice(de - 1, ate);

  it("forma: Pix quando há chave, TED com dados bancários, nenhuma sem os dois", () => {
    expect(formaDoPagamento(fornecedores.pix)).toBe("PIX");
    expect(formaDoPagamento(fornecedores.ted)).toBe("TED");
    expect(formaDoPagamento({ ...fornecedores.ted, conta: "" })).toBeNull();
  });

  it("todas as linhas com 240 caracteres; header, 2 lotes (TED e Pix), segmentos A e B, trailers", () => {
    expect(linhas.every((l) => l.length === 240)).toBe(true);
    expect(linhas.map((l) => campo(l, 8, 8) + (campo(l, 8, 8) === "3" ? campo(l, 14, 14) : ""))).toEqual(["0", "1", "3A", "3B", "5", "1", "3A", "3B", "3A", "3B", "5", "9"]);
  });

  it("header de arquivo: banco, CNPJ, convênio, agência e conta com zeros, nome sem acento em maiúsculas, data e NSA", () => {
    const h = linhas[0];
    expect(campo(h, 1, 3)).toBe("341");
    expect(campo(h, 4, 7)).toBe("0000");
    expect(campo(h, 18, 18)).toBe("2");
    expect(campo(h, 19, 32)).toBe("12345678000195");
    expect(campo(h, 33, 52)).toBe("CONV123".padEnd(20));
    expect(campo(h, 53, 58)).toBe("012345");
    expect(campo(h, 59, 71)).toBe("0000000678901");
    expect(campo(h, 73, 102)).toBe("AURORA COMERCIO DE SERVICOS LT");
    expect(campo(h, 143, 143)).toBe("1");
    expect(campo(h, 144, 151)).toBe("15112026");
    expect(campo(h, 158, 163)).toBe("000007");
  });

  it("header de lote: serviço 20 (fornecedores) e forma 03 (TED) ou 45 (Pix)", () => {
    expect(campo(linhas[1], 4, 7)).toBe("0001");
    expect(campo(linhas[1], 10, 11)).toBe("20");
    expect(campo(linhas[1], 12, 13)).toBe("03");
    expect(campo(linhas[5], 4, 7)).toBe("0002");
    expect(campo(linhas[5], 12, 13)).toBe("45");
    expect(campo(linhas[1], 143, 172)).toBe("RUA SAO JOAO".padEnd(30));
  });

  it("segmento A: favorecido, data, valor com zeros e seu número; B com CNPJ/CPF e a chave Pix", () => {
    const a = linhas[2];
    expect(campo(a, 9, 13)).toBe("00001");
    expect(campo(a, 18, 20)).toBe("018");
    expect(campo(a, 21, 23)).toBe("001");
    expect(campo(a, 24, 29)).toBe("005678");
    expect(campo(a, 30, 42)).toBe("0000001234567");
    expect(campo(a, 44, 73)).toBe("GRAFICA ACAO & CIA".padEnd(30));
    expect(campo(a, 74, 93)).toBe("CP-0010".padEnd(20));
    expect(campo(a, 94, 101)).toBe("16112026");
    expect(campo(a, 102, 104)).toBe("BRL");
    expect(campo(a, 120, 134)).toBe("000000000123456");
    const b = linhas[3];
    expect(campo(b, 9, 13)).toBe("00002");
    expect(campo(b, 18, 18)).toBe("2");
    expect(campo(b, 19, 32)).toBe("11222333000144");
    const aPix = linhas[6];
    expect(campo(aPix, 18, 20)).toBe("009");
    expect(campo(aPix, 44, 73)).toBe("JOSE CONCEICAO".padEnd(30));
    const bPix = linhas[7];
    expect(campo(bPix, 15, 17)).toBe("02 ");
    expect(campo(bPix, 18, 18)).toBe("1");
    expect(campo(bPix, 19, 32)).toBe("00012345678909");
    expect(campo(bPix, 128, 226).trimEnd()).toBe("jose@exemplo.com");
  });

  it("trailers com contagem de registros e soma dos valores", () => {
    expect(campo(linhas[4], 18, 23)).toBe("000004");
    expect(campo(linhas[4], 24, 41)).toBe("000000000000123456");
    expect(campo(linhas[10], 18, 23)).toBe("000006");
    expect(campo(linhas[10], 24, 41)).toBe("000000000000012550");
    expect(campo(linhas[11], 1, 7)).toBe("3419999");
    expect(campo(linhas[11], 18, 23)).toBe("000002");
    expect(campo(linhas[11], 24, 29)).toBe("000012");
  });

  it("faltas: empresa sem convênio e fornecedor sem Pix nem conta bloqueiam com a lista", () => {
    expect(faltasRemessa(empresa, lote.pagamentos, fornecedores)).toEqual([]);
    const sem = { ...fornecedores, ted: { ...fornecedores.ted, agencia: "", conta: "" } };
    expect(faltasRemessa({ ...empresa, bancoCodigo: "", convenio: "" }, lote.pagamentos, sem)).toEqual([
      "Conta bancária da empresa: informe o código do banco e o convênio da remessa.",
      "Gráfica Ação & Cia: sem chave Pix e sem banco, agência e conta.",
    ]);
    expect(() => cnab240(lote, empresa, sem)).toThrow("Gráfica Ação & Cia: sem chave Pix e sem banco, agência e conta.");
  });

  it("B3: dois documentos que ficam com o mesmo seu número depois de normalizar bloqueiam a remessa", () => {
    const repetidos = [
      { fornecedorId: "ted", valor: 100, data: D("2026-11-16"), seuNumero: "Conta ação 1" },
      { fornecedorId: "ted", valor: 200, data: D("2026-11-16"), seuNumero: "CONTA ACAO 1" },
    ];
    expect(faltasRemessa(empresa, repetidos, fornecedores)).toEqual(["As contas Conta ação 1 e CONTA ACAO 1 ficam com o mesmo número na remessa (CONTA ACAO 1): mude o número de uma delas."]);
  });

  it("CSV de Pix em lote: uma linha por pagamento com chave, nome, documento e valor", () => {
    const csv = csvPixLote({ ...lote, pagamentos: lote.pagamentos.slice(1) }, fornecedores).trim().split(FIM);
    expect(csv).toEqual(["tipo_chave;chave;nome;documento;valor;data;identificacao", "EMAIL;jose@exemplo.com;José Conceição;12345678909;50,00;16/11/2026;CP-0011", "EMAIL;jose@exemplo.com;José Conceição;12345678909;75,50;17/11/2026;CP-0012"]);
    expect(() => csvPixLote(lote, fornecedores)).toThrow("Gráfica Ação & Cia: sem chave Pix.");
  });
});

// ---------- Fase 3 ----------
import { excedenteDoPagamento, lancamentoDoCredito, validarAlocacao, validarDevolucao } from "@/lib/contabil/creditos";

describe("X09: regras de crédito", () => {
  const credito = { side: "AR", remaining: 10_000 };
  const fatura = { type: "INVOICE", status: "AUTHORISED", amountDue: 6_000, contactId: "c1" };

  it("alocação não passa do saldo do crédito nem do saldo do documento", () => {
    expect(validarAlocacao({ ...credito, contactId: "c1" }, fatura, 6_000)).toBe(4_000);
    expect(() => validarAlocacao({ ...credito, contactId: "c1" }, { ...fatura, amountDue: 20_000 }, 10_001)).toThrow("passa do saldo do crédito");
    expect(() => validarAlocacao({ ...credito, contactId: "c1" }, fatura, 6_001)).toThrow("passa do saldo devido do documento");
    expect(() => validarAlocacao({ ...credito, contactId: "c1" }, fatura, 0)).toThrow("maior que zero");
  });

  it("crédito de cliente só vai para fatura e de fornecedor só para conta a pagar, do mesmo contato e aprovada", () => {
    expect(() => validarAlocacao({ side: "AP", remaining: 10_000, contactId: "c1" }, fatura, 1)).toThrow("conta a pagar");
    expect(() => validarAlocacao({ ...credito, contactId: "c1" }, { ...fatura, type: "BILL" }, 1)).toThrow("fatura");
    expect(() => validarAlocacao({ ...credito, contactId: "c2" }, fatura, 1)).toThrow("mesmo contato");
    expect(() => validarAlocacao({ ...credito, contactId: "c1" }, { ...fatura, status: "DRAFT" }, 1)).toThrow("aprovado");
    expect(validarAlocacao({ side: "AP", remaining: 500, contactId: "c1" }, { ...fatura, type: "BILL" }, 500)).toBe(0);
  });

  it("devolução reduz o saldo e não passa dele", () => {
    expect(validarDevolucao(credito, 2_500)).toBe(7_500);
    expect(validarDevolucao(credito, 10_000)).toBe(0);
    expect(() => validarDevolucao(credito, 10_001)).toThrow("passa do saldo do crédito");
  });

  it("lançamentos: receber (D banco, C clientes), pagar adiantamento (D fornecedores, C banco) e devoluções invertidas", () => {
    const contas = { receivable: "AR", payable: "AP" };
    const l = (side: "AR" | "AP", devolucao: boolean) =>
      lancamentoDoCredito({ side, amount: 1_000, bankAccountId: "BANCO", contactId: "c1", devolucao, descricao: "x" }, contas).map((x) => [x.accountId, x.debit, x.credit]);
    expect(l("AR", false)).toEqual([["BANCO", 1_000, 0], ["AR", 0, 1_000]]);
    expect(l("AP", false)).toEqual([["AP", 1_000, 0], ["BANCO", 0, 1_000]]);
    expect(l("AR", true)).toEqual([["AR", 1_000, 0], ["BANCO", 0, 1_000]]);
    expect(l("AP", true)).toEqual([["BANCO", 1_000, 0], ["AP", 0, 1_000]]);
  });

  it("excedente do pagamento", () => {
    expect(excedenteDoPagamento(5_000, 6_250)).toBe(1_250);
    expect(excedenteDoPagamento(5_000, 5_000)).toBe(0);
    expect(excedenteDoPagamento(5_000, 100)).toBe(0);
  });
});

// ---------- Fase 4 ----------
import { agruparDespesas, csvAnalise, precoComMargem } from "@/lib/contabil/despesas";

describe("CP16: análise de despesas", () => {
  const ds = [
    { amount: 1_000, conta: "6.1.07 Viagens", pessoa: "Ana", data: D("2026-10-05"), projeto: "Site" },
    { amount: 2_500, conta: "6.1.07 Viagens", pessoa: "Bruno", data: D("2026-11-02"), projeto: "" },
    { amount: 300, conta: "6.1.08 Alimentação", pessoa: "Ana", data: D("2026-11-20"), projeto: "Site" },
    { amount: 700, conta: "6.1.08 Alimentação", pessoa: "Ana", data: D("2026-10-30"), projeto: "" },
  ];

  it("um nível: total e quantidade por conta, do maior para o menor", () => {
    const r = agruparDespesas(ds, ["conta"]);
    expect(r.total).toBe(4_500);
    expect(r.grupos.map((g) => [g.chave, g.quantidade, g.total])).toEqual([
      ["6.1.07 Viagens", 2, 3_500],
      ["6.1.08 Alimentação", 2, 1_000],
    ]);
  });

  it("dois níveis: pessoa e mês (mês em ordem do calendário); projeto vazio vira Sem projeto", () => {
    const r = agruparDespesas(ds, ["pessoa", "mes"]);
    expect(r.grupos.map((g) => [g.chave, g.total, g.filhos.map((f) => [f.chave, f.total])])).toEqual([
      ["Bruno", 2_500, [["11/2026", 2_500]]],
      ["Ana", 2_000, [["10/2026", 1_700], ["11/2026", 300]]],
    ]);
    expect(agruparDespesas(ds, ["projeto"]).grupos.map((g) => g.chave)).toEqual(["Sem projeto", "Site"]);
    expect(agruparDespesas(ds, ["mes"]).grupos.map((g) => g.chave)).toEqual(["10/2026", "11/2026"]);
  });

  it("CSV da análise com os níveis e o total", () => {
    const csv = csvAnalise(agruparDespesas(ds, ["conta", "pessoa"]), ["conta", "pessoa"]).trim().split(String.fromCharCode(13, 10));
    expect(csv[0]).toBe("Conta;Pessoa;Quantidade;Total");
    expect(csv).toContain("6.1.07 Viagens;Bruno;1;25,00");
    expect(csv[csv.length - 1]).toBe("Total;;4;45,00");
  });

  it("margem do repasse ao cliente", () => {
    expect(precoComMargem(10_000, 0)).toBe(10_000);
    expect(precoComMargem(10_000, 15)).toBe(11_500);
    expect(precoComMargem(3_333, 10)).toBe(3_666);
    expect(() => precoComMargem(100, -1)).toThrow("Margem");
  });
});
