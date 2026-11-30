// Spec 08: banco, documentos e contabilidade (integração com o banco de teste).
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { createJournal } from "@/lib/servicos/razao";
import { postBankTransaction } from "@/lib/contabil/razao";
import { arquivarContaBancaria, editarContaBancaria, excluirContaBancaria, excluirLinhaExtrato, matchCandidates, reconcileCreate, reconcileAllByRule, reconcileByRule, reconcileMatch, reconcileView, transferirEntreContas } from "@/lib/servicos/banco";
import { listarRegras, moverRegra, salvarRegra } from "@/lib/servicos/regras-bancarias";
import { bankSummaries } from "@/lib/consultas";
import { buscarLinhasParaReclassificar, reclassificar } from "@/lib/servicos/reclassificar";
import { saveDocument } from "@/lib/servicos/documentos";
import { addDays } from "@/lib/contabil/datas";
import { gerarRecorrentes, salvarRecorrente } from "@/lib/servicos/lancamentos-recorrentes";
import { confirmarLancamentos, previaLancamentos } from "@/lib/servicos/importar-lancamentos";
import { alterarContasEmMassa, confirmarPlano, excluirConta, previaPlano } from "@/lib/servicos/plano-de-contas";

const criados: { id: string; accountId: string }[] = [];

// Os bancos criados aqui saem no fim: outros arquivos contam as contas bancárias do seed mínimo.
afterAll(async () => {
  const contas = criados.map((b) => b.accountId);
  const bancos = criados.map((b) => b.id);
  const journals = (await prisma.journalLine.findMany({ where: { accountId: { in: contas } }, select: { journalId: true } })).map((l) => l.journalId);
  await prisma.statementLine.deleteMany({ where: { OR: [{ bankAccountId: { in: bancos } }, { journalId: { in: journals } }] } });
  await prisma.journal.deleteMany({ where: { id: { in: journals } } });
  await prisma.bankRule.deleteMany({ where: { OR: [{ bankAccountId: { in: bancos } }, { transferBankAccountId: { in: bancos } }] } });
  await prisma.bankAccount.deleteMany({ where: { id: { in: bancos } } });
  await prisma.account.deleteMany({ where: { id: { in: contas } } });
  await prisma.$disconnect();
});

let seq = 0;
/** Conta bancária nova, isolada dos outros testes. */
async function novoBanco(nome = "Banco Teste") {
  seq++;
  const code = `1.1.9${seq}`;
  const a = await prisma.account.create({ data: { code, name: `${nome} ${seq}`, type: "BANK", bankAccount: { create: { bankName: "Banco", agency: "0001", number: `${seq}` } } }, include: { bankAccount: true } });
  criados.push({ id: a.bankAccount!.id, accountId: a.id });
  return a.bankAccount!;
}

async function despesa() {
  return prisma.account.findFirstOrThrow({ where: { type: "EXPENSE", systemKey: null, archived: false } });
}

describe("contas bancárias: editar, excluir e arquivar [C03]", () => {
  it("edita nome, banco, agência e número", async () => {
    const b = await novoBanco();
    await editarContaBancaria(b.id, { name: "Conta Nova", bankName: "Banco Sul", agency: "1234", number: "98765-0" });
    const depois = await prisma.bankAccount.findUniqueOrThrow({ where: { id: b.id }, include: { account: true } });
    expect(depois).toMatchObject({ bankName: "Banco Sul", agency: "1234", number: "98765-0", account: { name: "Conta Nova" } });
    expect(await prisma.auditLog.count({ where: { entity: "BankAccount", entityId: b.id, action: "UPDATE" } })).toBe(1);
  });

  it("exclui conta sem movimento", async () => {
    const b = await novoBanco();
    await excluirContaBancaria(b.id);
    expect(await prisma.bankAccount.count({ where: { id: b.id } })).toBe(0);
    expect(await prisma.account.count({ where: { id: b.accountId } })).toBe(0);
  });

  it("conta com movimento não exclui; arquivar tira da lista e mantém o saldo no razão", async () => {
    const b = await novoBanco();
    const acc = await despesa();
    await prisma.$transaction((tx) =>
      createJournal(tx, { date: today(), narration: "Tarifa", sourceType: "BANK", lines: postBankTransaction({ amount: -1_000, bankAccountId: b.accountId, accountId: acc.id, description: "Tarifa" }) }),
    );
    await expect(excluirContaBancaria(b.id)).rejects.toThrow("Esta conta tem movimento");
    const comLinha = await novoBanco();
    await prisma.statementLine.create({ data: { bankAccountId: comLinha.id, date: today(), payee: "X", amount: 100 } });
    await expect(excluirContaBancaria(comLinha.id)).rejects.toThrow("Esta conta tem movimento");

    await arquivarContaBancaria(b.id);
    expect((await bankSummaries()).map((x) => x.id)).not.toContain(b.id);
    const saldo = await prisma.journalLine.aggregate({ where: { accountId: b.accountId, journal: { status: "POSTED" } }, _sum: { credit: true } });
    expect(saldo._sum.credit).toBe(1_000);
    await arquivarContaBancaria(b.id);
    expect((await bankSummaries()).map((x) => x.id)).toContain(b.id);
  });
});

describe("linha do extrato: excluir [C05, X29]", () => {
  it("exclui só linha não conciliada e guarda a linha inteira na auditoria", async () => {
    const b = await novoBanco();
    const acc = await despesa();
    const linha = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Tarifa avulsa", reference: "TAR1", amount: -1_590 } });
    await excluirLinhaExtrato(linha.id);
    expect(await prisma.statementLine.count({ where: { id: linha.id } })).toBe(0);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "StatementLine", entityId: linha.id, action: "DELETE" } });
    expect(JSON.parse(log.before!)).toMatchObject({ payee: "Tarifa avulsa", reference: "TAR1", amount: -1_590, bankAccountId: b.id });

    const conciliada = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Tarifa", amount: -500 } });
    await reconcileCreate(conciliada.id, { accountId: acc.id, description: "Tarifa" });
    await expect(excluirLinhaExtrato(conciliada.id)).rejects.toThrow("Desfaça a conciliação antes de excluir a linha.");
  });
});

describe("transferência entre contas [C08]", () => {
  it("lança a transferência e vira candidato de conciliação nas duas contas", async () => {
    const de = await novoBanco("Origem");
    const para = await novoBanco("Destino");
    const j = await transferirEntreContas({ fromBankId: de.id, toBankId: para.id, date: today(), amount: 25_000, reference: "TED 123" });
    const linhas = await prisma.journalLine.findMany({ where: { journalId: j.id } });
    expect(linhas.find((l) => l.accountId === de.accountId)).toMatchObject({ credit: 25_000 });
    expect(linhas.find((l) => l.accountId === para.accountId)).toMatchObject({ debit: 25_000 });

    expect((await matchCandidates(de.id)).find((c) => c.id === j.id)).toMatchObject({ kind: "TRANSACTION", amount: -25_000 });
    expect((await matchCandidates(para.id)).find((c) => c.id === j.id)).toMatchObject({ kind: "TRANSACTION", amount: 25_000 });

    // Conciliar na origem não tira o candidato do destino.
    const saida = await prisma.statementLine.create({ data: { bankAccountId: de.id, date: today(), payee: "TED enviada", amount: -25_000 } });
    await reconcileMatch(saida.id, "TRANSACTION", j.id, "Teste");
    expect((await matchCandidates(de.id)).find((c) => c.id === j.id)).toBeUndefined();
    expect((await matchCandidates(para.id)).find((c) => c.id === j.id)).toBeDefined();
    const entrada = await prisma.statementLine.create({ data: { bankAccountId: para.id, date: today(), payee: "TED recebida", amount: 25_000 } });
    await reconcileMatch(entrada.id, "TRANSACTION", j.id, "Teste");
    expect(await prisma.statementLine.count({ where: { journalId: j.id, status: "RECONCILED" } })).toBe(2);
  });

  it("recusa a mesma conta e valor zerado", async () => {
    const b = await novoBanco();
    await expect(transferirEntreContas({ fromBankId: b.id, toBankId: b.id, date: today(), amount: 100, reference: "" })).rejects.toThrow("Escolha contas diferentes.");
    const c = await novoBanco();
    await expect(transferirEntreContas({ fromBankId: b.id, toBankId: c.id, date: today(), amount: 0, reference: "" })).rejects.toThrow("Informe o valor.");
  });
});

describe("regras bancárias na conciliação [C09, X18]", () => {
  it("linha de tarifa bancária casa com a regra e concilia com 2 linhas de rateio", async () => {
    const b = await novoBanco();
    const [d1, d2] = await prisma.account.findMany({ where: { type: "EXPENSE", systemKey: null, archived: false }, orderBy: { code: "asc" }, take: 2 });
    const r = await salvarRegra({
      name: "Tarifas do banco",
      kind: "SPEND",
      bankAccountId: b.id,
      matchMode: "ALL",
      conditions: [{ campo: "descricao", op: "contem", valor: "tarifa" }],
      contactId: null,
      reference: "Tarifa {favorecido}",
      lines: [
        { accountId: d1.id, descricao: "Tarifa (70%)", percentual: 70 },
        { accountId: d2.id, descricao: "Tarifa (30%)", percentual: 30 },
      ],
      transferBankAccountId: null,
    });
    const linha = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Banco X", description: "TARIFA PACOTE", amount: -1_000 } });
    const outra = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Fornecedor", description: "Compra", amount: -5_000 } });

    const vista = await reconcileView(b.id);
    expect(vista.find((v) => v.line.id === linha.id)?.regra).toMatchObject({ id: r.id, name: "Tarifas do banco", linhas: [{ accountId: d1.id, valor: 700 }, { accountId: d2.id, valor: 300 }] });
    expect(vista.find((v) => v.line.id === outra.id)?.regra).toBeNull();

    await reconcileByRule(linha.id, r.id);
    const depois = await prisma.statementLine.findUniqueOrThrow({ where: { id: linha.id }, include: { journal: { include: { lines: true } } } });
    expect(depois.status).toBe("RECONCILED");
    expect(depois.journal?.narration).toBe("Tarifa Banco X");
    const ls = depois.journal!.lines;
    expect(ls.find((l) => l.accountId === d1.id)).toMatchObject({ debit: 700 });
    expect(ls.find((l) => l.accountId === d2.id)).toMatchObject({ debit: 300 });
    expect(ls.find((l) => l.accountId === b.accountId)).toMatchObject({ credit: 1_000 });
    expect(ls).toHaveLength(3);
  });

  it("OK para todas as sugestões de regra concilia só as linhas que casam", async () => {
    const b = await novoBanco();
    const d = await despesa();
    await salvarRegra({ name: "IOF", kind: "SPEND", bankAccountId: b.id, matchMode: "ANY", conditions: [{ campo: "favorecido", op: "comeca", valor: "iof" }], contactId: null, reference: "", lines: [{ accountId: d.id, descricao: "IOF", percentual: 100 }], transferBankAccountId: null });
    await prisma.statementLine.createMany({ data: [
      { bankAccountId: b.id, date: today(), payee: "IOF diário", amount: -12 },
      { bankAccountId: b.id, date: today(), payee: "IOF adicional", amount: -30 },
      { bankAccountId: b.id, date: today(), payee: "Cliente", amount: 9_000 },
    ] });
    const ids = (await prisma.statementLine.findMany({ where: { bankAccountId: b.id }, select: { id: true } })).map((l) => l.id);
    expect(await reconcileAllByRule(b.id, ids)).toEqual({ conciliadas: 2, jaConciliadas: 0 });
    expect(await prisma.statementLine.count({ where: { bankAccountId: b.id, status: "RECONCILED" } })).toBe(2);
  });

  it("cadastro: percentuais precisam fechar 100; ordem sobe e desce", async () => {
    const d = await despesa();
    const base = { kind: "SPEND" as const, bankAccountId: null, matchMode: "ALL" as const, conditions: [{ campo: "favorecido" as const, op: "contem" as const, valor: "x" }], contactId: null, reference: "", transferBankAccountId: null };
    await expect(salvarRegra({ ...base, name: "Errada", lines: [{ accountId: d.id, descricao: "", percentual: 90 }] })).rejects.toThrow("Os percentuais do rateio precisam somar 100%.");
    await expect(salvarRegra({ ...base, name: "Sem condição", conditions: [], lines: [{ accountId: d.id, descricao: "", percentual: 100 }] })).rejects.toThrow("Inclua pelo menos uma condição.");
    const a = await salvarRegra({ ...base, name: "A", lines: [{ accountId: d.id, descricao: "", percentual: 100 }] });
    const c = await salvarRegra({ ...base, name: "C", lines: [{ accountId: d.id, descricao: "", percentual: 100 }] });
    const ordem = async () => (await listarRegras()).map((r) => r.id).filter((id) => id === a.id || id === c.id);
    expect(await ordem()).toEqual([a.id, c.id]);
    await moverRegra(c.id, "subir");
    expect(await ordem()).toEqual([c.id, a.id]);
  });
});

describe("plano de contas: importar, excluir e ações em massa [C17, C18]", () => {
  const arquivo = (texto: string) => {
    const fd = new FormData();
    fd.set("arquivo", new File([texto], "plano.csv", { type: "text/csv" }));
    return fd;
  };

  it("prévia mostra erro de tipo em conta com movimento; confirmar cria e atualiza pelo código", async () => {
    const usada = await despesa();
    const nova = "codigo;nome;tipo;descricao;aliquota;mostrar em despesas\n6.9.91;Assinaturas;Despesa;Softwares;;sim\n";
    const erro = `${nova}${usada.code};${usada.name};Custo direto;;;não\n`;
    const lucros = await prisma.account.findFirstOrThrow({ where: { systemKey: "RETAINED" } });
    await prisma.$transaction((tx) =>
      createJournal(tx, { date: today(), narration: "Uso", sourceType: "MANUAL", lines: [
        { accountId: usada.id, debit: 100, credit: 0 },
        { accountId: lucros.id, debit: 0, credit: 100 },
      ] }),
    );
    const p = await previaPlano(arquivo(erro));
    expect(p.erros).toEqual([{ linha: 3, campo: "tipo", mensagem: "Conta com movimento não muda de tipo." }]);
    expect(await confirmarPlano(arquivo(erro))).toEqual({ error: "O arquivo tem 1 erro(s). Corrija e envie de novo." });

    const r = await confirmarPlano(arquivo(`${nova}${usada.code};Nome trocado;Despesa;;;não\n`));
    expect(r).toEqual({ ok: "1 conta(s) criada(s), 1 atualizada(s)." });
    expect(await prisma.account.findUniqueOrThrow({ where: { code: "6.9.91" } })).toMatchObject({ name: "Assinaturas", type: "EXPENSE", description: "Softwares", showInExpenses: true });
    expect((await prisma.account.findUniqueOrThrow({ where: { id: usada.id } })).name).toBe("Nome trocado");
  });

  it("exclui conta sem movimento e sem chave do sistema", async () => {
    const livre = await prisma.account.create({ data: { code: "6.9.50", name: "Sem uso", type: "EXPENSE" } });
    await excluirConta(livre.id);
    expect(await prisma.account.count({ where: { id: livre.id } })).toBe(0);
    const sistema = await prisma.account.findFirstOrThrow({ where: { systemKey: "AP" } });
    await expect(excluirConta(sistema.id)).rejects.toThrow("Contas do sistema não podem ser excluídas.");
    const usada = await prisma.journalLine.findFirstOrThrow({ include: { account: true }, where: { account: { systemKey: null, type: { not: "BANK" } } } });
    await expect(excluirConta(usada.accountId)).rejects.toThrow("A conta tem movimento: arquive em vez de excluir.");
  });

  it("seleção em massa: trocar alíquota padrão e arquivar", async () => {
    const a = await prisma.account.create({ data: { code: "6.9.60", name: "A", type: "EXPENSE" } });
    const b = await prisma.account.create({ data: { code: "6.9.61", name: "B", type: "EXPENSE" } });
    const ap = await prisma.account.findFirstOrThrow({ where: { systemKey: "AP" } });
    const taxa = await prisma.taxRate.findFirstOrThrow();
    expect(await alterarContasEmMassa([a.id, b.id], { taxRateId: taxa.id })).toBe(2);
    expect((await prisma.account.findMany({ where: { id: { in: [a.id, b.id] } } })).map((x) => x.taxRateId)).toEqual([taxa.id, taxa.id]);
    expect(await alterarContasEmMassa([a.id, b.id, ap.id], { arquivar: true })).toBe(2);
    expect((await prisma.account.findUniqueOrThrow({ where: { id: ap.id } })).archived).toBe(false);
    expect(await prisma.auditLog.count({ where: { entity: "Account", entityId: a.id } })).toBe(2);
  });
});

describe("lançamentos recorrentes [C23]", () => {
  const dia = (a: number, m: number, d: number) => new Date(Date.UTC(a, m - 1, d, 12));

  async function modelo(p: { inicio: Date; fim?: Date | null; autoPost: boolean; narration: string }) {
    const d = await despesa();
    const lucros = await prisma.account.findFirstOrThrow({ where: { systemKey: "RETAINED" } });
    return salvarRecorrente({
      narration: p.narration,
      frequency: "MENSAL",
      nextRunDate: p.inicio,
      endDate: p.fim ?? null,
      autoPost: p.autoPost,
      lines: [
        { accountId: d.id, debit: 50_000, credit: 0, description: "Aluguel" },
        { accountId: lucros.id, debit: 0, credit: 50_000, description: "Aluguel" },
      ],
    });
  }

  it("gera os períodos atrasados (um por mês), avança a próxima data e não duplica", async () => {
    const r = await modelo({ inicio: dia(2026, 1, 31), autoPost: true, narration: "Aluguel mensal" });
    expect((await gerarRecorrentes(dia(2026, 3, 31))).criados).toBe(3);
    const gerados = await prisma.journal.findMany({ where: { sourceId: r.id }, orderBy: { date: "asc" } });
    expect(gerados.map((j) => j.date.toISOString().slice(0, 10))).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    expect(gerados.every((j) => j.status === "POSTED" && j.sourceType === "MANUAL" && j.number)).toBe(true);
    expect((await prisma.recurringJournal.findUniqueOrThrow({ where: { id: r.id } })).nextRunDate.toISOString().slice(0, 10)).toBe("2026-04-30");

    expect((await gerarRecorrentes(dia(2026, 3, 31))).criados).toBe(0);
    expect(await prisma.journal.count({ where: { sourceId: r.id } })).toBe(3);
  });

  it("sem lançar automático gera rascunho; para na data final", async () => {
    const r = await modelo({ inicio: dia(2026, 5, 10), fim: dia(2026, 6, 10), autoPost: false, narration: "Seguro" });
    await gerarRecorrentes(dia(2026, 12, 1));
    const gerados = await prisma.journal.findMany({ where: { sourceId: r.id } });
    expect(gerados).toHaveLength(2);
    expect(gerados.every((j) => j.status === "DRAFT")).toBe(true);
    expect((await prisma.recurringJournal.findUniqueOrThrow({ where: { id: r.id } })).active).toBe(false);
  });

  it("modelo precisa fechar débito e crédito", async () => {
    const d = await despesa();
    await expect(salvarRecorrente({ narration: "Errado", frequency: "MENSAL", nextRunDate: dia(2026, 1, 1), endDate: null, autoPost: true, lines: [{ accountId: d.id, debit: 10, credit: 0, description: "" }] })).rejects.toThrow();
  });
});

describe("importar lançamentos [C24]", () => {
  const arquivo = (texto: string, modo: "rascunho" | "lancado") => {
    const fd = new FormData();
    fd.set("arquivo", new File([texto], "lancamentos.csv", { type: "text/csv" }));
    fd.set("modo", modo);
    return fd;
  };

  it("prévia aponta grupo que não fecha; confirmar grava cada grupo como um lançamento", async () => {
    const d = await despesa();
    const lucros = await prisma.account.findFirstOrThrow({ where: { systemKey: "RETAINED" } });
    const cab = "data;numero;historico;conta;debito;credito;contato;rastreio";
    const ruim = [cab, `10/11/2026;1;Provisão;${d.code};100,00;;;`, `10/11/2026;1;Provisão;${lucros.code};;90,00;;`].join("@").split("@").join(String.fromCharCode(10));
    const p = await previaLancamentos(arquivo(ruim, "rascunho"));
    expect(p.erros).toEqual([{ linha: 2, campo: "numero", mensagem: "O lançamento 1 não fecha: débito R$ 100,00, crédito R$ 90,00." }]);
    expect((await confirmarLancamentos(arquivo(ruim, "rascunho")))?.error).toBe("O arquivo tem 1 erro(s). Corrija e envie de novo.");

    const bom = [cab, `10/11/2026;A;Provisão férias;${d.code};100,00;;;`, `10/11/2026;A;Provisão férias;${lucros.code};;100,00;;`, `11/11/2026;B;Ajuste;${d.code};5,00;;;`, `11/11/2026;B;Ajuste;${lucros.code};;5,00;;`].join(String.fromCharCode(10));
    const antes = await prisma.journal.count({ where: { sourceType: "MANUAL" } });
    expect(await confirmarLancamentos(arquivo(bom, "lancado"))).toEqual({ ok: "2 lançamento(s) importado(s) como lançados." });
    const novos = await prisma.journal.findMany({ where: { sourceType: "MANUAL", narration: { in: ["Provisão férias", "Ajuste"] } }, include: { lines: true } });
    expect(novos).toHaveLength(2);
    expect(novos.every((j) => j.status === "POSTED" && j.number)).toBe(true);
    expect(await prisma.journal.count({ where: { sourceType: "MANUAL" } })).toBe(antes + 2);
  });
});

describe("localizar e reclassificar [C26]", () => {
  it("reclassificar 3 linhas (conta a pagar, manual e banco) muda o razão e grava 3 AuditLog", async () => {
    const [velha, nova] = await Promise.all([
      prisma.account.create({ data: { code: "6.9.70", name: "Conta velha", type: "EXPENSE" } }),
      prisma.account.create({ data: { code: "6.9.71", name: "Conta nova", type: "EXPENSE" } }),
    ]);
    const lucros = await prisma.account.findFirstOrThrow({ where: { systemKey: "RETAINED" } });
    const fornecedor = await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } });
    // 1) conta a pagar aprovada
    const docId = await saveDocument({ type: "BILL", contactId: fornecedor.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Material", quantity: 1, unitPrice: 3_000, accountId: velha.id }] }, "approve", "Teste");
    // 2) lançamento manual
    await prisma.$transaction((tx) => createJournal(tx, { date: today(), narration: "Ajuste", sourceType: "MANUAL", number: "LM-RECL", lines: [{ accountId: velha.id, debit: 700, credit: 0 }, { accountId: lucros.id, debit: 0, credit: 700 }] }));
    // 3) linha do extrato conciliada com "Criar"
    const b = await novoBanco();
    const st = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Loja", amount: -200 } });
    await reconcileCreate(st.id, { accountId: velha.id, description: "Compra" });

    const achadas = await buscarLinhasParaReclassificar({ accountId: velha.id });
    expect(achadas.map((l) => l.journal.sourceType).sort()).toEqual(["BANK", "BILL", "MANUAL"]);
    expect(await buscarLinhasParaReclassificar({ accountId: velha.id, origem: "manual" })).toHaveLength(1);

    const r = await reclassificar(achadas.map((l) => l.id), { accountId: nova.id });
    expect(r).toEqual({ alteradas: 3, recusadas: [] });

    const saldo = async (accountId: string) => (await prisma.journalLine.aggregate({ where: { accountId, journal: { status: "POSTED" } }, _sum: { debit: true } }))._sum.debit ?? 0;
    expect(await saldo(velha.id)).toBe(0);
    expect(await saldo(nova.id)).toBe(3_900);
    expect((await prisma.documentLine.findFirstOrThrow({ where: { documentId: docId } })).accountId).toBe(nova.id);
    const conciliada = await prisma.statementLine.findUniqueOrThrow({ where: { id: st.id }, include: { journal: { include: { lines: true } } } });
    expect(conciliada.status).toBe("RECONCILED");
    expect(conciliada.journal?.status).toBe("POSTED");
    expect(conciliada.journal?.lines.some((l) => l.accountId === nova.id)).toBe(true);
    const logs = await prisma.auditLog.findMany({ where: { action: "RECLASSIFY", entityId: { in: achadas.map((l) => l.id) } } });
    expect(logs).toHaveLength(3);
    expect(logs.every((l) => l.summary.startsWith("Reclassificado") && JSON.parse(l.before!).accountId === velha.id && JSON.parse(l.after!).accountId === nova.id)).toBe(true);
  });

  it("data bloqueada é recusada por linha e o resto muda", async () => {
    const [velha, nova] = await Promise.all([
      prisma.account.create({ data: { code: "6.9.80", name: "Antes", type: "EXPENSE" } }),
      prisma.account.create({ data: { code: "6.9.81", name: "Depois", type: "EXPENSE" } }),
    ]);
    const lucros = await prisma.account.findFirstOrThrow({ where: { systemKey: "RETAINED" } });
    const antiga = addDays(today(), -400);
    const lanc = (date: Date, n: string) => prisma.$transaction((tx) => createJournal(tx, { date, narration: n, sourceType: "MANUAL", lines: [{ accountId: velha.id, debit: 100, credit: 0 }, { accountId: lucros.id, debit: 0, credit: 100 }] }));
    await lanc(antiga, "Antigo");
    await lanc(today(), "Atual");
    const empresa = await prisma.company.findFirstOrThrow();
    await prisma.company.update({ where: { id: empresa.id }, data: { hardLockDate: addDays(today(), -30) } });
    try {
      const linhas = await buscarLinhasParaReclassificar({ accountId: velha.id });
      const r = await reclassificar(linhas.map((l) => l.id), { accountId: nova.id });
      expect(r.alteradas).toBe(1);
      expect(r.recusadas).toHaveLength(1);
      expect(r.recusadas[0].motivo).toMatch(/Período bloqueado/);
      expect((await prisma.journal.findFirstOrThrow({ where: { narration: "Antigo" } })).status).toBe("POSTED");
    } finally {
      await prisma.company.update({ where: { id: empresa.id }, data: { hardLockDate: null } });
    }
  });

  it("linha de controle (banco, fornecedores) não é reclassificada", async () => {
    const ap = await prisma.account.findFirstOrThrow({ where: { systemKey: "AP" } });
    const nova = await prisma.account.findFirstOrThrow({ where: { code: "6.9.71" } });
    const linha = await prisma.journalLine.findFirstOrThrow({ where: { accountId: ap.id, journal: { status: "POSTED" } } });
    const r = await reclassificar([linha.id], { accountId: nova.id });
    expect(r).toEqual({ alteradas: 0, recusadas: [{ lineId: linha.id, motivo: "Linha de controle (banco, clientes, fornecedores ou impostos) não é reclassificada." }] });
  });
});
