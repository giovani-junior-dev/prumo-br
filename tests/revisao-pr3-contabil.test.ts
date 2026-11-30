// Spec 14, frente B (contábil e arquivos): correções da revisão do PR #3, partes puras.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ValorEmMoeda } from "@/components/documentos/valor-moeda";
import { alocacaoEmMoeda, converter, converterDocumento, emReais, pagamentoEmMoeda } from "@/lib/contabil/cambio";
import { cnab240, rotuloDaForma, type EmpresaRemessa, type FavorecidoRemessa } from "@/lib/contabil/cnab240";
import { totalParaRegra } from "@/lib/contabil/compras";
import { definirFuso, FUSO_PADRAO } from "@/lib/contabil/datas";
import { formatBRL } from "@/lib/contabil/dinheiro";
import { aFaturar, custoDasHoras, montarFatura, OBS_CENTAVOS_REPARTIDOS, observacaoDoRateio, type ModoHoras, type ProjetoFat, type TarefaFat } from "@/lib/contabil/projetos";
import { findExceptions, type ExceptionJournal } from "@/lib/contabil/relatorios-extra";
import { grossLineAmount } from "@/lib/contabil/totais";
import { importar } from "@/lib/importar/csv";
import { valorDaLinha } from "@/lib/servicos/projetos-faturado";
import { documentSchema, paymentSchema } from "@/lib/servicos/documentos";

const campo = (linha: string, de: number, ate: number) => linha.slice(de - 1, ate);
const meioDia = (s: string) => new Date(`${s}T12:00:00Z`);

const empresa: EmpresaRemessa = { nome: "Empresa", cnpj: "11222333000181", bancoCodigo: "341", agencia: "1234", conta: "12345-6", convenio: "123", codigoEmpresa: "" };
const fornecedores: Record<string, FavorecidoRemessa> = {
  outroBanco: { nome: "Fornecedor BB", documento: "11444777000161", bancoCodigo: "001", agencia: "1", conta: "2-3", tipoConta: "", pixTipo: "", pixChave: "" },
  mesmoBanco: { nome: "Fornecedor Itau", documento: "11222333000262", bancoCodigo: "341", agencia: "4321", conta: "98765-4", tipoConta: "CC", pixTipo: "", pixChave: "" },
  pixMesmoBanco: { nome: "Fornecedor Pix", documento: "123.456.789-09", bancoCodigo: "341", agencia: "4321", conta: "11111-1", tipoConta: "CC", pixTipo: "EMAIL", pixChave: "pix@exemplo.com" },
};

describe("R10: data e hora do header da remessa de pagamentos no fuso de Brasília", () => {
  it("arquivo gerado às 22h30 de 15/11 em Brasília (01h30 UTC de 16/11) sai 15112026 223000", () => {
    const geradoEm = new Date("2026-11-15T22:30:00-03:00");
    const header = cnab240({ numero: 1, geradoEm, pagamentos: [{ fornecedorId: "outroBanco", valor: 100, data: meioDia("2026-11-16"), seuNumero: "CP-1" }] }, empresa, fornecedores).split("\r\n")[0];
    expect([campo(header, 144, 151), campo(header, 152, 157)]).toEqual(["15112026", "223000"]);
  });
});

describe("R11: favorecido no mesmo banco da empresa sai em crédito em conta corrente (G029 forma 01, câmara 000)", () => {
  const pagamento = (fornecedorId: string, seuNumero: string) => ({ fornecedorId, valor: 10_000, data: meioDia("2026-11-16"), seuNumero });
  const linhas = cnab240(
    { numero: 2, geradoEm: meioDia("2026-11-15"), pagamentos: [pagamento("outroBanco", "CP-1"), pagamento("mesmoBanco", "CP-2"), pagamento("pixMesmoBanco", "CP-3")] },
    empresa,
    fornecedores,
  ).split("\r\n").filter(Boolean);
  const headersDeLote = linhas.filter((l) => l[7] === "1");
  const segmentoA = (seuNumero: string) => linhas.find((l) => l[7] === "3" && l[13] === "A" && campo(l, 74, 93).trim() === seuNumero)!;

  it("um lote por forma: 01 (mesmo banco), 03 (TED a outro banco) e 45 (Pix, mesmo com conta no mesmo banco)", () => {
    expect(headersDeLote.map((l) => campo(l, 12, 13))).toEqual(["01", "03", "45"]);
    expect(campo(segmentoA("CP-2"), 4, 7)).toBe(campo(headersDeLote[0], 4, 7));
  });

  it("segmento A do mesmo banco: câmara 000 e sem finalidade de TED; outro banco segue câmara 018 com finalidade 00005; Pix câmara 009", () => {
    expect([campo(segmentoA("CP-2"), 18, 20), campo(segmentoA("CP-2"), 220, 224)]).toEqual(["000", "     "]);
    expect([campo(segmentoA("CP-1"), 18, 20), campo(segmentoA("CP-1"), 220, 224)]).toEqual(["018", "00005"]);
    expect(campo(segmentoA("CP-3"), 18, 20)).toBe("009");
  });
});

describe("R12: horas faturadas = minutos × taxa / 60, arredondado uma vez no fim", () => {
  const tarefa = (id: string, rate: number, minutos: number[]): TarefaFat => ({
    id,
    name: `Tarefa ${id}`,
    rate,
    chargeType: "HOURLY",
    fixedAmount: 0,
    billed: false,
    entries: minutos.map((minutes, k) => ({ id: `${id}-${k}`, date: meioDia(`2026-11-0${k + 1}`), minutes, description: "", userName: "Ana", invoiced: false })),
  });
  const projeto = (...tasks: TarefaFat[]): ProjetoFat => ({ name: "Portal", fixedPrice: 0, fixedBilled: 0, tasks, despesas: [] });
  /** O que o documento cobra pelas linhas (mesma conta do editor e da aprovação). */
  const cobrado = (p: ProjetoFat, horas: ModoHoras) => {
    const f = montarFatura(p, { horas, despesas: "NENHUMA" });
    return { total: f.total, linhas: f.linhas.reduce((s, l) => s + grossLineAmount({ quantity: l.quantity, unitPrice: l.unitPrice, discountPct: 0 }), 0) };
  };

  it("20 min a R$ 150,00/h = R$ 50,00 nos modos TAREFA, DETALHADO e AGRUPADO", () => {
    for (const modo of ["TAREFA", "DETALHADO", "AGRUPADO"] as const) expect(cobrado(projeto(tarefa("a", 15_000, [20])), modo), modo).toEqual({ total: 5_000, linhas: 5_000 });
  });

  it("linha que não fecha em horas de 2 casas vai como 1 × valor, com as horas e a taxa na descrição", () => {
    expect(montarFatura(projeto(tarefa("a", 15_000, [20])), { horas: "TAREFA", despesas: "NENHUMA" }).linhas).toEqual([
      { tipo: "HORAS", description: `Tarefa a (0h20 × ${formatBRL(15_000)}/h)`, quantity: 1, unitPrice: 5_000 },
    ]);
  });

  it("AGRUPADO soma minutos × taxa de todas as tarefas e arredonda uma vez (1 min + 1 min a R$ 0,30/h = 1 centavo)", () => {
    expect(cobrado(projeto(tarefa("a", 30, [1]), tarefa("b", 30, [1])), "AGRUPADO")).toEqual({ total: 1, linhas: 1 });
  });
});

describe("R13: conversão de moeda sem erro de ponto flutuante (100 centavos × 1,005 = 101)", () => {
  const contas = { receivable: "AR", payable: "AP", taxPayable: "TP", taxRecoverable: "TR" };

  it("converter: linhas e total", () => {
    expect(converter([100], 1.005)).toEqual([101]);
    // total 200 × 1,005 = 201: o centavo de arredondamento das linhas sai da maior (a primeira)
    expect(converter([100, 100], 1.005)).toEqual([100, 101]);
    expect(converter([-100], 1.005)).toEqual([-101]);
    expect(converter([1_000, 333], 5.4321)).toEqual([5_432, 1_809]);
  });

  it("documento convertido para a aprovação", () => {
    const doc = { id: "d", type: "INVOICE" as const, contactId: "c", number: "FAT-1", total: 100, lines: [{ accountId: "receita", net: 100, taxAmount: 0 }] };
    expect(converterDocumento(doc, 1.005)).toMatchObject({ total: 101, lines: [{ net: 101, taxAmount: 0 }] });
  });

  it("pagamento e nota de crédito em moeda: banco, baixa e variação cambial", () => {
    const base = { docType: "INVOICE", amount: 100, bankAccountId: "banco", documentId: "d", contactId: "c", number: "FAT-1", fxAccountId: "fx" };
    expect(pagamentoEmMoeda({ ...base, taxaDocumento: 1, taxaPagamento: 1.005 }, contas)).toEqual([
      expect.objectContaining({ accountId: "banco", debit: 101 }),
      expect.objectContaining({ accountId: "AR", credit: 100 }),
      expect.objectContaining({ accountId: "fx", credit: 1 }),
    ]);
    const alocacao = alocacaoEmMoeda({ amount: 100, taxaNota: 1.005, taxaFatura: 1, receivable: "AR", fxAccountId: "fx", notaId: "n", faturaId: "f", contactId: "c", descricao: "Nota" });
    expect(alocacao[0].debit).toBe(101);
  });

  it("total da regra de aprovação de compras pela cotação", () => {
    expect(totalParaRegra({ total: 100, currency: "USD", exchangeRate: 1.005 })).toBe(101);
  });
});

describe("R14: relatório de exceções: o dia de bloqueio termina à meia-noite no fuso da empresa", () => {
  const lancamento = (createdAt: Date): ExceptionJournal => ({
    id: "j",
    number: "LM-1",
    date: meioDia("2026-10-20"),
    createdAt,
    sourceType: "MANUAL",
    narration: "Ajuste",
    lines: [
      { accountType: "EXPENSE", systemKey: null, debit: 12_345, credit: 0, contactId: null },
      { accountType: "CURRENT_LIABILITY", systemKey: null, debit: 0, credit: 12_345, contactId: null },
    ],
  });
  const lockDate = meioDia("2026-10-31");
  const regras = (createdAt: Date) => findExceptions([lancamento(createdAt)], { today: meioDia("2026-11-14"), roundLimit: 500_000, lockDate }).map((e) => e.rule);

  it("Brasília: lançado às 22h do próprio dia do bloqueio não é violação; 00h30 do dia seguinte é", () => {
    expect(regras(new Date("2026-10-31T22:00:00-03:00"))).toEqual([]);
    expect(regras(new Date("2026-11-01T00:30:00-03:00"))).toEqual(["PERIODO_BLOQUEADO"]);
  });

  it("outro fuso da empresa (Tóquio): 01h de 01/11 lá já passou do dia do bloqueio", () => {
    definirFuso("Asia/Tokyo");
    try {
      expect(regras(new Date("2026-11-01T01:00:00+09:00"))).toEqual(["PERIODO_BLOQUEADO"]);
      expect(regras(new Date("2026-10-31T23:00:00+09:00"))).toEqual([]);
    } finally {
      definirFuso(FUSO_PADRAO);
    }
  });
});

describe("R16: importação: dinheiro com mais de 2 casas decimais é erro na linha", () => {
  const ler = (preco: string) => importar<{ nome: string; preco: number }>(`nome;preco\nItem;"${preco}"\n`, { campos: [{ chave: "nome" }, { chave: "preco", tipo: "dinheiro" }] });

  it('"1,005" e "1234.567" são erro com o valor, sem arredondar em silêncio', () => {
    expect(ler("1,005")).toEqual({ validas: [], erros: [{ linha: 2, campo: "preco", mensagem: "Valor com mais de 2 casas decimais: 1,005." }] });
    expect(ler("1234.567").erros).toEqual([{ linha: 2, campo: "preco", mensagem: "Valor com mais de 2 casas decimais: 1234.567." }]);
  });

  it("até 2 casas continua valendo; ponto de milhar não é casa decimal", () => {
    expect(["12,5", "1.234,56", "1.005", "R$ 10,00", "-3,10", "7"].map((v) => ler(v).validas[0]?.preco)).toEqual([1_250, 123_456, 100_500, 1_000, -310, 700]);
  });
});

describe("Revisão da frente B, F1 (R12): o modo DETALHADO mostra a duração mesmo na linha 1 × valor", () => {
  it("20 min a R$ 150,00/h: a descrição traz 0h20 e a taxa", () => {
    const p: ProjetoFat = {
      name: "Portal",
      fixedPrice: 0,
      fixedBilled: 0,
      despesas: [],
      tasks: [{ id: "a", name: "Consultoria", rate: 15_000, chargeType: "HOURLY", fixedAmount: 0, billed: false, entries: [{ id: "e", date: meioDia("2026-11-03"), minutes: 20, description: "Reunião", userName: "Ana", invoiced: false }] }],
    };
    expect(montarFatura(p, { horas: "DETALHADO", despesas: "NENHUMA" }).linhas).toEqual([
      { tipo: "HORAS", description: `Consultoria — 03/11/2026 — Ana: Reunião (0h20 × ${formatBRL(15_000)}/h)`, quantity: 1, unitPrice: 5_000 },
    ]);
  });
});

describe("Revisão da frente B, F7 (R12): o total das horas é o mesmo nos três modos (arredondado uma vez; centavo por maior resto)", () => {
  const tarefa = (id: string, minutos: number[], rate = 30): TarefaFat => ({
    id,
    name: `T${id}`,
    rate,
    chargeType: "HOURLY",
    fixedAmount: 0,
    billed: false,
    entries: minutos.map((minutes, k) => ({ id: `${id}${k}`, date: meioDia(`2026-11-0${k + 1}`), minutes, description: "", userName: "Ana", invoiced: false })),
  });
  const projeto = (...tasks: TarefaFat[]): ProjetoFat => ({ name: "P", fixedPrice: 0, fixedBilled: 0, tasks, despesas: [] });
  const resultado = (p: ProjetoFat, horas: ModoHoras) => {
    const f = montarFatura(p, { horas, despesas: "NENHUMA" });
    return { total: f.total, linhas: f.linhas.map((l) => grossLineAmount({ quantity: l.quantity, unitPrice: l.unitPrice, discountPct: 0 })) };
  };

  it("3 × 1 min a R$ 0,30/h (1,5 centavo): DETALHADO 2 centavos, o resto maior leva o centavo", () => {
    expect(resultado(projeto(tarefa("a", [1, 1, 1])), "DETALHADO")).toEqual({ total: 2, linhas: [1, 1, 0] });
    expect(resultado(projeto(tarefa("a", [1, 1, 1])), "TAREFA").total).toBe(2);
    expect(resultado(projeto(tarefa("a", [1, 1, 1])), "AGRUPADO").total).toBe(2);
  });

  it("duas tarefas de 1 min a R$ 0,30/h: TAREFA e DETALHADO também dão 1 centavo, como o AGRUPADO", () => {
    for (const modo of ["TAREFA", "DETALHADO", "AGRUPADO"] as const) expect(resultado(projeto(tarefa("a", [1]), tarefa("b", [1])), modo).total, modo).toBe(1);
  });

  it("o centavo vai para o maior resto (2 min e 1 min a R$ 0,30/h: 1 e 0,5 centavo → total 2, linhas 1 e 1)", () => {
    expect(resultado(projeto(tarefa("a", [1, 2, 1])), "DETALHADO")).toEqual({ total: 2, linhas: [1, 1, 0] });
  });
});

describe("Revisão da frente B, F3 (R13): linha de conta a pagar faturável em moeda converte sem erro de float", () => {
  it("100 centavos × 1,005 = 101 (imposto por fora entra na conta)", () => {
    expect(valorDaLinha({ lineAmount: 100, taxAmount: 0 }, { taxMode: "NONE", currency: "USD", exchangeRate: 1.005 })).toBe(101);
    expect(valorDaLinha({ lineAmount: 80, taxAmount: 20 }, { taxMode: "EXCLUSIVE", currency: "USD", exchangeRate: 1.005 })).toBe(101);
    expect(valorDaLinha({ lineAmount: 100, taxAmount: 0 }, { taxMode: "NONE", currency: "BRL", exchangeRate: 1 })).toBe(100);
  });
});

describe("Revisão da frente B, F4 (R13): o equivalente em reais na tela bate com o razão", () => {
  it("US$ 1,00 a 1,005 mostra R$ 1,01 (antes R$ 1,00)", () => {
    const html = renderToStaticMarkup(createElement(ValorEmMoeda, { cents: 100, moeda: "USD", taxa: 1.005 }));
    expect(html).toContain(formatBRL(101));
  });
});

describe("Revisão da frente B, F5 (R11): a tela do lote mostra a forma que vai no arquivo", () => {
  it("mesmo banco da empresa: Crédito em conta; outro banco: TED; chave Pix: Pix; sem dados: nada", () => {
    expect(rotuloDaForma(fornecedores.mesmoBanco, "341")).toBe("Crédito em conta");
    expect(rotuloDaForma(fornecedores.outroBanco, "341")).toBe("TED");
    expect(rotuloDaForma(fornecedores.pixMesmoBanco, "341")).toBe("Pix");
    expect(rotuloDaForma({ ...fornecedores.outroBanco, conta: "" }, "341")).toBeNull();
  });
});

describe("Revisão da frente B, F6 (R16): grupo de milhar não começa com 0", () => {
  const ler = (preco: string) => importar<{ preco: number }>(`preco\n"${preco}"\n`, { campos: [{ chave: "preco", tipo: "dinheiro" }] });

  it('"0.005" é 3 casas decimais (erro), não 5 reais', () => {
    expect(ler("0.005").erros).toEqual([{ linha: 2, campo: "preco", mensagem: "Valor com mais de 2 casas decimais: 0.005." }]);
    expect(ler("-0.005").erros).toEqual([{ linha: 2, campo: "preco", mensagem: "Valor com mais de 2 casas decimais: -0.005." }]);
  });

  it("0,50, 0.29, 10.000 e 1.000.000,00 continuam valendo", () => {
    expect(["0,50", "0.29", "10.000", "1.000.000,00"].map((v) => ler(v).validas[0]?.preco)).toEqual([50, 29, 1_000_000, 100_000_000]);
  });
});

describe("Revisão da frente B, F8 (R13): cotação tem teto (1.000.000), com mensagem clara", () => {
  const msg = "Cotação inválida: informe um valor maior que zero e até 1.000.000.";

  it("cotação 1e21 recusada no razão e na conversão (antes: SyntaxError do BigInt)", () => {
    expect(() => converter([100], 1e21)).toThrow(msg);
    expect(() => emReais(100, 1e21)).toThrow(msg);
    expect(() => emReais(100, 0)).toThrow(msg);
    expect(converter([100], 1_000_000)).toEqual([100_000_000]);
  });

  it("documento e pagamento recusam cotação acima do teto na validação", () => {
    expect(paymentSchema.shape.exchangeRate.safeParse(1_000_001).success).toBe(false);
    expect(documentSchema.shape.exchangeRate.safeParse(1e21).success).toBe(false);
    expect(documentSchema.shape.exchangeRate.safeParse(5.4321).success).toBe(true);
  });
});

describe("Revisão da frente B, F9 (R12): custo das horas também = minutos × custo/hora / 60, arredondado uma vez", () => {
  it("11 min a R$ 1,50/h custam 28 centavos (antes 27); dois apontamentos de 1 min a R$ 0,30/h custam 1", () => {
    expect(custoDasHoras([{ minutes: 11, costRate: 150 }])).toBe(28);
    expect(custoDasHoras([{ minutes: 1, costRate: 30 }, { minutes: 1, costRate: 30 }])).toBe(1);
  });
});

describe("Revisão 2 da frente B, G2: linha de horas num formato só e observação quando o rateio mexe num centavo", () => {
  const tarefa = (id: string, rate: number, minutos: number[]): TarefaFat => ({
    id,
    name: `T${id}`,
    rate,
    chargeType: "HOURLY",
    fixedAmount: 0,
    billed: false,
    entries: minutos.map((minutes, k) => ({ id: `${id}${k}`, date: meioDia(`2026-11-0${k + 1}`), minutes, description: "", userName: "Ana", invoiced: false })),
  });
  const projeto = (...tasks: TarefaFat[]): ProjetoFat => ({ name: "P", fixedPrice: 0, fixedBilled: 0, tasks, despesas: [] });

  it("2h30 a R$ 150,00/h no TAREFA e no DETALHADO: 1 × 375,00, duração e taxa na descrição", () => {
    const p = projeto(tarefa("a", 15_000, [150]));
    expect(montarFatura(p, { horas: "TAREFA", despesas: "NENHUMA" }).linhas).toEqual([{ tipo: "HORAS", description: `Ta (2h30 × ${formatBRL(15_000)}/h)`, quantity: 1, unitPrice: 37_500 }]);
    expect(montarFatura(p, { horas: "DETALHADO", despesas: "NENHUMA" }).linhas).toEqual([{ tipo: "HORAS", description: `Ta — 01/11/2026 — Ana (2h30 × ${formatBRL(15_000)}/h)`, quantity: 1, unitPrice: 37_500 }]);
  });

  it("rateio que mudou um centavo (3 × 1 min a R$ 0,30/h): observação fixa; a linha de R$ 0,00 continua", () => {
    const f = montarFatura(projeto(tarefa("a", 30, [1, 1, 1])), { horas: "DETALHADO", despesas: "NENHUMA" });
    expect(f.observacao).toBe(OBS_CENTAVOS_REPARTIDOS);
    expect(OBS_CENTAVOS_REPARTIDOS).toBe("Centavos de arredondamento distribuídos entre as linhas de horas.");
    expect(f.linhas.map((l) => l.unitPrice)).toEqual([1, 1, 0]);
  });

  it("sem centavo mudado (cada linha já fecha) e no AGRUPADO: sem observação", () => {
    expect(montarFatura(projeto(tarefa("a", 15_000, [20, 40])), { horas: "DETALHADO", despesas: "NENHUMA" }).observacao).toBe("");
    expect(montarFatura(projeto(tarefa("a", 30, [1, 1, 1])), { horas: "AGRUPADO", despesas: "NENHUMA" }).observacao).toBe("");
  });
});

describe("Revisão 2 da frente B, G3: o a faturar do projeto é o que a fatura cobraria", () => {
  it("duas tarefas de 1 min a R$ 0,30/h: a faturar 1 centavo (a fatura cobra 1), não 1 + 1", () => {
    const tarefa = (id: string): TarefaFat => ({ id, name: id, rate: 30, chargeType: "HOURLY", fixedAmount: 0, billed: false, entries: [{ id: `${id}0`, date: meioDia("2026-11-01"), minutes: 1, description: "", userName: "Ana", invoiced: false }] });
    const p: ProjetoFat = { name: "P", fixedPrice: 0, fixedBilled: 0, tasks: [tarefa("a"), tarefa("b")], despesas: [] };
    expect(aFaturar(p)).toBe(montarFatura(p, { horas: "AGRUPADO", despesas: "NENHUMA" }).total);
    expect(aFaturar(p)).toBe(1);
  });
});

describe("Revisão 3 da frente B, H3: a observação do rateio vem das linhas, separada das observações", () => {
  const linha = (description: string, unitPrice: number) => ({ description, quantity: 1, unitPrice });
  const fatura = (...lines: ReturnType<typeof linha>[]) => ({ type: "INVOICE", projectId: "p1", lines });
  it("linha de horas com valor diferente de minutos × taxa / 60: observação; igual, ou editada para o próprio valor: nenhuma", () => {
    expect(observacaoDoRateio(fatura(linha("T — 01/11/2026 — Ana (0h01 × R$ 0,30/h)", 1), linha("T — 03/11/2026 — Ana (0h01 × R$ 0,30/h)", 0)))).toBe(OBS_CENTAVOS_REPARTIDOS);
    expect(observacaoDoRateio(fatura(linha("T — 01/11/2026 — Ana (0h01 × R$ 0,30/h)", 1), linha("T — 03/11/2026 — Ana (0h01 × R$ 0,30/h)", 1)))).toBe("");
    expect(observacaoDoRateio(fatura(linha("Consultoria (2h30 × R$ 1.500,00/h)", 375_000)))).toBe("");
    expect(observacaoDoRateio(fatura(linha("Serviço avulso", 0)))).toBe("");
  });

  it("montarFatura usa a mesma regra", () => {
    const t: TarefaFat = { id: "a", name: "T", rate: 30, chargeType: "HOURLY", fixedAmount: 0, billed: false, entries: [1, 2, 3].map((d) => ({ id: `e${d}`, date: meioDia(`2026-11-0${d}`), minutes: 1, description: "", userName: "Ana", invoiced: false })) };
    const f = montarFatura({ name: "P", fixedPrice: 0, fixedBilled: 0, tasks: [t], despesas: [] }, { horas: "DETALHADO", despesas: "NENHUMA" });
    expect(f.observacao).toBe(observacaoDoRateio({ type: "INVOICE", projectId: "p1", lines: f.linhas }));
    expect(f.observacao).toBe(OBS_CENTAVOS_REPARTIDOS);
  });
});

describe("Revisão 4 da frente B, I1: a observação do rateio só vale em fatura de projeto e só para 1 centavo", () => {
  const linha = (description: string, unitPrice: number) => ({ description, quantity: 1, unitPrice });
  const repartida = linha(`T — 03/11/2026 — Ana (0h20 × ${formatBRL(12_500)}/h)`, 4_166); // 4.166,67 → 4.166: 1 centavo do rateio

  it("só em fatura (INVOICE) com projeto", () => {
    expect(observacaoDoRateio({ type: "INVOICE", projectId: "p1", lines: [repartida] })).toBe(OBS_CENTAVOS_REPARTIDOS);
    for (const type of ["QUOTE", "BILL", "CREDIT_NOTE"]) expect(observacaoDoRateio({ type, projectId: "p1", lines: [repartida] }), type).toBe("");
    expect(observacaoDoRateio({ type: "INVOICE", projectId: null, lines: [repartida] })).toBe("");
  });

  it("texto livre a outro preço e linha com preço mudado à mão (41,66 → 90,00) não são rateio", () => {
    expect(observacaoDoRateio({ type: "INVOICE", projectId: "p1", lines: [linha("Consultoria (1h00 × R$ 100,00/h)", 12_000)] })).toBe("");
    expect(observacaoDoRateio({ type: "INVOICE", projectId: "p1", lines: [{ ...repartida, unitPrice: 9_000 }] })).toBe("");
  });
});
