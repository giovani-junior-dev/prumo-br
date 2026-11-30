// Spec 07 (compras): regras que gravam no banco — importação de contas, pedidos, data planejada,
// avisos de duplicada, últimos itens, NF-e, aprovação, pagamento em lote, créditos e despesas.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today, addDays } from "@/lib/contabil/datas";
import { saveDocument, type DocumentInput, type Intent } from "@/lib/servicos/documentos";
import { previaDe } from "./previa";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";
import { NFE_PARCELADA, NFE_SIMPLES } from "../fixtures/nfe";

const pastaArquivos = mkdtempSync(path.join(tmpdir(), "prumo-compras-"));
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
async function fornecedor(nome?: string, extra: Record<string, unknown> = {}) {
  seq++;
  return prisma.contact.create({ data: { name: nome ?? `Fornecedor compras ${seq}`, isSupplier: true, email: `forn${seq}@exemplo.com`, ...extra } });
}
async function cliente(nome?: string) {
  seq++;
  return prisma.contact.create({ data: { name: nome ?? `Cliente compras ${seq}`, isCustomer: true, email: `cli${seq}@exemplo.com` } });
}
const banco = () => prisma.bankAccount.findFirstOrThrow({ include: { account: true }, orderBy: { account: { code: "asc" } } });

async function conta(contactId: string, valor: number, intent: Intent = "approve", extra: Partial<DocumentInput> = {}) {
  return saveDocument(
    { type: "BILL", contactId, issueDate: today(), dueDate: addDays(today(), 10), taxMode: "NONE", lines: [{ description: "Serviço comprado", quantity: 1, unitPrice: valor }], ...extra },
    intent,
    "Teste",
  );
}
async function pedido(contactId: string, valor: number, intent: Intent = "approve") {
  return saveDocument({ type: "PURCHASE_ORDER", contactId, issueDate: today(), dueDate: addDays(today(), 5), taxMode: "NONE", lines: [{ description: "Material", quantity: 2, unitPrice: valor / 2 }] }, intent, "Teste");
}

// ---------- Fase 1 ----------
describe("CP04: importar contas a pagar", () => {
  const arquivo = (texto: string) => {
    const fd = new FormData();
    fd.set("arquivo", new File([texto], "contas.csv", { type: "text/csv" }));
    return fd;
  };
  const CSV = ["numero;contato;emissao;vencimento;referencia;descricao;quantidade;preco;conta", "CP-IMP-1;Gráfica Nova do Arquivo;01/11/2026;20/11/2026;NF 77;Impressos;1;351,37;6.1.99"].join("\n");

  it("prévia e confirmação gravam a conta e criam o fornecedor", async () => {
    const { previaContas, confirmarContas } = await import("@/app/acoes/compras");
    const p = await previaDe(previaContas(undefined, arquivo(CSV)));
    expect(p.erros).toEqual([]);
    expect(p.validas).toBe(1);
    const fd = arquivo(CSV);
    fd.set("status", "aprovada");
    expect(await confirmarContas(undefined, fd)).toEqual({ ok: "1 conta a pagar(s) importada(s), 1 contato(s) criado(s)." });
    const c = await prisma.document.findUniqueOrThrow({ where: { type_number: { type: "BILL", number: "CP-IMP-1" } }, include: { contact: true } });
    expect(c).toMatchObject({ status: "AUTHORISED", total: 35_137, reference: "NF 77" });
    expect(c.contact).toMatchObject({ name: "Gráfica Nova do Arquivo", isSupplier: true, isCustomer: false });
  });
});

describe("CP07, X14, X05: pedidos de compra", () => {
  it("enviar ao fornecedor enfileira o e-mail com o PDF e grava sentAt", async () => {
    const f = await fornecedor();
    const id = await pedido(f.id, 10_000);
    const { enviarDocumento, rascunhoDeEnvio } = await import("@/lib/servicos/cobranca");
    const r = await rascunhoDeEnvio(id);
    expect(r.subject).toContain("Pedido de compra");
    await enviarDocumento({ documentId: id, to: r.to, subject: r.subject, body: r.body, anexarPdf: true, incluirLink: false }, "Teste");
    const po = await prisma.document.findUniqueOrThrow({ where: { id } });
    expect(po.sentAt).not.toBeNull();
    const m = await prisma.emailMessage.findFirstOrThrow({ where: { relatedId: id } });
    expect(m.to).toBe(f.email);
    expect(JSON.parse(m.attachments)).toHaveLength(1);
  });

  it("marcar como faturado sem gerar conta; duplicar cria outro pedido em rascunho", async () => {
    const { marcarPedidoFaturado, duplicarPedido } = await import("@/lib/servicos/compras");
    const f = await fornecedor();
    const id = await pedido(f.id, 8_000);
    const antes = await prisma.document.count({ where: { type: "BILL" } });
    await marcarPedidoFaturado(id, "Teste");
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("BILLED");
    expect(await prisma.document.count({ where: { type: "BILL" } })).toBe(antes);
    await expect(marcarPedidoFaturado(id, "Teste")).rejects.toThrow("Só pedidos aprovados");
    const copia = await duplicarPedido(id, "Teste");
    expect(await prisma.document.findUniqueOrThrow({ where: { id: copia } })).toMatchObject({ type: "PURCHASE_ORDER", status: "DRAFT", contactId: f.id, total: 8_000 });
  });

  it("sinal do pedido: conta a pagar de sinal em Adiantamentos a fornecedores, descontada ao gerar a conta", async () => {
    const { pedirSinal } = await import("@/lib/servicos/vendas");
    const { recordPayment, convertDocument } = await import("@/lib/servicos/documentos");
    const f = await fornecedor();
    const po = await pedido(f.id, 20_000);
    const sinalId = await pedirSinal(po, { percentual: 25 }, "Teste");
    const sinal = await prisma.document.findUniqueOrThrow({ where: { id: sinalId }, include: { lines: true } });
    expect(sinal).toMatchObject({ type: "BILL", status: "AUTHORISED", total: 5_000, depositForId: po });
    const conta140 = await prisma.account.findUniqueOrThrow({ where: { systemKey: "SUPPLIER_DEPOSITS" } });
    expect(conta140).toMatchObject({ code: "1.1.40", name: "Adiantamentos a fornecedores", type: "CURRENT_ASSET" });
    expect(sinal.lines[0].accountId).toBe(conta140.id);
    await recordPayment({ documentId: sinalId, amount: 5_000, date: today(), bankAccountId: (await banco()).id }, "Teste");
    const contaId = await convertDocument(po, "BILL", "Teste");
    const c = await prisma.document.findUniqueOrThrow({ where: { id: contaId }, include: { lines: true } });
    expect(c.total).toBe(15_000);
    expect(c.lines.find((l) => l.unitPrice < 0)).toMatchObject({ unitPrice: -5_000, accountId: conta140.id });
  });
});

describe("X08: data planejada de pagamento", () => {
  it("define e limpa em massa só nas contas a pagar em aberto", async () => {
    const { definirDataPlanejada } = await import("@/lib/servicos/compras");
    const f = await fornecedor();
    const a = await conta(f.id, 1_017);
    const b = await conta(f.id, 2_000, "draft");
    const fat = await saveDocument({ type: "INVOICE", contactId: (await cliente()).id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "x", quantity: 1, unitPrice: 100 }] }, "draft", "Teste");
    const data = addDays(today(), 3);
    expect(await definirDataPlanejada([a, b, fat], data, "Teste")).toBe(2);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: a } })).plannedPaymentDate).toEqual(data);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: fat } })).plannedPaymentDate).toBeNull();
    expect(await definirDataPlanejada([a], null, "Teste")).toBe(1);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: a } })).plannedPaymentDate).toBeNull();
  });
});

describe("X12: aviso de conta duplicada ao salvar", () => {
  it("o editor recebe os avisos; com confirmarAvisos=1 salva mesmo assim", async () => {
    const { salvarDocumento } = await import("@/app/acoes/documentos");
    const f = await fornecedor();
    await conta(f.id, 4_213, "approve", { reference: "NF 555" });
    const payload = JSON.stringify({
      type: "BILL",
      contactId: f.id,
      issueDate: today().toISOString().slice(0, 10),
      dueDate: addDays(today(), 5).toISOString().slice(0, 10),
      reference: "NF 555",
      taxMode: "NONE",
      currency: "BRL",
      lines: [{ description: "Outra", quantity: 1, unitPrice: 4_213 }],
    });
    const antes = await prisma.document.count({ where: { contactId: f.id } });
    const r = await salvarDocumento(undefined, form({ payload, intent: "draft" }));
    expect(r?.avisos).toHaveLength(2);
    expect(r?.avisos?.[0]).toContain("referência NF 555");
    expect(await prisma.document.count({ where: { contactId: f.id } })).toBe(antes);
    const destino = await destinoDoRedirect(salvarDocumento(undefined, form({ payload, intent: "draft", confirmarAvisos: "1" })));
    expect(destino).toMatch(/^\/compras\/contas\//);
    expect(await prisma.document.count({ where: { contactId: f.id } })).toBe(antes + 1);
  });
});

describe("X13: últimos itens do fornecedor", () => {
  it("traz as linhas da conta mais recente do fornecedor", async () => {
    const { ultimosItensDoFornecedor } = await import("@/lib/servicos/compras");
    const f = await fornecedor();
    expect(await ultimosItensDoFornecedor(f.id)).toEqual([]);
    await saveDocument({ type: "BILL", contactId: f.id, issueDate: addDays(today(), -30), dueDate: today(), taxMode: "NONE", lines: [{ description: "Antiga", quantity: 1, unitPrice: 100 }] }, "draft", "Teste");
    await saveDocument(
      { type: "BILL", contactId: f.id, issueDate: addDays(today(), -2), dueDate: today(), taxMode: "NONE", lines: [{ description: "Internet", quantity: 1, unitPrice: 9_990 }, { description: "Telefone", quantity: 2, unitPrice: 4_500 }] },
      "approve",
      "Teste",
    );
    const linhas = await ultimosItensDoFornecedor(f.id);
    expect(linhas.map((l) => [l.description, l.quantity, l.unitPrice])).toEqual([
      ["Internet", 1, 9_990],
      ["Telefone", 2, 4_500],
    ]);
    expect(linhas[0].accountId).toBeTruthy();
  });
});

describe("X11: conta a pagar a partir do XML da NF-e", () => {
  const xml = (texto: string) => new TextEncoder().encode(texto);

  it("pela caixa de documentos: fornecedor criado pelo CNPJ, linhas, vencimento da duplicata e o XML anexado", async () => {
    const { enviarParaCaixa, criarDocumentoDoArquivo } = await import("@/lib/servicos/documentos-recebidos");
    const [a] = await enviarParaCaixa([{ nome: "nfe-1234.xml", bytes: xml(NFE_SIMPLES) }]);
    const id = await criarDocumentoDoArquivo(a.id, "BILL", "");
    const c = await prisma.document.findUniqueOrThrow({ where: { id }, include: { lines: true, contact: true } });
    expect(c).toMatchObject({ type: "BILL", status: "DRAFT", total: 25_500, reference: "NF-e 1234 série 1", nfeKey: "35261100000000000191550010000012341000012345" });
    expect(c.issueDate.toISOString().slice(0, 10)).toBe("2026-11-03");
    expect(c.dueDate?.toISOString().slice(0, 10)).toBe("2026-12-03");
    expect(c.contact).toMatchObject({ name: "Papelaria Teste & Cia Ltda", document: "00000000000191", isSupplier: true });
    expect(c.lines.map((l) => [l.description, l.quantity, l.unitPrice])).toEqual([["Papel sulfite A4 (caixa)", 10, 2_550]]);
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ ownerType: "Document", ownerId: id, status: "ATTACHED" });
  });

  it("a mesma chave de acesso é recusada", async () => {
    const { enviarParaCaixa, criarDocumentoDoArquivo } = await import("@/lib/servicos/documentos-recebidos");
    const [a] = await enviarParaCaixa([{ nome: "repetida.xml", bytes: xml(NFE_SIMPLES) }]);
    await expect(criarDocumentoDoArquivo(a.id, "BILL", "")).rejects.toThrow(/já foi importada/);
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ ownerType: "Inbox", status: "INBOX" });
  });

  it("fornecedor já cadastrado pelo CPF; conta usa a última conta contábil do fornecedor; parcelas nas notas ou uma conta por parcela", async () => {
    const { criarContaDaNFe, previaNFe } = await import("@/lib/servicos/compras");
    const { enviarParaCaixa } = await import("@/lib/servicos/documentos-recebidos");
    const f = await fornecedor("Produtor cadastrado", { document: "123.456.789-09" });
    const outra = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE", systemKey: null, code: { not: "6.1.99" } } });
    await saveDocument({ type: "BILL", contactId: f.id, issueDate: addDays(today(), -60), dueDate: today(), taxMode: "NONE", lines: [{ description: "Antes", quantity: 1, unitPrice: 100, accountId: outra.id }] }, "draft", "Teste");
    const previa = previaNFe(NFE_PARCELADA, await prisma.contact.findMany({ where: { isSupplier: true } }));
    expect(previa.fornecedor).toMatchObject({ id: f.id });
    const [a] = await enviarParaCaixa([{ nome: "parcelada.xml", bytes: xml(NFE_PARCELADA) }]);
    const ids = await criarContaDaNFe(a.id, { porParcela: false });
    expect(ids).toHaveLength(1);
    const c = await prisma.document.findUniqueOrThrow({ where: { id: ids[0] }, include: { lines: true } });
    expect(c).toMatchObject({ contactId: f.id, total: 151_500 });
    expect(c.lines.every((l) => l.accountId === outra.id)).toBe(true);
    expect(c.dueDate?.toISOString().slice(0, 10)).toBe("2026-11-20");
    expect(c.terms).toContain("002 · 20/12/2026 · R$ 505,00");

    await prisma.document.update({ where: { id: ids[0] }, data: { nfeKey: null } });
    const [b] = await enviarParaCaixa([{ nome: "parcelada-2.xml", bytes: xml(NFE_PARCELADA) }]);
    const tres = await criarContaDaNFe(b.id, { porParcela: true });
    const parcelas = await prisma.document.findMany({ where: { id: { in: tres } }, orderBy: { dueDate: "asc" } });
    expect(parcelas.map((p) => [p.total, p.dueDate?.toISOString().slice(0, 10), p.reference])).toEqual([
      [50_500, "2026-11-20", "NF-e 9876 série 2 · parcela 001"],
      [50_500, "2026-12-20", "NF-e 9876 série 2 · parcela 002"],
      [50_500, "2027-01-20", "NF-e 9876 série 2 · parcela 003"],
    ]);
  });
});

// ---------- Fase 2 ----------
describe("X07: regras de aprovação", () => {
  it("aprovar sem ser o aprovador exigido devolve erro claro; o aprovador certo aprova", async () => {
    const { salvarRegraAprovacao, excluirRegraAprovacao, aprovadorDoDocumento } = await import("@/lib/servicos/aprovacao");
    const { changeStatus } = await import("@/lib/servicos/documentos");
    const { comUsuario } = await import("@/lib/contexto");
    const admin = { ...(await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })), role: "ADMIN" as const };
    const fin = { ...(await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } })), role: "FINANCEIRO" as const };
    const regra = await salvarRegraAprovacao({ docType: "BILL", minAmount: 300_000, approverId: admin.id, approverRole: null });
    try {
      const f = await fornecedor();
      const id = await conta(f.id, 300_017, "submit");
      expect(await aprovadorDoDocumento({ type: "BILL", total: 300_017 })).toMatchObject({ nome: admin.name });
      await expect(comUsuario(fin, () => changeStatus(id, "approve", fin.name))).rejects.toThrow(`Esta conta a pagar precisa ser aprovada por ${admin.name}.`);
      expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("SUBMITTED");
      await comUsuario(admin, () => changeStatus(id, "approve", admin.name));
      expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("AUTHORISED");
      const pequena = await conta(f.id, 1_234, "submit");
      await comUsuario(fin, () => changeStatus(pequena, "approve", fin.name));
      expect((await prisma.document.findUniqueOrThrow({ where: { id: pequena } })).status).toBe("AUTHORISED");
      expect(await aprovadorDoDocumento({ type: "BILL", total: 1_234 })).toBeNull();
    } finally {
      await excluirRegraAprovacao(regra.id);
    }
  });

  it("aguardando a minha aprovação conta só os documentos cuja regra aponta para o usuário", async () => {
    const { salvarRegraAprovacao, excluirRegraAprovacao, aguardandoMinhaAprovacao } = await import("@/lib/servicos/aprovacao");
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    const regra = await salvarRegraAprovacao({ docType: "PURCHASE_ORDER", minAmount: 777_000, approverId: null, approverRole: "ADMIN" });
    try {
      const antes = await aguardandoMinhaAprovacao({ id: admin.id, role: "ADMIN" });
      await pedido((await fornecedor()).id, 800_000, "submit");
      expect(await aguardandoMinhaAprovacao({ id: admin.id, role: "ADMIN" })).toBe(antes + 1);
      expect(await aguardandoMinhaAprovacao({ id: fin.id, role: "FINANCEIRO" })).toBe(0);
    } finally {
      await excluirRegraAprovacao(regra.id);
    }
  });
});

describe("X06: pagamento em lote", () => {
  it("lote com 3 contas gera 3 pagamentos ligados ao lote; anular estorna todos", async () => {
    const { criarLote, anularLote } = await import("@/lib/servicos/compras");
    const b = await banco();
    const f1 = await fornecedor(undefined, { pixKeyType: "EMAIL", pixKey: "a@exemplo.com" });
    const f2 = await fornecedor(undefined, { bankCode: "001", bankAgency: "1234-5", bankAccount: "99887-6", bankAccountType: "CC", document: "11222333000144" });
    const c1 = await conta(f1.id, 10_011);
    const c2 = await conta(f2.id, 20_022);
    const c3 = await conta(f2.id, 30_033);
    const loteId = await criarLote({ bankAccountId: b.id, date: today(), reference: "Lote da semana", itens: [{ documentId: c1, amount: 10_011 }, { documentId: c2, amount: 20_022 }, { documentId: c3, amount: 15_000 }] }, "Teste");
    const lote = await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteId }, include: { payments: true } });
    expect(lote).toMatchObject({ status: "OPEN", total: 45_033, bankAccountId: b.id });
    expect(lote.number).toMatch(/^LOTE-\d{4}$/);
    expect(lote.payments).toHaveLength(3);
    expect(await prisma.journal.count({ where: { id: { in: lote.payments.map((p) => p.journalId) }, status: "POSTED" } })).toBe(3);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: c1 } })).status).toBe("PAID");
    expect((await prisma.document.findUniqueOrThrow({ where: { id: c3 } })).amountDue).toBe(15_033);

    await anularLote(loteId, "Teste");
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteId } })).status).toBe("VOIDED");
    expect(await prisma.payment.count({ where: { batchId: loteId } })).toBe(0);
    expect(await prisma.journal.count({ where: { id: { in: lote.payments.map((p) => p.journalId) }, status: "VOIDED" } })).toBe(3);
    expect(await prisma.document.findMany({ where: { id: { in: [c1, c2, c3] } }, select: { status: true, amountPaid: true } })).toEqual([
      { status: "AUTHORISED", amountPaid: 0 },
      { status: "AUTHORISED", amountPaid: 0 },
      { status: "AUTHORISED", amountPaid: 0 },
    ]);
  });

  it("recusa valor acima do saldo e conta que não está aprovada", async () => {
    const { criarLote } = await import("@/lib/servicos/compras");
    const b = await banco();
    const f = await fornecedor();
    const c = await conta(f.id, 5_055);
    const r = await conta(f.id, 5_066, "draft");
    await expect(criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: [{ documentId: c, amount: 5_056 }] }, "Teste")).rejects.toThrow("maior que o saldo");
    await expect(criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: [{ documentId: r, amount: 5_066 }] }, "Teste")).rejects.toThrow("aprovadas");
  });

  it("remessa CNAB e CSV de Pix; fornecedor sem dados bancários bloqueia; marcar como enviado", async () => {
    const { criarLote, gerarRemessa, marcarLoteEnviado } = await import("@/lib/servicos/compras");
    const { editarContaBancaria } = await import("@/lib/servicos/banco");
    const b = await banco();
    await editarContaBancaria(b.id, { name: b.account.name, bankName: b.bankName, agency: "1234-5", number: "12345-6", bankCode: "341", cnabAgreement: "CONV9", cnabCompanyCode: "EMP1", pixKey: "" });
    expect(await prisma.bankAccount.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ bankCode: "341", cnabAgreement: "CONV9", cnabCompanyCode: "EMP1" });
    const pix = await fornecedor("Fornecedor Pix do lote", { pixKeyType: "CNPJ", pixKey: "11222333000144", document: "11222333000144" });
    const sem = await fornecedor("Fornecedor sem banco");
    const c1 = await conta(pix.id, 7_077);
    const c2 = await conta(sem.id, 8_088);
    const comSem = await criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: [{ documentId: c1, amount: 7_077 }, { documentId: c2, amount: 8_088 }] }, "Teste");
    await expect(gerarRemessa(comSem, "CNAB")).rejects.toThrow("Fornecedor sem banco: sem chave Pix e sem banco, agência e conta.");
    const { anularLote } = await import("@/lib/servicos/compras");
    await anularLote(comSem, "Teste");
    const ok = await criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: [{ documentId: c1, amount: 7_077 }] }, "Teste");
    const cnab = await gerarRemessa(ok, "CNAB");
    expect(cnab.nome).toMatch(/^REMESSA-LOTE-\d{4}\.rem$/);
    expect(cnab.conteudo.split(String.fromCharCode(13, 10)).filter(Boolean).every((l) => l.length === 240)).toBe(true);
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: ok } })).fileName).toBe(cnab.nome);
    const csv = await gerarRemessa(ok, "PIX");
    expect(csv.nome).toMatch(/\.csv$/);
    expect(csv.conteudo).toContain("CNPJ;11222333000144;Fornecedor Pix do lote;11222333000144;70,77;");
    await marcarLoteEnviado(ok, "Teste");
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: ok } })).status).toBe("SENT");
  });

  it("conciliação: linha do extrato com o total do lote casa com o lote inteiro", async () => {
    const { criarLote } = await import("@/lib/servicos/compras");
    const { matchCandidates, reconcileMatch, unreconcile } = await import("@/lib/servicos/banco");
    const b = await banco();
    const f = await fornecedor();
    const c1 = await conta(f.id, 3_101);
    const c2 = await conta(f.id, 3_202);
    const loteId = await criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: [{ documentId: c1, amount: 3_101 }, { documentId: c2, amount: 3_202 }] }, "Teste");
    const cands = await matchCandidates(b.id);
    expect(cands.find((c) => c.kind === "BATCH" && c.id === loteId)).toMatchObject({ amount: -6_303 });
    const pagamentos = await prisma.payment.findMany({ where: { batchId: loteId } });
    expect(cands.some((c) => c.kind === "TRANSACTION" && pagamentos.some((p) => p.journalId === c.id))).toBe(false);
    const linha = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Débito lote", amount: -6_303 } });
    await reconcileMatch(linha.id, "BATCH", loteId, "Teste");
    expect((await prisma.statementLine.findUniqueOrThrow({ where: { id: linha.id } })).status).toBe("RECONCILED");
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteId } })).statementLineId).toBe(linha.id);
    expect((await matchCandidates(b.id)).some((c) => c.id === loteId)).toBe(false);
    await unreconcile(linha.id);
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: loteId } })).statementLineId).toBeNull();
  });
});

describe("X10: comprovante ao fornecedor", () => {
  it("pagamento avulso: e-mail de aviso de pagamento com conta, valor, data e referência", async () => {
    const { enviarComprovante } = await import("@/lib/servicos/compras");
    const { recordPayment } = await import("@/lib/servicos/documentos");
    const f = await fornecedor();
    const c = await conta(f.id, 4_404, "approve", { reference: "NF 4404" });
    const { payment } = await recordPayment({ documentId: c, amount: 4_404, date: today(), bankAccountId: (await banco()).id, reference: "PIX 123" }, "Teste");
    await enviarComprovante(payment.id, "Teste");
    const m = await prisma.emailMessage.findFirstOrThrow({ where: { relatedType: "Payment", relatedId: payment.id } });
    expect(m.to).toBe(f.email);
    expect(m.subject).toContain("Pagamento realizado");
    expect(m.text).toContain("R$ 44,04");
    expect(m.text).toContain("PIX 123");
    expect(m.text).not.toContain("{link}");
  });

  it("no lote, um e-mail por fornecedor; fornecedor sem e-mail fica de fora", async () => {
    const { criarLote, enviarComprovantesDoLote } = await import("@/lib/servicos/compras");
    const { reconcileMatch } = await import("@/lib/servicos/banco");
    const b = await banco();
    const f1 = await fornecedor();
    const f2 = await fornecedor(undefined, { email: "" });
    const ids = [await conta(f1.id, 1_111), await conta(f1.id, 2_222), await conta(f2.id, 3_333)];
    const loteId = await criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: ids.map((documentId, i) => ({ documentId, amount: [1_111, 2_222, 3_333][i] })) }, "Teste");
    // Spec 14 (R28): comprovante só de pagamento confirmado pelo banco (aqui, o lote conciliado com o extrato).
    const linha = await prisma.statementLine.create({ data: { bankAccountId: b.id, date: today(), payee: "Débito lote comprovantes", amount: -6_666 } });
    await reconcileMatch(linha.id, "BATCH", loteId, "Teste");
    expect(await enviarComprovantesDoLote(loteId, "Teste")).toEqual({ enviados: 1, semEmail: 1 });
    const m = await prisma.emailMessage.findFirstOrThrow({ where: { relatedType: "BatchPayment", relatedId: loteId } });
    expect(m.to).toBe(f1.email);
    expect(m.text).toContain("R$ 33,33");
  });
});

// ---------- Fase 3 ----------
describe("X09: adiantamentos e créditos", () => {
  async function fatura(contactId: string, valor: number) {
    return saveDocument({ type: "INVOICE", contactId, issueDate: today(), dueDate: addDays(today(), 10), taxMode: "NONE", lines: [{ description: "Serviço vendido", quantity: 1, unitPrice: valor }] }, "approve", "Teste");
  }
  const saldoAR = async (contactId: string) => {
    const ar = await prisma.account.findUniqueOrThrow({ where: { systemKey: "AR" } });
    const r = await prisma.journalLine.aggregate({ where: { accountId: ar.id, contactId, journal: { status: "POSTED" } }, _sum: { debit: true, credit: true } });
    return (r._sum.debit ?? 0) - (r._sum.credit ?? 0);
  };
  const balanceteFecha = async () => {
    const r = await prisma.journalLine.aggregate({ where: { journal: { status: "POSTED" } }, _sum: { debit: true, credit: true } });
    return r._sum.debit === r._sum.credit;
  };

  it("pagamento a maior gera crédito do cliente; alocar zera outra fatura; balancete continua fechando", async () => {
    const { recordPayment } = await import("@/lib/servicos/documentos");
    const { alocarCredito, creditosDoContato } = await import("@/lib/servicos/creditos");
    const c = await cliente();
    const b = await banco();
    const f1 = await fatura(c.id, 5_005);
    await expect(recordPayment({ documentId: f1, amount: 6_255, date: today(), bankAccountId: b.id }, "Teste")).rejects.toThrow("maior que o saldo devido");
    await recordPayment({ documentId: f1, amount: 6_255, date: today(), bankAccountId: b.id, excedenteComoCredito: true }, "Teste");
    expect(await prisma.document.findUniqueOrThrow({ where: { id: f1 } })).toMatchObject({ status: "PAID", amountPaid: 5_005, amountDue: 0 });
    const [cred] = await creditosDoContato(c.id);
    expect(cred).toMatchObject({ side: "AR", kind: "OVERPAYMENT", amount: 1_250, remaining: 1_250, bankAccountId: b.id });
    const lanc = await prisma.journal.findUniqueOrThrow({ where: { id: cred.journalId! }, include: { lines: true } });
    expect(lanc.lines.find((l) => l.accountId === b.accountId)).toMatchObject({ debit: 1_250 });
    expect(await saldoAR(c.id)).toBe(-1_250);

    const f2 = await fatura(c.id, 1_250);
    const lancamentosAntes = await prisma.journal.count();
    await alocarCredito(cred.id, f2, 1_250, "Teste");
    expect(await prisma.document.findUniqueOrThrow({ where: { id: f2 } })).toMatchObject({ status: "PAID", amountDue: 0, amountPaid: 1_250 });
    expect((await prisma.credit.findUniqueOrThrow({ where: { id: cred.id } })).remaining).toBe(0);
    expect(await prisma.journal.count()).toBe(lancamentosAntes);
    expect(await saldoAR(c.id)).toBe(0);
    expect(await balanceteFecha()).toBe(true);
    await expect(alocarCredito(cred.id, f2, 1, "Teste")).rejects.toThrow();
  });

  it("adiantamento a fornecedor: pagar, alocar em conta a pagar e devolver o resto pelo banco", async () => {
    const { receberAdiantamento, alocarCredito, devolverCredito } = await import("@/lib/servicos/creditos");
    const f = await fornecedor();
    const b = await banco();
    const ap = await prisma.account.findUniqueOrThrow({ where: { systemKey: "AP" } });
    const credId = await receberAdiantamento({ contactId: f.id, side: "AP", amount: 9_009, date: today(), bankAccountId: b.id, reference: "Adiantamento obra" }, "Teste");
    const cred = await prisma.credit.findUniqueOrThrow({ where: { id: credId }, include: { allocations: true } });
    expect(cred).toMatchObject({ kind: "PREPAYMENT", side: "AP", remaining: 9_009 });
    const j = await prisma.journal.findUniqueOrThrow({ where: { id: cred.journalId! }, include: { lines: true } });
    expect(j.lines.find((l) => l.accountId === ap.id)).toMatchObject({ debit: 9_009, contactId: f.id });
    expect(j.lines.find((l) => l.accountId === b.accountId)).toMatchObject({ credit: 9_009 });

    const c = await conta(f.id, 6_006);
    await alocarCredito(credId, c, 6_006, "Teste");
    expect(await prisma.document.findUniqueOrThrow({ where: { id: c } })).toMatchObject({ status: "PAID" });
    const devId = await devolverCredito(credId, { amount: 3_003, date: today(), bankAccountId: b.id }, "Teste");
    const dev = await prisma.creditAllocation.findUniqueOrThrow({ where: { id: devId } });
    expect(dev).toMatchObject({ documentId: null, amount: 3_003 });
    const jd = await prisma.journal.findUniqueOrThrow({ where: { id: dev.journalId! }, include: { lines: true } });
    expect(jd.lines.find((l) => l.accountId === b.accountId)).toMatchObject({ debit: 3_003 });
    expect(jd.lines.find((l) => l.accountId === ap.id)).toMatchObject({ credit: 3_003 });
    expect((await prisma.credit.findUniqueOrThrow({ where: { id: credId } })).remaining).toBe(0);
    await expect(devolverCredito(credId, { amount: 1, date: today(), bankAccountId: b.id }, "Teste")).rejects.toThrow("passa do saldo do crédito");
  });

  it("crédito disponível do contato para o aviso Usar crédito", async () => {
    const { receberAdiantamento, creditoDisponivel } = await import("@/lib/servicos/creditos");
    const c = await cliente();
    expect(await creditoDisponivel(c.id, "AR")).toBe(0);
    await receberAdiantamento({ contactId: c.id, side: "AR", amount: 2_002, date: today(), bankAccountId: (await banco()).id, reference: "" }, "Teste");
    expect(await creditoDisponivel(c.id, "AR")).toBe(2_002);
    expect(await creditoDisponivel(c.id, "AP")).toBe(0);
  });
});

// ---------- Fase 4 ----------
describe("CP13, CP14, CP15, X15: despesas completas", () => {
  async function contaDeDespesa() {
    return prisma.account.findUniqueOrThrow({ where: { code: "6.1.05" } }); // já aparece em despesas no seed
  }
  async function usuarios() {
    const admin = await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    return { admin, fin };
  }

  it("lançar em nome de outro, editar recusada (volta para rascunho) e recusar com motivo", async () => {
    const { salvarDespesa, enviarDespesas, recusarDespesas } = await import("@/lib/servicos/despesas");
    const { admin, fin } = await usuarios();
    const acc = await contaDeDespesa();
    const id = await salvarDespesa({ userId: admin.id, payee: "Táxi do aeroporto", description: "Visita", date: today(), amount: 8_101, accountId: acc.id, kind: "RECEIPT", intent: "submit" }, { id: fin.id, name: fin.name });
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id } })).toMatchObject({ userId: admin.id, status: "SUBMITTED" });
    await expect(salvarDespesa({ id, userId: admin.id, payee: "x", description: "", date: today(), amount: 1, accountId: acc.id, kind: "RECEIPT", intent: "draft" }, { id: fin.id, name: fin.name })).rejects.toThrow("Só rascunho ou recusada");
    expect(await recusarDespesas([id], "Falta o recibo", fin.name)).toBe(1);
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "DECLINED", declineReason: "Falta o recibo" });
    await expect(recusarDespesas([id], "", fin.name)).rejects.toThrow("motivo");
    await salvarDespesa({ id, userId: admin.id, payee: "Táxi do aeroporto", description: "Com recibo", date: today(), amount: 8_101, accountId: acc.id, kind: "RECEIPT", intent: "draft" }, { id: fin.id, name: fin.name });
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "DRAFT", description: "Com recibo", declineReason: "" });
    expect(await enviarDespesas([id], fin.name)).toBe(1);
    expect(await prisma.auditLog.count({ where: { entity: "ExpenseClaim", entityId: id } })).toBeGreaterThanOrEqual(3);
  });

  it("aprovar e pagar todas: um lançamento por solicitante na conta escolhida", async () => {
    const { salvarDespesa, aprovarDespesas, pagarDespesas } = await import("@/lib/servicos/despesas");
    const { admin, fin } = await usuarios();
    const acc = await contaDeDespesa();
    const b = await banco();
    const sys = await prisma.account.findUniqueOrThrow({ where: { systemKey: "EXPENSE_CLAIMS" } });
    const novo = (userId: string, amount: number) => salvarDespesa({ userId, payee: "Almoço", description: "", date: today(), amount, accountId: acc.id, kind: "RECEIPT", intent: "submit" }, { id: fin.id, name: fin.name });
    const ids = [await novo(admin.id, 1_201), await novo(admin.id, 1_302), await novo(fin.id, 1_403)];
    expect(await aprovarDespesas(ids, fin.name)).toBe(3);
    expect(await prisma.expenseClaim.count({ where: { id: { in: ids }, status: "APPROVED" } })).toBe(3);
    const antes = await prisma.journal.count({ where: { sourceType: "EXPENSE_PAYMENT" } });
    expect(await pagarDespesas(ids, { bankAccountId: b.id, date: today() }, fin.name)).toEqual({ pagas: 3, lancamentos: 2 });
    const js = await prisma.journal.findMany({ where: { sourceType: "EXPENSE_PAYMENT" }, include: { lines: true }, orderBy: { createdAt: "desc" }, take: 2 });
    expect(await prisma.journal.count({ where: { sourceType: "EXPENSE_PAYMENT" } })).toBe(antes + 2);
    expect(js.map((j) => j.lines.find((l) => l.accountId === b.accountId)?.credit).sort()).toEqual([1_403, 2_503]);
    expect(js.every((j) => j.lines.some((l) => l.accountId === sys.id && l.debit > 0))).toBe(true);
    expect(await prisma.expenseClaim.count({ where: { id: { in: ids }, status: "PAID" } })).toBe(3);
  });

  it("despesa no cartão corporativo: lança contra a conta do cartão e não cai em reembolso", async () => {
    const { salvarDespesa, aprovarDespesas } = await import("@/lib/servicos/despesas");
    const { fin } = await usuarios();
    const acc = await contaDeDespesa();
    const cartao = await prisma.account.findUniqueOrThrow({ where: { code: "2.1.05" } });
    const reembolsos = await prisma.account.findUniqueOrThrow({ where: { systemKey: "EXPENSE_CLAIMS" } });
    const id = await salvarDespesa({ userId: fin.id, payee: "Hotel", description: "", date: today(), amount: 30_303, accountId: acc.id, kind: "CARD", cardAccountId: cartao.id, intent: "submit" }, { id: fin.id, name: fin.name });
    await aprovarDespesas([id], fin.name);
    const e = await prisma.expenseClaim.findUniqueOrThrow({ where: { id } });
    expect(e).toMatchObject({ status: "PAID", reimbursable: false, kind: "CARD", cardAccountId: cartao.id });
    const j = await prisma.journal.findFirstOrThrow({ where: { sourceType: "EXPENSE", sourceId: id }, include: { lines: true } });
    expect(j.lines.find((l) => l.accountId === cartao.id)).toMatchObject({ credit: 30_303 });
    expect(j.lines.some((l) => l.accountId === reembolsos.id)).toBe(false);
    expect(await prisma.expenseClaim.count({ where: { id, status: "APPROVED" } })).toBe(0);
  });

  it("regra de aprovação de despesa: quem não é o aprovador recebe erro", async () => {
    const { salvarDespesa, aprovarDespesas } = await import("@/lib/servicos/despesas");
    const { salvarRegraAprovacao, excluirRegraAprovacao } = await import("@/lib/servicos/aprovacao");
    const { comUsuario } = await import("@/lib/contexto");
    const { admin, fin } = await usuarios();
    const acc = await contaDeDespesa();
    const regra = await salvarRegraAprovacao({ docType: "EXPENSE", minAmount: 50_000, approverId: admin.id, approverRole: null });
    try {
      const id = await salvarDespesa({ userId: fin.id, payee: "Curso", description: "", date: today(), amount: 60_606, accountId: acc.id, kind: "RECEIPT", intent: "submit" }, { id: fin.id, name: fin.name });
      await expect(comUsuario({ id: fin.id, name: fin.name, role: "FINANCEIRO" }, () => aprovarDespesas([id], fin.name))).rejects.toThrow(`Esta despesa precisa ser aprovada por ${admin.name}.`);
      expect(await comUsuario({ id: admin.id, name: admin.name, role: "ADMIN" }, () => aprovarDespesas([id], admin.name))).toBe(1);
    } finally {
      await excluirRegraAprovacao(regra.id);
    }
  });
});

describe("CP18, V02: despesas faturáveis repassadas ao cliente", () => {
  it("conta a pagar e despesa faturáveis aparecem por cliente; repasse marca e libera ao anular", async () => {
    const { listarFaturaveis, adicionarAFatura, despesasFaturaveisEmAberto } = await import("@/lib/servicos/faturaveis");
    const { salvarDespesa, aprovarDespesas } = await import("@/lib/servicos/despesas");
    const { voidDocument, changeStatus } = await import("@/lib/servicos/documentos");
    const cli = await cliente();
    const f = await fornecedor();
    const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    const acc = await prisma.account.findUniqueOrThrow({ where: { code: "6.1.05" } });
    const billId = await saveDocument(
      {
        type: "BILL",
        contactId: f.id,
        issueDate: today(),
        dueDate: today(),
        taxMode: "NONE",
        lines: [
          { description: "Frete repassado", quantity: 1, unitPrice: 10_000, billable: true, billableContactId: cli.id },
          { description: "Frete interno", quantity: 1, unitPrice: 999 },
        ],
      },
      "approve",
      "Teste",
    );
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: billId, billable: true } });
    const despId = await salvarDespesa({ userId: fin.id, payee: "Estacionamento do cliente", description: "", date: today(), amount: 2_000, accountId: acc.id, kind: "RECEIPT", billable: true, contactId: cli.id, intent: "submit" }, { id: fin.id, name: fin.name });
    await aprovarDespesas([despId], "Teste");

    const grupos = await listarFaturaveis();
    const g = grupos.find((x) => x.contactId === cli.id)!;
    expect(g.itens.map((i) => [i.origem, i.id, i.valor])).toEqual(expect.arrayContaining([["LINHA", linha.id, 10_000], ["DESPESA", despId, 2_000]]));
    expect(g.total).toBe(12_000);
    expect((await despesasFaturaveisEmAberto({ contactId: cli.id })).total).toBe(12_000);

    const fatId = await adicionarAFatura(cli.id, g.itens.map((i) => `${i.origem}:${i.id}`), 10, "Teste");
    const fat = await prisma.document.findUniqueOrThrow({ where: { id: fatId }, include: { lines: true } });
    expect(fat).toMatchObject({ type: "INVOICE", status: "DRAFT", contactId: cli.id, total: 13_200 });
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).billedInvoiceId).toBe(fatId);
    expect((await prisma.expenseClaim.findUniqueOrThrow({ where: { id: despId } })).invoiceId).toBe(fatId);
    expect((await listarFaturaveis()).find((x) => x.contactId === cli.id)).toBeUndefined();

    // completa o mesmo rascunho na próxima vez
    const extra = await saveDocument({ type: "BILL", contactId: f.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Taxa extra", quantity: 1, unitPrice: 500, billable: true, billableContactId: cli.id }] }, "approve", "Teste");
    const linhaExtra = await prisma.documentLine.findFirstOrThrow({ where: { documentId: extra } });
    expect(await adicionarAFatura(cli.id, [`LINHA:${linhaExtra.id}`], 0, "Teste")).toBe(fatId);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: fatId } })).total).toBe(13_700);

    await changeStatus(fatId, "approve", "Teste");
    await voidDocument(fatId, "Teste");
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).billedInvoiceId).toBeNull();
    expect((await prisma.expenseClaim.findUniqueOrThrow({ where: { id: despId } })).invoiced).toBe(false);
    expect((await listarFaturaveis()).find((x) => x.contactId === cli.id)?.total).toBe(12_500);
  });

  it("linha de conta a pagar faturável com projeto entra no faturamento do projeto (spec 10)", async () => {
    const { loadProjetoFat, invoiceProject } = await import("@/lib/servicos/projetos");
    const cli = await cliente();
    const f = await fornecedor();
    const p = await prisma.project.create({ data: { name: `Projeto compras ${seq}`, contactId: cli.id, status: "IN_PROGRESS" } });
    const billId = await saveDocument({ type: "BILL", contactId: f.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Material da obra", quantity: 1, unitPrice: 7_007, projectId: p.id, billable: true }] }, "approve", "Teste");
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: billId } });
    const { fat } = await loadProjetoFat(p.id);
    expect(fat.despesas).toEqual([expect.objectContaining({ id: `LINHA:${linha.id}`, amount: 7_007, payee: f.name })]);
    const fatId = await invoiceProject(p.id, "Teste", { horas: "NENHUM", despesas: "SEPARADAS" });
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).billedInvoiceId).toBe(fatId);
    expect((await loadProjetoFat(p.id)).fat.despesas).toEqual([]);
  });
});
