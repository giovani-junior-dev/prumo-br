// Spec 07 (compras): correções pedidas na revisão (B1 a B16 e os testes que faltavam).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today, addDays } from "@/lib/contabil/datas";
import { comUsuario } from "@/lib/contexto";
import { saveDocument, type DocumentInput, type Intent } from "@/lib/servicos/documentos";
import { salvarRegraAprovacao, excluirRegraAprovacao } from "@/lib/servicos/aprovacao";
import { comoUsuario } from "./sessao";

const pastaArquivos = mkdtempSync(path.join(tmpdir(), "prumo-compras-rev-"));
beforeAll(async () => {
  process.env.STORAGE_DIR = pastaArquivos;
  await comoUsuario("FINANCEIRO");
});
afterAll(async () => {
  delete process.env.STORAGE_DIR;
  rmSync(pastaArquivos, { recursive: true, force: true });
  await prisma.$disconnect();
});

let seq = 0;
async function fornecedor(extra: Record<string, unknown> = {}) {
  seq++;
  return prisma.contact.create({ data: { name: `Fornecedor revisão ${seq}`, isSupplier: true, email: `frev${seq}@exemplo.com`, ...extra } });
}
async function cliente() {
  seq++;
  return prisma.contact.create({ data: { name: `Cliente revisão ${seq}`, isCustomer: true, email: `crev${seq}@exemplo.com` } });
}
const banco = () => prisma.bankAccount.findFirstOrThrow({ include: { account: true }, orderBy: { account: { code: "asc" } } });
async function usuarios() {
  const admin = { ...(await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })), role: "ADMIN" as const };
  const fin = { ...(await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } })), role: "FINANCEIRO" as const };
  return { admin, fin };
}
function dadosConta(contactId: string, valor: number, extra: Partial<DocumentInput> = {}): DocumentInput {
  return { type: "BILL", contactId, issueDate: today(), dueDate: addDays(today(), 10), taxMode: "NONE", lines: [{ description: "Serviço comprado", quantity: 1, unitPrice: valor }], ...extra };
}
const conta = (contactId: string, valor: number, intent: Intent = "approve", extra: Partial<DocumentInput> = {}) => saveDocument(dadosConta(contactId, valor, extra), intent, "Teste");

describe("B1: editar conta a pagar aprovada passa pela regra de aprovação", () => {
  it("quem aprovou R$ 100 não edita para R$ 50.000 se a regra exige outro aprovador", async () => {
    const { editarAprovada } = await import("@/lib/servicos/vendas");
    const { admin, fin } = await usuarios();
    const regra = await salvarRegraAprovacao({ docType: "BILL", minAmount: 1_000_000, approverId: admin.id, approverRole: null });
    try {
      const f = await fornecedor();
      const id = await comUsuario(fin, () => conta(f.id, 10_000));
      expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("AUTHORISED");
      const grande = { ...dadosConta(f.id, 5_000_000), id };
      await expect(comUsuario(fin, () => editarAprovada(grande, fin.name))).rejects.toThrow(`Esta conta a pagar precisa ser aprovada por ${admin.name}.`);
      expect((await prisma.document.findUniqueOrThrow({ where: { id } })).total).toBe(10_000);
      await comUsuario(admin, () => editarAprovada(grande, admin.name));
      expect((await prisma.document.findUniqueOrThrow({ where: { id } })).total).toBe(5_000_000);
    } finally {
      await excluirRegraAprovacao(regra.id);
    }
  });
});

describe("B2: regra de aprovação compara o total em reais", () => {
  it("conta em USD acima do mínimo depois da cotação exige o aprovador da regra", async () => {
    const { changeStatus } = await import("@/lib/servicos/documentos");
    const { aguardandoMinhaAprovacao, nomesDosAprovadores } = await import("@/lib/servicos/aprovacao");
    const { admin, fin } = await usuarios();
    const regra = await salvarRegraAprovacao({ docType: "BILL", minAmount: 1_000_000, approverId: admin.id, approverRole: null });
    try {
      const f = await fornecedor();
      const antes = await aguardandoMinhaAprovacao({ id: admin.id, role: "ADMIN" });
      // US$ 3.000,00 a 5,5 = R$ 16.500,00, acima dos R$ 10.000,00 da regra
      const id = await conta(f.id, 300_000, "submit", { currency: "USD", exchangeRate: 5.5 });
      expect(await aguardandoMinhaAprovacao({ id: admin.id, role: "ADMIN" })).toBe(antes + 1);
      expect((await nomesDosAprovadores([{ id, type: "BILL", total: 300_000, currency: "USD", exchangeRate: 5.5 }])).get(id)).toBe(admin.name);
      await expect(comUsuario(fin, () => changeStatus(id, "approve", fin.name))).rejects.toThrow(`Esta conta a pagar precisa ser aprovada por ${admin.name}.`);
      await comUsuario(admin, () => changeStatus(id, "approve", admin.name));
      expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("AUTHORISED");
    } finally {
      await excluirRegraAprovacao(regra.id);
    }
  });
});

describe("B3: lote conciliado conta todos os pagamentos como conciliados", () => {
  it("relatório de conciliação não ganha diferença e o movimento mostra os dois pagamentos conciliados", async () => {
    const { criarLote } = await import("@/lib/servicos/compras");
    const { reconcileMatch } = await import("@/lib/servicos/banco");
    const { reportConciliacao } = await import("@/lib/servicos/relatorios/banco-estoque");
    const { filtroMovimento, lerFiltroMovimento } = await import("@/lib/contabil/movimento");
    // Banco do seed (sem criar conta bancária: o teste de infraestrutura conta as do seed).
    const b = await banco();
    const numeros = async () => {
      const r = await reportConciliacao({ banco: b.id });
      return { semExtrato: r.rows.find((x) => x.cells[0] === "Subtotal sem extrato")?.cells[2], diferenca: r.rows.at(-1)?.cells[2] };
    };
    const antes = await numeros();
    const f = await fornecedor();
    const c1 = await conta(f.id, 3_111);
    const c2 = await conta(f.id, 3_222);
    const loteId = await criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: [{ documentId: c1, amount: 3_111 }, { documentId: c2, amount: 3_222 }] }, "Teste");
    const linha = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Débito lote", amount: -6_333 } });
    await reconcileMatch(linha.id, "BATCH", loteId, "Teste");

    expect(await numeros()).toEqual(antes);
    const doLote = { journal: { payment: { is: { batchId: loteId } } } };
    const conta_ = (situacao: string) => prisma.journalLine.count({ where: { AND: [filtroMovimento(b.accountId, lerFiltroMovimento({ situacao })), doLote] } });
    expect([await conta_("conciliada"), await conta_("nao-conciliada")]).toEqual([2, 0]);
  });
});

describe("B4: pagamento de lote só sai anulando o lote", () => {
  it("estornar sozinho o pagamento de um lote é recusado no serviço; anular o lote estorna", async () => {
    const { criarLote, anularLote } = await import("@/lib/servicos/compras");
    const { removePayment } = await import("@/lib/servicos/documentos");
    const f = await fornecedor();
    const c = await conta(f.id, 4_141);
    const loteId = await criarLote({ bankAccountId: (await banco()).id, date: today(), reference: "", itens: [{ documentId: c, amount: 4_141 }] }, "Teste");
    const p = await prisma.payment.findFirstOrThrow({ where: { batchId: loteId } });
    await expect(removePayment(p.id, "Teste")).rejects.toThrow(/lote/);
    expect(await prisma.payment.count({ where: { id: p.id } })).toBe(1);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: c } })).status).toBe("PAID");
    await anularLote(loteId, "Teste");
    expect(await prisma.payment.count({ where: { id: p.id } })).toBe(0);
  });
});

async function fatura(contactId: string, valor: number) {
  return saveDocument({ type: "INVOICE", contactId, issueDate: today(), dueDate: addDays(today(), 10), taxMode: "NONE", lines: [{ description: "Serviço vendido", quantity: 1, unitPrice: valor }] }, "approve", "Teste");
}

describe("B5: estornar pagamento a maior anula o crédito do excedente", () => {
  it("crédito intacto sai junto com o pagamento; crédito já usado impede o estorno", async () => {
    const { recordPayment, removePayment } = await import("@/lib/servicos/documentos");
    const { alocarCredito } = await import("@/lib/servicos/creditos");
    const c = await cliente();
    const b = await banco();
    const f1 = await fatura(c.id, 5_005);
    const { payment } = await recordPayment({ documentId: f1, amount: 6_255, date: today(), bankAccountId: b.id, excedenteComoCredito: true }, "Teste");
    const cred = await prisma.credit.findFirstOrThrow({ where: { contactId: c.id } });
    await removePayment(payment.id, "Teste");
    expect(await prisma.credit.count({ where: { contactId: c.id } })).toBe(0);
    expect((await prisma.journal.findUniqueOrThrow({ where: { id: cred.journalId! } })).status).toBe("VOIDED");
    expect(await prisma.document.findUniqueOrThrow({ where: { id: f1 } })).toMatchObject({ status: "AUTHORISED", amountPaid: 0 });

    const { payment: p2 } = await recordPayment({ documentId: f1, amount: 6_255, date: today(), bankAccountId: b.id, excedenteComoCredito: true }, "Teste");
    const cred2 = await prisma.credit.findFirstOrThrow({ where: { contactId: c.id } });
    const f2 = await fatura(c.id, 1_000);
    await alocarCredito(cred2.id, f2, 1_000, "Teste");
    await expect(removePayment(p2.id, "Teste")).rejects.toThrow(/crédito/);
    expect(await prisma.payment.count({ where: { id: p2.id } })).toBe(1);
    expect((await prisma.credit.findUniqueOrThrow({ where: { id: cred2.id } })).remaining).toBe(250);
  });
});

describe("B6: desfazer o uso do crédito", () => {
  it("anular conta paga com crédito pede para desfazer o uso; desfazer devolve o saldo e libera a anulação", async () => {
    const { receberAdiantamento, devolverCredito } = await import("@/lib/servicos/creditos");
    const { voidDocument } = await import("@/lib/servicos/documentos");
    const f = await fornecedor();
    const b = await banco();
    const credId = await receberAdiantamento({ contactId: f.id, side: "AP", amount: 9_009, date: today(), bankAccountId: b.id, reference: "" }, "Teste");
    const c = await conta(f.id, 6_006);
    const { alocarCredito } = await import("@/lib/servicos/creditos");
    await alocarCredito(credId, c, 6_006, "Teste");
    await expect(voidDocument(c, "Teste")).rejects.toThrow("Desfaça o uso do crédito");

    const { desfazerAlocacaoAcao } = await import("@/app/acoes/creditos");
    const { form } = await import("./sessao");
    const uso = await prisma.creditAllocation.findFirstOrThrow({ where: { creditId: credId, documentId: c } });
    expect(await desfazerAlocacaoAcao(undefined, form({ allocationId: uso.id }))).toEqual({ ok: "Uso do crédito desfeito." });
    expect((await prisma.credit.findUniqueOrThrow({ where: { id: credId } })).remaining).toBe(9_009);
    expect(await prisma.document.findUniqueOrThrow({ where: { id: c } })).toMatchObject({ status: "AUTHORISED", amountPaid: 0, amountDue: 6_006 });
    await voidDocument(c, "Teste");
    expect((await prisma.document.findUniqueOrThrow({ where: { id: c } })).status).toBe("VOIDED");

    // devolução pelo banco: desfazer anula o lançamento
    const { desfazerAlocacao } = await import("@/lib/servicos/creditos");
    const devId = await devolverCredito(credId, { amount: 1_000, date: today(), bankAccountId: b.id }, "Teste");
    const dev = await prisma.creditAllocation.findUniqueOrThrow({ where: { id: devId } });
    await desfazerAlocacao(devId, "Teste");
    expect((await prisma.journal.findUniqueOrThrow({ where: { id: dev.journalId! } })).status).toBe("VOIDED");
    expect((await prisma.credit.findUniqueOrThrow({ where: { id: credId } })).remaining).toBe(9_009);
    expect(await prisma.creditAllocation.count({ where: { creditId: credId } })).toBe(0);
  });
});

describe("B7: fatura de repasse guarda a origem de cada linha", () => {
  async function repasse() {
    const { adicionarAFatura } = await import("@/lib/servicos/faturaveis");
    const cli = await cliente();
    const f = await fornecedor();
    const billId = await saveDocument(
      { type: "BILL", contactId: f.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Frete do cliente", quantity: 1, unitPrice: 8_000, billable: true, billableContactId: cli.id }] },
      "approve",
      "Teste",
    );
    const origem = await prisma.documentLine.findFirstOrThrow({ where: { documentId: billId } });
    const fatId = await adicionarAFatura(cli.id, [`LINHA:${origem.id}`], 0, "Teste");
    return { cli, origem, fatId };
  }
  const linhasDaFatura = (id: string) => prisma.documentLine.findMany({ where: { documentId: id }, orderBy: { position: "asc" } });
  const marcada = async (id: string) => (await prisma.documentLine.findUniqueOrThrow({ where: { id } })).billedInvoiceId;

  it("editar o rascunho tirando a linha de repasse libera a origem; mantendo, continua marcada", async () => {
    const { cli, origem, fatId } = await repasse();
    const [l] = await linhasDaFatura(fatId);
    const base = { id: fatId, type: "INVOICE" as const, contactId: cli.id, issueDate: today(), dueDate: today(), taxMode: "EXCLUSIVE" as const };
    const outra = { description: "Consultoria", quantity: 1, unitPrice: 1_000 };
    await saveDocument({ ...base, lines: [{ description: l.description, quantity: 1, unitPrice: l.unitPrice, accountId: l.accountId, repasseOrigem: l.repasseOrigem }, outra] } as DocumentInput, "draft", "Teste");
    expect(await marcada(origem.id)).toBe(fatId);
    await saveDocument({ ...base, lines: [outra] }, "draft", "Teste");
    expect(await marcada(origem.id)).toBeNull();
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: origem.id } })).billed).toBe(false);
  });

  it("editar a fatura aprovada tirando a linha de repasse libera a origem", async () => {
    const { editarAprovada } = await import("@/lib/servicos/vendas");
    const { changeStatus } = await import("@/lib/servicos/documentos");
    const { cli, origem, fatId } = await repasse();
    await changeStatus(fatId, "approve", "Teste");
    await editarAprovada({ id: fatId, type: "INVOICE", contactId: cli.id, issueDate: today(), dueDate: today(), taxMode: "EXCLUSIVE", lines: [{ description: "Consultoria", quantity: 1, unitPrice: 1_000 }] }, "Teste");
    expect(await marcada(origem.id)).toBeNull();
  });

  it("copiar a fatura de repasse não leva as linhas repassadas", async () => {
    const { copiarDocumento } = await import("@/lib/servicos/vendas");
    const { cli, fatId } = await repasse();
    await expect(copiarDocumento(fatId, "INVOICE", "Teste")).rejects.toThrow("despesas repassadas");
    const [l] = await linhasDaFatura(fatId);
    await saveDocument({ id: fatId, type: "INVOICE", contactId: cli.id, issueDate: today(), dueDate: today(), taxMode: "EXCLUSIVE", lines: [{ description: l.description, quantity: 1, unitPrice: l.unitPrice, accountId: l.accountId, repasseOrigem: l.repasseOrigem }, { description: "Consultoria", quantity: 1, unitPrice: 1_000 }] } as DocumentInput, "draft", "Teste");
    const copia = await copiarDocumento(fatId, "INVOICE", "Teste");
    expect((await linhasDaFatura(copia)).map((x) => x.description)).toEqual(["Consultoria"]);
  });
});

describe("B8: linha faturável em moeda estrangeira vai em reais", () => {
  it("conta em USD a 5,0: a faturar, faturamento do projeto e fatura de repasse em reais", async () => {
    const { listarFaturaveis, adicionarAFatura } = await import("@/lib/servicos/faturaveis");
    const { loadProjetoFat } = await import("@/lib/servicos/projetos");
    const cli = await cliente();
    const f = await fornecedor();
    const p = await prisma.project.create({ data: { name: `Projeto revisão ${seq}`, contactId: cli.id, status: "IN_PROGRESS" } });
    const billId = await saveDocument(
      {
        type: "BILL",
        contactId: f.id,
        issueDate: today(),
        dueDate: today(),
        taxMode: "NONE",
        currency: "USD",
        exchangeRate: 5,
        lines: [
          { description: "Licença em dólar", quantity: 1, unitPrice: 1_000, billable: true, billableContactId: cli.id },
          { description: "Hospedagem em dólar", quantity: 1, unitPrice: 2_000, billable: true, projectId: p.id },
        ],
      },
      "approve",
      "Teste",
    );
    const [lic, hosp] = await prisma.documentLine.findMany({ where: { documentId: billId }, orderBy: { position: "asc" } });
    const g = (await listarFaturaveis({ contactId: cli.id }))[0];
    expect(g.itens.map((i) => [i.id, i.valor])).toEqual(expect.arrayContaining([[lic.id, 5_000], [hosp.id, 10_000]]));
    expect((await loadProjetoFat(p.id)).fat.despesas).toEqual([expect.objectContaining({ id: `LINHA:${hosp.id}`, amount: 10_000 })]);
    const fat = await adicionarAFatura(cli.id, [`LINHA:${lic.id}`], 0, "Teste");
    expect((await prisma.document.findUniqueOrThrow({ where: { id: fat } })).total).toBe(5_000);
  });
});

describe("B10: XML que não é NF-e segue o fluxo antigo da caixa de documentos", () => {
  it("vira conta a pagar em rascunho com o arquivo anexado e exige o contato", async () => {
    const { enviarParaCaixa, criarDocumentoDoArquivo } = await import("@/lib/servicos/documentos-recebidos");
    const f = await fornecedor();
    const [a] = await enviarParaCaixa([{ nome: "relatorio-fornecedor.xml", bytes: new TextEncoder().encode("<relatorio><total>10</total></relatorio>") }]);
    await expect(criarDocumentoDoArquivo(a.id, "BILL", "")).rejects.toThrow("Escolha o contato.");
    const id = await criarDocumentoDoArquivo(a.id, "BILL", f.id);
    expect(await prisma.document.findUniqueOrThrow({ where: { id } })).toMatchObject({ type: "BILL", status: "DRAFT", contactId: f.id, nfeKey: null });
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ ownerType: "Document", ownerId: id, status: "ATTACHED" });
  });
});

describe("B11: recorrência só aprova conta a pagar que cabe na regra", () => {
  it("com regra que exige aprovador, a rotina gera a conta como enviada para aprovação", async () => {
    const { gerarRecorrentes } = await import("@/lib/servicos/vendas");
    const regra = await salvarRegraAprovacao({ docType: "BILL", minAmount: 7_000_000, approverId: null, approverRole: "ADMIN" });
    try {
      const f = await fornecedor();
      const recorrente = { recurring: true, frequency: "MENSAL", nextRunDate: today(), endDate: today(), recurringAction: "APPROVE" as const };
      const grande = await conta(f.id, 7_100_000, "draft", recorrente);
      const pequena = await conta(f.id, 1_234, "draft", recorrente);
      await gerarRecorrentes(today());
      const gerada = (modelo: string) => prisma.document.findFirstOrThrow({ where: { generatedFromId: modelo } });
      expect((await gerada(grande)).status).toBe("SUBMITTED");
      expect((await gerada(pequena)).status).toBe("AUTHORISED");
      // Não deixa conta aguardando aprovação para os outros arquivos ("Aprovar e ver a próxima").
      await excluirRegraAprovacao(regra.id);
      const { changeStatus } = await import("@/lib/servicos/documentos");
      await changeStatus((await gerada(grande)).id, "approve", "Teste");
    } finally {
      await prisma.approvalRule.deleteMany({ where: { id: regra.id } });
    }
  });
});

describe("B13: lote enviado ao banco não é anulado", () => {
  it("anular lote SENT é recusado e nada muda", async () => {
    const { criarLote, anularLote, marcarLoteEnviado } = await import("@/lib/servicos/compras");
    const f = await fornecedor();
    const c = await conta(f.id, 2_525);
    const loteId = await criarLote({ bankAccountId: (await banco()).id, date: today(), reference: "", itens: [{ documentId: c, amount: 2_525 }] }, "Teste");
    await marcarLoteEnviado(loteId, "Teste");
    await expect(anularLote(loteId, "Teste")).rejects.toThrow("já foi enviado ao banco e não pode ser anulado");
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteId } })).status).toBe("SENT");
    expect(await prisma.payment.count({ where: { batchId: loteId } })).toBe(1);
  });
});

describe("B14: GET da remessa só baixa; POST registra", () => {
  it("baixar pelo GET não grava nome nem auditoria; o POST grava", async () => {
    const { criarLote } = await import("@/lib/servicos/compras");
    const rota = await import("@/app/api/lotes/[id]/remessa/route");
    const f = await fornecedor({ pixKeyType: "EMAIL", pixKey: "lote.get@exemplo.com", document: "11222333000144" });
    const c = await conta(f.id, 1_919);
    const loteId = await criarLote({ bankAccountId: (await banco()).id, date: today(), reference: "", itens: [{ documentId: c, amount: 1_919 }] }, "Teste");
    const url = `http://localhost/api/lotes/${loteId}/remessa?formato=PIX`;
    const params = Promise.resolve({ id: loteId });
    const auditoria = () => prisma.auditLog.count({ where: { entity: "BatchPayment", entityId: loteId } });
    const antes = await auditoria();
    const get = await rota.GET(new Request(url), { params });
    expect(get.status).toBe(200);
    expect(await get.text()).toContain("lote.get@exemplo.com");
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteId } })).fileName).toBeNull();
    expect(await auditoria()).toBe(antes);
    const post = await rota.POST(new Request(url, { method: "POST" }), { params });
    expect(post.status).toBe(200);
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteId } })).fileName).toMatch(/^PIX-LOTE-\d{4}\.csv$/);
    expect(await auditoria()).toBe(antes + 1);
  });
});

describe("B16: conciliar o lote confere lote e linha dentro da transação", () => {
  it("dois cliques ao mesmo tempo com linhas diferentes ligam só uma linha ao lote", async () => {
    const { criarLote } = await import("@/lib/servicos/compras");
    const { reconcileMatch } = await import("@/lib/servicos/banco");
    const b = await banco();
    const f = await fornecedor();
    const c = await conta(f.id, 2_929);
    const loteId = await criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: [{ documentId: c, amount: 2_929 }] }, "Teste");
    const l1 = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Lote clique 1", amount: -2_929 } });
    const l2 = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Lote clique 2", amount: -2_929 } });
    const r = await Promise.allSettled([reconcileMatch(l1.id, "BATCH", loteId, "Teste"), reconcileMatch(l2.id, "BATCH", loteId, "Teste")]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    const conciliadas = await prisma.statementLine.count({ where: { id: { in: [l1.id, l2.id] }, status: "RECONCILED" } });
    expect(conciliadas).toBe(1);
  });
});

describe("Testes que faltavam: repasse já cobrado", () => {
  it("conta a pagar aprovada com linha já repassada não é editada", async () => {
    const { adicionarAFatura } = await import("@/lib/servicos/faturaveis");
    const { editarAprovada } = await import("@/lib/servicos/vendas");
    const cli = await cliente();
    const f = await fornecedor();
    const dados = dadosConta(f.id, 0, { lines: [{ description: "Frete repassado", quantity: 1, unitPrice: 6_500, billable: true, billableContactId: cli.id }] });
    const billId = await saveDocument(dados, "approve", "Teste");
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: billId } });
    await adicionarAFatura(cli.id, [`LINHA:${linha.id}`], 0, "Teste");
    await expect(editarAprovada({ ...dados, id: billId, lines: [{ description: "Frete repassado", quantity: 1, unitPrice: 9_000, billable: true, billableContactId: cli.id }] }, "Teste")).rejects.toThrow("linhas já repassadas ao cliente");
    expect((await prisma.document.findUniqueOrThrow({ where: { id: billId } })).total).toBe(6_500);
  });

  it("marcar como faturado no projeto aceita a linha de conta a pagar (LINHA:) uma vez", async () => {
    const { markProjectBilled, loadProjetoFat } = await import("@/lib/servicos/projetos");
    const cli = await cliente();
    const f = await fornecedor();
    const p = await prisma.project.create({ data: { name: `Projeto marcado ${seq}`, contactId: cli.id, status: "IN_PROGRESS" } });
    const billId = await saveDocument(dadosConta(f.id, 0, { lines: [{ description: "Material", quantity: 1, unitPrice: 4_400, projectId: p.id, billable: true }] }), "approve", "Teste");
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: billId } });
    const itens = { apontamentos: [], tarefas: [], despesas: [`LINHA:${linha.id}`] };
    expect(await markProjectBilled(p.id, itens)).toBe(1);
    expect(await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).toMatchObject({ billed: true, billedInvoiceId: null });
    expect((await loadProjetoFat(p.id)).fat.despesas).toEqual([]);
    await expect(markProjectBilled(p.id, itens)).rejects.toThrow("já foi faturado");
  });
});

// ---------- Re-revisão ----------
describe("N1: lote enviado que o banco recusou é reaberto com motivo", () => {
  it("reabrir sem motivo é recusado; com motivo volta a OPEN com auditoria e então pode ser anulado", async () => {
    const { criarLote, anularLote, marcarLoteEnviado, reabrirLote } = await import("@/lib/servicos/compras");
    const f = await fornecedor();
    const c = await conta(f.id, 3_737);
    const loteId = await criarLote({ bankAccountId: (await banco()).id, date: today(), reference: "", itens: [{ documentId: c, amount: 3_737 }] }, "Teste");
    await marcarLoteEnviado(loteId, "Teste");
    // anular direto continua proibido; a mensagem leva à reabertura
    await expect(anularLote(loteId, "Teste")).rejects.toThrow("não pode ser anulado. Se o banco recusou o arquivo, reabra o lote");
    await expect(reabrirLote(loteId, "  ", "Teste")).rejects.toThrow("Informe o motivo");
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteId } })).status).toBe("SENT");
    await reabrirLote(loteId, "Banco recusou o arquivo: convênio inválido", "Teste");
    expect(await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteId } })).toMatchObject({ status: "OPEN", sentAt: null });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "BatchPayment", entityId: loteId, summary: { contains: "reaberto" } } });
    expect(log.summary).toContain("convênio inválido");
    await anularLote(loteId, "Teste");
    expect(await prisma.document.findUniqueOrThrow({ where: { id: c } })).toMatchObject({ status: "AUTHORISED", amountPaid: 0 });
  });
});

describe("N2: copiar para nota de crédito leva as linhas de repasse como linhas comuns", () => {
  async function faturaDeRepasse() {
    const { adicionarAFatura } = await import("@/lib/servicos/faturaveis");
    const cli = await cliente();
    const f = await fornecedor();
    const billId = await saveDocument(dadosConta(f.id, 0, { lines: [{ description: "Táxi do cliente", quantity: 1, unitPrice: 4_000, billable: true, billableContactId: cli.id }] }), "approve", "Teste");
    const origem = await prisma.documentLine.findFirstOrThrow({ where: { documentId: billId } });
    return { cli, origem, fatId: await adicionarAFatura(cli.id, [`LINHA:${origem.id}`], 0, "Teste") };
  }

  it("fatura mista copia para nota de crédito com todas as linhas e o mesmo total; a linha guarda a origem (spec 13, Z1), que fica presa à fatura original", async () => {
    const { copiarDocumento } = await import("@/lib/servicos/vendas");
    const { cli, origem, fatId } = await faturaDeRepasse();
    const [l] = await prisma.documentLine.findMany({ where: { documentId: fatId } });
    await saveDocument({ id: fatId, type: "INVOICE", contactId: cli.id, issueDate: today(), dueDate: today(), taxMode: "EXCLUSIVE", lines: [{ description: l.description, quantity: 1, unitPrice: l.unitPrice, accountId: l.accountId, repasseOrigem: l.repasseOrigem }, { description: "Consultoria", quantity: 1, unitPrice: 1_000 }] } as DocumentInput, "draft", "Teste");
    const nota = await copiarDocumento(fatId, "CREDIT_NOTE", "Teste");
    const [orig, copia] = await Promise.all([prisma.document.findUniqueOrThrow({ where: { id: fatId } }), prisma.document.findUniqueOrThrow({ where: { id: nota }, include: { lines: true } })]);
    expect(copia.total).toBe(orig.total);
    expect(copia.lines).toHaveLength(2);
    expect(copia.lines.map((x) => x.repasseOrigem).sort()).toEqual(["", l.repasseOrigem]);
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: origem.id } })).billedInvoiceId).toBe(fatId);
  });

  it("fatura só de repasse copia para nota de crédito sem erro", async () => {
    const { copiarDocumento } = await import("@/lib/servicos/vendas");
    const { fatId } = await faturaDeRepasse();
    const nota = await copiarDocumento(fatId, "CREDIT_NOTE", "Teste");
    expect((await prisma.document.findUniqueOrThrow({ where: { id: nota } })).total).toBe(4_000);
  });
});

describe("N3: desfazer devolução conciliada solta a linha do extrato", () => {
  it("a linha volta a não conciliada, sem lançamento, e o relatório não ganha diferença", async () => {
    const { receberAdiantamento, devolverCredito, desfazerAlocacao } = await import("@/lib/servicos/creditos");
    const { reconcileMatch } = await import("@/lib/servicos/banco");
    const { reportConciliacao } = await import("@/lib/servicos/relatorios/banco-estoque");
    const b = await banco();
    const diferenca = async () => (await reportConciliacao({ banco: b.id })).rows.at(-1)?.cells[2];
    const antes = await diferenca();
    const f = await fornecedor();
    const credId = await receberAdiantamento({ contactId: f.id, side: "AP", amount: 5_151, date: today(), bankAccountId: b.id, reference: "" }, "Teste");
    const devId = await devolverCredito(credId, { amount: 1_515, date: today(), bankAccountId: b.id }, "Teste");
    const dev = await prisma.creditAllocation.findUniqueOrThrow({ where: { id: devId } });
    const linha = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Devolução do fornecedor", amount: 1_515 } });
    await reconcileMatch(linha.id, "TRANSACTION", dev.journalId!, "Teste");
    await desfazerAlocacao(devId, "Teste");
    expect(await prisma.statementLine.findUniqueOrThrow({ where: { id: linha.id } })).toMatchObject({ status: "UNRECONCILED", journalId: null });
    expect(await diferenca()).toBe(antes);
  });
});

describe("S1: editar aprovada só passa pela regra quando o total em reais aumenta", () => {
  it("quem não está na regra muda o vencimento de uma conta de R$ 20 mil; aumentar o valor continua recusado", async () => {
    const { editarAprovada } = await import("@/lib/servicos/vendas");
    const { admin, fin } = await usuarios();
    const regra = await salvarRegraAprovacao({ docType: "BILL", minAmount: 1_000_000, approverId: admin.id, approverRole: null });
    try {
      const f = await fornecedor();
      const id = await comUsuario(admin, () => conta(f.id, 2_000_000));
      await comUsuario(fin, () => editarAprovada({ ...dadosConta(f.id, 2_000_000), id, dueDate: addDays(today(), 30) }, fin.name));
      expect((await prisma.document.findUniqueOrThrow({ where: { id } })).dueDate).toEqual(addDays(today(), 30));
      await expect(comUsuario(fin, () => editarAprovada({ ...dadosConta(f.id, 2_100_000), id }, fin.name))).rejects.toThrow(`Esta conta a pagar precisa ser aprovada por ${admin.name}.`);
      await comUsuario(fin, () => editarAprovada({ ...dadosConta(f.id, 1_900_000), id }, fin.name));
      expect((await prisma.document.findUniqueOrThrow({ where: { id } })).total).toBe(1_900_000);
    } finally {
      await excluirRegraAprovacao(regra.id);
    }
  });
});

describe("Q2: documento aprovado não troca de moeda nem de cotação", () => {
  it("conta de R$ 9.000 aprovada não vira US$ 9.000; conta em USD não troca a cotação", async () => {
    const { editarAprovada } = await import("@/lib/servicos/vendas");
    const f = await fornecedor();
    const id = await conta(f.id, 900_000);
    await expect(editarAprovada({ ...dadosConta(f.id, 900_000), id, currency: "USD", exchangeRate: 1 }, "Teste")).rejects.toThrow("Para mudar a moeda, anule e lance de novo.");
    expect(await prisma.document.findUniqueOrThrow({ where: { id } })).toMatchObject({ currency: "BRL", total: 900_000 });
    const usd = await conta(f.id, 10_000, "approve", { currency: "USD", exchangeRate: 5 });
    await expect(editarAprovada({ ...dadosConta(f.id, 10_000), id: usd, currency: "USD", exchangeRate: 6 }, "Teste")).rejects.toThrow("Para mudar a cotação, anule e lance de novo.");
    await editarAprovada({ ...dadosConta(f.id, 10_000), id: usd, currency: "USD", exchangeRate: 5, dueDate: addDays(today(), 20) }, "Teste");
    expect(await prisma.document.findUniqueOrThrow({ where: { id: usd } })).toMatchObject({ currency: "USD", exchangeRate: 5 });
  });
});
