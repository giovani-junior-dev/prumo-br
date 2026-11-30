// Spec 02: fundação comum que grava no banco (contexto, auditoria, bloqueio, anexos, e-mail, agenda, rastreio).
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { acao } from "@/lib/acao";
import { comUsuario, usuarioAtual } from "@/lib/contexto";
import { addDays, formatDate, today } from "@/lib/contabil/datas";
import { changeStatus, recordPayment, removePayment, saveDocument, voidDocument } from "@/lib/servicos/documentos";
import { reconcileCreate } from "@/lib/servicos/banco";
import { anularLancamento, salvarConta, salvarLancamento } from "@/app/acoes/contabilidade";
import { createJournal } from "@/lib/servicos/razao";
import { salvarContato, salvarItem } from "@/app/acoes/cadastros";
import { consultarDocumentos } from "@/lib/documentos/lista";
import { lerColunas, visoesDe } from "@/lib/servicos/listas";
import { compartilharVisao, duplicarVisao, excluirVisao, renomearVisao, salvarColunas, salvarVisao } from "@/app/acoes/listas";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

afterAll(() => prisma.$disconnect());

describe("acao(papel, fn)", () => {
  const quemSou = (papel: "TODOS" | "ESCRITA" | "ADMIN") => acao(papel, async () => ({ ok: usuarioAtual().userName }));

  it("recusa LEITURA em ação de escrita com mensagem amigável", async () => {
    await comoUsuario("LEITURA");
    expect(await quemSou("ESCRITA")(undefined, form({}))).toEqual({ error: "Seu perfil é somente leitura." });
  });

  it("recusa FINANCEIRO em ação de administrador", async () => {
    await comoUsuario("FINANCEIRO");
    expect(await quemSou("ADMIN")(undefined, form({}))).toEqual({ error: "Só administradores podem alterar isso." });
  });

  it("roda o corpo com o usuário da sessão no contexto", async () => {
    const u = await comoUsuario("FINANCEIRO");
    expect(await quemSou("ESCRITA")(undefined, form({}))).toEqual({ ok: u!.name });
    await comoUsuario("LEITURA");
    expect((await quemSou("TODOS")(undefined, form({})))?.ok).toBeTruthy();
  });

  it("converte erro em mensagem e deixa o redirect passar", async () => {
    await comoUsuario("ADMIN");
    expect(await acao("ADMIN", async () => { throw new Error("Falhou."); })(undefined, form({}))).toEqual({ error: "Falhou." });
    const { redirect } = await import("next/navigation");
    await expect(acao("ADMIN", async () => redirect("/x"))(undefined, form({}))).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
  });
});

// ---------- 1.2 Auditoria ----------
describe("auditoria", () => {
  const ultimos = (entity: string, entityId: string) => prisma.auditLog.findMany({ where: { entity, entityId }, orderBy: { at: "asc" } });
  const fatura = async (unitPrice: number, id?: string) => {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    return saveDocument({ id, type: "INVOICE", contactId: cliente.id, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Consultoria", quantity: 1, unitPrice }] }, "draft", "Teste");
  };

  it("grava antes e depois ao editar fatura, com o usuário do contexto", async () => {
    const id = await fatura(10_000);
    const fin = await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } });
    await comUsuario({ id: fin.id, name: fin.name, role: "FINANCEIRO" }, () => fatura(25_000, id));
    const logs = await ultimos("Document", id);
    expect(logs.map((l) => l.action)).toEqual(["CREATE", "UPDATE"]);
    const [criado, editado] = logs;
    expect(criado.before).toBeNull();
    expect(criado.userName).toBe("Sistema");
    expect(editado.userName).toBe(fin.name);
    expect(editado.userId).toBe(fin.id);
    expect(JSON.parse(editado.before!)).toMatchObject({ total: 10_000 });
    expect(JSON.parse(editado.after!)).toMatchObject({ total: 25_000 });
    expect(editado.summary).toContain("total");
  });

  it("anular e pagar também ficam no log", async () => {
    const id = await fatura(5_000);
    await changeStatus(id, "approve", "Teste");
    const banco = await prisma.bankAccount.findFirstOrThrow();
    const { payment } = await recordPayment({ documentId: id, amount: 1_000, date: today(), bankAccountId: banco.id }, "Teste");
    expect((await ultimos("Payment", payment.id)).map((l) => l.action)).toEqual(["CREATE"]);
    await removePayment(payment.id, "Teste");
    expect((await ultimos("Payment", payment.id)).map((l) => l.action)).toEqual(["CREATE", "DELETE"]);
    await voidDocument(id, "Teste");
    const doc = await ultimos("Document", id);
    expect(doc.map((l) => l.action)).toContain("VOID");
    expect(JSON.parse(doc.at(-1)!.after!)).toMatchObject({ status: "VOIDED" });
  });

  it("lançamento manual, conta do plano, contato e produto gravam pelo usuário da action", async () => {
    const u = await comoUsuario("ADMIN");
    const [a, b] = await prisma.account.findMany({ where: { type: "EXPENSE" }, take: 2 });
    await destinoDoRedirect(salvarLancamento(undefined, (() => {
      const fd = form({ date: "2026-11-05", narration: "Ajuste auditado", intent: "post" });
      for (const [acc, d, c] of [[a.id, "10,00", ""], [b.id, "", "10,00"]]) {
        fd.append("accountId", acc); fd.append("debit", d); fd.append("credit", c); fd.append("lineDesc", "");
      }
      return fd;
    })()));
    const j = await prisma.journal.findFirstOrThrow({ where: { narration: "Ajuste auditado" } });
    expect(await ultimos("Journal", j.id)).toMatchObject([{ action: "CREATE", userName: u!.name }]);

    expect(await salvarConta(undefined, form({ id: a.id, code: a.code, name: a.name + " (auditada)", type: a.type, description: "" }))).toEqual({ ok: "Conta salva." });
    const conta = await ultimos("Account", a.id);
    expect(conta.at(-1)).toMatchObject({ action: "UPDATE", userName: u!.name });
    expect(JSON.parse(conta.at(-1)!.after!).name).toContain("(auditada)");

    const destino = await destinoDoRedirect(salvarContato(undefined, form({ name: "Contato auditado", email: "", isCustomer: "on" })));
    const contatoId = destino.split("/")[2].split("?")[0];
    expect(await ultimos("Contact", contatoId)).toMatchObject([{ action: "CREATE", userName: u!.name }]);

    await destinoDoRedirect(salvarItem(undefined, form({ code: "AUDIT1", name: "Item auditado" })));
    const item = await prisma.item.findUniqueOrThrow({ where: { code: "AUDIT1" } });
    expect(await ultimos("Item", item.id)).toMatchObject([{ action: "CREATE", userName: u!.name }]);
  });

  it("conciliação Criar registra a linha do extrato conciliada", async () => {
    const banco = await prisma.bankAccount.findFirstOrThrow();
    const linha = await prisma.statementLine.create({ data: { bankAccountId: banco.id, date: today(), payee: "Tarifa", amount: -990 } });
    const conta = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE" } });
    await reconcileCreate(linha.id, { accountId: conta.id, description: "Tarifa" });
    const logs = await ultimos("StatementLine", linha.id);
    expect(logs.at(-1)).toMatchObject({ action: "RECONCILE" });
    expect(JSON.parse(logs.at(-1)!.after!)).toMatchObject({ status: "RECONCILED" });
  });
});

// ---------- 1.3 Datas de bloqueio ----------
describe("datas de bloqueio", () => {
  const travar = (lockDate: Date | null, hardLockDate: Date | null = null) => prisma.company.update({ where: { id: "empresa" }, data: { lockDate, hardLockDate } });
  afterEach(() => travar(null, null));

  const como = async (role: "ADMIN" | "FINANCEIRO") => {
    const u = await prisma.user.findFirstOrThrow({ where: { role } });
    return <T>(fn: () => Promise<T>) => comUsuario({ id: u.id, name: u.name, role }, fn);
  };
  const lancar = async (date: Date) => {
    const [a, b] = await prisma.account.findMany({ where: { type: "EXPENSE" }, take: 2 });
    return prisma.$transaction((tx) =>
      createJournal(tx, { date, narration: "Teste de bloqueio", sourceType: "MANUAL", lines: [{ accountId: a.id, debit: 100, credit: 0 }, { accountId: b.id, debit: 0, credit: 100 }] }),
    );
  };

  it("lançamento em data bloqueada é recusado para FINANCEIRO e aceito para ADMIN", async () => {
    const trava = addDays(today(), -10);
    await travar(trava);
    const fin = await como("FINANCEIRO");
    await expect(fin(() => lancar(addDays(today(), -20)))).rejects.toThrow(`Período bloqueado até ${formatDate(trava)}.`);
    await expect(lancar(addDays(today(), -20))).rejects.toThrow("Período bloqueado");
    await expect(fin(() => lancar(addDays(today(), -5)))).resolves.toBeTruthy();
    const adm = await como("ADMIN");
    await expect(adm(() => lancar(addDays(today(), -20)))).resolves.toBeTruthy();
  });

  it("hardLockDate recusa até o ADMIN", async () => {
    const trava = addDays(today(), -10);
    await travar(null, trava);
    const adm = await como("ADMIN");
    await expect(adm(() => lancar(trava))).rejects.toThrow(`Período bloqueado até ${formatDate(trava)}.`);
  });

  it("aprovar fatura com emissão bloqueada é recusado", async () => {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    await travar(addDays(today(), -1));
    const fin = await como("FINANCEIRO");
    const input = { type: "INVOICE" as const, contactId: cliente.id, issueDate: addDays(today(), -3), dueDate: today(), taxMode: "NONE" as const, lines: [{ description: "Bloqueada", quantity: 1, unitPrice: 1_000 }] };
    await expect(fin(() => saveDocument(input, "approve", "Teste"))).rejects.toThrow("Período bloqueado");
  });

  it("anular documento ou lançamento com data bloqueada é recusado", async () => {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const id = await saveDocument({ type: "INVOICE", contactId: cliente.id, issueDate: addDays(today(), -3), dueDate: today(), taxMode: "NONE", lines: [{ description: "Antiga", quantity: 1, unitPrice: 2_000 }] }, "approve", "Teste");
    const j = await lancar(addDays(today(), -3));
    await travar(addDays(today(), -1));
    const fin = await como("FINANCEIRO");
    await expect(fin(() => voidDocument(id, "Teste"))).rejects.toThrow("Período bloqueado");
    expect((await prisma.document.findUniqueOrThrow({ where: { id } })).status).toBe("AUTHORISED");
    await comoUsuario("FINANCEIRO");
    expect(await anularLancamento(undefined, form({ id: j.id }))).toEqual({ error: `Período bloqueado até ${formatDate(addDays(today(), -1))}.` });
    expect((await prisma.journal.findUniqueOrThrow({ where: { id: j.id } })).status).toBe("POSTED");
  });
});

// ---------- 4.1 Listas: paginação real, visões salvas e colunas ----------
describe("lista de documentos paginada e ordenada", () => {
  it("devolve só a página pedida, na ordem pedida, com o total do filtro", async () => {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    for (const v of [1_111, 3_333, 2_222]) await saveDocument({ type: "QUOTE", contactId: cliente.id, issueDate: today(), dueDate: today(), taxMode: "NONE", reference: "LISTA-PAG", lines: [{ description: "x", quantity: 1, unitPrice: v }] }, "draft", "Teste");
    const p1 = await consultarDocumentos("QUOTE", { q: "LISTA-PAG", ordem: "total", dir: "desc", tamanho: "25" });
    expect(p1.total).toBe(3);
    expect(p1.docs.map((d) => d.total)).toEqual([3_333, 2_222, 1_111]);
    expect(p1.somaTotal).toBe(6_666);
    const asc = await consultarDocumentos("QUOTE", { q: "LISTA-PAG", ordem: "total", dir: "asc" });
    expect(asc.docs.map((d) => d.total)).toEqual([1_111, 2_222, 3_333]);
    const vazia = await consultarDocumentos("QUOTE", { q: "LISTA-PAG", pagina: "2" });
    expect(vazia.docs).toEqual([]);
    expect(vazia.total).toBe(3);
  });
});

describe("visões salvas e colunas", () => {
  const ids = async () => ({
    adm: await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } }),
    fin: await prisma.user.findFirstOrThrow({ where: { role: "FINANCEIRO" } }),
  });

  it("salva a query atual com nome; compartilhada aparece para todos", async () => {
    const { adm, fin } = await ids();
    await comoUsuario("FINANCEIRO");
    expect(await salvarVisao(undefined, form({ lista: "docs:INVOICE", nome: "Vencidas do mês", query: "aba=pagamento&ordem=vencimento&pagina=3" }))).toEqual({ ok: "Visão salva." });
    const minha = await prisma.savedView.findFirstOrThrow({ where: { userId: fin.id, name: "Vencidas do mês" } });
    expect(minha.query).toBe("aba=pagamento&ordem=vencimento");
    expect((await visoesDe(adm.id, "docs:INVOICE")).map((v) => v.name)).not.toContain("Vencidas do mês");
    expect(await compartilharVisao(undefined, form({ id: minha.id }))).toEqual({ ok: "Visão compartilhada com todos." });
    expect((await visoesDe(adm.id, "docs:INVOICE")).map((v) => v.name)).toContain("Vencidas do mês");
  });

  it("renomear e excluir só quem criou; duplicar vira uma visão própria", async () => {
    const { adm } = await ids();
    await comoUsuario("ADMIN");
    await salvarVisao(undefined, form({ lista: "docs:BILL", nome: "Do admin", query: "aba=todas", compartilhada: "on" }));
    const v = await prisma.savedView.findFirstOrThrow({ where: { userId: adm.id, name: "Do admin" } });
    expect(v.shared).toBe(true);
    await comoUsuario("LEITURA");
    expect(await renomearVisao(undefined, form({ id: v.id, nome: "Minha agora" }))).toEqual({ error: "Só quem criou a visão pode alterá-la." });
    expect(await excluirVisao(undefined, form({ id: v.id }))).toEqual({ error: "Só quem criou a visão pode alterá-la." });
    expect(await duplicarVisao(undefined, form({ id: v.id }))).toEqual({ ok: "Visão duplicada." });
    const leitura = await prisma.user.findFirstOrThrow({ where: { role: "LEITURA" } });
    const copia = await prisma.savedView.findFirstOrThrow({ where: { userId: leitura.id, list: "docs:BILL" } });
    expect(copia).toMatchObject({ name: "Do admin (cópia)", query: "aba=todas", shared: false });
    expect(await compartilharVisao(undefined, form({ id: copia.id }))).toEqual({ error: "Seu perfil é somente leitura." });
    await comoUsuario("ADMIN");
    expect(await renomearVisao(undefined, form({ id: v.id, nome: "Contas do admin" }))).toEqual({ ok: "Visão renomeada." });
    expect(await excluirVisao(undefined, form({ id: v.id }))).toEqual({ ok: "Visão excluída." });
  });

  it("colunas visíveis ficam na preferência do usuário", async () => {
    const u = await comoUsuario("LEITURA");
    expect(await lerColunas(u!.id, "docs:INVOICE", ["emissao", "devido"])).toEqual(["emissao", "devido"]);
    expect(await salvarColunas(undefined, (() => {
      const fd = form({ lista: "docs:INVOICE" });
      for (const c of ["projeto", "devido"]) fd.append("colunas", c);
      return fd;
    })())).toEqual({ ok: "Colunas salvas." });
    expect(await lerColunas(u!.id, "docs:INVOICE", ["emissao"])).toEqual(["projeto", "devido"]);
  });
});
