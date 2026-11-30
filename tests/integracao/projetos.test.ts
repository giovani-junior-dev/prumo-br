// Spec 10: projetos e horas — regras que gravam no banco.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { aceitarConvite } from "@/app/acoes/usuarios";
import { adicionarEstimativa, adicionarMembro, convidarParaEquipe, duplicarProjeto, excluirEstimativa, excluirProjeto, faturarProjeto, lancarHoras, marcarFaturado, removerMembro, salvarProjeto, salvarTarefa, statusProjeto, vincularContas } from "@/app/acoes/projetos";
import { billLinesToLink, loadProjetoFat, projectStats } from "@/lib/servicos/projetos";
import { despesasFaturaveisEmAberto } from "@/lib/servicos/faturaveis";
import { editarAprovada } from "@/lib/servicos/vendas";
import { changeStatus, deleteDraft, saveDocument, voidDocument } from "@/lib/servicos/documentos";
import { descartarCronometro, iniciarCronometro, pararCronometro, salvarArredondamento, salvarCustoHora, salvarPlanilha } from "@/app/acoes/horas";
import { horasPorPessoa, tarefasDaSemana } from "@/lib/servicos/horas";
import { buildReport, REPORTS, type Report } from "@/lib/servicos/relatorios";
import { GET as exportarRelatorio } from "@/app/api/relatorios/[slug]/route";
import { comoUsuario, destinoDoRedirect, form } from "./sessao";

afterAll(() => prisma.$disconnect());
beforeAll(() => comoUsuario("FINANCEIRO"));

const cliente = async () => (await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } })).id;
const usuario = (role: "ADMIN" | "FINANCEIRO" | "LEITURA") => prisma.user.findFirstOrThrow({ where: { role } });
const idDoDestino = (destino: string) => destino.split("/")[2].split("?")[0];

describe("P08/X25: duplicar, excluir e status do projeto", () => {
  it("duplicar copia tarefas sem horas, despesas nem faturas, com nome 'Cópia de'", async () => {
    const u = await usuario("FINANCEIRO");
    const p = await prisma.project.create({ data: { name: "Portal do cliente", contactId: await cliente(), estimate: 900_000, status: "IN_PROGRESS" } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Desenvolvimento", rate: 15_000, estimatedMinutes: 600 } });
    await prisma.timeEntry.create({ data: { taskId: t.id, userId: u.id, date: today(), minutes: 90 } });
    await prisma.expenseClaim.create({ data: { number: `P10-dup-${Date.now()}`, userId: u.id, payee: "Gráfica", date: today(), amount: 3_000, projectId: p.id, status: "APPROVED" } });

    const destino = await destinoDoRedirect(duplicarProjeto(undefined, form({ id: p.id })));
    const copia = await prisma.project.findUniqueOrThrow({ where: { id: idDoDestino(destino) }, include: { tasks: { include: { entries: true } }, expenses: true, documents: true } });
    expect(copia.id).not.toBe(p.id);
    expect(copia).toMatchObject({ name: "Cópia de Portal do cliente", contactId: p.contactId, estimate: 900_000, status: "DRAFT" });
    expect(copia.tasks).toHaveLength(1);
    expect(copia.tasks[0]).toMatchObject({ name: "Desenvolvimento", rate: 15_000, estimatedMinutes: 600 });
    expect(copia.tasks[0].entries).toHaveLength(0);
    expect(copia.expenses).toHaveLength(0);
    expect(copia.documents).toHaveLength(0);
  });

  it("excluir é recusado quando o projeto tem horas e aceito quando está vazio", async () => {
    const u = await usuario("FINANCEIRO");
    const comHoras = await prisma.project.create({ data: { name: "Com horas", contactId: await cliente() } });
    const t = await prisma.projectTask.create({ data: { projectId: comHoras.id, name: "Análise", rate: 10_000 } });
    await prisma.timeEntry.create({ data: { taskId: t.id, userId: u.id, date: today(), minutes: 30 } });
    expect(await excluirProjeto(undefined, form({ id: comHoras.id }))).toMatchObject({ error: expect.stringMatching(/encerr/i) });
    expect(await prisma.project.findUnique({ where: { id: comHoras.id } })).not.toBeNull();

    const vazio = await prisma.project.create({ data: { name: "Vazio", contactId: await cliente() } });
    await prisma.projectTask.create({ data: { projectId: vazio.id, name: "Sem horas", rate: 10_000 } });
    expect(await destinoDoRedirect(excluirProjeto(undefined, form({ id: vazio.id })))).toBe("/projetos");
    expect(await prisma.project.findUnique({ where: { id: vazio.id } })).toBeNull();
  });

  it("excluir é recusado quando o projeto tem despesa ou documento", async () => {
    const u = await usuario("FINANCEIRO");
    const comDespesa = await prisma.project.create({ data: { name: "Com despesa", contactId: await cliente() } });
    await prisma.expenseClaim.create({ data: { number: `P10-exc-${Date.now()}`, userId: u.id, payee: "Táxi", date: today(), amount: 500, projectId: comDespesa.id } });
    expect(await excluirProjeto(undefined, form({ id: comDespesa.id }))).toMatchObject({ error: expect.any(String) });

    const comDoc = await prisma.project.create({ data: { name: "Com orçamento", contactId: await cliente() } });
    await prisma.document.create({ data: { type: "QUOTE", number: `P10-ORC-${Date.now()}`, contactId: comDoc.contactId, issueDate: today(), status: "DRAFT", projectId: comDoc.id } });
    expect(await excluirProjeto(undefined, form({ id: comDoc.id }))).toMatchObject({ error: expect.any(String) });
  });

  it("status vai de rascunho a andamento, a encerrado e volta; encerrado não volta direto a rascunho", async () => {
    const p = await prisma.project.create({ data: { name: "Status", contactId: await cliente(), status: "DRAFT" } });
    const mudar = (status: string) => statusProjeto(undefined, form({ id: p.id, status }));
    expect(await mudar("IN_PROGRESS")).toMatchObject({ ok: expect.any(String) });
    expect(await mudar("CLOSED")).toMatchObject({ ok: expect.any(String) });
    expect(await mudar("DRAFT")).toMatchObject({ error: expect.any(String) });
    expect((await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("CLOSED");
    expect(await mudar("IN_PROGRESS")).toMatchObject({ ok: expect.any(String) });
    expect(await mudar("DRAFT")).toMatchObject({ ok: expect.any(String) });
  });

  it("LEITURA não duplica nem exclui", async () => {
    const p = await prisma.project.create({ data: { name: "Protegido", contactId: await cliente() } });
    await comoUsuario("LEITURA");
    try {
      expect(await excluirProjeto(undefined, form({ id: p.id }))).toMatchObject({ error: expect.stringMatching(/leitura/i) });
      expect(await duplicarProjeto(undefined, form({ id: p.id }))).toMatchObject({ error: expect.stringMatching(/leitura/i) });
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});

describe("X28: equipe do projeto", () => {
  it("adiciona e remove membro; não repete o mesmo usuário", async () => {
    const leitura = await usuario("LEITURA");
    const p = await prisma.project.create({ data: { name: "Equipe", contactId: await cliente() } });
    expect(await adicionarMembro(undefined, form({ projectId: p.id, userId: leitura.id }))).toMatchObject({ ok: expect.any(String) });
    expect(await adicionarMembro(undefined, form({ projectId: p.id, userId: leitura.id }))).toMatchObject({ ok: expect.any(String) });
    expect(await prisma.projectMember.count({ where: { projectId: p.id } })).toBe(1);
    expect(await removerMembro(undefined, form({ projectId: p.id, userId: leitura.id }))).toMatchObject({ ok: expect.any(String) });
    expect(await prisma.projectMember.count({ where: { projectId: p.id } })).toBe(0);
  });

  it("novo projeto já grava a equipe escolhida", async () => {
    const [admin, leitura] = [await usuario("ADMIN"), await usuario("LEITURA")];
    const fd = form({ name: "Projeto com equipe", contactId: await cliente(), status: "DRAFT" });
    fd.append("members", admin.id);
    fd.append("members", leitura.id);
    const id = idDoDestino(await destinoDoRedirect(salvarProjeto(undefined, fd)));
    const membros = await prisma.projectMember.findMany({ where: { projectId: id } });
    expect(membros.map((m) => m.userId).sort()).toEqual([admin.id, leitura.id].sort());
  });

  it("não membro sem papel de escrita não lança horas; membro lança", async () => {
    const leitura = await usuario("LEITURA");
    const p = await prisma.project.create({ data: { name: "Horas da equipe", contactId: await cliente() } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Suporte", rate: 8_000 } });
    const lancar = () => lancarHoras(undefined, form({ taskId: t.id, duration: "1:00", date: "2026-11-10" }));
    await comoUsuario("LEITURA");
    try {
      expect(await lancar()).toMatchObject({ error: expect.stringMatching(/equipe/i) });
      expect(await prisma.timeEntry.count({ where: { taskId: t.id } })).toBe(0);
      await prisma.projectMember.create({ data: { projectId: p.id, userId: leitura.id } });
      expect(await lancar()).toMatchObject({ ok: expect.any(String) });
      expect(await prisma.timeEntry.count({ where: { taskId: t.id, userId: leitura.id } })).toBe(1);
    } finally {
      await comoUsuario("FINANCEIRO");
    }
    // ADMIN e FINANCEIRO lançam mesmo fora da equipe
    expect(await lancar()).toMatchObject({ ok: expect.any(String) });
  });

  it("LEITURA não mexe na equipe", async () => {
    const p = await prisma.project.create({ data: { name: "Equipe protegida", contactId: await cliente() } });
    const leitura = await usuario("LEITURA");
    await comoUsuario("LEITURA");
    try {
      expect(await adicionarMembro(undefined, form({ projectId: p.id, userId: leitura.id }))).toMatchObject({ error: expect.stringMatching(/leitura/i) });
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });

  it("duplicar leva a equipe", async () => {
    const admin = await usuario("ADMIN");
    const p = await prisma.project.create({ data: { name: "Com equipe", contactId: await cliente(), members: { create: { userId: admin.id } } } });
    const id = idDoDestino(await destinoDoRedirect(duplicarProjeto(undefined, form({ id: p.id }))));
    expect(await prisma.projectMember.findMany({ where: { projectId: id } })).toEqual([{ projectId: id, userId: admin.id }]);
  });
});

describe("X27: despesas estimadas e contas a pagar do projeto", () => {
  it("estimativas somam no estimado; excluir tira; duplicar copia", async () => {
    const p = await prisma.project.create({ data: { name: "Estimativas", contactId: await cliente() } });
    expect(await adicionarEstimativa(undefined, form({ projectId: p.id, description: "Passagens", amount: "1.500,00" }))).toMatchObject({ ok: expect.any(String) });
    expect(await adicionarEstimativa(undefined, form({ projectId: p.id, description: "Hospedagem", amount: "800,50" }))).toMatchObject({ ok: expect.any(String) });
    expect(await adicionarEstimativa(undefined, form({ projectId: p.id, description: "Sem valor", amount: "" }))).toMatchObject({ error: expect.any(String) });
    expect((await projectStats(p.id)).estimatedExpenses).toBe(230_050);

    const copia = idDoDestino(await destinoDoRedirect(duplicarProjeto(undefined, form({ id: p.id }))));
    const copiadas = await prisma.projectEstimate.findMany({ where: { projectId: copia }, orderBy: { amount: "asc" } });
    expect(copiadas.map((e) => [e.description, e.amount])).toEqual([["Hospedagem", 80_050], ["Passagens", 150_000]]);

    const passagens = await prisma.projectEstimate.findFirstOrThrow({ where: { projectId: p.id, description: "Passagens" } });
    expect(await excluirEstimativa(undefined, form({ id: passagens.id }))).toMatchObject({ ok: expect.any(String) });
    expect((await projectStats(p.id)).estimatedExpenses).toBe(80_050);
  });

  it("vincula linhas de conta a pagar do período ao projeto e elas entram no realizado", async () => {
    const fornecedor = (await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } })).id;
    const p = await prisma.project.create({ data: { name: "Vincular contas", contactId: await cliente() } });
    const contaId = await saveDocument(
      {
        type: "BILL",
        contactId: fornecedor,
        issueDate: new Date(Date.UTC(2026, 9, 15, 12)),
        dueDate: new Date(Date.UTC(2026, 9, 30, 12)),
        taxMode: "NONE",
        lines: [
          { description: "Aluguel de equipamento", quantity: 1, unitPrice: 40_000 },
          { description: "Material de escritório", quantity: 1, unitPrice: 5_000 },
        ],
      },
      "approve",
      "Teste",
    );
    const linhas = await prisma.documentLine.findMany({ where: { documentId: contaId }, orderBy: { position: "asc" } });
    const disponiveis = await billLinesToLink(p.id, new Date(Date.UTC(2026, 9, 1, 12)), new Date(Date.UTC(2026, 9, 31, 12)));
    expect(disponiveis.map((l) => l.id)).toEqual(expect.arrayContaining(linhas.map((l) => l.id)));
    expect(await billLinesToLink(p.id, new Date(Date.UTC(2026, 10, 1, 12)), new Date(Date.UTC(2026, 10, 30, 12)))).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: linhas[0].id })]));

    const antes = (await projectStats(p.id)).expenses;
    const fd = form({ projectId: p.id });
    fd.append("lineId", linhas[0].id);
    expect(await vincularContas(undefined, fd)).toMatchObject({ ok: expect.stringMatching(/1/) });
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: linhas[0].id } })).projectId).toBe(p.id);
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: linhas[1].id } })).projectId).toBeNull();
    expect((await projectStats(p.id)).expenses).toBe(antes + 40_000);
    // Linha já vinculada some da busca
    expect((await billLinesToLink(p.id, new Date(Date.UTC(2026, 9, 1, 12)), new Date(Date.UTC(2026, 9, 31, 12)))).map((l) => l.id)).not.toContain(linhas[0].id);
  });

  it("não vincula linha de fatura de venda", async () => {
    const p = await prisma.project.create({ data: { name: "Só contas a pagar", contactId: await cliente() } });
    const faturaId = await saveDocument({ type: "INVOICE", contactId: p.contactId, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Serviço", quantity: 1, unitPrice: 1_000 }] }, "draft", "Teste");
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: faturaId } });
    const fd = form({ projectId: p.id });
    fd.append("lineId", linha.id);
    expect(await vincularContas(undefined, fd)).toMatchObject({ error: expect.any(String) });
    expect((await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).projectId).toBeNull();
  });
});

/** FormData do assistente de faturamento; listas (tarefa, despesa) viram campos repetidos. */
const escolha = (campos: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(campos)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  return fd;
};

describe("X26: faturar por modos e liberar ao anular", () => {
  const montar = async () => {
    const u = await usuario("FINANCEIRO");
    const conta = await prisma.account.findUniqueOrThrow({ where: { code: "6.1.05" } });
    const p = await prisma.project.create({ data: { name: `Faturamento ${Date.now()}`, contactId: await cliente() } });
    const hora = await prisma.projectTask.create({ data: { projectId: p.id, name: "Consultoria", rate: 20_000 } });
    const fixa = await prisma.projectTask.create({ data: { projectId: p.id, name: "Implantação", rate: 0, chargeType: "FIXED", fixedAmount: 150_000 } });
    const interna = await prisma.projectTask.create({ data: { projectId: p.id, name: "Reunião interna", rate: 20_000, chargeType: "NON_BILLABLE" } });
    const e1 = await prisma.timeEntry.create({ data: { taskId: hora.id, userId: u.id, date: today(), minutes: 60 } });
    const e2 = await prisma.timeEntry.create({ data: { taskId: hora.id, userId: u.id, date: today(), minutes: 30, description: "Ajustes" } });
    const e3 = await prisma.timeEntry.create({ data: { taskId: interna.id, userId: u.id, date: today(), minutes: 45 } });
    const d = await prisma.expenseClaim.create({
      data: { number: `X26-${Date.now()}`, userId: u.id, payee: "Hotel", date: today(), amount: 7_000, accountId: conta.id, status: "APPROVED", projectId: p.id, billable: true },
    });
    return { p, hora, fixa, interna, e1, e2, e3, d };
  };
  const faturaDe = (destino: string) => prisma.document.findUniqueOrThrow({ where: { id: destino.split("/").pop() }, include: { lines: { orderBy: { position: "asc" } } } });

  it("salva modo de cobrança do projeto e tipo de cobrança da tarefa", async () => {
    const p = await prisma.project.create({ data: { name: "Modo", contactId: await cliente() } });
    await destinoDoRedirect(salvarProjeto(undefined, form({ id: p.id, name: "Modo", contactId: p.contactId, billingMode: "FIXED", fixedPrice: "12.000,00" })));
    expect(await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ billingMode: "FIXED", fixedPrice: 1_200_000 });
    expect(await salvarTarefa(undefined, form({ projectId: p.id, name: "Setup", rate: "0", chargeType: "FIXED", fixedAmount: "2.500,00" }))).toMatchObject({ ok: expect.any(String) });
    expect(await prisma.projectTask.findFirstOrThrow({ where: { projectId: p.id, name: "Setup" } })).toMatchObject({ chargeType: "FIXED", fixedAmount: 250_000 });
  });

  it("detalhado + despesas agrupadas marca o que entrou; anular a fatura libera", async () => {
    const { p, hora, fixa, e1, e2, e3, d } = await montar();
    const destino = await destinoDoRedirect(faturarProjeto(undefined, escolha({ id: p.id, horas: "DETALHADO", despesas: "AGRUPADAS", tarefa: [hora.id, fixa.id] })));
    const fatura = await faturaDe(destino);
    expect(fatura).toMatchObject({ type: "INVOICE", status: "DRAFT", projectId: p.id });
    expect(fatura.lines.map((l) => l.lineAmount)).toEqual([20_000, 10_000, 150_000, 7_000]);
    expect(fatura.lines.every((l) => l.projectId === p.id)).toBe(true);

    const marcados = await prisma.timeEntry.findMany({ where: { id: { in: [e1.id, e2.id, e3.id] } }, orderBy: { minutes: "desc" } });
    expect(marcados.map((e) => [e.minutes, e.invoiced, e.invoiceId])).toEqual([[60, true, fatura.id], [45, false, null], [30, true, fatura.id]]);
    expect(await prisma.projectTask.findUniqueOrThrow({ where: { id: fixa.id } })).toMatchObject({ billed: true, invoiceId: fatura.id });
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ invoiced: true, invoiceId: fatura.id });
    expect((await projectStats(p.id)).toInvoice).toBe(0);

    await changeStatus(fatura.id, "approve", "Teste");
    await voidDocument(fatura.id, "Teste");
    expect((await prisma.timeEntry.findMany({ where: { id: { in: [e1.id, e2.id] } } })).map((e) => [e.invoiced, e.invoiceId])).toEqual([[false, null], [false, null]]);
    expect(await prisma.projectTask.findUniqueOrThrow({ where: { id: fixa.id } })).toMatchObject({ billed: false, invoiceId: null });
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ invoiced: false, invoiceId: null });
    expect((await projectStats(p.id)).toInvoice).toBe(30_000 + 150_000 + 7_000);
  });

  it("por tarefa só com as tarefas escolhidas; excluir o rascunho também libera", async () => {
    const { p, hora, fixa, e1, d } = await montar();
    const fatura = await faturaDe(await destinoDoRedirect(faturarProjeto(undefined, escolha({ id: p.id, horas: "TAREFA", despesas: "NENHUMA", tarefa: hora.id }))));
    expect(fatura.lines.map((l) => [l.description, l.lineAmount])).toEqual([["Consultoria (1h30 × R$ 200,00/h)", 30_000]]);
    expect((await prisma.projectTask.findUniqueOrThrow({ where: { id: fixa.id } })).billed).toBe(false);
    expect((await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } })).invoiced).toBe(false);
    await deleteDraft(fatura.id);
    expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: e1.id } })).toMatchObject({ invoiced: false, invoiceId: null });
  });

  it("valor fechado controla o que já foi faturado; anular devolve o saldo", async () => {
    const p = await prisma.project.create({ data: { name: "Contrato fechado", contactId: await cliente(), billingMode: "FIXED", fixedPrice: 1_000_000 } });
    expect((await projectStats(p.id)).toInvoice).toBe(1_000_000);
    const fatura = await faturaDe(await destinoDoRedirect(faturarProjeto(undefined, escolha({ id: p.id, horas: "NENHUM", despesas: "NENHUMA", fixoTipo: "PERCENTUAL", fixoValor: "30" }))));
    expect(fatura.lines.map((l) => l.lineAmount)).toEqual([300_000]);
    expect((await projectStats(p.id)).toInvoice).toBe(700_000);
    expect(await faturarProjeto(undefined, escolha({ id: p.id, horas: "NENHUM", despesas: "NENHUMA", fixoTipo: "VALOR", fixoValor: "8.000,00" }))).toMatchObject({ error: expect.stringMatching(/falta faturar/) });
    await changeStatus(fatura.id, "approve", "Teste");
    await voidDocument(fatura.id, "Teste");
    expect((await projectStats(p.id)).toInvoice).toBe(1_000_000);
  });
});

describe("X26: marcar como faturado sem gerar fatura", () => {
  it("marca horas, tarefa fechada e despesa escolhidas; o resto continua a faturar", async () => {
    const u = await usuario("FINANCEIRO");
    const p = await prisma.project.create({ data: { name: "Cobrado por fora", contactId: await cliente() } });
    const hora = await prisma.projectTask.create({ data: { projectId: p.id, name: "Suporte", rate: 12_000 } });
    const fixa = await prisma.projectTask.create({ data: { projectId: p.id, name: "Licença", rate: 0, chargeType: "FIXED", fixedAmount: 50_000 } });
    const e1 = await prisma.timeEntry.create({ data: { taskId: hora.id, userId: u.id, date: today(), minutes: 60 } });
    const e2 = await prisma.timeEntry.create({ data: { taskId: hora.id, userId: u.id, date: today(), minutes: 30 } });
    const d = await prisma.expenseClaim.create({ data: { number: `X26m-${Date.now()}`, userId: u.id, payee: "Correio", date: today(), amount: 2_000, status: "PAID", projectId: p.id, billable: true } });
    expect((await projectStats(p.id)).toInvoice).toBe(12_000 + 6_000 + 50_000 + 2_000);

    const r = await marcarFaturado(undefined, escolha({ projectId: p.id, apontamento: e1.id, tarefaFixa: fixa.id, despesa: d.id }));
    expect(r).toMatchObject({ ok: expect.stringMatching(/3/) });
    expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: e1.id } })).toMatchObject({ invoiced: true, invoiceId: null });
    expect((await prisma.timeEntry.findUniqueOrThrow({ where: { id: e2.id } })).invoiced).toBe(false);
    expect(await prisma.projectTask.findUniqueOrThrow({ where: { id: fixa.id } })).toMatchObject({ billed: true, invoiceId: null });
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ invoiced: true, invoiceId: null });
    expect((await projectStats(p.id)).toInvoice).toBe(6_000);
    expect(await prisma.document.count({ where: { projectId: p.id } })).toBe(0);
  });

  it("recusa item de outro projeto, já faturado ou lista vazia", async () => {
    const u = await usuario("FINANCEIRO");
    const p = await prisma.project.create({ data: { name: "Projeto A", contactId: await cliente() } });
    const outro = await prisma.project.create({ data: { name: "Projeto B", contactId: await cliente() } });
    const t = await prisma.projectTask.create({ data: { projectId: outro.id, name: "Outra", rate: 1_000 } });
    const e = await prisma.timeEntry.create({ data: { taskId: t.id, userId: u.id, date: today(), minutes: 10 } });
    expect(await marcarFaturado(undefined, escolha({ projectId: p.id, apontamento: e.id }))).toMatchObject({ error: expect.any(String) });
    expect((await prisma.timeEntry.findUniqueOrThrow({ where: { id: e.id } })).invoiced).toBe(false);
    expect(await marcarFaturado(undefined, escolha({ projectId: p.id }))).toMatchObject({ error: expect.any(String) });
  });

  it("LEITURA não marca", async () => {
    const p = await prisma.project.create({ data: { name: "Sem permissão", contactId: await cliente() } });
    await comoUsuario("LEITURA");
    try {
      expect(await marcarFaturado(undefined, escolha({ projectId: p.id, apontamento: "x" }))).toMatchObject({ error: expect.stringMatching(/leitura/i) });
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});

describe("P09: cronômetro", () => {
  it("inicia, recusa um segundo, para e grava o apontamento arredondado", async () => {
    const u = await usuario("FINANCEIRO");
    await prisma.timer.deleteMany({ where: { userId: u.id } });
    const p = await prisma.project.create({ data: { name: "Cronômetro", contactId: await cliente() } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Atendimento", rate: 9_000 } });
    expect(await iniciarCronometro(undefined, form({ taskId: t.id, description: "Chamado 42" }))).toMatchObject({ ok: expect.any(String) });
    expect(await iniciarCronometro(undefined, form({ taskId: t.id }))).toMatchObject({ error: expect.stringMatching(/cronômetro/i) });
    // O cronômetro fica no banco: sobrevive a recarregar a página.
    await prisma.timer.update({ where: { userId: u.id }, data: { startedAt: new Date(Date.now() - 7 * 60_000 - 5_000) } });
    expect(await salvarArredondamento(undefined, form({ passo: "15" }))).toMatchObject({ error: expect.stringMatching(/administradores/i) });
    await prisma.company.updateMany({ data: { timerRounding: 6 } });
    try {
      expect(await pararCronometro(undefined, form({}))).toMatchObject({ ok: expect.any(String) });
    } finally {
      await prisma.company.updateMany({ data: { timerRounding: 1 } });
    }
    expect(await prisma.timer.findUnique({ where: { userId: u.id } })).toBeNull();
    const entries = await prisma.timeEntry.findMany({ where: { taskId: t.id } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ userId: u.id, minutes: 12, description: "Chamado 42", invoiced: false });
    expect(entries[0].date.getTime()).toBe(today().getTime());
  });

  it("descartar apaga sem gravar; parar sem cronômetro avisa", async () => {
    const u = await usuario("FINANCEIRO");
    await prisma.timer.deleteMany({ where: { userId: u.id } });
    const p = await prisma.project.create({ data: { name: "Descartar", contactId: await cliente() } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Teste", rate: 1_000 } });
    await iniciarCronometro(undefined, form({ taskId: t.id }));
    expect(await descartarCronometro(undefined, form({}))).toMatchObject({ ok: expect.any(String) });
    expect(await prisma.timeEntry.count({ where: { taskId: t.id } })).toBe(0);
    expect(await pararCronometro(undefined, form({}))).toMatchObject({ error: expect.any(String) });
  });

  it("só a equipe usa o cronômetro; tarefa arquivada não inicia", async () => {
    const p = await prisma.project.create({ data: { name: "Cronômetro da equipe", contactId: await cliente() } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Tarefa", rate: 1_000 } });
    const arquivada = await prisma.projectTask.create({ data: { projectId: p.id, name: "Velha", rate: 1_000, archived: true } });
    expect(await iniciarCronometro(undefined, form({ taskId: arquivada.id }))).toMatchObject({ error: expect.stringMatching(/arquivada/i) });
    await comoUsuario("LEITURA");
    try {
      expect(await iniciarCronometro(undefined, form({ taskId: t.id }))).toMatchObject({ error: expect.stringMatching(/equipe/i) });
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });

  it("ADMIN escolhe o passo de arredondamento entre 1, 6 e 15", async () => {
    await comoUsuario("ADMIN");
    try {
      expect(await salvarArredondamento(undefined, form({ passo: "7" }))).toMatchObject({ error: expect.any(String) });
      expect(await salvarArredondamento(undefined, form({ passo: "15" }))).toMatchObject({ ok: expect.any(String) });
      expect((await prisma.company.findFirstOrThrow()).timerRounding).toBe(15);
      await salvarArredondamento(undefined, form({ passo: "1" }));
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});

describe("P10: planilha semanal", () => {
  const seg = new Date(Date.UTC(2026, 10, 2, 12)); // segunda, 02/11/2026
  const dia = (n: number) => new Date(seg.getTime() + n * 86_400_000);
  const minutosNoDia = async (taskId: string, userId: string, n: number) =>
    (await prisma.timeEntry.findMany({ where: { taskId, userId, date: dia(n) } })).map((e) => [e.minutes, e.invoiced]);
  const celula = (taskId: string, n: number) => `c_${taskId}_${n}`;

  it("cria, altera e apaga um apontamento por célula; célula zerada apaga", async () => {
    const u = await usuario("FINANCEIRO");
    const p = await prisma.project.create({ data: { name: "Planilha", contactId: await cliente() } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Design", rate: 10_000 } });
    await prisma.timeEntry.create({ data: { taskId: t.id, userId: u.id, date: dia(0), minutes: 60 } });

    const r = await salvarPlanilha(undefined, form({ semana: "2026-11-02", [celula(t.id, 0)]: "", [celula(t.id, 1)]: "1:30", [celula(t.id, 2)]: "2" }));
    expect(r).toMatchObject({ ok: expect.any(String) });
    expect(await minutosNoDia(t.id, u.id, 0)).toEqual([]);
    expect(await minutosNoDia(t.id, u.id, 1)).toEqual([[90, false]]);
    expect(await minutosNoDia(t.id, u.id, 2)).toEqual([[120, false]]);

    await salvarPlanilha(undefined, form({ semana: "2026-11-02", [celula(t.id, 1)]: "0:45", [celula(t.id, 2)]: "2:00" }));
    expect(await minutosNoDia(t.id, u.id, 1)).toEqual([[45, false]]);
    expect(await minutosNoDia(t.id, u.id, 2)).toEqual([[120, false]]);
  });

  it("apontamento faturado não edita; valor inválido não grava nada", async () => {
    const u = await usuario("FINANCEIRO");
    const p = await prisma.project.create({ data: { name: "Planilha faturada", contactId: await cliente() } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Obra", rate: 10_000 } });
    await prisma.timeEntry.create({ data: { taskId: t.id, userId: u.id, date: dia(3), minutes: 30, invoiced: true } });

    expect(await salvarPlanilha(undefined, form({ semana: "2026-11-02", [celula(t.id, 3)]: "1:00" }))).toMatchObject({ error: expect.stringMatching(/faturad/i) });
    expect(await minutosNoDia(t.id, u.id, 3)).toEqual([[30, true]]);
    expect(await salvarPlanilha(undefined, form({ semana: "2026-11-02", [celula(t.id, 3)]: "0:30" }))).toMatchObject({ ok: expect.any(String) });

    expect(await salvarPlanilha(undefined, form({ semana: "2026-11-02", [celula(t.id, 4)]: "1:00", [celula(t.id, 5)]: "xyz" }))).toMatchObject({ error: expect.any(String) });
    expect(await minutosNoDia(t.id, u.id, 4)).toEqual([]);
  });

  it("não membro sem papel de escrita não grava na planilha", async () => {
    const p = await prisma.project.create({ data: { name: "Planilha da equipe", contactId: await cliente() } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Tarefa", rate: 1_000 } });
    await comoUsuario("LEITURA");
    try {
      expect(await salvarPlanilha(undefined, form({ semana: "2026-11-02", [celula(t.id, 0)]: "1:00" }))).toMatchObject({ error: expect.stringMatching(/equipe/i) });
    } finally {
      await comoUsuario("FINANCEIRO");
    }
    expect(await prisma.timeEntry.count({ where: { taskId: t.id } })).toBe(0);
  });

  it("linhas da semana anterior: tarefas em que o usuário lançou horas", async () => {
    const u = await usuario("ADMIN");
    const p = await prisma.project.create({ data: { name: "Semana anterior", contactId: await cliente() } });
    const t1 = await prisma.projectTask.create({ data: { projectId: p.id, name: "A", rate: 1_000 } });
    const t2 = await prisma.projectTask.create({ data: { projectId: p.id, name: "B", rate: 1_000 } });
    await prisma.timeEntry.create({ data: { taskId: t1.id, userId: u.id, date: dia(-3), minutes: 30 } });
    await prisma.timeEntry.create({ data: { taskId: t2.id, userId: u.id, date: dia(-10), minutes: 30 } });
    const ids = await tarefasDaSemana(u.id, dia(-7));
    expect(ids).toContain(t1.id);
    expect(ids).not.toContain(t2.id);
  });
});

describe("P11/P12/S18: custo por hora, horas por pessoa e lucro do projeto", () => {
  it("só ADMIN grava o custo por hora do usuário", async () => {
    const fin = await usuario("FINANCEIRO");
    expect(await salvarCustoHora(undefined, form({ userId: fin.id, costRate: "80,00" }))).toMatchObject({ error: expect.stringMatching(/administradores/i) });
    await comoUsuario("ADMIN");
    try {
      expect(await salvarCustoHora(undefined, form({ userId: fin.id, costRate: "80,00" }))).toMatchObject({ ok: expect.any(String) });
      expect((await prisma.user.findUniqueOrThrow({ where: { id: fin.id } })).costRate).toBe(8_000);
      expect(await salvarCustoHora(undefined, form({ userId: fin.id, costRate: "" }))).toMatchObject({ ok: expect.any(String) });
      expect((await prisma.user.findUniqueOrThrow({ where: { id: fin.id } })).costRate).toBeNull();
      expect(await salvarCustoHora(undefined, form({ userId: fin.id, costRate: "-5" }))).toMatchObject({ error: expect.any(String) });
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });

  it("projectStats traz custo das horas e lucro (faturado − despesas − custo)", async () => {
    const fin = await usuario("FINANCEIRO");
    await prisma.user.update({ where: { id: fin.id }, data: { costRate: 5_000 } });
    try {
      const p = await prisma.project.create({ data: { name: "Lucro", contactId: await cliente() } });
      const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Execução", rate: 15_000 } });
      await prisma.timeEntry.create({ data: { taskId: t.id, userId: fin.id, date: today(), minutes: 120 } });
      await prisma.expenseClaim.create({ data: { number: `LUC-${Date.now()}`, userId: fin.id, payee: "Material", date: today(), amount: 2_000, status: "APPROVED", projectId: p.id } });
      await saveDocument({ type: "INVOICE", contactId: p.contactId, issueDate: today(), dueDate: today(), taxMode: "NONE", projectId: p.id, lines: [{ description: "Serviço", quantity: 1, unitPrice: 30_000, projectId: p.id }] }, "approve", "Teste");
      const st = await projectStats(p.id);
      expect(st).toMatchObject({ invoiced: 30_000, expenses: 2_000, laborCost: 10_000, profit: 18_000 });
    } finally {
      await prisma.user.update({ where: { id: fin.id }, data: { costRate: null } });
    }
  });

  it("horas por pessoa no período separam faturável de não faturável", async () => {
    const admin = await usuario("ADMIN");
    const p = await prisma.project.create({ data: { name: "Por pessoa", contactId: await cliente() } });
    const fat = await prisma.projectTask.create({ data: { projectId: p.id, name: "Cliente", rate: 1_000 } });
    const interna = await prisma.projectTask.create({ data: { projectId: p.id, name: "Interna", rate: 0, chargeType: "NON_BILLABLE" } });
    const d = new Date(Date.UTC(2025, 0, 15, 12));
    await prisma.timeEntry.create({ data: { taskId: fat.id, userId: admin.id, date: d, minutes: 90 } });
    await prisma.timeEntry.create({ data: { taskId: interna.id, userId: admin.id, date: d, minutes: 30 } });
    const linhas = await horasPorPessoa(new Date(Date.UTC(2025, 0, 1, 12)), new Date(Date.UTC(2025, 0, 31, 12)));
    expect(linhas.find((l) => l.userId === admin.id)).toMatchObject({ faturaveis: 90, naoFaturaveis: 30, total: 120, pctFaturavel: 75 });
  });
});

describe("P13/R17: relatórios de projeto", () => {
  const ini = new Date(Date.UTC(2024, 5, 1, 12));
  const meio = new Date(Date.UTC(2024, 5, 10, 12));
  const montar = async () => {
    const fin = await usuario("FINANCEIRO");
    const admin = await usuario("ADMIN");
    await prisma.user.update({ where: { id: fin.id }, data: { costRate: 6_000 } });
    const p = await prisma.project.create({ data: { name: `Relatório ${Date.now()}`, contactId: await cliente(), estimate: 200_000 } });
    const t = await prisma.projectTask.create({ data: { projectId: p.id, name: "Execução", rate: 12_000 } });
    const interna = await prisma.projectTask.create({ data: { projectId: p.id, name: "Alinhamento", rate: 0, chargeType: "NON_BILLABLE" } });
    await prisma.timeEntry.create({ data: { taskId: t.id, userId: fin.id, date: meio, minutes: 120, description: "Entrega 1" } });
    await prisma.timeEntry.create({ data: { taskId: interna.id, userId: admin.id, date: meio, minutes: 30 } });
    await prisma.expenseClaim.create({ data: { number: `REL-${Date.now()}`, userId: fin.id, payee: "Gráfica", date: meio, amount: 3_000, status: "APPROVED", projectId: p.id } });
    await saveDocument({ type: "INVOICE", contactId: p.contactId, issueDate: meio, dueDate: meio, taxMode: "NONE", projectId: p.id, lines: [{ description: "Etapa 1", quantity: 1, unitPrice: 50_000, projectId: p.id }] }, "approve", "Teste");
    return { p, fin, admin };
  };
  const linhaDe = (r: Report | null, texto: string) => r?.rows.find((x) => String(x.cells[0]).includes(texto));
  afterEach(() => prisma.user.updateMany({ data: { costRate: null } }));

  it("estão no catálogo, na categoria Projetos", () => {
    const projetos = REPORTS.filter((r) => r.category === "Projetos").map((r) => r.slug);
    expect(projetos).toEqual(["projeto-detalhes", "projetos-financeiro", "projetos-resumo", "horas-detalhadas"]);
  });

  it("financeiro do projeto no período: receita, despesas, custo das horas, lucro e margem", async () => {
    const { p } = await montar();
    const r = await buildReport("projetos-financeiro", { inicio: "2024-06-01", fim: "2024-06-30" });
    expect(r?.columns).toEqual(["Projeto", "Receita", "Despesas", "Custo das horas", "Lucro", "Margem"]);
    // custo: 2 h × R$ 60 (FINANCEIRO) + 0,5 h × sem custo (ADMIN)
    expect(linhaDe(r, p.name)?.cells).toEqual([p.name, 50_000, 3_000, 12_000, 35_000, "70,00%"]);
    const fora = await buildReport("projetos-financeiro", { inicio: "2024-07-01", fim: "2024-07-31" });
    expect(linhaDe(fora, p.name)).toBeUndefined();
  });

  it("detalhes do projeto: tarefas, despesas, faturas e lucro", async () => {
    const { p } = await montar();
    const r = await buildReport("projeto-detalhes", { projeto: p.id });
    expect(r?.subtitle).toContain(p.name);
    expect(linhaDe(r, "Execução")?.cells).toEqual(["Execução", "", "2:00", 24_000]);
    expect(linhaDe(r, "Alinhamento")?.cells).toEqual(["Alinhamento (não faturável)", "", "0:30", 0]);
    expect(linhaDe(r, "Gráfica")?.cells).toEqual(["Gráfica", "10/06/2024", "", 3_000]);
    expect(linhaDe(r, "Lucro")?.cells.at(-1)).toBe(50_000 - 3_000 - 12_000);
  });

  it("resumo de projetos: estimado × realizado × faturado", async () => {
    const { p } = await montar();
    const r = await buildReport("projetos-resumo", {});
    expect(r?.columns).toEqual(["Projeto", "Status", "Estimado", "Realizado", "Faturado", "A faturar", "% do estimado"]);
    // realizado = 2 h × R$ 120 + despesa de R$ 30
    expect(linhaDe(r, p.name)?.cells).toEqual([p.name, "Em andamento", 200_000, 27_000, 50_000, 24_000, "13,50%"]);
  });

  it("horas detalhadas com filtros por pessoa, projeto e faturável", async () => {
    const { p, fin, admin } = await montar();
    const todas = await buildReport("horas-detalhadas", { inicio: "2024-06-01", fim: "2024-06-30", projeto: p.id });
    expect(todas?.rows.filter((x) => x.kind === "line")).toHaveLength(2);
    const soFin = await buildReport("horas-detalhadas", { inicio: "2024-06-01", fim: "2024-06-30", projeto: p.id, usuario: fin.id });
    expect(soFin?.rows.filter((x) => x.kind === "line").map((x) => x.cells)).toEqual([["10/06/2024", fin.name, p.name, "Execução", "Entrega 1", "2:00", "Sim", "A faturar", 24_000]]);
    const naoFat = await buildReport("horas-detalhadas", { inicio: "2024-06-01", fim: "2024-06-30", projeto: p.id, faturavel: "nao" });
    expect(naoFat?.rows.filter((x) => x.kind === "line").map((x) => x.cells[1])).toEqual([admin.name]);
    expect(linhaDe(todas, "Total")?.cells[5]).toBe("2:30");
  });

  it("exportam em CSV e PDF pelo caminho de sempre", async () => {
    const { p } = await montar();
    for (const formato of ["csv", "pdf"]) {
      const res = await exportarRelatorio(new Request(`http://local/api/relatorios/projeto-detalhes?formato=${formato}&projeto=${p.id}`), { params: Promise.resolve({ slug: "projeto-detalhes" }) });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toContain(formato === "csv" ? "text/csv" : "application/pdf");
    }
  });
});

describe("X27: vincular conta a pagar grava auditoria", () => {
  it("cada linha vinculada ganha um registro com o projeto antes e depois", async () => {
    const fin = await usuario("FINANCEIRO");
    const fornecedor = (await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } })).id;
    const p = await prisma.project.create({ data: { name: "Auditoria do vínculo", contactId: await cliente() } });
    const contaId = await saveDocument(
      { type: "BILL", contactId: fornecedor, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Locação de som", quantity: 1, unitPrice: 12_000 }] },
      "approve",
      "Teste",
    );
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: contaId } });
    const fd = form({ projectId: p.id });
    fd.append("lineId", linha.id);
    expect(await vincularContas(undefined, fd)).toMatchObject({ ok: expect.any(String) });

    const logs = await prisma.auditLog.findMany({ where: { entity: "DocumentLine", entityId: linha.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ action: "UPDATE", userId: fin.id, userName: fin.name });
    expect(JSON.parse(logs[0].before!).projectId).toBeNull();
    expect(JSON.parse(logs[0].after!).projectId).toBe(p.id);
  });
});

describe("Spec 07: repasseOrigem na fatura de projeto", () => {
  // Fatura do projeto com horas, tarefa fechada, despesa de funcionário e linha de conta a pagar faturável.
  const montar = async () => {
    const u = await usuario("FINANCEIRO");
    const fornecedor = (await prisma.contact.findFirstOrThrow({ where: { isSupplier: true } })).id;
    const p = await prisma.project.create({ data: { name: `Repasse no projeto ${Date.now()}`, contactId: await cliente() } });
    const hora = await prisma.projectTask.create({ data: { projectId: p.id, name: "Consultoria", rate: 20_000 } });
    const fixa = await prisma.projectTask.create({ data: { projectId: p.id, name: "Implantação", rate: 0, chargeType: "FIXED", fixedAmount: 50_000 } });
    const e = await prisma.timeEntry.create({ data: { taskId: hora.id, userId: u.id, date: today(), minutes: 60 } });
    const d = await prisma.expenseClaim.create({ data: { number: `REP-${Date.now()}`, userId: u.id, payee: "Hotel", date: today(), amount: 7_000, status: "APPROVED", projectId: p.id, billable: true } });
    const contaId = await saveDocument(
      { type: "BILL", contactId: fornecedor, issueDate: today(), dueDate: today(), taxMode: "NONE", lines: [{ description: "Hospedagem do servidor", quantity: 1, unitPrice: 9_000, billable: true, projectId: p.id }] },
      "approve",
      "Teste",
    );
    const linha = await prisma.documentLine.findFirstOrThrow({ where: { documentId: contaId } });
    const destino = await destinoDoRedirect(faturarProjeto(undefined, escolha({ id: p.id, horas: "TAREFA", despesas: "SEPARADAS", tarefa: [hora.id, fixa.id], despesa: [d.id, `LINHA:${linha.id}`] })));
    const fatura = await prisma.document.findUniqueOrThrow({ where: { id: destino.split("/").pop() }, include: { lines: { orderBy: { position: "asc" } } } });
    return { p, fixa, e, d, linha, fatura };
  };
  // Linhas da fatura como o editor as devolve (com a origem do repasse).
  const comoNoEditor = (l: { description: string; quantity: number; unitPrice: number; accountId: string | null; taxRateId: string | null; projectId: string | null; repasseOrigem: string }) => ({
    description: l.description,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    accountId: l.accountId,
    taxRateId: l.taxRateId,
    projectId: l.projectId,
    repasseOrigem: l.repasseOrigem,
  });
  const base = (f: { id: string; contactId: string; issueDate: Date; dueDate: Date | null; projectId: string | null }) => ({ id: f.id, type: "INVOICE" as const, contactId: f.contactId, issueDate: f.issueDate, dueDate: f.dueDate, taxMode: "EXCLUSIVE" as const, projectId: f.projectId });
  const emAberto = async (contactId: string) => (await despesasFaturaveisEmAberto({ contactId })).grupos.flatMap((g) => g.itens.map((i) => `${i.origem}:${i.id}`));

  it("a fatura do projeto grava a origem nas linhas de despesa; horas e tarefa ficam sem origem", async () => {
    const { d, linha, fatura } = await montar();
    expect(fatura.lines.map((l) => l.repasseOrigem)).toEqual(["", "", `DESPESA:${d.id}`, `LINHA:${linha.id}`]);
  });

  it("editar o rascunho tirando a linha de conta a pagar devolve a despesa ao 'a faturar'", async () => {
    const { p, fixa, e, d, linha, fatura } = await montar();
    const ficam = fatura.lines.filter((l) => l.repasseOrigem !== `LINHA:${linha.id}`).map(comoNoEditor);
    await saveDocument({ ...base(fatura), lines: ficam }, "draft", "Teste");

    expect(await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).toMatchObject({ billed: false, billedInvoiceId: null });
    expect(await emAberto(p.contactId)).toContain(`LINHA:${linha.id}`);
    expect((await loadProjetoFat(p.id)).fat.despesas.map((x) => x.id)).toEqual([`LINHA:${linha.id}`]);
    // O resto continua cobrado por esta fatura.
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ invoiced: true, invoiceId: fatura.id });
    expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: e.id } })).toMatchObject({ invoiced: true, invoiceId: fatura.id });
    expect(await prisma.projectTask.findUniqueOrThrow({ where: { id: fixa.id } })).toMatchObject({ billed: true, invoiceId: fatura.id });
  });

  it("editar a fatura aprovada tirando as despesas devolve as duas; horas e tarefa seguem como hoje", async () => {
    const { p, fixa, e, d, linha, fatura } = await montar();
    await changeStatus(fatura.id, "approve", "Teste");
    const semDespesas = fatura.lines.filter((l) => !l.repasseOrigem).map(comoNoEditor);
    await editarAprovada({ ...base(fatura), lines: semDespesas }, "Teste");

    expect(await prisma.documentLine.findUniqueOrThrow({ where: { id: linha.id } })).toMatchObject({ billed: false, billedInvoiceId: null });
    expect(await prisma.expenseClaim.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ invoiced: false, invoiceId: null });
    expect(await emAberto(p.contactId)).toEqual(expect.arrayContaining([`LINHA:${linha.id}`, `DESPESA:${d.id}`]));
    expect((await loadProjetoFat(p.id)).fat.despesas.map((x) => x.id).sort()).toEqual([d.id, `LINHA:${linha.id}`].sort());
    // Horas e tarefa fechada não têm origem de repasse: editar não libera (só anular ou excluir).
    expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: e.id } })).toMatchObject({ invoiced: true, invoiceId: fatura.id });
    expect(await prisma.projectTask.findUniqueOrThrow({ where: { id: fixa.id } })).toMatchObject({ billed: true, invoiceId: fatura.id });
  });
});

describe("X28: convidar usuário novo para a equipe (spec 03)", () => {
  // O usuário criado pelo convite sai no fim: outros arquivos contam os 3 usuários do seed mínimo.
  afterAll(() => prisma.user.deleteMany({ where: { email: "rita.equipe@exemplo.com" } }));

  it("ADMIN convida; o convite vai para a fila e, aceito, a pessoa entra na equipe", async () => {
    const p = await prisma.project.create({ data: { name: "Equipe com convite", contactId: await cliente() } });
    await comoUsuario("ADMIN");
    let token = "";
    try {
      const r = await convidarParaEquipe(undefined, form({ projectId: p.id, name: "Rita Nogueira", email: "Rita.Equipe@exemplo.com", role: "LEITURA" }));
      expect(r).toMatchObject({ ok: expect.any(String), link: expect.stringMatching(/\/convite\//) });
      token = r!.link!.split("/").pop()!;
    } finally {
      await comoUsuario("FINANCEIRO");
    }
    const convite = await prisma.userToken.findFirstOrThrow({ where: { email: "rita.equipe@exemplo.com", kind: "INVITE" } });
    expect(convite).toMatchObject({ role: "LEITURA", projectId: p.id });
    expect(await prisma.emailMessage.count({ where: { to: "rita.equipe@exemplo.com" } })).toBe(1);

    await comoUsuario(null);
    try {
      expect(await destinoDoRedirect(aceitarConvite(undefined, form({ token, password: "senha-forte-123" })))).toMatch(/^\/login/);
    } finally {
      await comoUsuario("FINANCEIRO");
    }
    const nova = await prisma.user.findUniqueOrThrow({ where: { email: "rita.equipe@exemplo.com" } });
    expect(await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId: p.id, userId: nova.id } } })).not.toBeNull();
  });

  it("só ADMIN convida; projeto inexistente é recusado", async () => {
    const p = await prisma.project.create({ data: { name: "Convite negado", contactId: await cliente() } });
    expect(await convidarParaEquipe(undefined, form({ projectId: p.id, name: "Sem Permissão", email: "semperm@exemplo.com", role: "LEITURA" }))).toMatchObject({ error: expect.stringMatching(/administradores/i) });
    expect(await prisma.userToken.count({ where: { email: "semperm@exemplo.com" } })).toBe(0);
    await comoUsuario("ADMIN");
    try {
      expect(await convidarParaEquipe(undefined, form({ projectId: "nao-existe", name: "Projeto Fantasma", email: "fantasma.equipe@exemplo.com", role: "LEITURA" }))).toMatchObject({ error: expect.any(String) });
      expect(await prisma.userToken.count({ where: { email: "fantasma.equipe@exemplo.com" } })).toBe(0);
    } finally {
      await comoUsuario("FINANCEIRO");
    }
  });
});
