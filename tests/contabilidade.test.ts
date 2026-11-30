// Spec 08: lógica pura de banco e contabilidade.
import { describe, expect, it } from "vitest";
import { filtroMovimento, lerFiltroMovimento, LOTE_CONCILIADO } from "@/lib/contabil/movimento";
import { mensagemParaAnexos, partesAnexo } from "@/lib/documentos/email-entrada";
import { lerTipoConta, validarContaImportada, type ContaImportada, type ContextoPlano } from "@/lib/contabil/plano-de-contas";
import { agruparLancamentos, filtroLancamentos, validarLinhaLancamento, type ContextoLancamentos, type LinhaLancamento } from "@/lib/contabil/lancamentos";
import { proximaData } from "@/lib/contabil/recorrencia";
import { rotinasContabilidade } from "@/lib/servicos/rotinas-contabilidade";
import { aplicarRegras, ratear, regraCasa, RegraInvalida, type LinhaExtratoRegra, type RegraBancaria } from "@/lib/contabil/regras-bancarias";

describe("movimento da conta: filtros [C05, C12]", () => {
  it("lê os filtros da URL e ignora valores inválidos", () => {
    expect(lerFiltroMovimento({ q: " tarifa ", de: "2026-11-01", ate: "2026-11-30", min: "10,00", max: "1.000,00", situacao: "conciliada", tipo: "saida" })).toEqual({
      q: "tarifa",
      de: new Date(Date.UTC(2026, 10, 1, 12)),
      ate: new Date(Date.UTC(2026, 10, 30, 12)),
      min: 1_000,
      max: 100_000,
      situacao: "conciliada",
      tipo: "saida",
    });
    expect(lerFiltroMovimento({ de: "ontem", min: "abc", situacao: "x", tipo: "y" })).toEqual({ q: "", de: null, ate: null, min: null, max: null, situacao: "", tipo: "" });
  });

  it("sem filtro: só lançamentos efetivados da conta", () => {
    expect(filtroMovimento("acc1", lerFiltroMovimento({}))).toEqual({ accountId: "acc1", journal: { status: "POSTED" } });
  });

  it("texto procura no histórico, número, contato e documento; período, valor, situação e tipo", () => {
    const w = filtroMovimento("acc1", lerFiltroMovimento({ q: "Luz", de: "2026-11-01", ate: "2026-11-30", min: "10", max: "20", situacao: "nao-conciliada", tipo: "entrada" }));
    expect(w).toEqual({
      accountId: "acc1",
      journal: {
        status: "POSTED",
        date: { gte: new Date(Date.UTC(2026, 10, 1, 12)), lte: new Date(Date.UTC(2026, 10, 30, 12)) },
        statementLines: { none: {} },
        NOT: LOTE_CONCILIADO, // spec 07: pagamento de lote conciliado pelo lote inteiro
      },
      AND: [
        {
          OR: [
            { description: { contains: "Luz" } },
            { journal: { narration: { contains: "Luz" } } },
            { journal: { number: { contains: "Luz" } } },
            { contact: { name: { contains: "Luz" } } },
            { journal: { payment: { document: { number: { contains: "Luz" } } } } },
            { journal: { statementLines: { some: { OR: [{ payee: { contains: "Luz" } }, { reference: { contains: "Luz" } }] } } } },
          ],
        },
        { debit: { gte: 1_000, lte: 2_000 } },
      ],
    });
  });

  it("saída filtra pelo crédito no banco; conciliada exige linha do extrato", () => {
    const w = filtroMovimento("acc1", lerFiltroMovimento({ min: "5", tipo: "saida", situacao: "conciliada" }));
    expect(w).toEqual({ accountId: "acc1", journal: { status: "POSTED", OR: [{ statementLines: { some: {} } }, LOTE_CONCILIADO] }, AND: [{ credit: { gte: 500 } }] });
  });

  it("valor sem tipo vale para entrada ou saída", () => {
    const w = filtroMovimento("acc1", lerFiltroMovimento({ max: "5" }));
    expect(w.AND).toEqual([{ OR: [{ debit: { gt: 0, lte: 500 } }, { credit: { gt: 0, lte: 500 } }] }]);
  });
});

const regra = (p: Partial<RegraBancaria>): RegraBancaria => ({
  id: "r1",
  name: "Regra",
  kind: "SPEND",
  bankAccountId: null,
  matchMode: "ALL",
  conditions: [],
  contactId: null,
  reference: "",
  lines: [{ accountId: "desp", descricao: "", percentual: 100 }],
  transferBankAccountId: null,
  position: 1,
  active: true,
  ...p,
});
const linha = (p: Partial<LinhaExtratoRegra>): LinhaExtratoRegra => ({ bankAccountId: "b1", payee: "Banco Horizonte", description: "Tarifa pacote serviços", reference: "TAR-11", amount: -3_590, ...p });

describe("regras bancárias: regraCasa [X18]", () => {
  it("texto sem acento e sem diferença de maiúsculas", () => {
    const r = regra({ conditions: [{ campo: "descricao", op: "contem", valor: "SERVICOS" }] });
    expect(regraCasa(linha({}), r)).toBe(true);
    expect(regraCasa(linha({ description: "Outra coisa" }), r)).toBe(false);
    expect(regraCasa(linha({}), regra({ conditions: [{ campo: "favorecido", op: "igual", valor: "banco horizonte" }] }))).toBe(true);
    expect(regraCasa(linha({}), regra({ conditions: [{ campo: "referencia", op: "comeca", valor: "tar" }] }))).toBe(true);
    expect(regraCasa(linha({}), regra({ conditions: [{ campo: "referencia", op: "comeca", valor: "11" }] }))).toBe(false);
  });

  it("valor em módulo; maior, menor, igual e entre inclusivo", () => {
    const casa = (op: "maior" | "menor" | "igual" | "entre", valor: string, valor2?: string) => regraCasa(linha({}), regra({ conditions: [{ campo: "valor", op, valor, valor2 }] }));
    expect(casa("igual", "35,90")).toBe(true);
    expect(casa("maior", "35,00")).toBe(true);
    expect(casa("maior", "35,90")).toBe(false);
    expect(casa("menor", "36")).toBe(true);
    expect(casa("entre", "35,90", "40")).toBe(true);
    expect(casa("entre", "30", "35,90")).toBe(true);
    expect(casa("entre", "36", "40")).toBe(false);
  });

  it("todas ou qualquer", () => {
    const conditions = [
      { campo: "favorecido" as const, op: "contem" as const, valor: "horizonte" },
      { campo: "valor" as const, op: "maior" as const, valor: "100" },
    ];
    expect(regraCasa(linha({}), regra({ conditions, matchMode: "ALL" }))).toBe(false);
    expect(regraCasa(linha({}), regra({ conditions, matchMode: "ANY" }))).toBe(true);
  });

  it("SPEND só saída, RECEIVE só entrada; conta específica ou todas; regra sem condição não casa", () => {
    const conditions = [{ campo: "favorecido" as const, op: "contem" as const, valor: "horizonte" }];
    expect(regraCasa(linha({ amount: 3_590 }), regra({ conditions, kind: "SPEND" }))).toBe(false);
    expect(regraCasa(linha({ amount: 3_590 }), regra({ conditions, kind: "RECEIVE" }))).toBe(true);
    expect(regraCasa(linha({}), regra({ conditions, kind: "RECEIVE" }))).toBe(false);
    expect(regraCasa(linha({}), regra({ conditions, kind: "TRANSFER" }))).toBe(true);
    expect(regraCasa(linha({}), regra({ conditions, bankAccountId: "b2" }))).toBe(false);
    expect(regraCasa(linha({}), regra({ conditions, bankAccountId: "b1" }))).toBe(true);
    expect(regraCasa(linha({}), regra({ conditions: [] }))).toBe(false);
  });
});

describe("regras bancárias: ratear [X18]", () => {
  const v = (valor: number, linhas: { fixo?: number | null; percentual?: number | null }[]) => ratear(valor, linhas.map((l) => ({ accountId: "a", descricao: "", ...l }))).map((l) => l.valor);

  it("fixos primeiro, o resto pelos percentuais, arredondamento na última", () => {
    expect(v(10_000, [{ percentual: 60 }, { fixo: 2_500 }, { percentual: 40 }])).toEqual([4_500, 2_500, 3_000]);
    expect(v(1_000, [{ percentual: 33.33 }, { percentual: 33.33 }, { percentual: 33.34 }])).toEqual([333, 333, 334]);
    expect(v(1_001, [{ percentual: 50 }, { percentual: 50 }])).toEqual([501, 500]);
    expect(v(3_590, [{ percentual: 100 }])).toEqual([3_590]);
  });

  it("a soma é sempre o valor", () => {
    for (const valor of [1, 7, 99, 1_234_567]) expect(v(valor, [{ percentual: 12.5 }, { percentual: 37.5 }, { percentual: 50 }]).reduce((a, b) => a + b, 0)).toBe(valor);
  });

  it("percentuais que não somam 100 e fixos maiores que o valor são erro de cadastro", () => {
    expect(() => v(1_000, [{ percentual: 50 }, { percentual: 40 }])).toThrow(RegraInvalida);
    expect(() => v(1_000, [{ percentual: 50 }, { percentual: 40 }])).toThrow("Os percentuais do rateio precisam somar 100%.");
    expect(() => v(1_000, [{ fixo: 1_500 }, { percentual: 100 }])).toThrow("Os valores fixos passam do valor da linha do extrato.");
    expect(() => v(1_000, [{ fixo: 400 }])).toThrow("O rateio não fecha com o valor da linha do extrato.");
    expect(v(1_000, [{ fixo: 400 }, { fixo: 600 }])).toEqual([400, 600]);
  });
});

describe("regras bancárias: aplicarRegras [X18]", () => {
  const conditions = [{ campo: "favorecido" as const, op: "contem" as const, valor: "horizonte" }];
  it("primeira regra ativa por posição que casa", () => {
    const regras = [regra({ id: "c", position: 3, conditions }), regra({ id: "a", position: 1, conditions, active: false }), regra({ id: "b", position: 2, conditions }), regra({ id: "x", position: 0, conditions: [{ campo: "favorecido", op: "igual", valor: "outro" }] })];
    expect(aplicarRegras(linha({}), regras)?.id).toBe("b");
    expect(aplicarRegras(linha({ payee: "Fulano" }), regras)).toBeNull();
  });
});

describe("caixa de documentos por e-mail [X19]", () => {
  const bytes = (n: number) => new Uint8Array(n);

  it("mensagem vira anexos da caixa com remetente e assunto na descrição", () => {
    const r = mensagemParaAnexos({
      de: "Fornecedor X <cobranca@fornecedor.com>",
      assunto: "Boleto de novembro",
      anexos: [
        { nome: "boleto.pdf", bytes: bytes(100) },
        { nome: "nota.XML", bytes: bytes(50) },
      ],
    });
    expect(r.arquivos).toEqual([
      { nome: "boleto.pdf", bytes: bytes(100), descricao: "De: Fornecedor X <cobranca@fornecedor.com> · Assunto: Boleto de novembro" },
      { nome: "nota.XML", bytes: bytes(50), descricao: "De: Fornecedor X <cobranca@fornecedor.com> · Assunto: Boleto de novembro" },
    ]);
    expect(r.ignorados).toEqual([]);
  });

  it("ignora tipo não permitido, arquivo vazio e maior que 10 MB", () => {
    const r = mensagemParaAnexos({
      de: "a@b.com",
      assunto: "",
      anexos: [
        { nome: "virus.exe", bytes: bytes(10) },
        { nome: "vazio.pdf", bytes: bytes(0) },
        { nome: "grande.pdf", bytes: bytes(10 * 1024 * 1024 + 1) },
        { nome: "ok.png", bytes: bytes(10) },
      ],
    });
    expect(r.arquivos.map((a) => a.nome)).toEqual(["ok.png"]);
    expect(r.arquivos[0].descricao).toBe("De: a@b.com · Assunto: (sem assunto)");
    expect(r.ignorados).toEqual(["virus.exe", "vazio.pdf", "grande.pdf"]);
  });

  it("acha as partes de anexo na estrutura da mensagem (IMAP)", () => {
    const estrutura = {
      type: "multipart/mixed",
      childNodes: [
        { part: "1", type: "multipart/alternative", childNodes: [{ part: "1.1", type: "text/plain" }, { part: "1.2", type: "text/html" }] },
        { part: "2", type: "application/pdf", disposition: "attachment", dispositionParameters: { filename: "boleto.pdf" }, size: 1200 },
        { part: "3", type: "image/png", disposition: "inline", parameters: { name: "logo.png" }, size: 300 },
        { part: "4", type: "application/xml", parameters: { name: "nfe.xml" }, size: 900 },
      ],
    };
    expect(partesAnexo(estrutura)).toEqual([
      { part: "2", nome: "boleto.pdf" },
      { part: "4", nome: "nfe.xml" },
    ]);
  });
});

describe("plano de contas: importação [C17]", () => {
  const ctx: ContextoPlano = {
    contas: new Map([
      ["6.1.01", { type: "EXPENSE", comMovimento: true, sistema: false }],
      ["6.1.02", { type: "EXPENSE", comMovimento: false, sistema: false }],
      ["2.1.01", { type: "CURRENT_LIABILITY", comMovimento: false, sistema: true }],
    ]),
    aliquotas: new Map([["servicos", "tax1"]]),
  };
  const conta = (p: Partial<ContaImportada>): ContaImportada => ({ codigo: "6.1.50", nome: "Nova", tipo: "Despesa", descricao: "", aliquota: "", despesas: false, ...p });

  it("tipo pelo nome em português ou pelo código", () => {
    expect(lerTipoConta("Despesa")).toBe("EXPENSE");
    expect(lerTipoConta("passivo não circulante")).toBe("LONG_TERM_LIABILITY");
    expect(lerTipoConta("EXPENSE")).toBe("EXPENSE");
    expect(lerTipoConta("qualquer")).toBeNull();
  });

  it("linha válida", () => {
    expect(validarContaImportada(conta({ aliquota: "Serviços" }), ctx, [])).toEqual([]);
    expect(validarContaImportada(conta({ codigo: "6.1.02", tipo: "Custo direto" }), ctx, [])).toEqual([]);
  });

  it("erros por campo", () => {
    expect(validarContaImportada(conta({ codigo: "6-1" }), ctx, [])).toEqual([{ campo: "codigo", mensagem: "Código no formato 6.1.20." }]);
    expect(validarContaImportada(conta({ tipo: "Outro" }), ctx, [])).toEqual([{ campo: "tipo", mensagem: "Tipo desconhecido: Outro." }]);
    expect(validarContaImportada(conta({ tipo: "Banco" }), ctx, [])).toEqual([{ campo: "tipo", mensagem: "Contas bancárias são criadas em Contas bancárias." }]);
    expect(validarContaImportada(conta({ aliquota: "ICMS 99" }), ctx, [])).toEqual([{ campo: "aliquota", mensagem: "Alíquota não encontrada: ICMS 99." }]);
    expect(validarContaImportada(conta({}), ctx, [conta({})])).toEqual([{ campo: "codigo", mensagem: "Código repetido no arquivo." }]);
  });

  it("conta com movimento ou do sistema não muda de tipo", () => {
    expect(validarContaImportada(conta({ codigo: "6.1.01", tipo: "Custo direto" }), ctx, [])).toEqual([{ campo: "tipo", mensagem: "Conta com movimento não muda de tipo." }]);
    expect(validarContaImportada(conta({ codigo: "6.1.01", tipo: "Despesa" }), ctx, [])).toEqual([]);
    expect(validarContaImportada(conta({ codigo: "2.1.01", tipo: "Despesa" }), ctx, [])).toEqual([{ campo: "tipo", mensagem: "Conta do sistema não muda de tipo." }]);
  });
});

describe("lançamentos manuais: busca e período [C25]", () => {
  it("sem filtro: manuais do status da aba", () => {
    expect(filtroLancamentos({}, "POSTED")).toEqual({ sourceType: "MANUAL", status: "POSTED" });
    expect(filtroLancamentos({}, undefined)).toEqual({ sourceType: "MANUAL", status: undefined });
  });

  it("busca no número, histórico e conta (código ou nome); período inclusivo", () => {
    expect(filtroLancamentos({ q: " 6.1 ", de: "2026-01-01", ate: "31/01/2026" }, undefined)).toEqual({
      sourceType: "MANUAL",
      status: undefined,
      date: { gte: new Date(Date.UTC(2026, 0, 1, 12)), lte: new Date(Date.UTC(2026, 0, 31, 12)) },
      OR: [
        { number: { contains: "6.1" } },
        { narration: { contains: "6.1" } },
        { lines: { some: { description: { contains: "6.1" } } } },
        { lines: { some: { account: { code: { startsWith: "6.1" } } } } },
        { lines: { some: { account: { name: { contains: "6.1" } } } } },
      ],
    });
  });

  it("data inválida é ignorada", () => {
    expect(filtroLancamentos({ de: "x" }, "DRAFT")).toEqual({ sourceType: "MANUAL", status: "DRAFT" });
  });
});

describe("recorrência: proximaData [C23]", () => {
  const dt = (s: string) => {
    const [d, m, a] = s.split("/").map(Number);
    return new Date(Date.UTC(a, m - 1, d, 12));
  };
  const prox = (s: string, f: Parameters<typeof proximaData>[1]) => proximaData(dt(s), f).toISOString().slice(0, 10);

  it("mesmo dia no próximo período", () => {
    expect(prox("10/01/2026", "SEMANAL")).toBe("2026-01-17");
    expect(prox("15/01/2026", "MENSAL")).toBe("2026-02-15");
    expect(prox("15/01/2026", "BIMESTRAL")).toBe("2026-03-15");
    expect(prox("15/01/2026", "TRIMESTRAL")).toBe("2026-04-15");
    expect(prox("15/01/2026", "SEMESTRAL")).toBe("2026-07-15");
    expect(prox("15/01/2026", "ANUAL")).toBe("2027-01-15");
  });

  it("fim de mês: 31/01 → 28/02 (ou 29) → 31/03", () => {
    expect(prox("31/01/2026", "MENSAL")).toBe("2026-02-28");
    expect(prox("28/02/2026", "MENSAL")).toBe("2026-03-31");
    expect(prox("31/01/2028", "MENSAL")).toBe("2028-02-29");
    expect(prox("30/04/2026", "MENSAL")).toBe("2026-05-31");
    expect(prox("29/02/2028", "ANUAL")).toBe("2029-02-28");
    expect(prox("31/08/2026", "SEMESTRAL")).toBe("2027-02-28");
  });

  it("fica ao meio-dia UTC e recusa frequência desconhecida", () => {
    expect(proximaData(dt("15/01/2026"), "MENSAL").getUTCHours()).toBe(12);
    expect(() => proximaData(dt("15/01/2026"), "DIARIA" as never)).toThrow("Frequência desconhecida: DIARIA.");
  });
});

describe("rotinas da spec 08 na agenda", () => {
  it("lançamentos recorrentes sempre; e-mail de entrada só com IMAP_URL", () => {
    expect(rotinasContabilidade({}).map((r) => r.chave)).toEqual(["lancamentos:recorrentes"]);
    expect(rotinasContabilidade({ IMAP_URL: "imaps://u:s@h/INBOX" }).map((r) => r.chave)).toEqual(["lancamentos:recorrentes", "documentos:email"]);
  });
});

describe("importar lançamentos: validação e agrupamento [C24]", () => {
  const ctx: ContextoLancamentos = {
    contas: new Map([["6.1.01", "desp"], ["1.1.01", "banco"]]),
    contatos: new Map([["fornecedor x", "c1"]]),
    rastreio: new Map([["sao paulo", { id: "o1", posicao: 1 }], ["comercial", { id: "o2", posicao: 2 }]]),
  };
  const d = new Date(Date.UTC(2026, 10, 10, 12));
  const l = (p: Partial<LinhaLancamento>): LinhaLancamento => ({ linha: 2, data: d, numero: "1", historico: "Aluguel", conta: "6.1.01", debito: 100, credito: null, contato: "", rastreio: "", ...p });

  it("linha válida com contato e rastreio pelo nome, sem acento e sem caixa", () => {
    expect(validarLinhaLancamento(l({ contato: "Fornecedor X", rastreio: "São Paulo" }), ctx)).toEqual([]);
  });

  it("erros da linha", () => {
    expect(validarLinhaLancamento(l({ conta: "9.9" }), ctx)).toEqual([{ campo: "conta", mensagem: "Conta não encontrada: 9.9." }]);
    expect(validarLinhaLancamento(l({ debito: 100, credito: 100 }), ctx)).toEqual([{ campo: "debito", mensagem: "Informe débito ou crédito, não os dois." }]);
    expect(validarLinhaLancamento(l({ debito: null, credito: null }), ctx)).toEqual([{ campo: "debito", mensagem: "Informe o débito ou o crédito." }]);
    expect(validarLinhaLancamento(l({ debito: -5 }), ctx)).toEqual([{ campo: "debito", mensagem: "Valores não podem ser negativos." }]);
    expect(validarLinhaLancamento(l({ contato: "Ninguém" }), ctx)).toEqual([{ campo: "contato", mensagem: "Contato não encontrado: Ninguém." }]);
    expect(validarLinhaLancamento(l({ rastreio: "Outro" }), ctx)).toEqual([{ campo: "rastreio", mensagem: "Opção de rastreio não encontrada: Outro." }]);
  });

  it("agrupa pelo número; grupo que não fecha é erro", () => {
    const r = agruparLancamentos([
      l({ linha: 2, numero: "A", debito: 100 }),
      l({ linha: 3, numero: "B", debito: 50 }),
      l({ linha: 4, numero: "A", conta: "1.1.01", debito: null, credito: 100 }),
      l({ linha: 5, numero: "B", conta: "1.1.01", debito: null, credito: 40 }),
    ]);
    expect(r.grupos.map((g) => [g.numero, g.linhas.map((x) => x.linha)])).toEqual([["A", [2, 4]]]);
    expect(r.erros).toEqual([{ linha: 3, campo: "numero", mensagem: "O lançamento B não fecha: débito R$ 0,50, crédito R$ 0,40." }]);
  });

  it("grupo com datas diferentes ou com uma linha só é erro", () => {
    const r = agruparLancamentos([
      l({ linha: 2, numero: "C" }),
      l({ linha: 3, numero: "C", conta: "1.1.01", debito: null, credito: 100, data: new Date(Date.UTC(2026, 10, 11, 12)) }),
      l({ linha: 4, numero: "D" }),
    ]);
    expect(r.grupos).toEqual([]);
    expect(r.erros).toEqual([
      { linha: 2, campo: "data", mensagem: "O lançamento C tem datas diferentes." },
      { linha: 4, campo: "numero", mensagem: "O lançamento D precisa de pelo menos duas linhas." },
    ]);
  });
});
