import { prisma, type Tx } from "@/lib/db";
import { registrar } from "@/lib/auditoria";
import { postBankTransaction, postTransfer } from "@/lib/contabil/razao";
import { suggestMatches, parseStatement, separarNovas, type MatchCandidate } from "@/lib/contabil/conciliacao";
import { computeLine, type TaxRateInput } from "@/lib/contabil/totais";
import { createJournal, systemAccounts, voidJournals } from "./razao";
import { recordPayment, loadTaxRates } from "./documentos";
import { aplicarRegras, lancamentoDoRateio, montarReferencia, ratear, type RegraBancaria } from "@/lib/contabil/regras-bancarias";
import { listarRegras } from "./regras-bancarias";
import { proximoCodigoBancario } from "@/lib/contabil/contas-bancarias";
import { LIMITES, caber } from "@/lib/limites";

/** Candidatos para conciliar uma linha: documentos em aberto e lançamentos do banco ainda não conciliados. */
export async function matchCandidates(bankAccountId: string): Promise<MatchCandidate[]> {
  const bank = await prisma.bankAccount.findUniqueOrThrow({ where: { id: bankAccountId } });
  const [docs, journals, lotes] = await Promise.all([
    prisma.document.findMany({ where: { status: "AUTHORISED", amountDue: { gt: 0 }, type: { in: ["INVOICE", "BILL", "CREDIT_NOTE"] } }, include: { contact: true } }),
    prisma.journal.findMany({
      // Sem linha do extrato desta conta: a transferência concilia uma vez em cada banco.
      // spec 07: pagamento de lote concilia pelo lote inteiro (candidato BATCH), não sozinho.
      where: { status: "POSTED", statementLines: { none: { bankAccountId } }, lines: { some: { accountId: bank.accountId } }, OR: [{ payment: { is: null } }, { payment: { is: { batchId: null } } }] },
      include: { lines: true },
    }),
    prisma.batchPayment.findMany({ where: { bankAccountId, status: { in: ["OPEN", "SENT"] }, statementLineId: null }, include: { _count: { select: { payments: true } } } }),
  ]);
  const out: MatchCandidate[] = docs.map((d) => ({
    kind: "DOCUMENT",
    id: d.id,
    date: d.dueDate ?? d.issueDate,
    contactName: d.contact.name,
    reference: `${d.number} ${d.reference}`.trim(),
    amount: d.type === "INVOICE" ? d.amountDue : -d.amountDue,
  }));
  for (const j of journals) {
    const net = j.lines.filter((l) => l.accountId === bank.accountId).reduce((s, l) => s + l.debit - l.credit, 0);
    if (!net) continue;
    out.push({ kind: "TRANSACTION", id: j.id, date: j.date, contactName: j.narration, reference: j.number ?? "", amount: net });
  }
  for (const l of lotes) out.push({ kind: "BATCH", id: l.id, date: l.date, contactName: `Pagamento em lote (${l._count.payments} contas)`, reference: `${l.number} ${l.reference}`.trim(), amount: -l.total });
  return out;
}

export async function reconcileView(bankAccountId: string) {
  const lines = await prisma.statementLine.findMany({ where: { bankAccountId, status: "UNRECONCILED" }, orderBy: [{ date: "asc" }, { id: "asc" }] });
  const [candidates, regras] = await Promise.all([matchCandidates(bankAccountId), listarRegras({ bankAccountId })]);
  return lines.map((l) => {
    const sugg = suggestMatches(l, candidates, 40);
    const sameSign = candidates.filter((c) => Math.sign(c.amount) === Math.sign(l.amount));
    const best = sugg[0] && sugg[0].score >= 60 ? sugg[0] : null;
    return { line: l, best, regra: best ? null : propostaDaRegra(l, regras), options: [...sugg, ...sameSign.filter((c) => !sugg.find((s) => s.id === c.id)).map((c) => ({ ...c, score: 0 }))].slice(0, 25) };
  });
}

/** Regra que casa com a linha e o rateio proposto (null quando nenhuma casa ou o cadastro não fecha). */
function propostaDaRegra(l: { bankAccountId: string; payee: string; description: string; reference: string; amount: number }, regras: RegraBancaria[]) {
  const r = aplicarRegras(l, regras);
  if (!r) return null;
  try {
    const linhas = r.kind === "TRANSFER" ? [] : ratear(Math.abs(l.amount), r.lines).map((x) => ({ accountId: x.accountId, descricao: x.descricao, valor: x.valor }));
    return { id: r.id, name: r.name, kind: r.kind, transferBankAccountId: r.transferBankAccountId, linhas };
  } catch {
    return null;
  }
}

/** A linha do extrato já foi conciliada (por outro clique, outra aba ou o "OK para todas"). */
export class LinhaJaConciliada extends Error {
  constructor() {
    super("Esta linha já foi conciliada.");
  }
}

/**
 * Marca a linha do extrato como conciliada com o lançamento, com auditoria. Grava só se a linha ainda
 * está pendente: o segundo clique (ou "OK para todas" junto com o manual) recebe erro e a transação
 * inteira volta, sem lançamento nem pagamento órfão.
 */
async function link(tx: Tx, lineId: string, journalId: string) {
  const before = await tx.statementLine.findUniqueOrThrow({ where: { id: lineId } });
  const pendente = await tx.statementLine.updateMany({ where: { id: lineId, status: "UNRECONCILED" }, data: { journalId, status: "RECONCILED" } });
  if (pendente.count !== 1) throw new LinhaJaConciliada();
  const after = await tx.statementLine.findUniqueOrThrow({ where: { id: lineId } });
  await registrar(tx, { entity: "StatementLine", entityId: lineId, action: "RECONCILE", before, after, summary: `Conciliado: ${after.payee}` });
}

/** Conciliar com documento (gera pagamento) ou com lançamento existente. */
export async function reconcileMatch(lineId: string, kind: "DOCUMENT" | "TRANSACTION" | "BATCH", targetId: string, userName: string) {
  const line = await prisma.statementLine.findUniqueOrThrow({ where: { id: lineId } });
  if (line.status === "RECONCILED") throw new LinhaJaConciliada();
  if (kind === "BATCH") {
    // spec 07 [X06]: a linha do extrato com o total do lote concilia todos os pagamentos do lote.
    // Tudo conferido e gravado na mesma transação, com gravação condicional: dois cliques não ligam
    // duas linhas ao mesmo lote.
    await prisma.$transaction(async (tx) => {
      const lote = await tx.batchPayment.findUniqueOrThrow({ where: { id: targetId }, include: { payments: { orderBy: { id: "asc" } } } });
      const linha = await tx.statementLine.findUniqueOrThrow({ where: { id: lineId } });
      if (linha.status === "RECONCILED") throw new LinhaJaConciliada();
      if (lote.status === "VOIDED" || lote.statementLineId || !lote.payments.length) throw new Error("Este lote não está disponível para conciliar.");
      if (lote.bankAccountId !== linha.bankAccountId) throw new Error("O lote é de outra conta bancária.");
      if (-lote.total !== linha.amount) throw new Error("O valor do extrato é diferente do total do lote.");
      const livre = await tx.batchPayment.updateMany({ where: { id: lote.id, statementLineId: null }, data: { statementLineId: linha.id } });
      if (livre.count !== 1) throw new Error("Este lote não está disponível para conciliar.");
      await link(tx, linha.id, lote.payments[0].journalId);
    });
    return;
  }
  if (kind === "TRANSACTION") {
    const j = await prisma.journal.findUniqueOrThrow({ where: { id: targetId }, include: { lines: true } });
    const bank = await prisma.bankAccount.findUniqueOrThrow({ where: { id: line.bankAccountId } });
    const net = j.lines.filter((l) => l.accountId === bank.accountId).reduce((s, l) => s + l.debit - l.credit, 0);
    if (net !== line.amount) throw new Error("O valor do lançamento é diferente do valor do extrato.");
    await prisma.$transaction((tx) => link(tx, line.id, j.id));
    return;
  }
  const doc = await prisma.document.findUniqueOrThrow({ where: { id: targetId } });
  const amount = Math.abs(line.amount);
  if ((doc.type === "INVOICE") !== line.amount > 0) throw new Error("Recebimentos só conciliam com faturas; pagamentos com contas a pagar.");
  if (amount > doc.amountDue) throw new Error("O valor do extrato é maior que o saldo devido do documento.");
  await prisma.$transaction(async (tx) => {
    const { journal } = await recordPayment({ documentId: doc.id, amount, date: line.date, bankAccountId: line.bankAccountId, reference: caber(line.reference || line.payee, LIMITES.referencia) }, userName, tx);
    await link(tx, line.id, journal.id);
  });
}

/** Criar: lança direto no banco contra uma conta (tarifas, receitas sem fatura...). */
export async function reconcileCreate(
  lineId: string,
  input: { accountId: string; contactId?: string | null; description: string; taxRateId?: string | null; tracking1Id?: string | null; tracking2Id?: string | null },
) {
  const line = await prisma.statementLine.findUniqueOrThrow({ where: { id: lineId }, include: { bankAccount: true } });
  if (line.status === "RECONCILED") throw new LinhaJaConciliada();
  if (!input.accountId) throw new Error("Escolha a conta (o quê).");
  const acc = await systemAccounts();
  let tax = 0;
  if (input.taxRateId) {
    const rates: TaxRateInput[] = await loadTaxRates();
    tax = computeLine({ quantity: 1, unitPrice: Math.abs(line.amount) }, "INCLUSIVE", rates.find((r) => r.id === input.taxRateId)).taxAmount;
  }
  await prisma.$transaction(async (tx) => {
    const j = await createJournal(tx, {
      date: line.date,
      narration: input.description || line.payee,
      sourceType: "BANK",
      sourceId: line.id,
      lines: postBankTransaction({
        amount: line.amount,
        bankAccountId: line.bankAccount.accountId,
        accountId: input.accountId,
        taxAmount: tax,
        taxAccountId: line.amount >= 0 ? acc.taxPayable : acc.taxRecoverable,
        contactId: input.contactId || null,
        description: input.description || line.payee,
        tracking1Id: input.tracking1Id || null,
        tracking2Id: input.tracking2Id || null,
      }),
    });
    await link(tx, line.id, j.id);
  });
}

/** Concilia pela regra (a indicada ou a primeira que casa): lança o rateio como "Criar" ou a transferência. */
export async function reconcileByRule(lineId: string, ruleId?: string) {
  const line = await prisma.statementLine.findUniqueOrThrow({ where: { id: lineId }, include: { bankAccount: true } });
  if (line.status === "RECONCILED") throw new LinhaJaConciliada();
  const regras = await listarRegras({ bankAccountId: line.bankAccountId });
  const r = ruleId ? regras.find((x) => x.id === ruleId) : aplicarRegras(line, regras);
  if (!r) throw new Error("Nenhuma regra vale para esta linha.");
  if (ruleId && !aplicarRegras(line, [{ ...r, active: true }])) throw new Error("A regra não vale para esta linha.");
  if (r.kind === "TRANSFER") return reconcileTransfer(line.id, r.transferBankAccountId!);
  const acc = await systemAccounts();
  const rates: TaxRateInput[] = await loadTaxRates();
  const partes = ratear(Math.abs(line.amount), r.lines).map((p) => ({
    ...p,
    taxAmount: p.taxRateId ? computeLine({ quantity: 1, unitPrice: p.valor }, "INCLUSIVE", rates.find((x) => x.id === p.taxRateId)).taxAmount : 0,
  }));
  const descricao = montarReferencia(r.reference, line) || line.payee;
  await prisma.$transaction(async (tx) => {
    const j = await createJournal(tx, {
      date: line.date,
      narration: descricao,
      sourceType: "BANK",
      sourceId: line.id,
      lines: lancamentoDoRateio({ amount: line.amount, bankAccountId: line.bankAccount.accountId, taxAccountId: line.amount >= 0 ? acc.taxPayable : acc.taxRecoverable, contactId: r.contactId, descricao, partes }),
    });
    await link(tx, line.id, j.id);
  });
}

/**
 * "OK para todas as sugestões de regra": concilia, das linhas que a tela mostrou (`lineIds`, já com a
 * busca aplicada), cada uma ainda pendente que casa com uma regra. A linha que outro conciliou antes
 * (clique manual, outra aba, envio repetido) é pulada e o lote segue. Devolve quantas esta chamada
 * conciliou e quantas das mostradas já estavam conciliadas.
 */
export async function reconcileAllByRule(bankAccountId: string, lineIds: string[]): Promise<{ conciliadas: number; jaConciliadas: number }> {
  const naTela = new Set(lineIds);
  const vista = await reconcileView(bankAccountId);
  const minhas = new Set<string>();
  for (const v of vista) {
    if (!v.regra || !naTela.has(v.line.id)) continue;
    try {
      await reconcileByRule(v.line.id, v.regra.id);
      minhas.add(v.line.id);
    } catch (e) {
      if (!(e instanceof LinhaJaConciliada)) throw e;
    }
  }
  const outras = lineIds.filter((id) => !minhas.has(id));
  const jaConciliadas = await prisma.statementLine.count({ where: { id: { in: outras }, bankAccountId, status: "RECONCILED" } });
  return { conciliadas: minhas.size, jaConciliadas };
}

/** Transferir entre contas bancárias da empresa. */
export async function reconcileTransfer(lineId: string, otherBankAccountId: string) {
  const line = await prisma.statementLine.findUniqueOrThrow({ where: { id: lineId }, include: { bankAccount: true } });
  if (line.status === "RECONCILED") throw new LinhaJaConciliada();
  const other = await prisma.bankAccount.findUniqueOrThrow({ where: { id: otherBankAccountId } });
  if (other.id === line.bankAccountId) throw new Error("Escolha outra conta bancária.");
  const amount = Math.abs(line.amount);
  const lines =
    line.amount < 0
      ? postTransfer({ amount, fromAccountId: line.bankAccount.accountId, toAccountId: other.accountId, description: line.payee })
      : postTransfer({ amount, fromAccountId: other.accountId, toAccountId: line.bankAccount.accountId, description: line.payee });
  await prisma.$transaction(async (tx) => {
    const j = await createJournal(tx, { date: line.date, narration: `Transferência · ${line.payee}`, sourceType: "TRANSFER", sourceId: line.id, lines });
    await link(tx, line.id, j.id);
  });
}

/** Desfaz conciliação. Lançamentos criados na própria conciliação são anulados. */
export async function unreconcile(lineId: string) {
  const line = await prisma.statementLine.findUniqueOrThrow({ where: { id: lineId }, include: { journal: true } });
  await prisma.$transaction(async (tx) => {
    if (line.journal && ["BANK", "TRANSFER"].includes(line.journal.sourceType) && line.journal.sourceId === line.id) {
      await voidJournals(tx, { id: line.journal.id });
    }
    const { journal: _j, ...before } = line;
    await tx.batchPayment.updateMany({ where: { statementLineId: line.id }, data: { statementLineId: null } }); // spec 07
    const after = await tx.statementLine.update({ where: { id: line.id }, data: { journalId: null, status: "UNRECONCILED" } });
    await registrar(tx, { entity: "StatementLine", entityId: line.id, action: "UNRECONCILE", before, after, summary: `Conciliação desfeita: ${line.payee}` });
  });
}

// ==== spec 08: cadastro da conta bancária ====

/** Conta bancária com o nome da conta contábil, para a auditoria. */
async function fotoBanco(tx: Tx, id: string) {
  const b = await tx.bankAccount.findUniqueOrThrow({ where: { id }, include: { account: true } });
  const { account, ...rest } = b;
  return { ...rest, name: account.name, archived: account.archived };
}

/** Dados da remessa CNAB da conta (spec 07); opcionais na edição. */
export interface DadosRemessaBanco {
  bankCode?: string;
  cnabAgreement?: string;
  cnabCompanyCode?: string;
  pixKey?: string;
}

/** Cria a conta bancária e a conta contábil dela, com o código do grupo de bancos (sem limite de quantidade, spec 13). */
export async function criarContaBancaria(input: { name: string; bankName: string; agency: string; number: string; openingBalance: number }) {
  const name = input.name.trim();
  if (name.length < 3) throw new Error("Informe o nome da conta.");
  return prisma.$transaction(async (tx) => {
    const codigos = (await tx.account.findMany({ select: { code: true } })).map((a) => a.code);
    const code = proximoCodigoBancario(codigos);
    // Sem escrita aninhada: BankAccount tem campos cifrados (spec seguranca-dados), então a conta
    // contábil e a conta bancária são criadas em duas escritas, na mesma transação.
    const conta = await tx.account.create({ data: { code, name, type: "BANK" } });
    const banco = await tx.bankAccount.create({
      data: { accountId: conta.id, bankName: input.bankName.trim() || "Banco", agency: input.agency.trim(), number: input.number.trim(), openingBalance: input.openingBalance },
    });
    await registrar(tx, { entity: "BankAccount", entityId: banco.id, action: "CREATE", after: await fotoBanco(tx, banco.id), summary: `Conta bancária criada: ${code} ${name}` });
    return { ...banco, account: conta };
  });
}

/** Edita nome (da conta contábil), banco, agência e número; spec 07: código do banco, convênio, código da empresa e chave Pix. */
export async function editarContaBancaria(id: string, input: { name: string; bankName: string; agency: string; number: string } & DadosRemessaBanco) {
  const name = input.name.trim();
  if (name.length < 3) throw new Error("Informe o nome da conta.");
  const bankCode = input.bankCode?.trim();
  if (bankCode && !/^\d{3}$/.test(bankCode)) throw new Error("O código do banco tem 3 dígitos (ex.: 001, 341).");
  const remessa = {
    ...(input.bankCode !== undefined ? { bankCode: bankCode ?? "" } : {}),
    ...(input.cnabAgreement !== undefined ? { cnabAgreement: input.cnabAgreement.trim() } : {}),
    ...(input.cnabCompanyCode !== undefined ? { cnabCompanyCode: input.cnabCompanyCode.trim() } : {}),
    ...(input.pixKey !== undefined ? { pixKey: input.pixKey.trim() } : {}),
  };
  await prisma.$transaction(async (tx) => {
    const before = await fotoBanco(tx, id);
    const b = await tx.bankAccount.update({ where: { id }, data: { bankName: input.bankName.trim() || "Banco", agency: input.agency.trim(), number: input.number.trim(), ...remessa } });
    await tx.account.update({ where: { id: b.accountId }, data: { name } });
    await registrar(tx, { entity: "BankAccount", entityId: id, action: "UPDATE", before, after: await fotoBanco(tx, id) });
  });
}

/** Exclui só conta sem linhas de extrato e sem lançamentos (inclusive anulados e rascunhos). */
export async function excluirContaBancaria(id: string) {
  await prisma.$transaction(async (tx) => {
    const before = await fotoBanco(tx, id);
    // spec 13 [C3]: a cobrança por boleto guarda o id da conta (sem relação no banco de dados)
    if ((await tx.contaCobranca.count({ where: { bankAccountId: id } })) || (await tx.boleto.count({ where: { bankAccountId: id } })))
      throw new Error("Esta conta emite boletos (cobrança configurada ou boletos emitidos): desligue o boleto em Pagamentos online e arquive a conta em vez de excluir.");
    const [linhas, lancamentos, pagamentos] = await Promise.all([
      tx.statementLine.count({ where: { bankAccountId: id } }),
      tx.journalLine.count({ where: { accountId: before.accountId } }),
      tx.payment.count({ where: { bankAccountId: id } }),
    ]);
    if (linhas || lancamentos || pagamentos) throw new Error("Esta conta tem movimento: arquive em vez de excluir.");
    await tx.bankAccount.delete({ where: { id } });
    await tx.account.delete({ where: { id: before.accountId } });
    await registrar(tx, { entity: "BankAccount", entityId: id, action: "DELETE", before, summary: `Conta bancária excluída: ${before.name}` });
  });
}

/** Arquiva (ou restaura): some das listas e do painel; o saldo continua no balanço. */
export async function arquivarContaBancaria(id: string) {
  await prisma.$transaction(async (tx) => {
    const before = await fotoBanco(tx, id);
    await tx.account.update({ where: { id: before.accountId }, data: { archived: !before.archived } });
    await registrar(tx, {
      entity: "BankAccount",
      entityId: id,
      action: before.archived ? "UPDATE" : "ARCHIVE",
      before,
      after: await fotoBanco(tx, id),
      summary: before.archived ? `Conta bancária restaurada: ${before.name}` : `Conta bancária arquivada: ${before.name}`,
    });
  });
}

/**
 * Transferência entre contas da empresa, fora da conciliação: D destino / C origem.
 * O lançamento aparece como candidato na conciliação das duas contas.
 */
export async function transferirEntreContas(input: { fromBankId: string; toBankId: string; date: Date; amount: number; reference: string }) {
  if (!input.fromBankId || !input.toBankId || input.fromBankId === input.toBankId) throw new Error("Escolha contas diferentes.");
  if (!input.amount || input.amount <= 0) throw new Error("Informe o valor.");
  const [de, para] = await Promise.all([
    prisma.bankAccount.findUniqueOrThrow({ where: { id: input.fromBankId }, include: { account: true } }),
    prisma.bankAccount.findUniqueOrThrow({ where: { id: input.toBankId }, include: { account: true } }),
  ]);
  const descricao = input.reference.trim() || `Transferência ${de.account.name} → ${para.account.name}`;
  return prisma.$transaction(async (tx) => {
    const j = await createJournal(tx, {
      date: input.date,
      narration: `Transferência · ${descricao}`,
      sourceType: "TRANSFER",
      lines: postTransfer({ amount: input.amount, fromAccountId: de.accountId, toAccountId: para.accountId, description: descricao }),
    });
    await registrar(tx, { entity: "Journal", entityId: j.id, action: "CREATE", after: j, summary: `Transferência de ${de.account.name} para ${para.account.name}` });
    return j;
  });
}

/** Exclui uma linha do extrato ainda não conciliada; a auditoria guarda a linha inteira. */
export async function excluirLinhaExtrato(lineId: string) {
  await prisma.$transaction(async (tx) => {
    const line = await tx.statementLine.findUniqueOrThrow({ where: { id: lineId } });
    if (line.status === "RECONCILED" || line.journalId) throw new Error("Desfaça a conciliação antes de excluir a linha.");
    await tx.statementLine.delete({ where: { id: lineId } });
    await registrar(tx, { entity: "StatementLine", entityId: lineId, action: "DELETE", before: line, summary: `Linha do extrato excluída: ${line.payee}` });
  });
}

/** Importa OFX/CSV ignorando linhas repetidas. */
export async function importStatement(bankAccountId: string, fileName: string, text: string) {
  const parsed = parseStatement(fileName, text);
  if (!parsed.length) throw new Error("Nenhuma transação encontrada no arquivo. Confira o formato (OFX ou CSV com colunas Data e Valor).");
  const batch = `${new Date().toISOString()} ${fileName}`;
  const tempos = parsed.map((p) => p.date.getTime());
  const existentes = await prisma.statementLine.findMany({
    where: { bankAccountId, date: { gte: new Date(Math.min(...tempos)), lte: new Date(Math.max(...tempos)) } },
    select: { date: true, amount: true, payee: true, fitId: true },
  });
  const { novas, repetidas } = separarNovas(parsed, existentes);
  for (const p of novas) {
    await prisma.statementLine.create({ data: { bankAccountId, date: p.date, payee: p.payee, description: p.description, reference: p.reference, amount: p.amount, fitId: p.fitId ?? null, importBatch: batch } });
  }
  return { created: novas.length, skipped: repetidas };
}
