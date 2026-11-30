// Spec 13 (Z3): importar o retorno CNAB 240 de pagamentos do lote. Confirmado fica registrado;
// rejeitado estorna o pagamento daquela conta (volta a aguardar pagamento), com histórico e auditoria;
// importar de novo não repete efeito.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addDays, today } from "@/lib/contabil/datas";
import { saveDocument } from "@/lib/servicos/documentos";
import { criarLote, gerarRemessa, importarRetornoLote, marcarLoteEnviado, reabrirLote } from "@/lib/servicos/compras";
import { editarContaBancaria } from "@/lib/servicos/banco";
import { comoUsuario, form } from "./sessao";
import { retornoDaRemessa } from "../fixtures/cnab-retorno";

beforeAll(async () => {
  await comoUsuario("FINANCEIRO");
});
afterAll(async () => {
  await prisma.$disconnect();
});

let seq = 0;
async function fornecedor(extra: Record<string, unknown>) {
  seq++;
  return prisma.contact.create({ data: { name: `Fornecedor retorno ${seq}`, isSupplier: true, email: `ret${seq}@exemplo.com`, ...extra } });
}
async function conta(contactId: string, valor: number) {
  return saveDocument(
    { type: "BILL", contactId, issueDate: today(), dueDate: addDays(today(), 10), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: valor }] },
    "approve",
    "Teste",
  );
}

/** Lote enviado com 3 contas (TED, Pix, Pix); devolve ids, números e o texto da remessa. */
async function loteEnviado() {
  const b = await prisma.bankAccount.findFirstOrThrow({ include: { account: true }, orderBy: { account: { code: "asc" } } });
  await editarContaBancaria(b.id, { name: b.account.name, bankName: b.bankName, agency: "1234-5", number: "12345-6", bankCode: "341", cnabAgreement: "CONV9", cnabCompanyCode: "", pixKey: "" });
  const ted = await fornecedor({ bankCode: "001", bankAgency: "0567-8", bankAccount: "123456-7", bankAccountType: "CC", document: "11222333000144" });
  const pix = await fornecedor({ pixKeyType: "EMAIL", pixKey: `pix${seq}@exemplo.com`, document: "76134712060" });
  const c1 = await conta(ted.id, 10_000);
  const c2 = await conta(pix.id, 2_500);
  const c3 = await conta(pix.id, 3_750);
  const id = await criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: [{ documentId: c1, amount: 10_000 }, { documentId: c2, amount: 2_500 }, { documentId: c3, amount: 3_750 }] }, "Teste");
  const remessa = await gerarRemessa(id, "CNAB");
  await marcarLoteEnviado(id, "Teste");
  const docs = await prisma.document.findMany({ where: { id: { in: [c1, c2, c3] } } });
  const numero = (docId: string) => docs.find((d) => d.id === docId)!.number;
  return { id, c1, c2, c3, n1: numero(c1), n2: numero(c2), n3: numero(c3), remessa: remessa.conteudo };
}

const doc = (id: string) => prisma.document.findUniqueOrThrow({ where: { id } });
const historico = async (documentId: string, action: string) => prisma.history.count({ where: { documentId, action } });

describe("retorno de pagamentos do lote [X06]", () => {
  it("confirma, rejeita com o motivo do banco (estornando só aquela conta) e deixa agendado", async () => {
    const l = await loteEnviado();
    const pagoAntes = await prisma.payment.findFirstOrThrow({ where: { batchId: l.id, documentId: l.c2 } });
    const texto = retornoDaRemessa(l.remessa, { [l.n1]: { ocorrencias: "00", nossoNumero: "BCO-1" }, [l.n2]: { ocorrencias: "AN" }, [l.n3]: { ocorrencias: "BD" } });

    const r = await importarRetornoLote(l.id, "RETORNO.ret", texto, "Teste");
    expect(r).toEqual({ confirmados: 1, rejeitados: 1, pendentes: 1, semMudanca: 0 });

    // rejeitado: pagamento estornado, lançamento anulado, conta volta a aguardar pagamento
    expect(await doc(l.c2)).toMatchObject({ status: "AUTHORISED", amountPaid: 0, amountDue: 2_500 });
    expect(await prisma.payment.count({ where: { id: pagoAntes.id } })).toBe(0);
    expect((await prisma.journal.findUniqueOrThrow({ where: { id: pagoAntes.journalId } })).status).toBe("VOIDED");
    const hist = await prisma.history.findFirstOrThrow({ where: { documentId: l.c2, action: "Pagamento rejeitado pelo banco" } });
    expect(hist.detail).toContain("AN — Conta Corrente/DV/Conta de Pagamento do Favorecido Inválido");
    // as outras continuam pagas
    expect((await doc(l.c1)).status).toBe("PAID");
    expect((await doc(l.c3)).status).toBe("PAID");
    expect(await historico(l.c1, "Pagamento confirmado pelo banco")).toBe(1);

    // lote: total sem o rejeitado; situação de cada pagamento guardada
    const lote = await prisma.batchPayment.findUniqueOrThrow({ where: { id: l.id }, include: { payments: true } });
    expect(lote).toMatchObject({ total: 13_750, status: "SENT" });
    expect(lote.payments).toHaveLength(2);
    const itens = await prisma.batchReturnItem.findMany({ where: { batchId: l.id }, orderBy: { seuNumero: "asc" } });
    expect(itens.map((i) => [i.seuNumero, i.status, i.codes])).toEqual([
      [l.n1, "CONFIRMED", "00"],
      [l.n2, "REJECTED", "AN"],
      [l.n3, "PENDING", "BD"],
    ]);
    expect(itens[0].bankReference).toBe("BCO-1");
    expect(itens[1]).toMatchObject({ documentId: l.c2, paymentId: pagoAntes.id, amount: 2_500 });

    // auditoria do lote
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "BatchPayment", entityId: l.id, summary: { contains: "Retorno" } } });
    expect(log.summary).toContain("1 confirmado");
    expect(log.summary).toContain("1 rejeitado");
    expect(log.summary).toContain("RETORNO.ret");
  });

  it("importar o mesmo arquivo de novo é recusado e não repete efeito; outro arquivo só aplica o que mudou", async () => {
    const l = await loteEnviado();
    const primeiro = retornoDaRemessa(l.remessa, { [l.n1]: { ocorrencias: "00" }, [l.n2]: { ocorrencias: "AN" }, [l.n3]: { ocorrencias: "BD" } });
    await importarRetornoLote(l.id, "R1.ret", primeiro, "Teste");
    await expect(importarRetornoLote(l.id, "R1-copia.ret", primeiro.replace(/\r\n/g, "\n"), "Teste")).rejects.toThrow("já foi importado");
    expect(await prisma.batchReturn.count({ where: { batchId: l.id } })).toBe(1);
    expect(await prisma.batchReturnItem.count({ where: { batchId: l.id } })).toBe(3);

    // segundo retorno do banco: o agendado foi pago; o rejeitado vem de novo
    const segundo = retornoDaRemessa(l.remessa, { [l.n1]: { ocorrencias: "00" }, [l.n2]: { ocorrencias: "AN" }, [l.n3]: { ocorrencias: "00" } }, { nsa: 999 });
    const r = await importarRetornoLote(l.id, "R2.ret", segundo, "Teste");
    expect(r).toEqual({ confirmados: 1, rejeitados: 0, pendentes: 0, semMudanca: 2 });
    expect(await historico(l.c2, "Pagamento estornado")).toBe(1);
    expect(await historico(l.c2, "Pagamento rejeitado pelo banco")).toBe(1);
    expect(await historico(l.c1, "Pagamento confirmado pelo banco")).toBe(1);
    expect(await historico(l.c3, "Pagamento confirmado pelo banco")).toBe(1);
    expect(await doc(l.c2)).toMatchObject({ status: "AUTHORISED", amountDue: 2_500 });
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: l.id } })).total).toBe(13_750);
  });

  it("arquivo que não bate com o lote é recusado inteiro, sem efeito", async () => {
    const l = await loteEnviado();
    const valorErrado = retornoDaRemessa(l.remessa, { [l.n1]: { ocorrencias: "AN", valor: 9_999 } });
    await expect(importarRetornoLote(l.id, "x.ret", valorErrado, "Teste")).rejects.toThrow(`${l.n1}: valor no retorno R$ 99,99, no lote R$ 100,00`);
    const outro = retornoDaRemessa(l.remessa.replace(l.n2.padEnd(20, " "), "CP-NAO-EXISTE".padEnd(20, " ")), { "CP-NAO-EXISTE": { ocorrencias: "AN" } });
    await expect(importarRetornoLote(l.id, "y.ret", outro, "Teste")).rejects.toThrow("CP-NAO-EXISTE não é deste lote");
    const outroBanco = retornoDaRemessa(l.remessa, {}).replace(/^341/gm, "001");
    await expect(importarRetornoLote(l.id, "z.ret", outroBanco, "Teste")).rejects.toThrow("banco 001");
    expect(await prisma.batchReturn.count({ where: { batchId: l.id } })).toBe(0);
    expect(await prisma.payment.count({ where: { batchId: l.id } })).toBe(3);
  });

  it("lote em aberto ou conciliado não recebe retorno com rejeição; lote com pagamento confirmado não é reaberto", async () => {
    const l = await loteEnviado();
    const texto = retornoDaRemessa(l.remessa, { [l.n1]: { ocorrencias: "00" }, [l.n2]: { ocorrencias: "AN" } });
    await reabrirLote(l.id, "teste", "Teste");
    await expect(importarRetornoLote(l.id, "a.ret", texto, "Teste")).rejects.toThrow("Marque o lote como enviado");
    await marcarLoteEnviado(l.id, "Teste");
    await prisma.batchPayment.update({ where: { id: l.id }, data: { statementLineId: "linha-do-teste" } });
    await expect(importarRetornoLote(l.id, "a.ret", texto, "Teste")).rejects.toThrow("conciliado com o extrato");
    await prisma.batchPayment.update({ where: { id: l.id }, data: { statementLineId: null } });

    await importarRetornoLote(l.id, "a.ret", texto, "Teste");
    await expect(reabrirLote(l.id, "banco recusou", "Teste")).rejects.toThrow("O banco já aceitou ou confirmou pagamentos deste lote");
  });

  it("B7: lote com pagamento agendado pelo banco (BD) também não é reaberto; só rejeitados, sim", async () => {
    const agendado = await loteEnviado();
    await importarRetornoLote(agendado.id, "bd.ret", retornoDaRemessa(agendado.remessa, { [agendado.n1]: { ocorrencias: "BD" } }), "Teste");
    await expect(reabrirLote(agendado.id, "banco recusou", "Teste")).rejects.toThrow("O banco já aceitou ou confirmou pagamentos deste lote");

    const rejeitado = await loteEnviado();
    await importarRetornoLote(rejeitado.id, "bd.ret", retornoDaRemessa(rejeitado.remessa, { [rejeitado.n1]: { ocorrencias: "BD" } }), "Teste");
    await importarRetornoLote(rejeitado.id, "an.ret", retornoDaRemessa(rejeitado.remessa, { [rejeitado.n1]: { ocorrencias: "AN" } }, { nsa: 5 }), "Teste");
    await reabrirLote(rejeitado.id, "banco recusou o resto do arquivo", "Teste");
    expect((await prisma.batchPayment.findUniqueOrThrow({ where: { id: rejeitado.id } })).status).toBe("OPEN");
  });

  it("B3: conta com número em minúsculas e acento casa pelo seu número da remessa (normalizado)", async () => {
    const b = await prisma.bankAccount.findFirstOrThrow({ include: { account: true }, orderBy: { account: { code: "asc" } } });
    await editarContaBancaria(b.id, { name: b.account.name, bankName: b.bankName, agency: "1234-5", number: "12345-6", bankCode: "341", cnabAgreement: "CONV9", cnabCompanyCode: "", pixKey: "" });
    const ted = await fornecedor({ bankCode: "001", bankAgency: "0567-8", bankAccount: "123456-7", bankAccountType: "CC", document: "11222333000144" });
    const id = await conta(ted.id, 4_000);
    await prisma.document.update({ where: { id }, data: { number: `cp-ação-${seq}` } });
    const lote = await criarLote({ bankAccountId: b.id, date: today(), reference: "", itens: [{ documentId: id, amount: 4_000 }] }, "Teste");
    const remessa = await gerarRemessa(lote, "CNAB");
    await marcarLoteEnviado(lote, "Teste");
    const r = await importarRetornoLote(lote, "b3.ret", retornoDaRemessa(remessa.conteudo, { [`CP-ACAO-${seq}`]: { ocorrencias: "AN" } }), "Teste");
    expect(r.rejeitados).toBe(1);
    expect(await doc(id)).toMatchObject({ status: "AUTHORISED", amountDue: 4_000 });
  });

  it("a tela importa pelo formulário; LEITURA não importa", async () => {
    const { importarRetornoAcao } = await import("@/app/acoes/compras");
    const l = await loteEnviado();
    const texto = retornoDaRemessa(l.remessa, { [l.n1]: { ocorrencias: "00" } });
    const fd = form({ id: l.id });
    fd.set("arquivo", new File([texto], "RETORNO.RET", { type: "text/plain" }));

    await comoUsuario("LEITURA");
    expect((await importarRetornoAcao(undefined, fd))?.error).toBeTruthy();
    expect(await prisma.batchReturn.count({ where: { batchId: l.id } })).toBe(0);

    await comoUsuario("FINANCEIRO");
    expect(await importarRetornoAcao(undefined, fd)).toEqual({ ok: "Retorno importado: 1 confirmado, 0 rejeitados, 0 agendados." });
    expect(await prisma.batchReturn.count({ where: { batchId: l.id, fileName: "RETORNO.RET" } })).toBe(1);
  });
});
