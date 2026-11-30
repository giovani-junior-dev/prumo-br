// Relatórios do grupo Projetos (spec 10). Registrados em REPORTS e montados por buildReport em relatorios.ts.
import { prisma } from "@/lib/db";
import { endOfMonth, formatDate, parseDate, startOfMonth, today } from "@/lib/contabil/datas";
import { statusLabel } from "@/lib/contabil/status";
import { custoDasHoras, financeiroProjetos, formatHM, resumoProjeto, valoresDosApontamentos } from "@/lib/contabil/projetos";
import { projectStats } from "./projetos";
import type { Report, ReportRow } from "./relatorios";

export const PROJECT_REPORTS = [
  { slug: "projeto-detalhes", title: "Detalhes do projeto", category: "Projetos", description: "Tarefas, horas, despesas e faturas de um projeto, com custo e lucro." },
  { slug: "projetos-financeiro", title: "Financeiro dos projetos", category: "Projetos", description: "Receita, despesas, custo das horas, lucro e margem de cada projeto no período." },
  { slug: "projetos-resumo", title: "Resumo de projetos", category: "Projetos", description: "Estimado, realizado e faturado de cada projeto." },
  { slug: "horas-detalhadas", title: "Horas detalhadas", category: "Projetos", description: "Apontamentos de horas com filtros por pessoa, projeto e faturável." },
];
export const PROJECT_REPORT_SLUGS = PROJECT_REPORTS.map((r) => r.slug);

const hm = (m: number) => formatHM(m) || "0:00";
const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(2).replace(".", ",")}%`);
const LIVE = { in: ["AUTHORISED", "PAID"] };

function periodo(p: Record<string, string>) {
  const hoje = today();
  const from = parseDate(p.inicio) ?? startOfMonth(hoje);
  const to = parseDate(p.fim) ?? endOfMonth(hoje);
  return { from, to, label: `${formatDate(from)} a ${formatDate(to)}` };
}

/** Tarefas, despesas e faturas de um projeto, fechando com faturado − despesas − custo das horas. */
async function reportDetalhes(p: Record<string, string>): Promise<Report> {
  const id = p.projeto || (await prisma.project.findFirst({ where: { status: "IN_PROGRESS" }, orderBy: { name: "asc" } }))?.id;
  const base = { slug: "projeto-detalhes", title: "Detalhes do projeto", columns: ["Item", "Data", "Horas", "Valor"] };
  if (!id) return { ...base, subtitle: "Nenhum projeto cadastrado", rows: [] };
  const st = await projectStats(id);
  const [bills, docs] = await Promise.all([
    prisma.documentLine.findMany({ where: { projectId: id, document: { type: "BILL", status: LIVE } }, include: { document: true }, orderBy: { document: { issueDate: "asc" } } }),
    prisma.document.findMany({ where: { projectId: id, type: "INVOICE" }, orderBy: { issueDate: "asc" } }),
  ]);
  const despesas = st.p.expenses.filter((e) => ["APPROVED", "PAID"].includes(e.status));
  const rows: ReportRow[] = [
    { cells: ["Tarefas", null, null, null], kind: "section" },
    ...st.tasks.map((t) => ({
      cells: [t.chargeType === "NON_BILLABLE" ? `${t.name} (não faturável)` : t.chargeType === "FIXED" ? `${t.name} (valor fechado)` : t.name, "", hm(t.minutes), t.value],
      kind: "line" as const,
    })),
    { cells: ["Total das tarefas", "", hm(st.tasks.reduce((a, t) => a + t.minutes, 0)), st.tasks.reduce((a, t) => a + t.value, 0)], kind: "total" },
    { cells: ["Despesas", null, null, null], kind: "section" },
    ...despesas.map((e) => ({ cells: [e.payee, formatDate(e.date), "", e.amount], kind: "line" as const })),
    ...bills.map((l) => ({ cells: [`${l.description} (${l.document.number})`, formatDate(l.document.issueDate), "", l.lineAmount], kind: "line" as const, href: `/compras/contas/${l.documentId}` })),
    { cells: ["Total das despesas", "", "", st.expenses], kind: "total" },
    { cells: ["Faturas", null, null, null], kind: "section" },
    ...docs.map((d) => ({ cells: [`${d.number} · ${statusLabel("INVOICE", d.status).label}`, formatDate(d.issueDate), "", d.subtotal], kind: "line" as const, href: `/vendas/faturas/${d.id}` })),
    { cells: ["Faturado (aprovadas e pagas, sem impostos)", "", "", st.invoiced], kind: "total" },
    { cells: ["", null, null, null], kind: "blank" },
    { cells: ["Custo das horas", "", "", st.laborCost], kind: "line" },
    { cells: ["Lucro (faturado − despesas − custo das horas)", "", "", st.profit], kind: "grand" },
  ];
  return { ...base, subtitle: `${st.p.contact.name} · ${st.p.name} · estimativa ${(st.p.estimate / 100).toFixed(2).replace(".", ",")}`, rows, note: `Margem: ${pct(st.margin)}. A faturar: ${(st.toInvoice / 100).toFixed(2).replace(".", ",")}.` };
}

/** Receita, despesas e custo das horas de cada projeto no período. */
async function reportFinanceiro(p: Record<string, string>): Promise<Report> {
  const { from, to, label } = periodo(p);
  const datas = { gte: from, lte: to };
  const [projects, receitas, contas, despesas, horas] = await Promise.all([
    prisma.project.findMany({ select: { id: true, name: true } }),
    prisma.documentLine.groupBy({ by: ["projectId"], where: { projectId: { not: null }, document: { type: "INVOICE", status: LIVE, issueDate: datas } }, _sum: { lineAmount: true } }),
    prisma.documentLine.groupBy({ by: ["projectId"], where: { projectId: { not: null }, document: { type: "BILL", status: LIVE, issueDate: datas } }, _sum: { lineAmount: true } }),
    prisma.expenseClaim.groupBy({ by: ["projectId"], where: { projectId: { not: null }, status: { in: ["APPROVED", "PAID"] }, date: datas }, _sum: { amount: true } }),
    prisma.timeEntry.findMany({ where: { date: datas }, select: { minutes: true, user: { select: { costRate: true } }, task: { select: { projectId: true } } } }),
  ]);
  const soma = <T extends { projectId: string | null }>(list: T[], id: string, f: (x: T) => number | null | undefined) => list.filter((x) => x.projectId === id).reduce((a, x) => a + (f(x) ?? 0), 0);
  const { linhas, total } = financeiroProjetos(
    projects.map((pr) => ({
      projectId: pr.id,
      name: pr.name,
      receita: soma(receitas, pr.id, (x) => x._sum.lineAmount),
      despesas: soma(contas, pr.id, (x) => x._sum.lineAmount) + soma(despesas, pr.id, (x) => x._sum.amount),
      custoHoras: custoDasHoras(horas.filter((h) => h.task.projectId === pr.id).map((h) => ({ minutes: h.minutes, costRate: h.user.costRate }))),
    })),
  );
  return {
    slug: "projetos-financeiro",
    title: "Financeiro dos projetos",
    subtitle: label,
    columns: ["Projeto", "Receita", "Despesas", "Custo das horas", "Lucro", "Margem"],
    rows: [
      ...linhas.map((l) => ({ cells: [l.name, l.receita, l.despesas, l.custoHoras, l.lucro, pct(l.margem)], kind: "line" as const, href: `/projetos/${l.projectId}` })),
      { cells: ["Total", total.receita, total.despesas, total.custoHoras, total.lucro, pct(total.margem)], kind: "grand" },
    ],
    note: "Receita: faturas aprovadas e pagas emitidas no período, sem impostos. Custo das horas: horas do período × custo por hora de cada pessoa.",
  };
}

/** Estimado × realizado (horas e despesas) × faturado, por projeto. */
async function reportResumo(p: Record<string, string>): Promise<Report> {
  const status = ["DRAFT", "IN_PROGRESS", "CLOSED"].includes(p.status) ? p.status : undefined;
  const projects = await prisma.project.findMany({ where: { status }, orderBy: { name: "asc" }, select: { id: true } });
  const stats = await Promise.all(projects.map((x) => projectStats(x.id)));
  const rows: ReportRow[] = stats.map((s) => ({
    cells: [s.p.name, statusLabel("PROJECT", s.p.status).label, s.p.estimate, s.timeAndExpenses, s.invoiced, s.toInvoice, pct(resumoProjeto({ estimado: s.p.estimate, realizado: s.timeAndExpenses }).pctEstimado)],
    kind: "line",
    href: `/projetos/${s.p.id}`,
  }));
  const t = stats.reduce((a, s) => ({ e: a.e + s.p.estimate, r: a.r + s.timeAndExpenses, f: a.f + s.invoiced, af: a.af + s.toInvoice }), { e: 0, r: 0, f: 0, af: 0 });
  rows.push({ cells: ["Total", "", t.e, t.r, t.f, t.af, pct(resumoProjeto({ estimado: t.e, realizado: t.r }).pctEstimado)], kind: "grand" });
  return {
    slug: "projetos-resumo",
    title: "Resumo de projetos",
    subtitle: status ? `Projetos ${statusLabel("PROJECT", status).label.toLowerCase()}` : "Todos os projetos",
    columns: ["Projeto", "Status", "Estimado", "Realizado", "Faturado", "A faturar", "% do estimado"],
    rows,
    note: "Realizado = valor das horas e tarefas mais as despesas aprovadas do projeto.",
  };
}

/** Apontamentos do período com filtros por pessoa, projeto e faturável. */
async function reportHoras(p: Record<string, string>): Promise<Report> {
  const { from, to, label } = periodo(p);
  const faturavel = p.faturavel === "sim" ? { chargeType: { not: "NON_BILLABLE" } } : p.faturavel === "nao" ? { chargeType: "NON_BILLABLE" } : {};
  const entries = await prisma.timeEntry.findMany({
    where: { date: { gte: from, lte: to }, ...(p.usuario ? { userId: p.usuario } : {}), task: { ...(p.projeto ? { projectId: p.projeto } : {}), ...faturavel } },
    include: { user: true, task: { include: { project: true } } },
    orderBy: [{ date: "asc" }, { user: { name: "asc" } }],
  });
  // F9, G3 e H4: minutos × taxa / 60 de cada projeto, arredondado uma vez; o centavo vai para as linhas de maior resto
  // dentro do projeto, sobre todos os apontamentos dele (como a tela do projeto), e o relatório só mostra os do filtro
  const doProjeto = await prisma.timeEntry.findMany({
    where: { task: { chargeType: "HOURLY", projectId: { in: [...new Set(entries.map((e) => e.task.projectId))] } } },
    select: { id: true, date: true, minutes: true, task: { select: { rate: true, projectId: true } } },
  });
  const porProjeto = new Map<string, { id: string; date: Date; minutes: number; rate: number }[]>();
  for (const e of doProjeto) porProjeto.set(e.task.projectId, [...(porProjeto.get(e.task.projectId) ?? []), { ...e, rate: e.task.rate }]);
  const valorDe = new Map([...porProjeto.values()].flatMap((g) => [...valoresDosApontamentos(g)]));
  const valor = (e: (typeof entries)[number]) => valorDe.get(e.id) ?? null;
  const situacao = (e: (typeof entries)[number]) => (e.task.chargeType === "NON_BILLABLE" ? "Não faturável" : e.task.chargeType === "FIXED" ? "Valor fechado" : e.invoiced ? "Faturado" : "A faturar");
  return {
    slug: "horas-detalhadas",
    title: "Horas detalhadas",
    subtitle: label,
    columns: ["Data", "Pessoa", "Projeto", "Tarefa", "Descrição", "Horas", "Faturável", "Situação", "Valor"],
    rows: [
      ...entries.map((e) => ({
        cells: [formatDate(e.date), e.user.name, e.task.project.name, e.task.name, e.description, hm(e.minutes), e.task.chargeType === "NON_BILLABLE" ? "Não" : "Sim", situacao(e), valor(e)],
        kind: "line" as const,
      })),
      { cells: ["Total", "", "", "", "", hm(entries.reduce((a, e) => a + e.minutes, 0)), "", "", entries.reduce((a, e) => a + (valor(e) ?? 0), 0)], kind: "grand" },
    ],
  };
}

export async function buildProjectReport(slug: string, p: Record<string, string>): Promise<Report | null> {
  switch (slug) {
    case "projeto-detalhes":
      return reportDetalhes(p);
    case "projetos-financeiro":
      return reportFinanceiro(p);
    case "projetos-resumo":
      return reportResumo(p);
    case "horas-detalhadas":
      return reportHoras(p);
    default:
      return null;
  }
}
