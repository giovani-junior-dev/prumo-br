// Spec 11: relatórios contra o banco de teste.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { recordPayment, saveDocument } from "@/lib/servicos/documentos";
import { ledgerRows } from "@/lib/servicos/razao";
import { profitAndLoss } from "@/lib/contabil/relatorios";
import { reportBalancete, reportDRE } from "@/lib/servicos/relatorios";
import { comoUsuario } from "./sessao";

afterAll(() => prisma.$disconnect());
beforeAll(() => comoUsuario("FINANCEIRO"));

const dia = (s: string) => new Date(`${s}T12:00:00Z`);

describe("S09: regime caixa contra o banco", () => {
  it("fatura de março paga 50% em abril entra na DRE de abril só no regime caixa", async () => {
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const livro = await prisma.item.findUniqueOrThrow({ where: { code: "LIVRO" } });
    const banco = await prisma.bankAccount.findFirstOrThrow();
    const id = await saveDocument(
      { type: "INVOICE", contactId: cliente.id, issueDate: dia("2020-03-10"), dueDate: dia("2020-04-10"), taxMode: "NONE", lines: [{ itemId: livro.id, description: "Livro", quantity: 10, unitPrice: 10000 }] },
      "approve",
      "Teste",
    );
    await recordPayment({ documentId: id, amount: 50000, date: dia("2020-04-15"), bankAccountId: banco.id }, "Teste");

    const competencia = await ledgerRows();
    const caixa = await ledgerRows({ basis: "CASH" });
    const receita = (rows: typeof caixa, de: string, ate: string) => profitAndLoss(rows, dia(de), dia(ate)).totalRevenue;
    expect(receita(competencia, "2020-03-01", "2020-03-31")).toBe(100000);
    expect(receita(caixa, "2020-03-01", "2020-03-31")).toBe(0);
    expect(receita(caixa, "2020-04-01", "2020-04-30")).toBe(50000);

    const dre = await reportDRE({ inicio: "2020-04-01", fim: "2020-04-30", regime: "caixa" });
    expect(dre.rows.find((r) => r.cells[0] === "Total de receitas")?.cells[1]).toBe(50000);
    expect(dre.subtitle).toContain("regime caixa");

    const bal = await reportBalancete({ data: "2020-04-30", regime: "caixa" });
    const total = bal.rows.at(-1)!.cells;
    expect(total[2]).toBe(total[3]);
  });

  it("DRE, faturas e regime caixa por rastreio somam só a opção escolhida", async () => {
    const { criarCategoria, criarOpcao } = await import("@/lib/servicos/rastreio");
    const { createJournal } = await import("@/lib/servicos/razao");
    const { reportDocsResumido } = await import("@/lib/servicos/relatorios/vendas-compras");
    const cat = await criarCategoria("Filial teste");
    const centro = await criarOpcao(cat.id, "Centro");
    const norte = await criarOpcao(cat.id, "Norte");
    const campo = cat.position === 1 ? "tracking1Id" : "tracking2Id";
    const param = cat.position === 1 ? "rastreio1" : "rastreio2";
    const receita = await prisma.account.findFirstOrThrow({ where: { type: "REVENUE" }, orderBy: { code: "asc" } });
    const banco = await prisma.account.findFirstOrThrow({ where: { type: "BANK" } });
    await prisma.$transaction(async (tx) => {
      for (const [opcao, valor] of [[centro.id, 30000], [norte.id, 70000]] as const)
        await createJournal(tx, {
          date: dia("2019-07-10"),
          narration: "Venda por filial",
          sourceType: "MANUAL",
          lines: [
            { accountId: banco.id, debit: valor, credit: 0 },
            { accountId: receita.id, debit: 0, credit: valor, [campo]: opcao },
          ],
        });
    });
    const total = async (extra: Record<string, string>) => (await reportDRE({ inicio: "2019-07-01", fim: "2019-07-31", ...extra })).rows.find((r) => r.cells[0] === "Total de receitas")?.cells[1];
    expect(await total({})).toBe(100000);
    expect(await total({ [param]: centro.id })).toBe(30000);
    expect(await total({ [param]: norte.id })).toBe(70000);

    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const livro = await prisma.item.findUniqueOrThrow({ where: { code: "LIVRO" } });
    const bancoConta = await prisma.bankAccount.findFirstOrThrow();
    const fat = await saveDocument(
      { type: "INVOICE", contactId: cliente.id, issueDate: dia("2019-08-05"), dueDate: dia("2019-08-20"), taxMode: "NONE", lines: [{ itemId: livro.id, description: "Livro", quantity: 2, unitPrice: 10000, [campo]: norte.id }] },
      "approve",
      "Teste",
    );
    await recordPayment({ documentId: fat, amount: 20000, date: dia("2019-09-02"), bankAccountId: bancoConta.id }, "Teste");
    const docs = async (opcao: string) => (await reportDocsResumido({ inicio: "2019-08-01", fim: "2019-08-31", [param]: opcao }, "INVOICE")).rows.at(-1)?.cells[3];
    expect(await docs(norte.id)).toBe(20000);
    expect(await docs(centro.id)).toBe(0);

    const caixa = async (opcao: string) => profitAndLoss(await ledgerRows({ basis: "CASH", [campo]: opcao }), dia("2019-09-01"), dia("2019-09-30")).totalRevenue;
    expect(await caixa(norte.id)).toBe(20000);
    expect(await caixa(centro.id)).toBe(0);
  });
});

describe("R01: nota do relatório por usuário e período", () => {
  it("salva, lê e troca a nota; outro usuário não vê; leitura não grava", async () => {
    const { salvarNotaRelatorio } = await import("@/app/acoes/relatorios");
    const { reportNoteFor } = await import("@/lib/servicos/relatorios/notas");
    const { form } = await import("./sessao");
    const fin = await comoUsuario("FINANCEIRO");
    expect(await salvarNotaRelatorio(undefined, form({ slug: "dre", periodo: "2026-11-01..2026-11-30", texto: "Receita atípica em novembro." }))).toEqual({ ok: "Nota salva." });
    await salvarNotaRelatorio(undefined, form({ slug: "dre", periodo: "2026-11-01..2026-11-30", texto: "Revisado." }));
    expect(await reportNoteFor(fin!.id, "dre", "2026-11-01..2026-11-30")).toBe("Revisado.");
    expect(await reportNoteFor(fin!.id, "dre", "2026-10-01..2026-10-31")).toBe("");
    const adm = await comoUsuario("ADMIN");
    expect(await reportNoteFor(adm!.id, "dre", "2026-11-01..2026-11-30")).toBe("");
    await comoUsuario("LEITURA");
    expect(await salvarNotaRelatorio(undefined, form({ slug: "dre", periodo: "x", texto: "y" }))).toEqual({ error: "Seu perfil é somente leitura." });
    await comoUsuario("FINANCEIRO");
  });
});

describe("X20: lançamentos manuais do fluxo de caixa", () => {
  it("cria item recorrente, entra na projeção, move datas em massa e exclui; leitura não grava", async () => {
    const { salvarItemFluxo, moverItensFluxo, excluirItemFluxo, alternarExclusaoFluxo } = await import("@/app/acoes/fluxo");
    const { cashflowData } = await import("@/lib/servicos/relatorios");
    const { form } = await import("./sessao");
    const { today, addDays, toInput } = await import("@/lib/contabil/datas");
    await comoUsuario("FINANCEIRO");
    const d1 = addDays(today(), 3);
    expect(await salvarItemFluxo(undefined, form({ descricao: "Aluguel do galpão", data: toInput(d1), valor: "1.500,00", tipo: "OUT", recorrente: "on", frequencia: "SEMANAL" }))).toEqual({ ok: "Item salvo." });
    expect(await salvarItemFluxo(undefined, form({ descricao: "Venda à vista", data: toInput(d1), valor: "200,00", tipo: "IN" }))).toEqual({ ok: "Item salvo." });
    const itens = await prisma.cashflowItem.findMany({ orderBy: { description: "asc" } });
    expect(itens.map((i) => [i.description, i.amount, i.recurring])).toEqual([
      ["Aluguel do galpão", -150000, true],
      ["Venda à vista", 20000, false],
    ]);

    const proj = await cashflowData(30);
    const manuais = proj.items.filter((i) => i.source === "MANUAL");
    expect(manuais.filter((i) => i.label === "Aluguel do galpão").length).toBeGreaterThanOrEqual(4);
    expect(manuais.find((i) => i.label === "Venda à vista")?.amount).toBe(20000);

    const nova = addDays(today(), 10);
    expect(await moverItensFluxo(undefined, form({ ids: itens.map((i) => i.id).join(","), data: toInput(nova) }))).toEqual({ ok: "2 itens movidos." });
    expect((await prisma.cashflowItem.findMany()).every((i) => i.date.getTime() === nova.getTime())).toBe(true);

    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    await alternarExclusaoFluxo(undefined, form({ tipo: "CONTACT", ref: cliente.id }));
    expect(await prisma.cashflowExclusion.count({ where: { kind: "CONTACT", refId: cliente.id } })).toBe(1);
    await alternarExclusaoFluxo(undefined, form({ tipo: "CONTACT", ref: cliente.id }));
    expect(await prisma.cashflowExclusion.count()).toBe(0);

    await excluirItemFluxo(undefined, form({ id: itens[1].id }));
    expect(await prisma.cashflowItem.count()).toBe(1);

    await comoUsuario("LEITURA");
    expect(await salvarItemFluxo(undefined, form({ descricao: "x", data: toInput(d1), valor: "1,00", tipo: "IN" }))).toEqual({ error: "Seu perfil é somente leitura." });
    await comoUsuario("FINANCEIRO");
    await prisma.cashflowItem.deleteMany();
  });
});

describe("R14: orçamento contra o banco", () => {
  it("cria orçamento, preenche a partir do realizado do ano anterior com ajuste, salva a grade e importa CSV", async () => {
    const { criarOrcamento, preencherOrcamento, salvarGradeOrcamento, importarOrcamentoCsv } = await import("@/app/acoes/orcamento");
    const { budgetGrid } = await import("@/lib/servicos/relatorios/orcamento");
    const { form } = await import("./sessao");
    const { createJournal } = await import("@/lib/servicos/razao");
    await comoUsuario("FINANCEIRO");
    const receita = await prisma.account.findFirstOrThrow({ where: { type: "REVENUE" }, orderBy: { code: "asc" } });
    const despesa = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE" }, orderBy: { code: "asc" } });
    const banco = await prisma.account.findFirstOrThrow({ where: { type: "BANK" } });
    await prisma.$transaction(async (tx) => {
      await createJournal(tx, { date: dia("2018-02-10"), narration: "Venda 2018", sourceType: "MANUAL", lines: [{ accountId: banco.id, debit: 200000, credit: 0 }, { accountId: receita.id, debit: 0, credit: 200000 }] });
      await createJournal(tx, { date: dia("2018-05-03"), narration: "Despesa 2018", sourceType: "MANUAL", lines: [{ accountId: despesa.id, debit: 40000, credit: 0 }, { accountId: banco.id, debit: 0, credit: 40000 }] });
    });

    expect(await criarOrcamento(undefined, form({ nome: "Plano 2019", ano: 2019 }))).toEqual({ ok: "Orçamento criado." });
    const b = await prisma.budget.findFirstOrThrow({ where: { name: "Plano 2019" } });
    expect(b).toMatchObject({ year: 2019, status: "DRAFT" });

    expect(await preencherOrcamento(undefined, form({ id: b.id, ajuste: "10" }))).toEqual({ ok: "Preenchido com o realizado de 2018 (+10%)." });
    let grid = await budgetGrid(b.id);
    expect(grid.get(receita.id)?.[1]).toBe(220000);
    expect(grid.get(despesa.id)?.[4]).toBe(44000);

    const novo = Array(12).fill(10000);
    expect(await salvarGradeOrcamento(undefined, form({ id: b.id, grade: JSON.stringify({ [receita.id]: novo }) }))).toEqual({ ok: "Orçamento salvo." });
    grid = await budgetGrid(b.id);
    expect(grid.get(receita.id)).toEqual(novo);
    expect(grid.get(despesa.id)?.[4]).toBe(44000);

    const csv = `Conta;Nome;jan;fev\r\n${despesa.code};x;1.000,00;2.000,00\r\nXX;y;1\r\n`;
    expect(await importarOrcamentoCsv(undefined, form({ id: b.id, csv }))).toEqual({ ok: "1 conta importada. Linha 3: conta XX não encontrada." });
    grid = await budgetGrid(b.id);
    expect(grid.get(despesa.id)?.slice(0, 3)).toEqual([100000, 200000, 0]);

    await comoUsuario("LEITURA");
    expect(await preencherOrcamento(undefined, form({ id: b.id, ajuste: "0" }))).toEqual({ error: "Seu perfil é somente leitura." });
    await comoUsuario("FINANCEIRO");
  });
});

describe("R21/X21: relatórios personalizados contra o banco", () => {
  it("salva como modelo, edita layout, publica para todos, arquiva; rascunho só o autor vê", async () => {
    const { criarPersonalizado, salvarPersonalizado, statusPersonalizado } = await import("@/app/acoes/personalizados");
    const { listCustomReports, buildCustomReport } = await import("@/lib/servicos/relatorios/personalizados");
    const { form, destinoDoRedirect } = await import("./sessao");
    const fin = await comoUsuario("FINANCEIRO");
    const destino = await destinoDoRedirect(criarPersonalizado(undefined, form({ slug: "dre", nome: "DRE da diretoria", params: "inicio=2020-04-01&fim=2020-04-30&regime=caixa" })));
    const id = destino.split("/").at(-1)!;
    const cr = await prisma.customReport.findUniqueOrThrow({ where: { id } });
    expect(cr).toMatchObject({ baseSlug: "dre", name: "DRE da diretoria", status: "DRAFT", createdBy: fin!.id });

    const layout = { hiddenRows: ["Outras receitas"], footer: "Uso interno", showLogo: true, columns: [{ from: 0, title: "Linha" }, { from: 1 }] };
    expect(await salvarPersonalizado(undefined, form({ id, nome: "DRE da diretoria", params: cr.params, layout: JSON.stringify(layout) }))).toEqual({ ok: "Relatório salvo." });
    const rep = await buildCustomReport(id);
    expect(rep.title).toBe("DRE da diretoria");
    expect(rep.columns).toEqual(["Linha", "01/04/2020 a 30/04/2020"]);
    expect(rep.footer).toBe("Uso interno");
    expect(rep.rows.some((r) => r.cells[0] === "Outras receitas")).toBe(false);
    expect(rep.rows.find((r) => r.cells[0] === "Total de receitas")?.cells[1]).toBe(50000);

    const adm = await comoUsuario("ADMIN");
    expect((await listCustomReports(adm!.id, "DRAFT")).some((r) => r.id === id)).toBe(false);
    await comoUsuario("FINANCEIRO");
    expect(await statusPersonalizado(undefined, form({ id, status: "PUBLISHED" }))).toEqual({ ok: "Relatório publicado." });
    expect((await listCustomReports(adm!.id, "PUBLISHED")).some((r) => r.id === id)).toBe(true);
    expect(await statusPersonalizado(undefined, form({ id, status: "ARCHIVED" }))).toEqual({ ok: "Relatório arquivado." });
    expect((await listCustomReports(adm!.id, "ARCHIVED")).some((r) => r.id === id)).toBe(true);

    await comoUsuario("LEITURA");
    expect(await salvarPersonalizado(undefined, form({ id, nome: "x", params: "", layout: "{}" }))).toEqual({ error: "Seu perfil é somente leitura." });
    await comoUsuario("FINANCEIRO");
  });
});

describe("R14/X21: orçamento e agrupamento por rastreio", () => {
  it("orçamento de uma opção usa só o realizado dela; razão geral permite agrupar por rastreio", async () => {
    const { criarOrcamento, preencherOrcamento } = await import("@/app/acoes/orcamento");
    const { budgetGrid } = await import("@/lib/servicos/relatorios/orcamento");
    const { reportRazaoGeral } = await import("@/lib/servicos/relatorios/contabeis");
    const { aplicarLayout } = await import("@/lib/relatorios/layout");
    const { form } = await import("./sessao");
    await comoUsuario("FINANCEIRO");
    const centro = await prisma.trackingOption.findFirstOrThrow({ where: { name: "Centro" }, include: { category: true } });
    const param = centro.category.position === 1 ? "rastreio1" : "rastreio2";
    const receita = await prisma.account.findFirstOrThrow({ where: { type: "REVENUE" }, orderBy: { code: "asc" } });

    expect(await criarOrcamento(undefined, form({ nome: "Centro 2020", ano: 2020, [param]: centro.id }))).toEqual({ ok: "Orçamento criado." });
    const b = await prisma.budget.findFirstOrThrow({ where: { name: "Centro 2020" } });
    expect(centro.category.position === 1 ? b.tracking1Id : b.tracking2Id).toBe(centro.id);
    await preencherOrcamento(undefined, form({ id: b.id, ajuste: "0" }));
    expect((await budgetGrid(b.id)).get(receita.id)?.[6]).toBe(30000);

    const razao = await reportRazaoGeral({ inicio: "2019-07-01", fim: "2019-07-31" });
    expect(razao.groupable).toContain("rastreio");
    const agrupado = aplicarLayout(razao, { groupBy: "rastreio" });
    expect(agrupado.rows.find((r) => r.cells[0] === "Total Centro")?.cells[4]).toBe(30000);
  });
});

describe("Auditoria: orçamento, fluxo manual e personalizados gravam AuditLog", () => {
  it("cada alteração grava quem fez, a ação e antes e depois", async () => {
    const orc = await import("@/app/acoes/orcamento");
    const fluxo = await import("@/app/acoes/fluxo");
    const pers = await import("@/app/acoes/personalizados");
    const { form, destinoDoRedirect } = await import("./sessao");
    const { today, toInput, addDays } = await import("@/lib/contabil/datas");
    const fin = await comoUsuario("FINANCEIRO");
    const log = async (entity: string, entityId: string) => prisma.auditLog.findMany({ where: { entity, entityId }, orderBy: { at: "asc" } });

    await orc.criarOrcamento(undefined, form({ nome: "Auditado", ano: 2031 }));
    const b = await prisma.budget.findFirstOrThrow({ where: { name: "Auditado" } });
    const conta = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE" } });
    await orc.salvarGradeOrcamento(undefined, form({ id: b.id, grade: JSON.stringify({ [conta.id]: Array(12).fill(500) }) }));
    await orc.statusOrcamento(undefined, form({ id: b.id, status: "ACTIVE" }));
    await destinoDoRedirect(orc.excluirOrcamento(undefined, form({ id: b.id })));
    const lb = await log("Budget", b.id);
    expect(lb.map((l) => l.action)).toEqual(["CREATE", "UPDATE", "STATUS", "DELETE"]);
    expect(lb.every((l) => l.userName === fin!.name)).toBe(true);
    expect(JSON.parse(lb[3].before!)).toMatchObject({ name: "Auditado", status: "ACTIVE" });

    await fluxo.salvarItemFluxo(undefined, form({ descricao: "Item auditado", data: toInput(addDays(today(), 2)), valor: "10,00", tipo: "IN" }));
    const item = await prisma.cashflowItem.findFirstOrThrow({ where: { description: "Item auditado" } });
    await fluxo.moverItensFluxo(undefined, form({ ids: item.id, data: toInput(addDays(today(), 9)) }));
    await fluxo.excluirItemFluxo(undefined, form({ id: item.id }));
    expect((await log("CashflowItem", item.id)).map((l) => l.action)).toEqual(["CREATE", "UPDATE", "DELETE"]);

    const destino = await destinoDoRedirect(pers.criarPersonalizado(undefined, form({ slug: "impostos", nome: "Impostos auditados" })));
    const id = destino.split("/").at(-1)!;
    await pers.salvarPersonalizado(undefined, form({ id, nome: "Impostos auditados 2", params: "", layout: "{}" }));
    await pers.statusPersonalizado(undefined, form({ id, status: "PUBLISHED" }));
    await destinoDoRedirect(pers.excluirPersonalizado(undefined, form({ id })));
    const lc = await log("CustomReport", id);
    expect(lc.map((l) => l.action)).toEqual(["CREATE", "UPDATE", "STATUS", "DELETE"]);
    expect(JSON.parse(lc[1].after!)).toMatchObject({ name: "Impostos auditados 2" });
  });
});

describe("R09: exceção de lançamento em período bloqueado", () => {
  it("usa Company.lockDate: lançamento com data bloqueada criado depois do bloqueio aparece", async () => {
    const { reportExcecoes } = await import("@/lib/servicos/relatorios/contabeis");
    const despesa = await prisma.account.findFirstOrThrow({ where: { type: "EXPENSE" } });
    const banco = await prisma.account.findFirstOrThrow({ where: { type: "BANK" } });
    await prisma.company.updateMany({ data: { lockDate: dia("2018-12-31") } });
    await prisma.journal.create({
      data: {
        date: dia("2018-06-15"),
        narration: "Ajuste depois do fechamento",
        sourceType: "MANUAL",
        lines: { create: [{ accountId: despesa.id, debit: 1234, credit: 0 }, { accountId: banco.id, debit: 0, credit: 1234 }] },
      },
    });
    try {
      const r = await reportExcecoes({ inicio: "2018-01-01", fim: "2018-12-31" });
      const i = r.rows.findIndex((x) => String(x.cells[0]).startsWith("Lançado em período bloqueado"));
      const fim = r.rows.findIndex((x, k) => k > i && x.kind !== "line");
      const nomes = r.rows.slice(i + 1, fim).map((x) => x.cells[0]);
      // Os lançamentos de 2018 de outros testes deste arquivo também foram criados depois do bloqueio.
      expect(nomes).toContain("Ajuste depois do fechamento");
      expect(r.note).toBe("Data de bloqueio: 31/12/2018.");
    } finally {
      await prisma.company.updateMany({ data: { lockDate: null } });
    }
  });
});

describe("X23: métricas do painel de indicadores em UserPreference", () => {
  it("cada usuário guarda a própria escolha; sem escolha vale o padrão", async () => {
    const { salvarMetricas } = await import("@/app/acoes/indicadores");
    const { metricasDoUsuario } = await import("@/lib/servicos/relatorios/indicadores");
    const { DEFAULT_METRICS } = await import("@/lib/contabil/indicadores");
    const { form } = await import("./sessao");
    const leitura = await comoUsuario("LEITURA");
    const fd = form({});
    for (const m of ["pmr", "xyz", "receita"]) fd.append("metricas", m);
    expect(await salvarMetricas(undefined, fd)).toEqual({ ok: "Métricas guardadas." });
    expect(await metricasDoUsuario(leitura!.id)).toEqual(["pmr", "receita"]);
    const pref = await prisma.userPreference.findUniqueOrThrow({ where: { userId_key: { userId: leitura!.id, key: "relatorios:indicadores" } } });
    expect(JSON.parse(pref.value)).toEqual(["pmr", "receita"]);
    const adm = await comoUsuario("ADMIN");
    expect(await metricasDoUsuario(adm!.id)).toEqual(DEFAULT_METRICS);
    await comoUsuario("FINANCEIRO");
  });
});

describe("X22: envio agendado de relatório", () => {
  it("a rotina gera o PDF, enfileira o e-mail com anexo e avança a data; rodar de novo não duplica", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const pasta = mkdtempSync(path.join(tmpdir(), "prumo-agendados-"));
    process.env.STORAGE_DIR = pasta;
    try {
      const { salvarAgendamento } = await import("@/app/acoes/agendados");
      const { rotinas, rodarVencidas } = await import("@/lib/agenda");
      const { form } = await import("./sessao");
      await comoUsuario("FINANCEIRO");
      const ontem = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      expect(await salvarAgendamento(undefined, form({ alvo: "slug:impostos", params: "inicio=2026-01-01&fim=2026-12-31", frequencia: "MENSAL", proxima: ontem, destinatarios: "diretoria@aurora.example", formato: "PDF" }))).toEqual({ ok: "Envio agendado." });
      const ag = await prisma.reportSchedule.findFirstOrThrow({ where: { slug: "impostos" } });

      const rotina = rotinas().find((r) => r.chave === "relatorios:agendados");
      expect(rotina).toBeDefined();
      const agora = new Date();
      const [res] = await rodarVencidas(agora, [rotina!]);
      expect(res).toMatchObject({ status: "OK", mensagem: "1 relatório enfileirado." });

      const msg = await prisma.emailMessage.findFirstOrThrow({ where: { relatedType: "ReportSchedule", relatedId: ag.id } });
      expect(msg).toMatchObject({ to: "diretoria@aurora.example", status: "QUEUED" });
      expect(msg.subject).toContain("Relatório");
      const anexos = JSON.parse(msg.attachments) as string[];
      expect(anexos).toHaveLength(1);
      const anexo = await prisma.attachment.findUniqueOrThrow({ where: { id: anexos[0] } });
      expect(anexo).toMatchObject({ ownerType: "ReportSchedule", ownerId: ag.id, mime: "application/pdf" });

      const depois = await prisma.reportSchedule.findUniqueOrThrow({ where: { id: ag.id } });
      expect(depois.nextRunDate.getTime()).toBeGreaterThan(agora.getTime());
      expect(depois.lastRunAt).not.toBeNull();

      await rodarVencidas(new Date(agora.getTime() + 60_000), [rotina!]);
      expect(await prisma.emailMessage.count({ where: { relatedType: "ReportSchedule", relatedId: ag.id } })).toBe(1);
    } finally {
      delete process.env.STORAGE_DIR;
      rmSync(pasta, { recursive: true, force: true });
    }
  });
});

describe("S09: regime padrão da empresa (Company.reportBasis, spec 03)", () => {
  it("sem regime na URL vale o da empresa; o filtro escolhido continua mandando", async () => {
    const receitaAbril = async (p: Record<string, string>) => (await reportDRE({ inicio: "2020-04-01", fim: "2020-04-30", ...p })).rows.find((r) => r.cells[0] === "Total de receitas")?.cells[1];
    expect(await receitaAbril({})).toBe(0);
    await prisma.company.updateMany({ data: { reportBasis: "CASH" } });
    try {
      expect(await receitaAbril({})).toBe(50000);
      expect((await reportDRE({ inicio: "2020-04-01", fim: "2020-04-30" })).subtitle).toContain("regime caixa");
      expect(await receitaAbril({ regime: "competencia" })).toBe(0);
    } finally {
      await prisma.company.updateMany({ data: { reportBasis: "ACCRUAL" } });
    }
  });
});

describe("R22: relatório de ganhos e perdas cambiais", () => {
  it("fatura em dólar recebida com cotação maior gera ganho no relatório", async () => {
    const { reportCambio } = await import("@/lib/servicos/relatorios/contabeis");
    const cliente = await prisma.contact.findFirstOrThrow({ where: { isCustomer: true } });
    const banco = await prisma.bankAccount.findFirstOrThrow();
    const id = await saveDocument(
      { type: "INVOICE", contactId: cliente.id, issueDate: dia("2017-03-01"), dueDate: dia("2017-03-31"), taxMode: "NONE", currency: "USD", exchangeRate: 5, lines: [{ description: "Licença", quantity: 1, unitPrice: 10_000 }] },
      "approve",
      "Teste",
    );
    await recordPayment({ documentId: id, amount: 10_000, date: dia("2017-03-20"), bankAccountId: banco.id, exchangeRate: 5.2 }, "Teste");
    const numero = (await prisma.document.findUniqueOrThrow({ where: { id } })).number;
    const r = await reportCambio({ inicio: "2017-03-01", fim: "2017-03-31" });
    const linha = r.rows.find((x) => String(x.cells[0]).startsWith(numero));
    expect(linha?.cells.slice(-3)).toEqual([2000, null, 2000]);
    expect(r.rows.at(-1)?.cells.slice(-1)).toEqual([2000]);
  });
});

describe("X21: logo da empresa no PDF do relatório personalizado (spec 03)", () => {
  it("com 'mostrar logo' e logo cadastrado, o PDF leva a imagem; sem logo, só o nome", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { salvarAnexo } = await import("@/lib/anexos");
    const { DONO_LOGO } = await import("@/lib/logo");
    const { GET } = await import("@/app/api/relatorios/personalizados/[id]/route");
    const pasta = mkdtempSync(path.join(tmpdir(), "prumo-logo-"));
    process.env.STORAGE_DIR = pasta;
    try {
      const u = await comoUsuario("FINANCEIRO");
      const cr = await prisma.customReport.create({ data: { baseSlug: "impostos", name: "Com logo", layout: JSON.stringify({ showLogo: true }), status: "PUBLISHED", createdBy: u!.id } });
      const pdf = async () => {
        const res = await GET(new Request(`http://local/api/relatorios/personalizados/${cr.id}?formato=pdf`), { params: Promise.resolve({ id: cr.id }) });
        expect(res.status).toBe(200);
        return Buffer.from(await res.arrayBuffer()).toString("latin1");
      };
      await prisma.attachment.deleteMany({ where: { ownerType: DONO_LOGO.ownerType } });
      expect(await pdf()).not.toContain("/Subtype /Image");
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
      await salvarAnexo({ ...DONO_LOGO, fileName: "logo.png", bytes: png });
      expect(await pdf()).toContain("/Subtype /Image");
    } finally {
      delete process.env.STORAGE_DIR;
      rmSync(pasta, { recursive: true, force: true });
    }
  });
});

// ---------- Itens que esperavam a spec 07 ----------

describe("R23: despesas faturáveis em aberto (spec 07)", () => {
  it("agrupa por cliente, converte a conta em moeda estrangeira pela cotação gravada e filtra por cliente e data", async () => {
    const { buildReport } = await import("@/lib/servicos/relatorios");
    const { today, addDays, toInput, formatDate } = await import("@/lib/contabil/datas");
    const cli = await prisma.contact.create({ data: { name: "Cliente faturáveis R23", isCustomer: true } });
    const f = await prisma.contact.create({ data: { name: "Fornecedor faturáveis R23", isSupplier: true } });
    const contaId = await saveDocument(
      {
        type: "BILL",
        contactId: f.id,
        issueDate: today(),
        dueDate: addDays(today(), 10),
        taxMode: "NONE",
        currency: "USD",
        exchangeRate: 5,
        lines: [
          { description: "Licença repassada", quantity: 1, unitPrice: 1_000, billable: true, billableContactId: cli.id },
          { description: "Uso interno", quantity: 1, unitPrice: 9_000 },
        ],
      },
      "approve",
      "Teste",
    );
    const conta = await prisma.document.findUniqueOrThrow({ where: { id: contaId } });

    const r = await buildReport("despesas-faturaveis", { contato: cli.id });
    expect(r?.columns).toEqual(["Despesa", "Data", "Origem", "Fornecedor ou favorecido", "Projeto", "Valor"]);
    expect(r?.rows.map((x) => [x.kind, ...x.cells])).toEqual([
      ["section", "Cliente faturáveis R23", "", "", "", "", null],
      ["line", "Licença repassada", formatDate(today()), `Conta a pagar ${conta.number}`, "Fornecedor faturáveis R23", "", 5_000],
      ["total", "Total Cliente faturáveis R23", "", "", "", "", 5_000],
      ["grand", "Total geral", "", "", "", "", 5_000],
    ]);
    expect(r?.rows[1].href).toBe(`/compras/contas/${contaId}`);

    const antes = await buildReport("despesas-faturaveis", { contato: cli.id, data: toInput(addDays(today(), -1)) });
    expect(antes?.rows.map((x) => [x.kind, x.cells.at(-1)])).toEqual([["grand", 0]]);

    const todos = await buildReport("despesas-faturaveis", {});
    expect(todos?.rows.some((x) => x.kind === "section" && x.cells[0] === "Cliente faturáveis R23")).toBe(true);
  });

  it("o detalhe de despesas não mostra mais o aviso de espera da spec 07", async () => {
    const { buildReport } = await import("@/lib/servicos/relatorios");
    expect((await buildReport("despesas-detalhe", {}))?.note ?? "").not.toContain("aguardando spec 07");
  });
});

describe("R10: data planejada de pagamento no fluxo de caixa (spec 07)", () => {
  it("conta a pagar com data planejada entra na projeção pela data planejada; sem ela, pelo vencimento", async () => {
    const { cashflowData } = await import("@/lib/servicos/relatorios");
    const { definirDataPlanejada } = await import("@/lib/servicos/compras");
    const { today, addDays } = await import("@/lib/contabil/datas");
    const f = await prisma.contact.create({ data: { name: "Fornecedor data planejada R10", isSupplier: true } });
    const vence = addDays(today(), 3);
    const planejada = addDays(today(), 20);
    const id = await saveDocument(
      { type: "BILL", contactId: f.id, issueDate: today(), dueDate: vence, taxMode: "NONE", lines: [{ description: "Serviço com data planejada", quantity: 1, unitPrice: 12_345 }] },
      "approve",
      "Teste",
    );
    const doFluxo = async () => (await cashflowData(30)).items.find((i) => i.id === id);
    expect(await doFluxo()).toMatchObject({ dueDate: vence, amount: 12_345, kind: "OUT" });

    expect(await definirDataPlanejada([id], planejada, "Teste")).toBe(1);
    expect(await doFluxo()).toMatchObject({ dueDate: planejada, planejada: true, amount: 12_345 });

    await definirDataPlanejada([id], null, "Teste");
    expect((await doFluxo())?.dueDate).toEqual(vence);
  });
});
