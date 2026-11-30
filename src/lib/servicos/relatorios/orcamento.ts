// Orçamento (spec 11, fase 6): grade conta × mês e relatórios de resumo e variação.
import { prisma, type Tx } from "@/lib/db";
import { today } from "@/lib/contabil/datas";
import { actualByAccountMonth, budgetVariance, MONTHS, type MonthGrid } from "@/lib/contabil/orcamento";
import { formatPct } from "@/lib/relatorios/tabela";
import type { Report, ReportRow } from "@/lib/servicos/relatorios";
import { ledgerRows } from "../razao";
import { registrar } from "@/lib/auditoria";
import type { ReportDef } from "./registro";

export const BUDGET_STATUS_LABEL: Record<string, string> = { DRAFT: "Rascunho", ACTIVE: "Em uso", ARCHIVED: "Arquivado" };

export async function budgetGrid(budgetId: string, tx: Tx = prisma): Promise<MonthGrid> {
  const lines = await tx.budgetLine.findMany({ where: { budgetId } });
  const grid: MonthGrid = new Map();
  for (const l of lines) {
    const row = grid.get(l.accountId) ?? Array<number>(12).fill(0);
    row[l.month - 1] = l.amount;
    grid.set(l.accountId, row);
  }
  return grid;
}

/** Grava as contas da grade (substitui os 12 meses de cada conta enviada; zero não ocupa linha) e audita. */
export async function saveBudgetGrid(budgetId: string, grid: MonthGrid, summary = "Grade alterada") {
  await prisma.$transaction(async (tx) => {
    const before = await budgetGrid(budgetId, tx);
    for (const [accountId, row] of grid) {
      await tx.budgetLine.deleteMany({ where: { budgetId, accountId } });
      const data = row.map((amount, i) => ({ budgetId, accountId, month: i + 1, amount })).filter((x) => x.amount);
      if (data.length) await tx.budgetLine.createMany({ data });
    }
    await tx.budget.update({ where: { id: budgetId }, data: { updatedAt: new Date() } });
    const changed = [...grid.keys()];
    await registrar(tx, {
      entity: "Budget",
      entityId: budgetId,
      action: "UPDATE",
      before: Object.fromEntries(changed.map((id) => [id, before.get(id) ?? Array(12).fill(0)])),
      after: Object.fromEntries(changed.map((id) => [id, grid.get(id)!])),
      summary: `${summary} (${changed.length} ${changed.length === 1 ? "conta" : "contas"})`,
    });
  });
}

/** Contas de resultado em ordem de código, para a grade e os relatórios. */
export function budgetAccounts() {
  return prisma.account.findMany({ where: { type: { in: ["REVENUE", "OTHER_INCOME", "DIRECT_COST", "EXPENSE"] }, archived: false }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, type: true } });
}

/** Realizado do ano por conta e mês; com rastreio, só as linhas da opção (orçamento de uma filial, projeto...). */
export async function actualForYear(year: number, tracking: { tracking1Id?: string | null; tracking2Id?: string | null } = {}): Promise<MonthGrid> {
  const rows = await ledgerRows({
    from: new Date(Date.UTC(year, 0, 1, 12)),
    to: new Date(Date.UTC(year, 11, 31, 12)),
    tracking1Id: tracking.tracking1Id ?? undefined,
    tracking2Id: tracking.tracking2Id ?? undefined,
  });
  return actualByAccountMonth(rows, year);
}

export async function pickBudget(id: string | undefined) {
  // Padrão: o orçamento em uso mais recente; sem nenhum em uso, o rascunho mais recente.
  return (
    (id ? await prisma.budget.findUnique({ where: { id } }) : null) ??
    (await prisma.budget.findFirst({ where: { status: "ACTIVE" }, orderBy: [{ year: "desc" }, { createdAt: "desc" }] })) ??
    (await prisma.budget.findFirst({ where: { status: "DRAFT" }, orderBy: [{ year: "desc" }, { createdAt: "desc" }] }))
  );
}

const noBudget = (slug: string, title: string): Report => ({ slug, title, subtitle: "Nenhum orçamento cadastrado", columns: ["Conta"], rows: [], note: "Crie um orçamento em Relatórios → Orçamentos." });

const isRevenue = (type: string) => type === "REVENUE" || type === "OTHER_INCOME";

export async function reportOrcamentoResumo(p: Record<string, string>): Promise<Report> {
  const b = await pickBudget(p.orcamento);
  if (!b) return noBudget("orcamento-resumo", "Resumo do orçamento");
  const grid = await budgetGrid(b.id);
  const accounts = (await budgetAccounts()).filter((a) => grid.has(a.id));
  const rows: ReportRow[] = [];
  const block = (title: string, list: typeof accounts, sign: 1 | -1) => {
    rows.push({ cells: [title, ...Array(13).fill(null)], kind: "section" });
    for (const a of list) {
      const r = grid.get(a.id)!;
      rows.push({ cells: [`${a.code} ${a.name}`, ...r, r.reduce((s, v) => s + v, 0)], kind: "line", meta: { conta: `${a.code} ${a.name}` } });
    }
    const totals = MONTHS.map((_, m) => list.reduce((s, a) => s + grid.get(a.id)![m], 0));
    rows.push({ cells: [`Total de ${title.toLowerCase()}`, ...totals, totals.reduce((s, v) => s + v, 0)], kind: "total" });
    return totals.map((v) => v * sign);
  };
  const rev = block("Receitas", accounts.filter((a) => isRevenue(a.type)), 1);
  const exp = block("Custos e despesas", accounts.filter((a) => !isRevenue(a.type)), -1);
  const net = rev.map((v, i) => v + exp[i]);
  rows.push({ cells: ["Resultado orçado", ...net, net.reduce((s, v) => s + v, 0)], kind: "grand" });
  return {
    slug: "orcamento-resumo",
    title: "Resumo do orçamento",
    subtitle: `${b.name} · ${b.year} · ${BUDGET_STATUS_LABEL[b.status] ?? b.status}`,
    columns: ["Conta", ...MONTHS, "Total"],
    rows,
  };
}

export async function reportOrcamentoVariacao(p: Record<string, string>): Promise<Report> {
  const b = await pickBudget(p.orcamento);
  if (!b) return noBudget("orcamento-variacao", "Variação do orçamento");
  const hoje = today();
  const month = Math.min(12, Math.max(1, Number.parseInt(p.mes ?? "", 10) || (hoje.getUTCFullYear() === b.year ? hoje.getUTCMonth() + 1 : 12)));
  const grid = await budgetGrid(b.id);
  const actual = await actualForYear(b.year, b);
  const v = new Map(budgetVariance(grid, actual, month).map((x) => [x.accountId, x]));
  const accounts = (await budgetAccounts()).filter((a) => v.has(a.id));
  const pct = (x: number | null) => (x === null ? "—" : formatPct(x));
  const rows: ReportRow[] = [];
  for (const [title, list] of [
    ["Receitas", accounts.filter((a) => isRevenue(a.type))],
    ["Custos e despesas", accounts.filter((a) => !isRevenue(a.type))],
  ] as const) {
    if (!list.length) continue;
    rows.push({ cells: [title, null, null, null, "", null, null, null, ""], kind: "section" });
    for (const a of list) {
      const x = v.get(a.id)!;
      rows.push({ cells: [`${a.code} ${a.name}`, x.month.budget, x.month.actual, x.month.diff, pct(x.month.pct), x.ytd.budget, x.ytd.actual, x.ytd.diff, pct(x.ytd.pct)], kind: "line", href: `/relatorios/razao?conta=${a.id}` });
    }
  }
  return {
    slug: "orcamento-variacao",
    title: "Variação do orçamento",
    subtitle: `${b.name} · ${MONTHS[month - 1]}/${b.year} e acumulado de jan a ${MONTHS[month - 1]} · diferença = realizado − orçado`,
    columns: ["Conta", "Orçado no mês", "Realizado no mês", "Diferença", "%", "Orçado acumulado", "Realizado acumulado", "Diferença", "%"],
    rows,
    note: "Em receitas, diferença positiva é bom; em custos e despesas, diferença positiva é gasto acima do orçado.",
  };
}

export const ORCAMENTO: ReportDef[] = [
  { slug: "orcamento-resumo", title: "Resumo do orçamento", category: "Orçamento", description: "Valores orçados por conta e mês, com totais e resultado orçado.", filters: ["orcamento"], build: reportOrcamentoResumo },
  { slug: "orcamento-variacao", title: "Variação do orçamento", category: "Orçamento", description: "Orçado × realizado no mês e acumulado, com diferença e percentual.", filters: ["orcamento", "mes"], build: reportOrcamentoVariacao },
];
